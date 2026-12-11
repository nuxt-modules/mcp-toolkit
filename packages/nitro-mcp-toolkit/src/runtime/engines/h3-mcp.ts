import { toResponse } from 'h3'
import { McpJsonRpcError, defineMcpHandler, defineResourceTemplate, mcpMethod } from 'h3-mcp'
import {
  ENGINE_MAX_SESSIONS,
  ENGINE_MAX_SUBSCRIPTIONS,
  engineBodyLimit,
  exposesCancellation,
  findCancellation,
  sessionsEnabled,
} from '../cancellation.ts'
import { asProtocolError, isRecord, protocolData } from '../errors.ts'
import { MODERN_PROTOCOL_VERSION } from '../protocol.ts'
import { converterOf, jsonSchema } from '../schema.ts'
import { eventData, splitEvents } from '../stream.ts'
import { vercelDeadline } from '../vercel-telemetry.ts'
import { badRequest, createGate } from './gate.ts'
import type { H3Event } from 'h3'
import type { ExtensionPlugin, HandlerOptions, PluginOptions, Subscription } from 'h3-mcp'
import type { McpNotifier } from '../context.ts'
import type { McpEngine, McpEngineSpec } from '../engine.ts'
import type { McpCatalog, McpCatalogTool } from '../definition.ts'
import type { StandardJSONSchemaV1, StandardTypedV1 } from '../spec.ts'
import type { McpExtension } from '../extension.ts'

type EngineTool = Exclude<
  NonNullable<HandlerOptions['tools']>[number],
  (...args: never[]) => unknown
>

/** The one place a toolkit error becomes h3-mcp's, carrying its guidance in `data`. */
function toEngineError(error: unknown): unknown {
  const protocol = asProtocolError(error)
  if (!protocol) return error
  return new McpJsonRpcError(protocol.code, protocol.message, {
    status: protocol.status,
    data: protocolData(protocol),
  })
}

function relay<A extends unknown[], R>(
  run: (...args: A) => R | Promise<R>,
): (...args: A) => Promise<R> {
  return async (...args) => {
    try {
      return await run(...args)
    } catch (error) {
      throw toEngineError(error)
    }
  }
}

/**
 * Cache fields an extension method returned. h3-mcp 0.2.0 keeps `ttlMs` and
 * `cacheScope` only on its own cacheable methods and strips them from every
 * other result, so `rewriteResults` puts them back; drop both once h3-mcp
 * lets an extension method keep them.
 */
const extensionCacheHints = new WeakMap<H3Event, { ttlMs: number; cacheScope: string }>()

const SERVER_INFO_META = 'io.modelcontextprotocol/serverInfo'

type ResultRewrite = (result: Record<string, unknown>) => Record<string, unknown>
type ServerInfoStamp = <R extends object>(result: R) => R
/** Finishes a result the toolkit built for this request, before h3-mcp decorates it. */
type Stamp = <R extends object>(result: R, event: H3Event) => R

/**
 * h3-mcp 0.2.0 stamps only `name`, `version` and `title` in a modern result's
 * `serverInfo` `_meta`, and keeps one the result already carries, so this adds
 * the rest of the `Implementation` the SDK engine and `initialize` send. It
 * runs on the results the toolkit builds, and through `rewriteResults` on the
 * ones h3-mcp builds; drop it once h3-mcp stamps them itself.
 */
function serverInfoStamp({
  name,
  version,
  title,
  description,
  icons,
  websiteUrl,
}: McpEngineSpec['server']): ServerInfoStamp | undefined {
  const missing = {
    ...(description ? { description } : {}),
    ...(icons?.length ? { icons } : {}),
    ...(websiteUrl ? { websiteUrl } : {}),
  }
  if (!Object.keys(missing).length) return undefined
  const echoed = { name, version, ...(title !== undefined ? { title } : {}) }
  return (result) => {
    const meta = '_meta' in result && isRecord(result._meta) ? result._meta : {}
    const info = meta[SERVER_INFO_META] ?? echoed
    if (!isRecord(info)) return result
    return { ...result, _meta: { ...meta, [SERVER_INFO_META]: { ...missing, ...info } } }
  }
}

function rewriteMessage(message: unknown, rewrite: ResultRewrite): unknown {
  return isRecord(message) && isRecord(message.result)
    ? { ...message, result: rewrite(message.result) }
    : message
}

async function rewriteResults(
  response: Response,
  rewrite: ResultRewrite | undefined,
): Promise<Response> {
  const type = response.headers.get('content-type') ?? ''
  if (!rewrite || !response.body) return response
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  if (type.includes('application/json'))
    return new Response(JSON.stringify(rewriteMessage(await response.json(), rewrite)), {
      status: response.status,
      headers,
    })
  if (!type.includes('text/event-stream')) return response
  const encoder = new TextEncoder()
  const events = splitEvents()
  const rewriteBlock = (block: string) =>
    block
      .split('\n')
      .map((line) => {
        if (!line.startsWith('data:')) return line
        try {
          return `data: ${JSON.stringify(rewriteMessage(JSON.parse(eventData(line)), rewrite))}`
        } catch {
          return line
        }
      })
      .join('\n')
  return new Response(
    response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          for (const block of events.push(chunk))
            controller.enqueue(encoder.encode(`${rewriteBlock(block)}\n\n`))
        },
        flush(controller) {
          const rest = events.rest()
          if (rest) controller.enqueue(encoder.encode(rewriteBlock(rest)))
        },
      }),
    ),
    { status: response.status, headers },
  )
}

/** A toolkit extension as an h3-mcp plugin; `setup` already ran when the handler was created. */
function toPlugin(
  { id, settings = {}, methods, results }: McpExtension,
  stamp: Stamp,
): ExtensionPlugin {
  return {
    id,
    settings: () => settings,
    ...(methods
      ? {
          methods: (ctx) =>
            Object.fromEntries(
              Object.entries(methods).map(([name, run]) => [
                name,
                (request, event) =>
                  mcpMethod(
                    ctx,
                    request,
                    event,
                    relay(async () => {
                      const result = await run(
                        isRecord(request.params) ? request.params : undefined,
                        event,
                      )
                      if (typeof result.ttlMs === 'number' && typeof result.cacheScope === 'string')
                        extensionCacheHints.set(event, {
                          ttlMs: result.ttlMs,
                          cacheScope: result.cacheScope,
                        })
                      return stamp(result, event)
                    }),
                  ),
              ]),
            ),
        }
      : {}),
    ...(results
      ? {
          results: Object.fromEntries(
            Object.entries(results).map(([type, check]) => [
              type,
              (result: Record<string, unknown>) => {
                try {
                  check(result)
                } catch (error) {
                  throw toEngineError(error)
                }
              },
            ]),
          ),
        }
      : {}),
  }
}

// h3-mcp 0.2.0 sends 2025-era clients a non-object outputSchema or
// structuredContent, which those revisions forbid. Like the MCP SDK, wrap both in
// `{ result }` for them; drop this once h3-mcp projects legacy results itself.
function isLegacy(event: H3Event): boolean {
  return event.context.mcp?.era === 'legacy'
}

function legacyEnvelope({ $schema, $defs, ...natural }: Record<string, unknown>) {
  return {
    ...($schema !== undefined ? { $schema } : {}),
    type: 'object',
    properties: { result: natural },
    required: ['result'],
    // Kept at the root, where the schema's own `#/$defs/...` references point.
    ...($defs !== undefined ? { $defs } : {}),
  }
}

// Advertised without a validator: `checkOutput` already validated the result,
// and h3-mcp would check the schema's parsed output against its input type.
function advertisedOnly(
  natural: Record<string, unknown>,
  output: () => Record<string, unknown> = () => natural,
): StandardJSONSchemaV1 {
  return {
    '~standard': {
      version: 1,
      vendor: 'nitro-mcp-toolkit',
      jsonSchema: { input: () => natural, output },
    },
  }
}

/** The advertised schema for one request, read once h3-mcp has settled its era. */
function eraOutputSchema(natural: Record<string, unknown>, event: H3Event): StandardJSONSchemaV1 {
  const envelope = legacyEnvelope(natural)
  return advertisedOnly(natural, () => (isLegacy(event) ? envelope : natural))
}

const TEMPLATE_OPS = Symbol.for('h3-mcp.templateOps')
const MAX_MATCHED_URI_LENGTH = 4096

/**
 * h3-mcp 0.2.0 keeps every template variable inside one path segment, so a
 * `{+var}` template (RFC 6570 reserved expansion, as in `skill://{+path}`)
 * matches nothing. Such templates get this matcher instead; drop it once
 * h3-mcp matches reserved expansion itself.
 */
function reservedExpansion(uriTemplate: string) {
  const names: { name: string; reserved: boolean }[] = []
  const source = uriTemplate
    .split(/(\{\+?[^}]+\})/)
    .map((part, index) => {
      if (index % 2 === 0) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const reserved = part[1] === '+'
      names.push({ name: part.slice(reserved ? 2 : 1, -1), reserved })
      return reserved ? '(.+)' : '([^/]+)'
    })
    .join('')
  const pattern = new RegExp(`^${source}$`)
  return {
    assert() {},
    match(_template: string, uri: string) {
      const captures = uri.length <= MAX_MATCHED_URI_LENGTH ? pattern.exec(uri) : null
      if (!captures) return
      const variables: Record<string, string> = Object.create(null)
      try {
        names.forEach(({ name, reserved }, index) => {
          const value = captures[index + 1]!
          variables[name] = reserved ? value : decodeURIComponent(value)
        })
      } catch {
        return
      }
      return variables
    },
  }
}

// h3-mcp 0.2.0 converts every tool's input schema again on each `tools/list`;
// convert it once per side and target, and keep the schema's own validator.
function convertOnce(schema: StandardTypedV1): StandardTypedV1 | StandardJSONSchemaV1 {
  const converter = converterOf(schema)
  if (!converter) return schema
  const converted = new Map<string, Record<string, unknown>>()
  const once = (side: 'input' | 'output') => (options: StandardJSONSchemaV1.Options) => {
    const key = `${side} ${options.target}`
    let json = converted.get(key)
    if (!json) converted.set(key, (json = converter[side](options)))
    return json
  }
  return {
    '~standard': {
      ...schema['~standard'],
      jsonSchema: { input: once('input'), output: once('output') },
    },
  }
}

// h3-mcp 0.2.0 copies `Mcp-Session-Id` into `event.context.mcp.sessionId` even when sessions are disabled.
function clearStatelessSession(event: H3Event, stateful: boolean): void {
  if (!stateful && event.context.mcp) event.context.mcp.sessionId = undefined
}

function toEngineTool(
  { call: run, inputSchema, ...tool }: McpCatalogTool,
  natural: Record<string, unknown> | undefined,
  wrapsSchema: boolean,
  stamp: Stamp,
  stateful: boolean,
): EngineTool {
  const call = relay(async (args: unknown, event: H3Event) => {
    clearStatelessSession(event, stateful)
    const result = await run(args, event)
    if ('resultType' in result || !isLegacy(event)) return stamp(result, event)
    const value = result.structuredContent
    if (value === undefined || (isRecord(value) && !wrapsSchema)) return result
    return { ...result, structuredContent: { result: value } }
  })
  const outputSchema = natural ? { outputSchema: advertisedOnly(natural) } : {}
  return inputSchema
    ? {
        ...tool,
        ...outputSchema,
        inputSchema: convertOnce(inputSchema),
        handler: (args: unknown, event: H3Event) => call(args, event),
      }
    : { ...tool, ...outputSchema, handler: (event: H3Event) => call(undefined, event) }
}

function toEngine(catalog: McpCatalog, stamp: Stamp, stateful: boolean) {
  const byEntry = new Map<McpCatalogTool, EngineTool>()
  const perEra = new Map<EngineTool, (event: H3Event) => EngineTool>()
  for (const tool of catalog.tools) {
    const natural = tool.outputSchema && jsonSchema(tool.outputSchema, 'output')
    const wrapsSchema = natural !== undefined && natural.type !== 'object'
    const engineTool = toEngineTool(tool, natural, wrapsSchema, stamp, stateful)
    byEntry.set(tool, engineTool)
    if (natural && wrapsSchema)
      perEra.set(engineTool, (event) => ({
        ...engineTool,
        outputSchema: eraOutputSchema(natural, event),
      }))
  }
  return {
    // Keyed by the catalog's own objects, which `selectTools` returns.
    byEntry,
    perEra,
    resources: catalog.resources.map(({ read, ...resource }) => ({
      ...resource,
      handler: relay(async (uri: URL, event: H3Event) => {
        clearStatelessSession(event, stateful)
        return stamp(await read(uri, event), event)
      }),
    })),
    // `defineResourceTemplate` is what puts RFC 6570 matching in the bundle.
    resourceTemplates: catalog.resourceTemplates.map(({ read, list, complete, ...template }) => {
      const engineTemplate = defineResourceTemplate({
        ...template,
        ...(list ? { list: relay(list) } : {}),
        ...(complete ? { complete: relay(complete) } : {}),
        handler: relay(async (uri: URL, variables: Record<string, string>, event: H3Event) => {
          clearStatelessSession(event, stateful)
          return stamp(await read(uri, variables, event), event)
        }),
      })
      return template.uriTemplate.includes('{+')
        ? Object.assign(engineTemplate, {
            [TEMPLATE_OPS]: reservedExpansion(template.uriTemplate),
          })
        : engineTemplate
    }),
    prompts: catalog.prompts.map(({ get: run, arguments: args, ...prompt }) => {
      const get = relay(async (input: unknown, event: H3Event) => {
        clearStatelessSession(event, stateful)
        return stamp(await run(input, event), event)
      })
      return args
        ? {
            ...prompt,
            arguments: Array.isArray(args)
              ? args.map(({ complete, ...argument }) =>
                  complete ? { ...argument, complete: relay(complete) } : argument,
                )
              : args,
            handler: (input: unknown, event: H3Event) => get(input, event),
          }
        : { ...prompt, handler: (event: H3Event) => get(undefined, event) }
    }),
  }
}

function calledTool(event: H3Event): string | undefined {
  const { headers } = event.req
  if (
    headers.get('mcp-protocol-version') !== MODERN_PROTOCOL_VERSION ||
    headers.get('mcp-method') !== 'tools/call'
  )
    return undefined
  return headers.get('mcp-name') ?? undefined
}

/** h3-mcp 0.2.0 never expires a session and caps them only when told to. */
function withSessionLimit(session: McpEngineSpec['session']): McpEngineSpec['session'] {
  if (session === true) return { maxSessions: ENGINE_MAX_SESSIONS }
  if (!session || session.enabled === false || session.maxSessions !== undefined) return session
  return { ...session, maxSessions: ENGINE_MAX_SESSIONS }
}

/** Time left before the deadline to close a listen stream and send its spans. */
const LISTEN_DEADLINE_MARGIN_MS = 5000

const noopNotifier: McpNotifier = {
  toolsChanged() {},
  promptsChanged() {},
  resourcesChanged() {},
  resourceUpdated() {},
}

function createNotifier() {
  const listeners = new Set<Subscription>()
  const each = (send: (subscription: Subscription) => Promise<void>) => () => {
    for (const subscription of listeners) void send(subscription)
  }

  const notify: McpNotifier = {
    toolsChanged: each((subscription) => subscription.toolsListChanged()),
    promptsChanged: each((subscription) => subscription.promptsListChanged()),
    resourcesChanged: each((subscription) => subscription.resourcesListChanged()),
    resourceUpdated: (uri) => each((subscription) => subscription.resourceUpdated(uri))(),
  }

  return {
    notify,
    onListen(subscription: Subscription) {
      listeners.add(subscription)
      // A platform that kills the invocation at a deadline (Vercel's
      // `maxDuration`) would cut the stream mid-flight; end it first with a
      // `complete` result, so the client listens again and the span is sent.
      const deadline = vercelDeadline()
      const timer =
        deadline === undefined
          ? undefined
          : setTimeout(
              () => void subscription.close(),
              Math.max(0, deadline - Date.now() - LISTEN_DEADLINE_MARGIN_MS),
            )
      subscription.onClosed(() => {
        listeners.delete(subscription)
        clearTimeout(timer)
      })
    },
  }
}

/**
 * The default engine, built on h3-mcp. Its plugins are h3-mcp extension
 * plugins, such as `mcpTasks()` from `h3-mcp/tasks`.
 */
export const h3McpEngine: McpEngine<PluginOptions> = {
  name: 'h3-mcp',
  create(spec, plugins) {
    const {
      server,
      era,
      session,
      limits,
      origin,
      auth,
      anonymous,
      catalog,
      extensions = [],
      selectTools,
      prepare,
    } = spec
    const { notifications, ...serverInfo } = server
    const fillServerInfo = serverInfoStamp(serverInfo)
    // Results the toolkit stamped need no rewrite; h3-mcp keeps their `serverInfo`.
    const stamped = new WeakSet<H3Event>()
    const stamp: Stamp = (result, event) => {
      if (
        !fillServerInfo ||
        event.req.headers.get('mcp-protocol-version') !== MODERN_PROTOCOL_VERSION
      )
        return result
      stamped.add(event)
      return fillServerInfo(result)
    }
    const installed = extensions.length
      ? {
          extensionPlugins: [
            ...extensions.map((extension) => toPlugin(extension, stamp)),
            ...(plugins?.extensionPlugins ?? []),
          ],
        }
      : plugins
    const shared = {
      ...serverInfo,
      ...(auth !== undefined ? { auth } : {}),
      origin,
    }
    // Static resolve throws on a bad `auth` / `origin` when the handler is
    // created, rather than on the first request.
    defineMcpHandler(shared)

    const stateful = sessionsEnabled(session)
    const engine = toEngine(catalog, stamp, stateful)
    const notifier = notifications ? createNotifier() : undefined
    let lastSelection: readonly McpCatalogTool[] | undefined
    let lastTools: EngineTool[] = []
    const forEra = (tool: EngineTool, event: H3Event) => engine.perEra.get(tool)?.(event) ?? tool
    const tools = (event: H3Event) => {
      const selection = selectTools(event)
      // h3-mcp 0.2.0 resolves and scans every tool on each request. A modern
      // call names its tool in `Mcp-Name`, which h3-mcp checks against the
      // body, so it only needs that one; drop this once h3-mcp caches lists.
      const name = calledTool(event)
      const called = name === undefined ? undefined : selection.find((tool) => tool.name === name)
      if (called) return [forEra(engine.byEntry.get(called)!, event)]
      if (selection !== lastSelection) {
        lastSelection = selection
        lastTools = selection.map((tool) => engine.byEntry.get(tool)!)
      }
      return engine.perEra.size ? lastTools.map((tool) => forEra(tool, event)) : lastTools
    }

    const guardCancellation = exposesCancellation(era, session)
    const bodyLimit = engineBodyLimit(limits)
    // The guard reads the body, and `prepare` needs the caller, so origin and
    // auth must refuse a caller first, and only once: h3-mcp resolves its
    // options before it authenticates, then serves the admitted request without them.
    const admitted = { ...serverInfo, origin: false as const }
    const guard =
      guardCancellation || prepare
        ? {
            admit: createGate({ origin, auth, anonymous }),
            acknowledge: defineMcpHandler(admitted),
          }
        : undefined
    const sessions = withSessionLimit(session)
    // Read once the handler returned: a buffered answer is stamped by then, and a
    // stream's results are stamped later, so its rewrite runs and keeps them as they are.
    const rewriteFor = (event: H3Event): ResultRewrite | undefined => {
      const hints = extensionCacheHints.get(event)
      const stamp =
        !stamped.has(event) &&
        event.req.headers.get('mcp-protocol-version') === MODERN_PROTOCOL_VERSION
          ? fillServerInfo
          : undefined
      if (!hints) return stamp
      return stamp
        ? (result) => stamp({ ...result, ...hints })
        : (result) => ({ ...result, ...hints })
    }

    const handler = defineMcpHandler(
      (event) => ({
        ...(guard ? admitted : shared),
        ...(anonymous?.(event) ? { auth: false as const } : {}),
        era,
        session: sessions,
        limits,
        tools: tools(event),
        resources: engine.resources,
        resourceTemplates: engine.resourceTemplates,
        prompts: engine.prompts,
        ...(notifier
          ? { onListen: notifier.onListen, subscriptions: { max: ENGINE_MAX_SUBSCRIPTIONS } }
          : {}),
      }),
      installed,
    )

    return {
      notify: notifier?.notify ?? noopNotifier,
      async handle(event) {
        if (guard) {
          const refused = (await guard.admit(event)) ?? (await prepare?.(event))
          if (refused) return refused
          if (guardCancellation && event.req.method === 'POST') {
            const cancellation = await findCancellation(event, bodyLimit)
            if (cancellation === 'batch')
              return badRequest(
                'MCP cancellation notifications cannot be batched on an endpoint without legacy sessions.',
              )
            // Acknowledged without reaching anyone's in-flight request.
            if (cancellation) return toResponse(await guard.acknowledge(event), event)
          }
        }
        const response = rewriteResults(
          await toResponse(await handler(event), event),
          rewriteFor(event),
        )
        clearStatelessSession(event, stateful)
        return response
      },
    }
  },
}
