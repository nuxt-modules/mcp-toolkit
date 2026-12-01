import {
  InMemoryServerEventBus,
  ProtocolError,
  ProtocolErrorCode,
  Server,
  isInputRequiredResult,
  UriTemplate,
  createMcpHandler as createSdkHandler,
} from '@modelcontextprotocol/server'
import { asProtocolError, protocolData } from '../errors.ts'
import { serveWithEngine } from '../handler.ts'
import { createGate } from './gate.ts'
import type { H3Event } from 'h3'
import type { ServerContext } from '@modelcontextprotocol/server'
import type { StandardTypedV1 } from 'h3-mcp'
import type { McpLogLevel, McpRequestContext } from '../context.ts'
import type { McpEngine } from '../engine.ts'
import type { McpHandler, McpHandlerOptions } from '../handler.ts'
import type { McpCatalogPrompt, McpCatalogResourceTemplate } from '../definition.ts'

type JsonObject = Record<string, unknown>
type Standard = StandardTypedV1 & {
  '~standard': {
    validate?: (value: unknown) => Promise<StandardResult> | StandardResult
    jsonSchema?: {
      input: (options: { target: string }) => JsonObject
      output: (options: { target: string }) => JsonObject
    }
  }
}
type StandardResult = {
  value?: unknown
  issues?: readonly { message: string; path?: readonly (PropertyKey | { key: PropertyKey })[] }[]
}

const TARGET = 'draft-2020-12'
const MODERN = '2026-07-28'

function jsonSchema(schema: StandardTypedV1, side: 'input' | 'output'): JsonObject {
  const converter = (schema as Standard)['~standard'].jsonSchema
  if (!converter)
    throw new TypeError('The SDK engine needs a Standard JSON Schema (Zod 4, ArkType, Valibot).')
  return converter[side]({ target: TARGET })
}

async function validate(schema: StandardTypedV1, value: unknown): Promise<StandardResult> {
  const run = (schema as Standard)['~standard'].validate
  return run ? await run(value) : { value }
}

function describeIssues(issues: NonNullable<StandardResult['issues']>): string {
  return issues
    .map((issue) => {
      const path = issue.path
        ?.map((segment) => String(typeof segment === 'object' ? segment.key : segment))
        .join('.')
      return path ? `${path}: ${issue.message}` : issue.message
    })
    .join(', ')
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
    if (protocol) {
      if (era === 'modern') refusals.set(event, protocol.status)
      throw new ProtocolError(protocol.code, protocol.message, protocolData(protocol))
    }
    if (error instanceof ProtocolError) throw error
    throw new ProtocolError(ProtocolErrorCode.InternalError, 'Internal error')
  }
}

function toolInputSchema(schema: StandardTypedV1): JsonObject & { type: 'object' } {
  const json = jsonSchema(schema, 'input')
  if (json.type !== 'object') throw new TypeError('A tool input schema must describe an object.')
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
 * @experimental Serves the 2026-07-28 revision and stateless 2025 traffic.
 * It refuses legacy sessions, `era: 'legacy'` and extension plugins: the SDK
 * has not released its extension API yet.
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
  create(spec, plugins) {
    const { server: info, era = 'dual', session, limits, catalog, selectTools } = spec
    if (plugins !== undefined)
      throw new TypeError('The SDK engine does not support extension plugins yet.')
    if (session === true || (typeof session === 'object' && session.enabled !== false))
      throw new TypeError('The SDK engine does not support legacy sessions.')
    if (era === 'legacy') throw new TypeError("The SDK engine cannot serve `era: 'legacy'` alone.")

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

    function build(event: H3Event, era: 'modern' | 'legacy'): Server {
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
          },
          ...(info.instructions ? { instructions: info.instructions } : {}),
        },
      )
      const invoke = <T>(ctx: ServerContext, run: (event: H3Event) => T | Promise<T>) =>
        guard(event, era, () => {
          Object.assign(event.context, { mcp: requestContext(server, ctx, era) })
          return run(event)
        })

      if (catalog.tools.length) {
        server.setRequestHandler('tools/list', () => ({
          tools: selectTools(event).map((tool) => listedTools.get(tool)!),
        }))
        server.setRequestHandler('tools/call', async (request, ctx) => {
          const { name, arguments: args = {} } = request.params
          const tool = selectTools(event).find((entry) => entry.name === name)
          if (!tool)
            throw new ProtocolError(ProtocolErrorCode.InvalidParams, `Tool not found: ${name}`)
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
          if ('resultType' in result)
            throw new ProtocolError(
              ProtocolErrorCode.InternalError,
              'Invalid input_required result',
            )
          if (tool.outputSchema && !result.isError) {
            if (result.structuredContent === undefined)
              throw new ProtocolError(
                ProtocolErrorCode.InternalError,
                'Tool result is missing structuredContent',
              )
            if ((await validate(tool.outputSchema, result.structuredContent)).issues)
              throw new ProtocolError(
                ProtocolErrorCode.InternalError,
                'Tool result does not match its outputSchema',
              )
          }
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
          throw new ProtocolError(ProtocolErrorCode.InvalidParams, `Resource not found: ${uri}`)
        })
      }

      if (catalog.prompts.length) {
        server.setRequestHandler('prompts/list', () => ({ prompts: advertised.prompts }))
        server.setRequestHandler('prompts/get', async (request, ctx) => {
          const prompt = prompts.get(request.params.name)
          if (!prompt)
            throw new ProtocolError(
              ProtocolErrorCode.InvalidParams,
              `Prompt not found: ${request.params.name}`,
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
    const options = {
      legacy: era === 'modern' ? ('reject' as const) : ('stateless' as const),
      bus,
      ...(limits && typeof limits.maxBodySize === 'number'
        ? { maxRequestBodySize: limits.maxBodySize }
        : {}),
    }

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
        // Created per request so the factory reaches this event: the legacy
        // leg hands the factory a rebuilt `Request`, not the one passed in.
        const response = await createSdkHandler(({ era }) => build(event, era), options).fetch(
          event.req,
        )
        // h3-mcp answers a modern JSON error with the status it carries; the
        // SDK answers every JSON-RPC error with 200. Streams keep theirs.
        const status = refusals.get(event)
        if (!status || response.headers.get('content-type')?.startsWith('text/event-stream'))
          return response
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
export function createMcpHandler(options: McpHandlerOptions = {}): McpHandler {
  return serveWithEngine(sdkEngine, options)
}
