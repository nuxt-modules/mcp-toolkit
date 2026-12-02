import {
  DEFAULT_MAX_REQUEST_BODY_SIZE,
  InMemoryServerEventBus,
  ProtocolError,
  ProtocolErrorCode,
  Server,
  isInputRequiredResult,
  UriTemplate,
  createMcpHandler as createSdkHandler,
  isLegacyRequest,
} from '@modelcontextprotocol/server'
import { engineBatchLimit, peekBody } from '../cancellation.ts'
import { sdkSupport } from './sdk-support.ts'
import { isExtensionResult } from '../extension.ts'
import { createSdkSessions } from './sdk-sessions.ts'
import { McpError, asProtocolError, configError, protocolData } from '../errors.ts'
import { serveWithEngine } from '../handler.ts'
import { describeIssues, validate } from '../schema.ts'
import { onClose } from '../stream.ts'
import { createGate } from './gate.ts'
import type { H3Event } from 'h3'
import type { ServerContext, StandardSchemaV1 } from '@modelcontextprotocol/server'
import type { StandardTypedV1 } from '../spec.ts'
import type { McpLogLevel, McpRequestContext } from '../context.ts'
import type { McpEngine } from '../engine.ts'
import type { McpHandler, McpHandlerOptions } from '../handler.ts'
import type { McpOAuth, McpOAuthOptions } from '../oauth.ts'
import type { McpCatalogPrompt, McpCatalogResourceTemplate } from '../definition.ts'

type JsonObject = Record<string, unknown>

// The SDK's own per-handler default.
const MAX_SUBSCRIPTIONS = 1024

function unsupportedVersion(): Response {
  return new Response(JSON.stringify({ error: 'Unsupported MCP protocol version' }), {
    status: 400,
    headers: { 'content-type': 'application/json' },
  })
}

function tooManyCalls(): Response {
  return new Response(JSON.stringify({ error: 'Too many calls in batch' }), {
    status: 413,
    headers: { 'content-type': 'application/json' },
  })
}
type Standard = StandardTypedV1 & {
  '~standard': {
    jsonSchema?: {
      input: (options: { target: string }) => JsonObject
      output: (options: { target: string }) => JsonObject
    }
  }
}
/** Extension methods validate their own params. */
const anyParams: StandardSchemaV1<Record<string, unknown> | undefined> = {
  '~standard': {
    version: 1,
    vendor: 'nitro-mcp-toolkit',
    validate: (value) =>
      typeof value === 'object' && value !== null && !Array.isArray(value)
        ? { value: { ...value } }
        : { value: undefined },
  },
}
const TARGET = 'draft-2020-12'
const MODERN = '2026-07-28'
const INVALID_PARAMS = -32602

function jsonSchema(schema: StandardTypedV1, side: 'input' | 'output'): JsonObject {
  const converter = (schema as Standard)['~standard'].jsonSchema
  if (!converter)
    throw configError(
      'mcp.INVALID_SCHEMA',
      'The SDK engine needs a Standard JSON Schema (Zod 4, ArkType, Valibot).',
    )
  return converter[side]({ target: TARGET })
}

function promptArguments(args: McpCatalogPrompt['arguments']) {
  if (!args) return undefined
  if (Array.isArray(args)) return args.map(({ complete: _complete, ...argument }) => argument)
  const schema = jsonSchema(args, 'input')
  const properties = (schema.properties ?? {}) as Record<string, { description?: string }>
  const required = new Set(Array.isArray(schema.required) ? schema.required : [])
  return Object.entries(properties).map(([name, property]) => ({
    name,
    ...(typeof property.description === 'string' ? { description: property.description } : {}),
    ...(required.has(name) ? { required: true } : {}),
  }))
}

/** The HTTP status a refused modern request should carry, such as `403` for a missing scope. */
const refusals = new WeakMap<H3Event, number>()

/** A toolkit error as the SDK relays it, with the status h3-mcp would answer on the modern revision. */
function refuse(event: H3Event, era: 'modern' | 'legacy', error: McpError): ProtocolError {
  if (era === 'modern') refusals.set(event, error.status)
  return new ProtocolError(error.code, error.message, protocolData(error))
}

/**
 * Toolkit errors carry a JSON-RPC code and status; the SDK only relays its own
 * class. Anything else is a bug in application code, whose message stays on
 * the server, as h3-mcp does.
 */
async function guard<T>(
  event: H3Event,
  era: 'modern' | 'legacy',
  run: () => T | Promise<T>,
): Promise<T> {
  try {
    return await run()
  } catch (error) {
    const protocol = asProtocolError(error)
    if (protocol) throw refuse(event, era, protocol)
    if (error instanceof ProtocolError) throw error
    throw refuse(event, era, new McpError({ message: 'Internal error' }))
  }
}

function toolInputSchema(schema: StandardTypedV1): JsonObject & { type: 'object' } {
  const json = jsonSchema(schema, 'input')
  if (json.type !== 'object')
    throw configError('mcp.INVALID_SCHEMA', 'A tool input schema must describe an object.')
  return { ...json, type: 'object' }
}

/** What `attachNotify` completes; `requestState` is what `defineRequestState` opens. */
type EngineContext = Omit<McpRequestContext, 'notifier'> & { requestState?: string }

function requestContext(
  server: Server,
  ctx: ServerContext,
  era: 'modern' | 'legacy',
): EngineContext {
  const { mcpReq } = ctx
  const envelope = (mcpReq.envelope ?? {}) as JsonObject
  const meta = mcpReq._meta as JsonObject | undefined
  const progressToken = meta?.progressToken
  const notify = (method: string, params?: JsonObject) => {
    void mcpReq.notify({ method, params })
  }

  return {
    requestId: mcpReq.id,
    ...(ctx.sessionId ? { sessionId: ctx.sessionId } : {}),
    signal: mcpReq.signal,
    protocolVersion:
      (envelope['io.modelcontextprotocol/protocolVersion'] as string | undefined) ??
      (era === 'legacy' ? undefined : MODERN),
    meta,
    era,
    clientCapabilities: server.getClientCapabilities(),
    clientInfo: server.getClientVersion(),
    inputResponses: mcpReq.inputResponses,
    requestState: mcpReq.requestState<string>(),
    trace: meta && {
      traceparent: meta.traceparent as string | undefined,
      tracestate: meta.tracestate as string | undefined,
      baggage: meta.baggage as string | undefined,
    },
    notify,
    progress: (progress, total, message) => {
      if (progressToken === undefined) return
      notify('notifications/progress', { progressToken, progress, total, message })
    },
    log: (level: McpLogLevel, data: unknown, logger?: string) => {
      void mcpReq.log(level, data, logger)
    },
  }
}

/**
 * An engine on the official MCP TypeScript SDK (`@modelcontextprotocol/server`).
 *
 * @experimental Serves the 2026-07-28 revision, 2025 traffic and legacy
 * sessions. It refuses extension plugins, which are h3-mcp's contract.
 *
 * @example
 * ```ts
 * import { createMcpHandler } from 'nitro-mcp-toolkit/engines/sdk'
 *
 * export default createMcpHandler({ tools })
 * ```
 */
export const sdkEngine: McpEngine<never> = {
  name: 'sdk',
  supports: sdkSupport,
  create(spec) {
    const {
      server: info,
      era = 'dual',
      session,
      limits,
      catalog,
      extensions = [],
      selectTools,
    } = spec
    const claims = new Map(
      extensions.flatMap((extension) => Object.entries(extension.results ?? {})),
    )
    const gate = createGate(spec)

    const advertised = {
      tools: catalog.tools.map((tool) => ({
        name: tool.name,
        ...(tool.title ? { title: tool.title } : {}),
        ...(tool.description ? { description: tool.description } : {}),
        ...(tool.icons?.length ? { icons: tool.icons } : {}),
        inputSchema: tool.inputSchema
          ? toolInputSchema(tool.inputSchema)
          : { type: 'object' as const },
        ...(tool.outputSchema ? { outputSchema: jsonSchema(tool.outputSchema, 'output') } : {}),
        ...(tool.annotations ? { annotations: tool.annotations } : {}),
        ...(tool._meta ? { _meta: tool._meta } : {}),
      })),
      resources: catalog.resources.map(({ read: _read, cache: _cache, ...resource }) => resource),
      resourceTemplates: catalog.resourceTemplates.map(
        ({ read: _read, list: _list, complete: _complete, cache: _cache, ...template }) => template,
      ),
      prompts: catalog.prompts.map(({ get: _get, arguments: args, ...prompt }) => ({
        ...prompt,
        ...(args ? { arguments: promptArguments(args) } : {}),
      })),
    }
    const listedTools = new Map(
      catalog.tools.map((tool, index) => [tool, advertised.tools[index]!]),
    )
    const templates = catalog.resourceTemplates.map((template) => ({
      template,
      matcher: new UriTemplate(template.uriTemplate),
    }))
    const staticResources = new Map(catalog.resources.map((resource) => [resource.uri, resource]))
    const prompts = new Map(catalog.prompts.map((prompt) => [prompt.name, prompt]))

    const completes =
      templates.some(({ template }) => template.complete) ||
      catalog.prompts.some((prompt) => Array.isArray(prompt.arguments))

    /** `eventOf` finds the H3 event serving a request: a session's server outlives any one of them. */
    function build(eventOf: (ctx: ServerContext) => H3Event, era: 'modern' | 'legacy'): Server {
      const server = new Server(
        {
          name: info.name,
          version: info.version,
          ...(info.title ? { title: info.title } : {}),
          ...(info.description ? { description: info.description } : {}),
          ...(info.icons?.length ? { icons: info.icons } : {}),
          ...(info.websiteUrl ? { websiteUrl: info.websiteUrl } : {}),
        },
        {
          capabilities: {
            ...(catalog.tools.length ? { tools: { listChanged: true } } : {}),
            ...(catalog.resources.length || templates.length
              ? { resources: { listChanged: true, subscribe: true } }
              : {}),
            ...(catalog.prompts.length ? { prompts: { listChanged: true } } : {}),
            ...(completes ? { completions: {} } : {}),
            ...(info.logging ? { logging: {} } : {}),
            // Advertised where the methods are served: 2026-07-28 only, as on h3-mcp.
            ...(extensions.length && era === 'modern'
              ? {
                  extensions: Object.fromEntries(
                    extensions.map(({ id, settings = {} }) => [id, settings]),
                  ),
                }
              : {}),
          },
          ...(info.instructions ? { instructions: info.instructions } : {}),
        },
      )
      const invoke = <T>(ctx: ServerContext, run: (event: H3Event) => T | Promise<T>) => {
        const event = eventOf(ctx)
        return guard(event, era, () => {
          Object.assign(event.context, { mcp: requestContext(server, ctx, era) })
          return run(event)
        })
      }

      if (catalog.tools.length) {
        server.setRequestHandler('tools/list', (_request, ctx) => ({
          tools: selectTools(eventOf(ctx)).map((tool) => listedTools.get(tool)!),
        }))
        server.setRequestHandler('tools/call', async (request, ctx) => {
          const { name, arguments: args = {} } = request.params
          const event = eventOf(ctx)
          const tool = selectTools(event).find((entry) => entry.name === name)
          if (!tool)
            throw refuse(
              event,
              era,
              new McpError({ code: INVALID_PARAMS, message: 'Tool not found' }),
            )
          let input: unknown = args
          if (tool.inputSchema) {
            const checked = await validate(tool.inputSchema, args)
            if (checked.issues)
              return {
                content: [
                  { type: 'text', text: `Invalid input: ${describeIssues(checked.issues)}` },
                ],
                isError: true,
              }
            input = checked.value
          }
          const result = await invoke(ctx, (event) => tool.call(input, event))
          // The SDK's own guard checks the shape on the wire, rather than a cast.
          if (isInputRequiredResult(result)) return result
          if (isExtensionResult(result)) {
            const check = claims.get(result.resultType)
            if (!check)
              throw new ProtocolError(
                ProtocolErrorCode.InternalError,
                `No installed extension serves resultType '${result.resultType}'`,
              )
            await guard(event, era, () => check(result))
            return { content: [], ...result }
          }
          if ('resultType' in result)
            throw new ProtocolError(
              ProtocolErrorCode.InternalError,
              'Invalid input_required result',
            )
          return { ...result }
        })
      }

      if (catalog.resources.length || templates.length) {
        server.setRequestHandler('resources/list', async (_request, ctx) => {
          const listed = [...advertised.resources]
          for (const { template } of templates) {
            const { list } = template
            if (list) listed.push(...((await invoke(ctx, (event) => list(event))) ?? []))
          }
          return { resources: listed }
        })
        server.setRequestHandler('resources/templates/list', () => ({
          resourceTemplates: advertised.resourceTemplates,
        }))
        server.setRequestHandler('resources/read', async (request, ctx) => {
          const { uri } = request.params
          const event = eventOf(ctx)
          const resource = staticResources.get(uri)
          if (resource)
            return { ...(await invoke(ctx, (event) => resource.read(new URL(uri), event))) }
          for (const { template, matcher } of templates) {
            const variables = matcher.match(uri)
            if (!variables) continue
            const flat = Object.fromEntries(
              Object.entries(variables).map(([key, value]) => [key, String(value)]),
            )
            return { ...(await invoke(ctx, (event) => template.read(new URL(uri), flat, event))) }
          }
          // The SDK sends -32602 on every revision; h3-mcp keeps -32002 for 2025-era clients.
          throw refuse(
            event,
            era,
            new McpError({ code: INVALID_PARAMS, message: 'Resource not found', data: { uri } }),
          )
        })
      }

      if (catalog.prompts.length) {
        server.setRequestHandler('prompts/list', () => ({ prompts: advertised.prompts }))
        server.setRequestHandler('prompts/get', async (request, ctx) => {
          const prompt = prompts.get(request.params.name)
          if (!prompt)
            throw refuse(
              eventOf(ctx),
              era,
              new McpError({ code: INVALID_PARAMS, message: 'Prompt not found' }),
            )
          let args: unknown = request.params.arguments ?? {}
          if (prompt.arguments && !Array.isArray(prompt.arguments)) {
            const checked = await validate(prompt.arguments, args)
            if (checked.issues)
              throw new ProtocolError(
                ProtocolErrorCode.InvalidParams,
                `Invalid prompt arguments: ${describeIssues(checked.issues)}`,
              )
            args = checked.value
          }
          return { ...(await invoke(ctx, (event) => prompt.get(args, event))) }
        })
      }

      // Extensions are a 2026-07-28 construct, as on h3-mcp.
      if (era === 'modern')
        for (const extension of extensions)
          for (const [method, run] of Object.entries(extension.methods ?? {}))
            server.setRequestHandler(method, { params: anyParams }, (params, ctx) => {
              // The SDK lifts the multi-round-trip fields off every request's params; an extension reads them there.
              const { inputResponses } = ctx.mcpReq
              const requestState = ctx.mcpReq.requestState<string>()
              const lifted = {
                ...params,
                ...(inputResponses ? { inputResponses } : {}),
                ...(requestState !== undefined ? { requestState } : {}),
              }
              return invoke(ctx, (event) => run(lifted, event))
            })

      if (completes)
        server.setRequestHandler('completion/complete', async (request, ctx) => {
          const { ref, argument, context } = request.params
          const completeContext = {
            argument,
            ...(context?.arguments ? { arguments: context.arguments } : {}),
          }
          let complete: McpCatalogResourceTemplate['complete']
          if (ref.type === 'ref/resource') {
            complete = templates.find(({ template }) => template.uriTemplate === ref.uri)?.template
              .complete
          } else {
            const args = prompts.get(ref.name)?.arguments
            complete = Array.isArray(args)
              ? args.find((entry) => entry.name === argument.name)?.complete
              : undefined
          }
          if (!complete) return { completion: { values: [] } }
          const run = complete
          return { completion: { ...(await invoke(ctx, (event) => run(completeContext, event))) } }
        })

      return server
    }

    // One bus for every request, so `subscriptions/listen` streams opened by
    // one request receive what any other publishes.
    const bus = new InMemoryServerEventBus()
    const bodyLimit =
      limits && typeof limits.maxBodySize === 'number' ? limits.maxBodySize : undefined
    const options = {
      legacy: era === 'modern' ? ('reject' as const) : ('stateless' as const),
      bus,
      ...(bodyLimit !== undefined ? { maxRequestBodySize: bodyLimit } : {}),
    }
    // The SDK takes no batch limit, so the toolkit applies h3-mcp's.
    const batchLimit = engineBatchLimit(limits)
    const sessions =
      session === true || (typeof session === 'object' && session.enabled !== false)
        ? createSdkSessions(session, (eventOf) => build(eventOf, 'legacy'))
        : undefined
    // The SDK counts subscriptions per handler, and each request gets its own;
    // this counts them for the endpoint and tells the SDK to refuse when full.
    let listening = 0

    return {
      notify: {
        toolsChanged: () => bus.publish({ kind: 'tools_list_changed' }),
        promptsChanged: () => bus.publish({ kind: 'prompts_list_changed' }),
        resourcesChanged: () => bus.publish({ kind: 'resources_list_changed' }),
        resourceUpdated: (uri) => bus.publish({ kind: 'resource_updated', uri }),
      },
      async gate(event) {
        return (await gate(event)) ?? new Response(null, { status: 202 })
      },
      async handle(event) {
        const refused = await gate(event)
        if (refused) return refused
        const maxBodySize = bodyLimit ?? DEFAULT_MAX_REQUEST_BODY_SIZE
        const body = event.req.method === 'POST' ? await peekBody(event, maxBodySize) : undefined
        if (batchLimit !== undefined && Array.isArray(body) && body.length > batchLimit)
          return tooManyCalls()
        if (sessions || era === 'legacy') {
          const legacy = await isLegacyRequest(event.req.clone(), body, {
            maxRequestBodySize: maxBodySize,
          })
          if (legacy && sessions) return sessions.serve(event, body)
          if (!legacy && era === 'legacy') return unsupportedVersion()
        }
        // The SDK rejects a modern request whose `Mcp-Method` header disagrees with its body.
        const listen = event.req.headers.get('mcp-method') === 'subscriptions/listen'
        const admitted = listen && listening < MAX_SUBSCRIPTIONS
        if (admitted) listening++
        const release = () => {
          if (admitted) listening--
        }
        // Created per request so the factory reaches this event: the legacy
        // leg hands the factory a rebuilt `Request`, not the one passed in.
        let response: Response
        try {
          response = await createSdkHandler(
            ({ era }) => build(() => event, era),
            listen && !admitted ? { ...options, maxSubscriptions: 0 } : options,
          ).fetch(event.req)
        } catch (error) {
          release()
          throw error
        }
        // h3-mcp answers a modern JSON error with the status it carries; the
        // SDK answers every JSON-RPC error with 200. Streams keep theirs.
        if (response.body && response.headers.get('content-type')?.startsWith('text/event-stream'))
          return admitted
            ? new Response(onClose(response.body, release), {
                status: response.status,
                headers: response.headers,
              })
            : response
        release()
        const status = refusals.get(event)
        if (!status) return response
        return new Response(response.body, { status, headers: response.headers })
      },
    }
  },
}

/**
 * `createMcpHandler` served by the SDK engine. Unlike passing `{ engine:
 * sdkEngine }` to the root `createMcpHandler`, this leaves h3-mcp out of the
 * bundle.
 *
 * @experimental See `sdkEngine`.
 *
 * @example
 * ```ts
 * import { createMcpHandler } from 'nitro-mcp-toolkit/engines/sdk'
 *
 * export default createMcpHandler({ tools })
 * ```
 */
export function createMcpHandler(
  options: McpHandlerOptions & { oauth: McpOAuthOptions | McpOAuth },
): McpHandler & { oauth: McpOAuth }
export function createMcpHandler(options?: McpHandlerOptions): McpHandler
export function createMcpHandler(options: McpHandlerOptions = {}): McpHandler {
  return serveWithEngine(sdkEngine, options)
}
