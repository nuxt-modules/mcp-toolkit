import { toResponse } from 'h3'
import { McpJsonRpcError, defineMcpHandler, defineResourceTemplate, mcpMethod } from 'h3-mcp'
import {
  batchedCancellationResponse,
  ENGINE_MAX_SESSIONS,
  engineBodyLimit,
  exposesCancellation,
  findCancellation,
} from '../cancellation.ts'
import { asProtocolError, protocolData } from '../errors.ts'
import { jsonSchema } from '../schema.ts'
import { createGate } from './gate.ts'
import type { H3Event } from 'h3'
import type { ExtensionPlugin, HandlerOptions, PluginOptions, Subscription } from 'h3-mcp'
import type { McpNotifier } from '../context.ts'
import type { McpEngine, McpEngineSpec } from '../engine.ts'
import type { McpCatalog, McpCatalogTool } from '../definition.ts'
import type { StandardJSONSchemaV1 } from '../spec.ts'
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

function isParams(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A toolkit extension as an h3-mcp plugin; `setup` already ran when the handler was created. */
function toPlugin({ id, settings = {}, methods, results }: McpExtension): ExtensionPlugin {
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
                    relay(() => run(isParams(request.params) ? request.params : undefined, event)),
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

function toEngineTool(
  { call: run, inputSchema, ...tool }: McpCatalogTool,
  natural: Record<string, unknown> | undefined,
  wrapsSchema: boolean,
): EngineTool {
  const call = relay(async (args: unknown, event: H3Event) => {
    const result = await run(args, event)
    if ('resultType' in result || !isLegacy(event)) return result
    const value = result.structuredContent
    const isObject = typeof value === 'object' && value !== null && !Array.isArray(value)
    if (value === undefined || (isObject && !wrapsSchema)) return result
    return { ...result, structuredContent: { result: value } }
  })
  const outputSchema = natural ? { outputSchema: advertisedOnly(natural) } : {}
  return inputSchema
    ? {
        ...tool,
        ...outputSchema,
        inputSchema,
        handler: (args: unknown, event: H3Event) => call(args, event),
      }
    : { ...tool, ...outputSchema, handler: (event: H3Event) => call(undefined, event) }
}

function toEngine(catalog: McpCatalog) {
  const byEntry = new Map<McpCatalogTool, EngineTool>()
  const perEra = new Map<EngineTool, (event: H3Event) => EngineTool>()
  for (const tool of catalog.tools) {
    const natural = tool.outputSchema && jsonSchema(tool.outputSchema, 'output')
    const wrapsSchema = natural !== undefined && natural.type !== 'object'
    const engineTool = toEngineTool(tool, natural, wrapsSchema)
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
      handler: relay((uri: URL, event: H3Event) => read(uri, event)),
    })),
    // `defineResourceTemplate` is what puts RFC 6570 matching in the bundle.
    resourceTemplates: catalog.resourceTemplates.map(({ read, list, complete, ...template }) =>
      defineResourceTemplate({
        ...template,
        ...(list ? { list: relay(list) } : {}),
        ...(complete ? { complete: relay(complete) } : {}),
        handler: relay((uri: URL, variables: Record<string, string>, event: H3Event) =>
          read(uri, variables, event),
        ),
      }),
    ),
    prompts: catalog.prompts.map(({ get: run, arguments: args, ...prompt }) => {
      const get = relay(run)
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

/** h3-mcp 0.2.0 never expires a session and caps them only when told to. */
function withSessionLimit(session: McpEngineSpec['session']): McpEngineSpec['session'] {
  if (session === true) return { maxSessions: ENGINE_MAX_SESSIONS }
  if (!session || session.enabled === false || session.maxSessions !== undefined) return session
  return { ...session, maxSessions: ENGINE_MAX_SESSIONS }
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
      subscription.onClosed(() => {
        listeners.delete(subscription)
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
  supports: { plugins: true, sessions: true, legacyOnly: true },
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
    const installed = extensions.length
      ? { extensionPlugins: [...extensions.map(toPlugin), ...(plugins?.extensionPlugins ?? [])] }
      : plugins
    const shared = {
      ...server,
      ...(auth !== undefined ? { auth } : {}),
      origin,
    }
    // Static resolve throws on a bad `auth` / `origin` when the handler is
    // created, rather than on the first request.
    const gate = defineMcpHandler(shared)
    const anonymousGate = anonymous && defineMcpHandler({ ...shared, auth: false })

    const engine = toEngine(catalog)
    const { notify, onListen } = createNotifier()
    let lastSelection: readonly McpCatalogTool[] | undefined
    let lastTools: EngineTool[] = []
    const tools = (event: H3Event) => {
      const selection = selectTools(event)
      if (selection !== lastSelection) {
        lastSelection = selection
        lastTools = selection.map((tool) => engine.byEntry.get(tool)!)
      }
      return engine.perEra.size
        ? lastTools.map((tool) => engine.perEra.get(tool)?.(event) ?? tool)
        : lastTools
    }

    const guardCancellation = exposesCancellation(era, session)
    const bodyLimit = engineBodyLimit(limits)
    // The guard reads the body, and `prepare` needs the caller, so origin and
    // auth must refuse a caller first, and only once: h3-mcp resolves its
    // options before it authenticates, then serves the admitted request without them.
    const admitted = { ...server, origin: false as const }
    const guard =
      guardCancellation || prepare
        ? {
            admit: createGate({ origin, auth, anonymous }),
            acknowledge: defineMcpHandler(admitted),
          }
        : undefined
    const sessions = withSessionLimit(session)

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
        onListen,
      }),
      installed,
    )

    return {
      notify,
      gate: async (event) =>
        toResponse(
          await (anonymousGate && anonymous?.(event) ? anonymousGate : gate)(event),
          event,
        ),
      async handle(event) {
        if (guard) {
          const refused = (await guard.admit(event)) ?? (await prepare?.(event))
          if (refused) return refused
          if (guardCancellation && event.req.method === 'POST') {
            const cancellation = await findCancellation(event, bodyLimit)
            if (cancellation === 'batch') return batchedCancellationResponse()
            // Acknowledged without reaching anyone's in-flight request.
            if (cancellation) return toResponse(await guard.acknowledge(event), event)
          }
        }
        return toResponse(await handler(event), event)
      },
    }
  },
}
