import { toResponse } from 'h3'
import { defineMcpHandler, defineResourceTemplate } from 'h3-mcp'
import {
  batchedCancellationResponse,
  engineBodyLimit,
  exposesCancellation,
  findCancellation,
} from '../cancellation.ts'
import type { H3Event } from 'h3'
import type { HandlerOptions, PluginOptions, Subscription } from 'h3-mcp'
import type { McpNotifier } from '../context.ts'
import type { McpEngine } from '../engine.ts'
import type { McpCatalog, McpCatalogTool } from '../definition.ts'

type EngineTool = NonNullable<HandlerOptions['tools']>[number]

function toEngineTool({ call, inputSchema, ...tool }: McpCatalogTool): EngineTool {
  return inputSchema
    ? { ...tool, inputSchema, handler: (args: unknown, event: H3Event) => call(args, event) }
    : { ...tool, handler: (event: H3Event) => call(undefined, event) }
}

function toEngine(catalog: McpCatalog) {
  return {
    // Keyed by the catalog's own objects, which `selectTools` returns.
    byEntry: new Map(catalog.tools.map((tool) => [tool, toEngineTool(tool)])),
    resources: catalog.resources.map(({ read, ...resource }) => ({
      ...resource,
      handler: (uri: URL, event: H3Event) => read(uri, event),
    })),
    // `defineResourceTemplate` is what puts RFC 6570 matching in the bundle.
    resourceTemplates: catalog.resourceTemplates.map(({ read, ...template }) =>
      defineResourceTemplate({
        ...template,
        handler: (uri: URL, variables: Record<string, string>, event: H3Event) =>
          read(uri, variables, event),
      }),
    ),
    prompts: catalog.prompts.map(({ get, arguments: args, ...prompt }) =>
      args
        ? {
            ...prompt,
            arguments: args,
            handler: (input: unknown, event: H3Event) => get(input, event),
          }
        : { ...prompt, handler: (event: H3Event) => get(undefined, event) },
    ),
  }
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
  create(spec, plugins) {
    const { server, era, session, limits, origin, auth, catalog, selectTools } = spec
    const shared = {
      ...server,
      ...(auth !== undefined ? { auth } : {}),
      origin,
    }
    // Static resolve throws on a bad `auth` / `origin` when the handler is
    // created, rather than on the first request.
    const gate = defineMcpHandler(shared)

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
      return lastTools
    }

    const handler = defineMcpHandler(
      (event) => ({
        ...shared,
        era,
        session,
        limits,
        tools: tools(event),
        resources: engine.resources,
        resourceTemplates: engine.resourceTemplates,
        prompts: engine.prompts,
        onListen,
      }),
      plugins,
    )

    const guardCancellation = exposesCancellation(era, session)
    const bodyLimit = engineBodyLimit(limits)

    return {
      notify,
      gate: async (event) => toResponse(await gate(event), event),
      async handle(event) {
        if (guardCancellation && event.req.method === 'POST') {
          // The gate authenticates the caller and acknowledges the notification
          // without holding anyone's in-flight request.
          const cancellation = await findCancellation(event, bodyLimit)
          if (cancellation === 'batch') return batchedCancellationResponse()
          if (cancellation) return toResponse(await gate(event), event)
        }
        return toResponse(await handler(event), event)
      },
    }
  },
}
