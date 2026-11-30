import { H3Event, HTTPError, toResponse } from 'h3'
import type { H3Event as McpRequestEvent, H3EventContext } from 'h3/generic'
import { defineMcpHandler } from 'h3-mcp'
import { assertMcpOAuth } from './auth.ts'
import { insufficientScope } from './scopes.ts'
import { challengeScopes, oauthChallenge } from './oauth.ts'
import { parseMcpToolsHeader, unknownToolNames, unknownToolsResponse } from './tools-header.ts'
import {
  batchedCancellationResponse,
  engineBodyLimit,
  exposesCancellation,
  findCancellation,
} from './cancellation.ts'
import { resolveDefinitions, summarize } from './validate.ts'
import { buildDefinition } from './definition.ts'
import type { HandlerOptions as EngineOptions, PluginOptions, Subscription } from 'h3-mcp'
import type { McpAuthOptions } from './auth.ts'
import type { McpOAuth, McpOAuthClaims } from './oauth.ts'
import type { McpNotifier } from './context.ts'
import type { McpToolCallListener } from './tool.ts'
import type {
  McpDefinitionBuckets,
  McpDefinitionSummary,
  McpPrompt,
  McpResource,
  McpTool,
} from './definition.ts'

/** Which protocol eras an endpoint serves: `dual` answers both 2026-07-28 and the 2025 revisions. */
export type McpEra = 'dual' | 'modern' | 'legacy'

/** Which browser origins may reach an endpoint. */
export interface McpOriginOptions {
  /** Origins accepted beside the default. */
  allow?: string[]
  /** Accept requests without an `Origin` header. */
  allowMissing?: boolean
  /** Replaces the default loopback check. */
  validate?: (origin: string, event: McpRequestEvent) => boolean | Promise<boolean>
}

/** Legacy protocol sessions. */
export interface McpSessionOptions {
  enabled?: boolean
  generateId?: (event: McpRequestEvent) => string | Promise<string>
  maxSessions?: number
}

/** Request body, batch, and content-type limits. `false` lifts one. */
export interface McpLimitsOptions {
  maxBodySize?: number | false
  contentType?: false | string | string[]
  maxBatchSize?: number | false
}

/**
 * Engine setup that is not data, such as extension plugins.
 *
 * @experimental Follows the protocol engine's plugin contract and may change in any release.
 */
export type McpHandlerSetup = PluginOptions

export interface McpHandlerOptions extends Pick<
  EngineOptions,
  'title' | 'description' | 'icons' | 'websiteUrl' | 'instructions' | 'logging'
> {
  /** @default 'dual' */
  era?: McpEra
  /** Legacy protocol sessions. */
  session?: boolean | McpSessionOptions
  /** Request body, batch, and header limits. */
  limits?: false | McpLimitsOptions
  /** Bearer token or API key authentication. */
  auth?: false | McpAuthOptions
  /** Prepared OAuth resource server, also used to serve discovery metadata. */
  oauth?: McpOAuth
  /** Runs after authentication for each request. A denied user receives HTTP 403. */
  authorize?: (
    identity: McpOAuthClaims & { sub: string },
    event: McpRequestEvent,
  ) => boolean | Promise<boolean>

  /** Advertised to clients during initialization. */
  name?: string
  version?: string
  tools?: readonly McpTool[]
  /** Static resources and URI templates alike. */
  resources?: readonly McpResource[]
  prompts?: readonly McpPrompt[]
  /**
   * Which browser origins may reach the endpoint, beyond the pages the app
   * serves to itself over loopback, which are accepted by default. Requests
   * carrying no `Origin` are unaffected, and a `validate` of your own replaces
   * the default. `false` drops the check.
   *
   * @example
   * ```ts
   * createMcpHandler({ origin: { allow: ['https://app.example.com'] } })
   * ```
   */
  origin?: false | McpOriginOptions
  /**
   * Called once per tool call that settles into a result, with its duration.
   * An error it throws reaches the client.
   *
   * @example
   * ```ts
   * createMcpHandler({
   *   tools,
   *   onToolCall: ({ name, result, durationMs }) => {
   *     metric('mcp.tool.duration_ms', durationMs, { toolName: name, outcome: result.isError ? 'error' : 'success' })
   *   },
   * })
   * ```
   */
  onToolCall?: McpToolCallListener
}

/**
 * RFC 6750 challenges the MCP authorization spec asks for: `scope` on the
 * `401` so clients request it first, and `insufficient_scope` on a `403` from
 * a scoped definition so they can step up. A legacy request reports a scope
 * failure inside a `200` stream, which carries no challenge.
 */
function withOAuthChallenge(response: Response, event: H3Event, oauth: McpOAuth): Response {
  const { resourceMetadataUrl, scope: challengeScope } = oauth[oauthChallenge]
  const metadata = `resource_metadata="${resourceMetadataUrl}"`
  let challenge: string | undefined

  if (response.status === 401 && challengeScope) {
    const current = response.headers.get('www-authenticate')
    if (current?.includes('Bearer ') && !current.includes('scope=')) {
      challenge = current.replace(
        /(Bearer realm="mcp"(?:, resource_metadata="[^"]*")?)/,
        `$1, scope="${challengeScope}"`,
      )
    }
  } else if (response.status === 403) {
    const scope = challengeScopes(insufficientScope.get(event))
    if (scope) challenge = `Bearer error="insufficient_scope", scope="${scope}", ${metadata}`
  }

  if (!challenge) return response
  const headers = new Headers(response.headers)
  headers.set('www-authenticate', challenge)
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

class AccessDenied extends HTTPError {
  constructor() {
    super({ status: 403, statusText: 'Forbidden' })
  }
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

// The loopback test is not optional: `event.url` reads the `Host` header, which
// DNS rebinding sets to the attacker's own name — matching its `Origin`.
function sameLoopbackOrigin(origin: string, event: H3Event): boolean {
  return origin === event.url.origin && LOOPBACK_HOSTS.has(event.url.hostname)
}

function resolveOrigin(origin: McpHandlerOptions['origin']): EngineOptions['origin'] {
  if (origin === false) return false

  return { ...origin, validate: origin?.validate ?? sameLoopbackOrigin }
}

function createNotifier(): {
  notify: McpNotifier
  onListen: NonNullable<EngineOptions['onListen']>
} {
  const listeners = new Set<Subscription>()

  const notify: McpNotifier = {
    toolsChanged: () => {
      for (const subscription of listeners) void subscription.toolsListChanged()
    },
    promptsChanged: () => {
      for (const subscription of listeners) void subscription.promptsListChanged()
    },
    resourcesChanged: () => {
      for (const subscription of listeners) void subscription.resourcesListChanged()
    },
    resourceUpdated: (uri) => {
      for (const subscription of listeners) void subscription.resourceUpdated(uri)
    },
  }

  return {
    notify,
    onListen(subscription) {
      listeners.add(subscription)
      subscription.onClosed(() => {
        listeners.delete(subscription)
      })
    },
  }
}

/**
 * An MCP endpoint. It is directly usable as a Nitro route handler, and also
 * exposes the web-standard `fetch` face for any other runtime.
 */
export interface McpHandler {
  (event: McpRequestEvent): Promise<Response>
  /**
   * Serve one request outside of Nitro: Deno, Bun, a test, or any runtime that
   * speaks `fetch`.
   */
  fetch: (request: Request, context?: H3EventContext) => Promise<Response>
  /** Prepared OAuth resource server, when authentication uses OAuth. */
  oauth?: McpOAuth
  /**
   * Everything this endpoint serves, as plain JSON — the full catalog, not the
   * per-request `X-MCP-Tools` subset.
   *
   * @example
   * ```ts
   * // server/routes/mcp-catalog.ts
   * import { mcp } from 'nitro-mcp-toolkit/servers'
   *
   * export default defineHandler(() =>
   *   mcp.definitions.filter((definition) => definition.tags?.includes('public')),
   * )
   * ```
   */
  definitions: readonly McpDefinitionSummary[]
  /** Push list-changed and resource-updated events to subscribed clients. */
  notify: McpNotifier
}

/**
 * Create an MCP endpoint from a set of definitions.
 *
 * @example
 * ```ts
 * // server/routes/mcp.ts
 * export default createMcpHandler({ name: 'my-app', tools: [greet] })
 * ```
 */
export function createMcpHandler(
  options: McpHandlerOptions = {},
  setup?: McpHandlerSetup,
): McpHandler {
  const {
    name = 'nitro-mcp-server',
    version = '0.0.0',
    tools = [],
    resources = [],
    prompts = [],
    origin,
    auth: configuredAuth,
    oauth,
    authorize,
    onToolCall,
    ...wiring
  } = options

  if (oauth !== undefined) assertMcpOAuth(oauth)
  if (oauth !== undefined && configuredAuth !== undefined)
    throw new TypeError('MCP auth and oauth cannot both be configured.')
  if (authorize && !oauth) throw new TypeError('MCP authorize requires OAuth.')
  const authentication = oauth?.auth ?? configuredAuth
  const auth =
    authorize && authentication
      ? {
          ...authentication,
          async validate(
            credentials: Parameters<NonNullable<typeof authentication.validate>>[0],
            event: McpRequestEvent,
          ) {
            if (!authentication.validate || !(await authentication.validate(credentials, event)))
              return false
            const identity = event.context.oauth
            if (!identity || typeof identity.sub !== 'string' || !identity.sub) return false
            if (!(await authorize({ ...identity, sub: identity.sub }, event)))
              throw new AccessDenied()
            return true
          },
        }
      : authentication
  const resolvedOrigin = resolveOrigin(origin)
  const guardCancellation = exposesCancellation(wiring.era, wiring.session)
  const bodyLimit = engineBodyLimit(wiring.limits)

  // Static resolve throws on a bad `auth` / `origin` when the handler is
  // created, rather than on the first request.
  const gate = defineMcpHandler({
    name,
    version,
    ...(auth !== undefined ? { auth } : {}),
    origin: resolvedOrigin,
  })

  const registrations = resolveDefinitions([...tools, ...resources, ...prompts])
  const { notify, onListen } = createNotifier()
  const buckets: McpDefinitionBuckets = {
    tools: [],
    resources: [],
    resourceTemplates: [],
    prompts: [],
  }

  for (const { definition, identity } of registrations) {
    definition[buildDefinition](identity, buckets, notify, onToolCall)
  }

  const toolNames = new Set(tools.map((tool) => tool.name!))
  const toolsByName = new Map(
    buckets.tools.flatMap((tool, index) =>
      typeof tool === 'function' ? [] : [[tool.name, { tool, index }] as const],
    ),
  )

  let previousHeader: string | null = null
  let previousSelection: { tools: McpDefinitionBuckets['tools']; unknownNames: string[] } = {
    tools: buckets.tools,
    unknownNames: [],
  }
  // Retain only the last catalog selection, never authentication or request state.
  function selectTools(header: string | null) {
    if (header === previousHeader) return previousSelection
    const requested = parseMcpToolsHeader(header)
    const selected = requested
      ? [...requested]
          .flatMap((name) => {
            const entry = toolsByName.get(name)
            return entry ? [entry] : []
          })
          .sort((a, b) => a.index - b.index)
          .map(({ tool }) => tool)
      : buckets.tools

    previousHeader = header
    previousSelection = {
      tools: selected,
      unknownNames: requested ? unknownToolNames(toolNames, requested) : [],
    }
    return previousSelection
  }

  const engine = defineMcpHandler((event) => {
    const { tools: servedTools } = selectTools(event.req.headers.get('x-mcp-tools'))

    return {
      ...wiring,
      name,
      version,
      ...(auth !== undefined ? { auth } : {}),
      origin: resolvedOrigin,
      tools: servedTools,
      resources: buckets.resources,
      resourceTemplates: buckets.resourceTemplates,
      prompts: buckets.prompts,
      onListen,
    }
  }, setup)

  const execute = async (event: H3Event): Promise<Response> => {
    const { unknownNames } = selectTools(event.req.headers.get('x-mcp-tools'))
    if (unknownNames.length) {
      // Origin and auth must run first: a 400 on the name would otherwise
      // tell an unauthenticated caller whether the tool exists.
      const gated = await toResponse(await gate(event), event)
      if (gated.status === 401 || gated.status === 403) return gated
      await gated.body?.cancel()
      return unknownToolsResponse(unknownNames)
    }

    if (guardCancellation && event.req.method === 'POST') {
      // The gate authenticates the caller and acknowledges the notification
      // without holding anyone's in-flight request.
      const cancellation = await findCancellation(event, bodyLimit)
      if (cancellation === 'batch') return batchedCancellationResponse()
      if (cancellation) return toResponse(await gate(event), event)
    }

    return toResponse(await engine(event), event)
  }

  const run = async (event: H3Event): Promise<Response> => {
    let response: Response
    try {
      response = await execute(event)
    } catch (error) {
      if (!(error instanceof AccessDenied)) throw error
      response = await toResponse(error, event)
    }
    return oauth ? withOAuthChallenge(response, event, oauth) : response
  }

  return Object.assign(run, {
    ...(oauth ? { oauth } : {}),
    fetch: (request: Request, context?: H3EventContext) => run(new H3Event(request, context)),
    definitions: Object.freeze(summarize(registrations)),
    notify,
  })
}
