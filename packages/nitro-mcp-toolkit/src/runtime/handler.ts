import { configError, isRecord } from './errors.ts'
import { H3Event, HTTPError, requireContentType, toResponse } from 'h3'
import type { H3Event as McpRequestEvent, H3EventContext } from 'h3/generic'
import { h3McpEngine } from './engines/h3-mcp.ts'
import { authChallenge, constantTimeEqual, createGate, credentialSources } from './engines/gate.ts'
import { refusalOptions, refusalResponse } from './refusal.ts'
import type { McpRefusal, McpRefusalHook } from './refusal.ts'
import { assertMcpOAuth } from './auth.ts'
import {
  ScopeRefusal,
  insufficientScope,
  refuseOutOfScope,
  restrictScopes,
  scopedCalls,
  signInChallenges,
} from './scopes.ts'
import type { McpScopedCall, McpSignIn } from './scopes.ts'
import {
  OAuthUnavailable,
  stashClaims,
  authFailureDescriptions,
  authFailures,
  challengeScopes,
  buildMcpOAuth,
  isMcpOAuth,
  oauthBuild,
  oauthChallenge,
} from './oauth.ts'
import { explainMissingNode, isNodeEvent, serveNodeEvent } from './node-event.ts'
import type { McpNodeEvent } from './node-event.ts'
import { parseMcpToolsHeader, unknownToolNames, unknownToolsResponse } from './tools-header.ts'
import { resolveDefinitions, summarize } from './validate.ts'
import { buildDefinition } from './definition.ts'
import { engineBatchLimit, engineBodyLimit, peekBody, sessionsEnabled } from './cancellation.ts'
import { onClose } from './stream.ts'
import { serveMessages } from './messages.ts'
import { createTracing } from './tracing.ts'
import { createEventsBinding, withEventsCapabilities } from './events.ts'
import type { McpEventsOptions } from './events.ts'
import { EMPTY_RETRY_RESULT } from './webhook.ts'
import type { McpEventsRetryResult } from './webhook.ts'
import { MODERN_PROTOCOL_VERSION } from './protocol.ts'
import { feedback as createFeedback } from './feedback.ts'
import { addAnalyticsArguments } from './intent.ts'
import type { McpIntentOptions, McpModelOptions } from './intent.ts'
import type { McpTracingOptions } from './tracing.ts'
import type { ExtensionPlugin, PluginOptions } from 'h3-mcp'
import type { Icon } from './spec.ts'
import { assertSupported } from './engine.ts'
import { LOOPBACK_HOSTS } from './oauth-url.ts'
import { isExtensionResult, isMcpExtension, servedExtensions } from './extension.ts'
import type { McpExtension } from './extension.ts'
import { skillsFeature } from './skills.ts'
import type { McpSkills } from './skills.ts'
import type { McpEngine, McpEngineHandler, McpEngineSpec } from './engine.ts'
import type { McpAuthOptions, McpEngineAuthOptions } from './auth.ts'
import type { McpOAuth, McpOAuthClaims, McpOAuthOptions } from './oauth.ts'
import type { McpNotifier } from './context.ts'
import {
  catalogMark,
  finish,
  notifyAuth,
  notifyScopeDenied,
  observeAdded,
  observeEventPoll,
  rejection,
  safely,
  start,
  subjectOf,
} from './observe.ts'
import { isInputRequired, thrownErrors } from './results.ts'
import type { McpFeedbackReport, McpObserver, McpRequestEnd, McpRequestInfo } from './observe.ts'
import type {
  McpCatalog,
  McpCatalogTool,
  McpDefinition,
  McpDefinitionSummary,
  McpEventType,
  McpPrompt,
  McpResource,
  McpTool,
} from './definition.ts'

/**
 * What `feedback()` from `nitro-mcp-toolkit/feedback` returns: the feedback
 * tool, and the hint other tools' failures get. Build one with `feedback()`.
 *
 * @experimental
 */
export interface McpFeedbackFeature {
  build: (server: McpFeedbackServer) => {
    tool: McpTool
    /** The sentence appended to another tool's error result, or nothing. `failure` is what the tool threw, if it threw. */
    hint?: (failure: unknown) => string | undefined
  }
}

/** What an endpoint gives its feedback feature. @experimental */
export interface McpFeedbackServer {
  name: string
  hasTool: (name: string) => boolean
  /** Hand a report to every observer's `feedback` hook. */
  report: (report: McpFeedbackReport, event: H3Event) => Promise<void>
}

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
 * Engine setup that is not data: the engine itself, and its extension plugins.
 * Plugins belong to one engine and do not carry over to another; extensions
 * built with `defineMcpExtension` run on every engine.
 *
 * @experimental Follows the protocol engine's plugin contract and may change in any release.
 *
 * @example
 * ```ts
 * import { mcpTasks } from 'h3-mcp/tasks'
 *
 * createMcpHandler({ tools }, { extensionPlugins: [mcpTasks()] })
 * ```
 */
export type McpHandlerSetup<Plugins = PluginOptions> =
  | { extensionPlugins?: readonly (McpExtension | ExtensionPlugin)[]; engine?: undefined }
  | { engine: McpEngine<Plugins>; plugins?: Plugins }

export interface McpHandlerOptions {
  title?: string
  /** What this server is, for a human reading a client's server list. */
  description?: string
  icons?: Icon[]
  websiteUrl?: string
  /**
   * Where a browser opening the endpoint's URL is sent with a `302`: a path on
   * this site or an `http(s)` URL. `false` answers browsers `406 Not Acceptable`
   * instead. MCP clients are never redirected.
   *
   * @default '/'
   * @example
   * ```ts
   * createMcpHandler({ tools, browserRedirect: '/docs/mcp' })
   * ```
   */
  browserRedirect?: string | false
  /** Guidance the client shows to the model about this server as a whole. */
  instructions?: string
  /** Advertise client logging support. */
  logging?: boolean
  /**
   * Advertise list-changed and resource-updated notifications, and keep
   * `subscriptions/listen` streams open for `handler.notify` and
   * `event.context.mcp.notifier`. Off by default so endpoints that never push
   * changes do not hold idle streams open.
   */
  notifications?: boolean
  /** @default 'dual' */
  era?: McpEra
  /** Legacy protocol sessions. */
  session?: boolean | McpSessionOptions
  /** Request body, batch, and header limits. */
  limits?: false | McpLimitsOptions
  /** Bearer token or API key authentication. */
  auth?: false | McpAuthOptions
  /**
   * OAuth options, a provider adapter's result, or a server from `createMcpOAuth`.
   * Unless `scopes` is set, it advertises the scopes the definitions declare.
   */
  oauth?: McpOAuthOptions | McpOAuth
  /**
   * Runs after authentication for each request. Return `false` to refuse the
   * user (HTTP 403), `true` to allow every scope their token carries, or the
   * scopes this user may use: a call then needs its scopes in both the token
   * and this list. An endpoint that issues its own tokens, such as with
   * `accounts()`, also calls it on the consent page and grants only these scopes.
   */
  authorize?: (
    identity: McpOAuthClaims & { sub: string },
    event: McpRequestEvent,
  ) => boolean | readonly string[] | Promise<boolean | readonly string[]>
  /**
   * Rewrites the JSON-RPC error body of a request refused before it reached
   * the endpoint: a missing or refused credential (`401`), a user `authorize`
   * refused (`403`), or an `mcpRefusal()` thrown from `verify`, `apiKeys.verify`
   * or `authorize`. Return the fields to replace, such as a localized
   * `message` and a `fix`; the status and `WWW-Authenticate` stay.
   */
  onRefused?: McpRefusalHook
  /**
   * With `oauth`, serve a request that carries no credential instead of
   * answering `401`: it may list everything and call the definitions marked
   * `public`. Calling a private tool answers with an `isError` result whose
   * `_meta["mcp/www_authenticate"]` asks the client to sign in, and every tool
   * advertises `_meta.securitySchemes`, as the OpenAI Apps SDK expects. A
   * refused token still gets `401`.
   *
   * @example
   * ```ts
   * defineMcpServer({ oauth: betterAuth(), anonymous: true })
   * ```
   */
  anonymous?: boolean
  /**
   * Whether this request's caller has a tool, for a rule that covers the whole
   * server, such as "tools tagged `internal` are for employees". It receives
   * each tool as `definitions` lists it. A tool is listed and callable only
   * when this and the tool's own `enabled` both return `true`; otherwise it is
   * missing from `tools/list` and calling it answers `Tool not found`. Runs
   * after authentication and `authorize`. `definitions` stays the full catalog.
   *
   * @example
   * ```ts
   * defineMcpServer({
   *   toolEnabled: (tool, event) =>
   *     !tool.tags?.includes('internal') || event.context.oauth?.employee === true,
   * })
   * ```
   */
  toolEnabled?: (tool: McpDefinitionSummary, event: McpRequestEvent) => boolean | Promise<boolean>

  /** Advertised to clients during initialization. */
  name?: string
  version?: string
  tools?: readonly McpTool[]
  /** Static resources and URI templates alike. */
  resources?: readonly McpResource[]
  prompts?: readonly McpPrompt[]
  /**
   * Protocol extensions, such as `mcpTasks()`, served by every engine.
   *
   * @experimental The extension contract may change in any release.
   */
  extensions?: readonly McpExtension[]
  /**
   * Event types clients subscribe to, served as the MCP Events extension
   * (SEP-3415) on the 2026-07-28 revision.
   *
   * @experimental MCP Events is a Beta extension; this option may change in any release.
   */
  events?: readonly McpEventType[]
  /** @experimental See `events`. */
  eventsOptions?: McpEventsOptions
  /**
   * Agent Skills served as the skills extension (SEP-2640): a list, or a
   * function returning the skills the current caller may use. Each skill's
   * frontmatter is read from its `SKILL.md`; digests, listings and directory
   * reads are derived from its files.
   *
   * @experimental The skills extension may change in any release.
   */
  skills?: McpSkills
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
   * Watch requests, definition calls and auth decisions. Observers work the
   * same on every engine; an error one throws is logged, never sent to the client.
   *
   * @example
   * ```ts
   * createMcpHandler({
   *   tools,
   *   observers: [defineMcpObserver({
   *     name: 'metrics',
   *     operation: (op) => ({ end: ({ outcome, durationMs }) => record(op.name, outcome, durationMs) }),
   *   })],
   * })
   * ```
   */
  observers?: readonly McpObserver[]
  /**
   * OpenTelemetry server spans, one per MCP message, written to whichever
   * tracer provider the app registered: on Vercel, the MCP observability
   * dashboard reads them. Without a registered provider nothing is recorded.
   * `false` turns them off.
   *
   * @example
   * ```ts
   * createMcpHandler({ tools, tracing: { captureArguments: true } })
   * ```
   */
  tracing?: false | McpTracingOptions
  /**
   * Serve a tool agents call to report a missing capability or a broken or
   * confusing tool, and point other tools' errors at it. Pass `true` for the
   * default tool, `false` to disable a module default, or `feedback()` from
   * `nitro-mcp-toolkit/feedback` for options and destinations.
   *
   * @example
   * ```ts
   * createMcpHandler({ tools, feedback: true })
   * ```
   */
  feedback?: boolean | McpFeedbackFeature
  /**
   * Ask agents why they call each tool: every tool advertises an optional
   * `context` argument, which is removed before validation and the handler,
   * scrubbed of credentials and personal data, and handed to observers as
   * `intent`. Off by default, since the argument costs model context.
   *
   * @example
   * ```ts
   * createMcpHandler({ tools, intent: true, observers: [evlog()] })
   * ```
   */
  intent?: boolean | McpIntentOptions
  /**
   * Ask agents which model they run as: every tool advertises an optional
   * `llm_model` argument, removed before validation and the handler, and
   * handed to observers as `model`. A model the client sends in `_meta`, as
   * Codex does, is read without this option and wins over the argument. Off
   * by default, since the argument costs model context.
   *
   * @example
   * ```ts
   * createMcpHandler({ tools, model: true, observers: [posthog(client)] })
   * ```
   */
  model?: boolean | McpModelOptions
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

  if (response.status === 401) {
    const current = response.headers.get('www-authenticate')
    const failure = authFailures.get(event)
    // RFC 6750 §3: a presented but refused token gets `invalid_token`; a missing one gets no error.
    const params = [
      ...(challengeScope ? [`scope="${challengeScope}"`] : []),
      // An API key is not a bearer token, so its refusal leaves the Bearer challenge plain.
      ...(failure && failure !== 'api_key_rejected'
        ? [`error="invalid_token"`, `error_description="${authFailureDescriptions[failure]}"`]
        : []),
    ]
    // A definition refusing an anonymous caller answers `401` without one.
    if (!current) challenge = [`Bearer realm="mcp"`, metadata, ...params].join(', ')
    else if (current.includes('Bearer ') && !current.includes('scope=') && params.length) {
      challenge = current.replace(
        /(Bearer realm="mcp"(?:, resource_metadata="[^"]*")?)/,
        `$1, ${params.join(', ')}`,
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

/** Whether a request carries none of the credentials `auth` reads. */
function presentsNoCredential(auth: McpAuthOptions): (event: H3Event) => boolean {
  const { schemes, header } = credentialSources(auth)
  return (event) =>
    !event.req.headers.has('authorization') &&
    !(schemes.has('api-key') && event.req.headers.has(header))
}

/** RFC 6750 `error_description` allows printable ASCII except `"` and `\\`. */
function challengeText(text: string): string {
  return text.replace(/[^\x20-\x21\x23-\x5b\x5d-\x7e]/g, "'")
}

class AccessDenied extends HTTPError {
  constructor() {
    super({ status: 403, statusText: 'Forbidden' })
  }
}

// The loopback test is not optional: `event.url` reads the `Host` header, which
// DNS rebinding sets to the attacker's own name — matching its `Origin`.
function sameLoopbackOrigin(origin: string, event: H3Event): boolean {
  return origin === event.url.origin && LOOPBACK_HOSTS.has(event.url.hostname)
}

function resolveOrigin(origin: McpHandlerOptions['origin']): McpEngineSpec['origin'] {
  if (origin === false) return false

  return { ...origin, validate: origin?.validate ?? sameLoopbackOrigin }
}

// Browsers drop tabs and newlines and read `/\` as `//`, either of which turns a path into another
// host, and a header value cannot carry raw non-ASCII, so only printable ASCII passes.
function isRedirectTarget(target: string): boolean {
  if (/[^!-~]/.test(target)) return false
  if (target.startsWith('/')) return !/^\/[/\\]/.test(target)
  return URL.canParse(target) && ['http:', 'https:'].includes(new URL(target).protocol)
}

function resolveBrowserRedirect(browserRedirect: string | false = '/'): string | undefined {
  if (browserRedirect === false) return undefined
  if (!isRedirectTarget(browserRedirect))
    throw configError(
      'mcp.INVALID_BROWSER_REDIRECT',
      `\`browserRedirect\` ${JSON.stringify(browserRedirect)} is not a path on this site or an http(s) URL.`,
    )
  return browserRedirect
}

/** A page load: MCP clients ask for JSON or an event stream, never HTML alone. */
function isBrowserVisit(request: Request): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false
  const accept = request.headers.get('accept')?.toLowerCase()
  return (
    accept !== undefined && accept.includes('text/html') && !accept.includes('text/event-stream')
  )
}

/** Requests whose user reached `authorize`, so a refusal thrown there is reported as that stage. */
const authorizing = new WeakSet<H3Event>()

/** Requests whose credential reached authentication, so a `401` without one is reported apart. */
const authenticated = new WeakSet<H3Event>()

/**
 * Authentication as engines run it. Claims `validate` returns go on
 * `event.context.oauth`, and static tokens move into `validate`, which the
 * engine would otherwise skip, so `authorize` and observers see every
 * accepted request.
 */
function resolveAuth(
  auth: false | McpAuthOptions | undefined,
): false | McpEngineAuthOptions | undefined {
  if (!auth) return auth
  const { tokens, validate, ...rest } = auth
  const known = tokens?.map((token) => token.trim()).filter(Boolean)
  // Without either, the engine refuses the options when it is created.
  if (auth.enabled === false || (!known?.length && !validate))
    return { ...rest, ...(tokens ? { tokens } : {}) }
  return {
    ...rest,
    async validate(credentials, event) {
      if (known?.some((token) => constantTimeEqual(token, credentials.token))) return true
      const result = await validate?.(credentials, event)
      if (typeof result !== 'object' || result === null) return result === true
      if (typeof result.sub !== 'string' || result.sub === '') return false
      stashClaims(event, { ...result })
      return true
    },
  }
}

function observeAuthentication(
  { validate, ...auth }: McpEngineAuthOptions,
  observers: readonly McpObserver[],
  requireSubject: boolean,
): McpEngineAuthOptions {
  return {
    ...auth,
    async validate(credentials, event) {
      authenticated.add(event)
      const granted = validate !== undefined && (await validate(credentials, event))
      const subject = subjectOf(event)
      notifyAuth(observers, {
        stage: 'authenticate',
        outcome: granted && (subject || !requireSubject) ? 'granted' : 'denied',
        event,
        scheme: credentials.scheme,
        subject,
        ...(!granted && authFailures.has(event) ? { reason: authFailures.get(event) } : {}),
      })
      return granted
    },
  }
}

/**
 * An MCP endpoint. It is directly usable as a Nitro route handler, and also
 * exposes the web-standard `fetch` face for any other runtime.
 */
export interface McpHandler {
  (event: McpRequestEvent): Promise<Response>
  /** A Nitro 2 (H3 v1) event: the same handler mounts as a Nitro 2 route. */
  (event: McpNodeEvent): Promise<Response>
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
  /**
   * Send again the webhook deliveries of emitted MCP events whose retry is due.
   * The module runs it from a Nitro scheduled task; call it from your own
   * scheduler otherwise. Does nothing without webhook delivery.
   *
   * @experimental MCP Events is a Beta extension.
   */
  retryEvents: () => Promise<McpEventsRetryResult>
  /**
   * What this endpoint advertises to clients during initialization, after
   * defaults and the server file are applied.
   *
   * @example
   * ```ts
   * import { mcp } from 'nitro-mcp-toolkit/servers'
   *
   * export default defineHandler(() => `${mcp.server.name}: ${mcp.server.description ?? ''}`)
   * ```
   */
  server: McpServerInfo
}

/** The identity an endpoint advertises, as `McpHandler['server']`. */
export interface McpServerInfo {
  name: string
  version: string
  title?: string
  description?: string
  icons?: Icon[]
  websiteUrl?: string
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
export function createMcpHandler<Plugins = PluginOptions>(
  options: McpHandlerOptions & { oauth: McpOAuthOptions | McpOAuth },
  setup?: McpHandlerSetup<Plugins>,
): McpHandler & { oauth: McpOAuth }
export function createMcpHandler<Plugins = PluginOptions>(
  options?: McpHandlerOptions,
  setup?: McpHandlerSetup<Plugins>,
): McpHandler
export function createMcpHandler<Plugins = PluginOptions>(
  options: McpHandlerOptions = {},
  setup?: McpHandlerSetup<Plugins>,
): McpHandler {
  if (setup?.engine) return serveWithEngine(setup.engine, options, setup.plugins)
  // A plugins file mixes toolkit extensions, which every engine serves, with h3-mcp plugins.
  const extensions: McpExtension[] = []
  const plugins: ExtensionPlugin[] = []
  for (const entry of setup?.extensionPlugins ?? [])
    if (isMcpExtension(entry)) extensions.push(entry)
    else plugins.push(entry)
  return serveWithEngine(
    h3McpEngine,
    { ...options, extensions: [...(options.extensions ?? []), ...extensions] },
    plugins.length ? { extensionPlugins: plugins } : undefined,
  )
}

/**
 * `createMcpHandler` without a default engine, so an entry that names its own
 * engine never bundles h3-mcp.
 *
 * @internal
 */
export function serveWithEngine<Plugins>(
  engine: McpEngine<Plugins>,
  options: McpHandlerOptions,
  plugins?: Plugins,
): McpHandler {
  const {
    name = 'nitro-mcp-server',
    version = '0.0.0',
    title,
    description,
    icons,
    websiteUrl,
    browserRedirect,
    instructions,
    logging,
    notifications,
    era,
    session,
    limits,
    tools = [],
    resources = [],
    prompts = [],
    extensions = [],
    events = [],
    eventsOptions,
    skills,
    origin,
    auth: configuredAuth,
    oauth: configuredOAuth,
    authorize,
    onRefused,
    anonymous = false,
    toolEnabled,
    observers: configuredObservers = [],
    tracing: tracingOptions,
    feedback,
    intent,
    model,
  } = options
  if (configuredOAuth !== undefined) assertMcpOAuth(configuredOAuth)
  const redirect = resolveBrowserRedirect(browserRedirect)
  const declaring = [...tools, ...resources, ...prompts]
  const oauth =
    configuredOAuth === undefined
      ? undefined
      : isMcpOAuth(configuredOAuth)
        ? configuredOAuth[oauthBuild](declaring, authorize)
        : buildMcpOAuth(configuredOAuth, declaring, authorize)
  const configured = resolveAuth(oauth?.auth ?? configuredAuth)
  const authenticates = configured && configured.enabled !== false ? configured : undefined
  const tracing =
    tracingOptions === false
      ? undefined
      : createTracing(
          tracingOptions ?? {},
          Boolean(authenticates),
          // Read per span, once the catalog below is built.
          (method, target) =>
            method === 'tools/call'
              ? toolNames.has(target)
              : catalog.prompts.some((prompt) => prompt.name === target),
        )
  const observers = tracing ? [...configuredObservers, tracing.observer] : configuredObservers

  if (oauth !== undefined && configuredAuth !== undefined)
    throw configError('mcp.AUTH_CONFLICT', 'MCP auth and oauth cannot both be configured.')
  if (authorize && !authenticates)
    throw configError(
      'mcp.AUTHORIZE_WITHOUT_AUTH',
      'MCP authorize requires `oauth` or `auth` to identify the caller.',
    )
  if (anonymous && !oauth)
    throw configError('mcp.ANONYMOUS_WITHOUT_OAUTH', 'MCP anonymous requires OAuth.')
  if (
    oauth?.routesHandler &&
    !authorize &&
    Object.values(oauth.scopes).some((required) => required.length)
  )
    console.warn(
      `[nitro-mcp-toolkit] ${oauth.metadata.resource} issues its own tokens without \`authorize\`, so every signed-in user can receive every scope its definitions declare. Return the scopes each user may have from \`authorize\`.`,
    )
  const observedAuth =
    observers.some((observer) => observer.auth) && authenticates?.validate
      ? authenticates
      : undefined
  const authentication = observedAuth
    ? observeAuthentication(observedAuth, observers, Boolean(authorize))
    : configured
  const authorized =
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
            authorizing.add(event)
            const granted = await authorize({ ...identity, sub: identity.sub }, event)
            const scopes = typeof granted === 'object' && granted !== null ? granted : undefined
            notifyAuth(observers, {
              stage: 'authorize',
              outcome: granted === true || scopes ? 'granted' : 'denied',
              event,
              subject: identity.sub,
            })
            if (scopes) restrictScopes(event, scopes)
            else if (granted !== true) throw new AccessDenied()
            return true
          },
        }
      : authentication
  // Assigned once the catalog is built; read only when a request authenticates.
  let scoped: ReadonlyMap<string, McpScopedCall> = new Map()
  const verify = oauth && authorized ? authorized.validate : undefined
  const auth =
    verify && authorized
      ? {
          ...authorized,
          async validate(credentials: Parameters<typeof verify>[0], event: McpRequestEvent) {
            if (!(await verify(credentials, event))) return false
            const refused = scoped.size
              ? await refuseOutOfScope(event, scoped, engineBodyLimit(limits))
              : undefined
            if (!refused) return true
            // A hidden tool answers not found later; `insufficient_scope` would reveal it.
            if (
              perCaller &&
              refused.call.kind === 'tool' &&
              !(await enabledByName(event, refused.call.name))
            )
              return true
            notifyScopeDenied(observers, event, {
              required: refused.call.scopes,
              missing: refused.missing,
              kind: refused.call.kind,
              name: refused.call.name,
            })
            throw new ScopeRefusal(refused.response)
          },
        }
      : authorized

  const catalog: McpCatalog = {
    tools: [],
    resources: [],
    resourceTemplates: [],
    prompts: [],
    events: [],
  }
  const resolvedFeedback = feedback === true ? createFeedback() : feedback || undefined
  const feedbackFeature = resolvedFeedback?.build({
    name,
    hasTool: (toolName) => catalog.tools.some((tool) => tool.name === toolName),
    async report(report, event) {
      await Promise.allSettled(
        observers.map(
          (observer) =>
            observer.feedback && safely(observer, () => observer.feedback!(report, event)),
        ),
      )
    },
  })
  const skillsServed = skills === undefined ? undefined : skillsFeature(skills)
  const registrations = resolveDefinitions([
    ...tools,
    ...(feedbackFeature ? [feedbackFeature.tool] : []),
    ...resources,
    ...(skillsServed ? [skillsServed.resource] : []),
    ...prompts,
    ...events,
  ])
  const publicNames = (filter: (definition: McpDefinition) => boolean) =>
    registrations
      .filter(({ definition }) => definition.public && filter(definition))
      .map(({ definition, identity }) => `${definition.kind} ${JSON.stringify(identity.name)}`)
  const publicWithoutAnonymous = anonymous ? [] : publicNames(() => true)
  if (publicWithoutAnonymous.length)
    throw configError(
      'mcp.PUBLIC_WITHOUT_ANONYMOUS',
      `The ${publicWithoutAnonymous.join(', ')} ${publicWithoutAnonymous.length > 1 ? 'are' : 'is'} public, but the endpoint does not set \`anonymous\`.`,
    )
  const publicWithScopes = publicNames((definition) => Boolean(definition.scopes?.length))
  if (publicWithScopes.length)
    throw configError(
      'mcp.PUBLIC_WITH_SCOPES',
      `The ${publicWithScopes.join(', ')} ${publicWithScopes.length > 1 ? 'are' : 'is'} public but also declares scopes.`,
    )

  // Definitions capture the notifier before the engine that sends it exists.
  let served: McpEngineHandler | undefined
  const notify: McpNotifier = {
    toolsChanged: () => served?.notify.toolsChanged(),
    promptsChanged: () => served?.notify.promptsChanged(),
    resourcesChanged: () => served?.notify.resourcesChanged(),
    resourceUpdated: (uri) => served?.notify.resourceUpdated(uri),
  }

  const eventOwners = new Map<string, { name: string; group?: string; tags?: string[] }>()
  for (const { definition, identity } of registrations) {
    const owner = {
      name: identity.name,
      group: identity.group,
      tags: definition.tags,
    }
    if (definition.kind === 'event') eventOwners.set(identity.name, owner)
    const mark = observers.length ? catalogMark(catalog) : undefined
    definition[buildDefinition](identity, catalog, notify)
    if (mark) observeAdded(catalog, mark, observers, owner)
  }

  if (anonymous) addSecuritySchemes()

  // The OpenAI Apps SDK reads each tool's policy from here; the server still enforces it.
  function addSecuritySchemes() {
    const tools = new Map(
      registrations.flatMap(({ definition, identity }) =>
        definition.kind === 'tool' ? [[identity.name, definition] as const] : [],
      ),
    )
    for (let index = 0; index < catalog.tools.length; index++) {
      const tool = catalog.tools[index]!
      const definition = tools.get(tool.name)
      const securitySchemes = definition?.public
        ? [{ type: 'noauth' }, { type: 'oauth2' }]
        : [
            {
              type: 'oauth2',
              ...(definition?.scopes?.length ? { scopes: [...definition.scopes] } : {}),
            },
          ]
      catalog.tools[index] = { ...tool, _meta: { ...tool._meta, securitySchemes } }
    }
  }

  if (intent || model)
    addAnalyticsArguments(
      catalog.tools,
      {
        ...(intent ? { intent: intent === true ? {} : intent } : {}),
        ...(model ? { model: model === true ? {} : model } : {}),
      },
      feedbackFeature?.tool.name,
    )
  if (feedbackFeature?.hint) addFeedbackHints(feedbackFeature.tool.name, feedbackFeature.hint)

  // Wrapped after observers, so they record the result the tool itself returned.
  function addFeedbackHints(
    toolName: string | undefined,
    hint: (failure: unknown) => string | undefined,
  ) {
    const target = catalog.tools.find((tool) => tool.name === toolName)
    for (let index = 0; index < catalog.tools.length; index++) {
      const tool = catalog.tools[index]!
      if (tool === target) continue
      const { call } = tool
      catalog.tools[index] = {
        ...tool,
        call: async (args, event) => {
          const result = await call(args, event)
          if (isInputRequired(result) || isExtensionResult(result) || !result.isError) return result
          if (!target || !visibleTools(event).includes(target)) return result
          const text = hint(thrownErrors.get(result))
          return text ? { ...result, content: [...result.content, { type: 'text', text }] } : result
        },
      }
    }
  }

  scoped = scopedCalls(registrations, catalog, anonymous)

  const toolNames = new Set(catalog.tools.map((tool) => tool.name))
  const toolsByName = new Map(catalog.tools.map((tool, index) => [tool.name, { tool, index }]))

  let previousHeader: string | null = null
  let previousSelection: { tools: readonly McpCatalogTool[]; unknownNames: string[] } = {
    tools: catalog.tools,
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
      : catalog.tools

    previousHeader = header
    previousSelection = {
      tools: selected,
      unknownNames: requested ? unknownToolNames(toolNames, requested) : [],
    }
    return previousSelection
  }

  const definitions = Object.freeze(summarize(registrations))
  const summaries = new Map(
    definitions.flatMap((entry) => (entry.kind === 'tool' ? [[entry.name, entry] as const] : [])),
  )
  // Only an endpoint whose catalog depends on the caller pays for any of this.
  const perCaller = toolEnabled !== undefined || catalog.tools.some((tool) => tool.enabled)
  const enabledByEvent = new WeakMap<H3Event, Promise<boolean>[]>()
  const everyTool = catalog.tools.map((_tool, index) => index)
  const selections = new WeakMap<H3Event, readonly McpCatalogTool[]>()

  function visibleTools(event: H3Event): readonly McpCatalogTool[] {
    return selections.get(event) ?? selectTools(event.req.headers.get('x-mcp-tools')).tools
  }

  /** Whether this caller has the tool at `index`, decided at most once per request. */
  function isEnabled(event: H3Event, index: number): Promise<boolean> {
    let checked = enabledByEvent.get(event)
    if (!checked) enabledByEvent.set(event, (checked = []))
    return (checked[index] ??= checkEnabled(catalog.tools[index]!, event))
  }

  async function checkEnabled(tool: McpCatalogTool, event: H3Event): Promise<boolean> {
    return (
      (!toolEnabled || (await toolEnabled(summaries.get(tool.name)!, event))) &&
      (!tool.enabled || (await tool.enabled(event)))
    )
  }

  function enabledByName(event: H3Event, name: string): Promise<boolean> {
    const entry = toolsByName.get(name)
    return entry ? isEnabled(event, entry.index) : Promise.resolve(false)
  }

  /** The tools at `indexes`, in catalog order, that this caller has. */
  async function enabledTools(
    event: H3Event,
    indexes: readonly number[],
  ): Promise<readonly McpCatalogTool[]> {
    const allowed = await Promise.all(indexes.map((index) => isEnabled(event, index)))
    return indexes.flatMap((index, at) => (allowed[at] ? [catalog.tools[index]!] : []))
  }

  /** The tools `tools/list` and `tools/call` name in this request's body, a legacy batch included. */
  async function toolMessages(event: H3Event) {
    if (event.req.method !== 'POST') return undefined
    const body = await peekBody(event, engineBodyLimit(limits))
    let list = false
    const calls = new Set<string>()
    for (const message of Array.isArray(body) ? body : [body]) {
      if (!isRecord(message)) continue
      if (message.method === 'tools/list') list = true
      else if (
        message.method === 'tools/call' &&
        isRecord(message.params) &&
        typeof message.params.name === 'string'
      )
        calls.add(message.params.name)
    }
    return list || calls.size ? { list, calls } : undefined
  }

  // Runs once origin and authentication pass, so `enabled` and `toolEnabled` see the caller.
  async function prepare(event: H3Event): Promise<Response | undefined> {
    const header = event.req.headers.get('x-mcp-tools')
    const touched = await toolMessages(event)
    if (header === null && !touched) return undefined
    const requested = parseMcpToolsHeader(header)
    // Only a listing without `X-MCP-Tools` can show every tool; otherwise check
    // the tools this request names, and the feedback tool its error hints point to.
    const named = new Set(touched?.calls)
    for (const name of requested ?? []) named.add(name)
    if (feedbackFeature?.tool.name) named.add(feedbackFeature.tool.name)
    const indexes =
      touched?.list && !requested
        ? everyTool
        : [...named].flatMap((name) => toolsByName.get(name)?.index ?? []).sort((a, b) => a - b)
    const tools = await enabledTools(event, indexes)
    const enabledNames = new Set(tools.map((tool) => tool.name))
    for (const name of touched?.calls ?? [])
      if (toolNames.has(name) && !enabledNames.has(name))
        notifyAuth(observers, {
          stage: 'enabled',
          outcome: 'denied',
          event,
          subject: subjectOf(event),
          kind: 'tool',
          name,
        })
    if (requested) {
      const unknownNames = unknownToolNames(enabledNames, requested)
      if (unknownNames.length) return unknownToolsResponse(unknownNames)
    }
    selections.set(event, requested ? tools.filter((tool) => requested.has(tool.name)) : tools)
    return undefined
  }

  const eventsServed = catalog.events.length
    ? createEventsBinding(
        catalog.events,
        eventsOptions,
        (delivery) => {
          for (const observer of observers)
            if (observer.delivery) void safely(observer, () => observer.delivery!(delivery))
        },
        observers.length
          ? (type, poll) =>
              observeEventPoll(observers, eventOwners.get(type.name) ?? { name: type.name }, poll)
          : undefined,
      )
    : undefined
  const installed = [
    ...extensions,
    ...(eventsServed ? [eventsServed.extension] : []),
    ...(skillsServed ? [skillsServed.extension] : []),
  ]
  const sketchCapability = eventsServed !== undefined && (eventsOptions?.chatgpt ?? true)

  // Only a request with no credential at all is anonymous: a refused token still gets `401`, so its client refreshes it.
  const admitsAnonymous = anonymous && configured ? presentsNoCredential(configured) : undefined
  const resolvedOrigin = resolveOrigin(origin)
  const originGate = admitsAnonymous && createGate({ origin: resolvedOrigin })
  const challengeFor = oauth?.[oauthChallenge]
  const toolChallenge = (signIn: McpSignIn, event: H3Event): string => {
    notifyScopeDenied(observers, event, {
      required: signIn.required,
      missing: signIn.missing,
      kind: 'tool',
      name: signIn.name,
    })
    const scope = challengeScopes(signIn.scope) ?? challengeFor?.scope
    return `Bearer resource_metadata="${challengeFor?.resourceMetadataUrl}", error="insufficient_scope", error_description="${challengeText(signIn.description)}"${scope ? `, scope="${scope}"` : ''}`
  }

  const spec: McpEngineSpec = {
    server: {
      name,
      version,
      title,
      description,
      icons,
      websiteUrl,
      instructions,
      logging,
      notifications,
    },
    era,
    session,
    limits,
    origin: resolvedOrigin,
    ...(auth !== undefined ? { auth } : {}),
    ...(admitsAnonymous ? { anonymous: admitsAnonymous } : {}),
    catalog,
    extensions: installed,
    ...(perCaller
      ? { selectTools: visibleTools, prepare }
      : { selectTools: (event) => selectTools(event.req.headers.get('x-mcp-tools')).tools }),
  }
  const stateful = sessionsEnabled(session)
  assertSupported(engine, {
    // An h3-mcp plugin passed as an extension, as a plugins file can on the SDK engine.
    plugins: plugins !== undefined || !extensions.every(isMcpExtension),
    sessions: stateful,
    legacyOnly: era === 'legacy',
  })
  for (const extension of installed) extension.setup?.()
  const handler = engine.create(spec, plugins)
  served = handler
  // Origin and auth alone, for a request the endpoint refuses before any engine serves it.
  const accessGate = createGate(spec)

  function hasAcceptedContentType(event: H3Event): boolean {
    if (limits === false || limits?.contentType === false) return true
    const allowed =
      limits?.contentType === undefined
        ? ['application/json']
        : typeof limits.contentType === 'string'
          ? [limits.contentType]
          : limits.contentType
    try {
      requireContentType(event, allowed)
      return true
    } catch {
      return false
    }
  }

  function buildEventsContext(
    event: H3Event,
    body: Record<string, unknown>,
    isModern: boolean,
  ): void {
    if (event.context.mcp) return
    const params = isRecord(body.params) ? body.params : undefined
    const meta = params && isRecord(params._meta) ? params._meta : undefined
    const reqProtocol = event.req.headers.get('mcp-protocol-version') ?? undefined
    const clientInfo =
      isModern && meta && isRecord(meta['io.modelcontextprotocol/clientInfo'])
        ? (meta['io.modelcontextprotocol/clientInfo'] as { name: string; version: string })
        : undefined
    const clientCapabilities =
      isModern && meta && isRecord(meta['io.modelcontextprotocol/clientCapabilities'])
        ? (meta['io.modelcontextprotocol/clientCapabilities'] as Record<string, unknown>)
        : undefined
    event.context.mcp = {
      era: isModern ? 'modern' : 'legacy',
      protocolVersion: isModern ? MODERN_PROTOCOL_VERSION : (reqProtocol ?? '2025-11-25'),
      ...(typeof body.id === 'string' || typeof body.id === 'number' ? { requestId: body.id } : {}),
      ...(clientInfo ? { clientInfo } : {}),
      ...(clientCapabilities ? { clientCapabilities } : {}),
      ...(meta ? { meta } : {}),
      signal: event.req.signal,
      notify: () => {},
      progress: () => {},
      log: () => {},
    }
  }

  const execute = async (event: H3Event): Promise<Response> => {
    if (installed.length) servedExtensions.set(event, installed)
    const { unknownNames } = selectTools(event.req.headers.get('x-mcp-tools'))
    if (unknownNames.length) {
      // Origin and auth must run first: a 400 on the name would otherwise
      // tell an unauthenticated caller whether the tool exists.
      return (await accessGate(event)) ?? unknownToolsResponse(unknownNames)
    }

    // An anonymous call naming a private resource or prompt, refused before a stream can commit `200`.
    if (
      originGate &&
      scoped.size &&
      event.req.headers.has('mcp-method') &&
      admitsAnonymous?.(event)
    ) {
      const refusedOrigin = await originGate(event)
      if (refusedOrigin) return refusedOrigin
      const refused = await refuseOutOfScope(event, scoped, engineBodyLimit(limits))
      if (refused) {
        notifyScopeDenied(observers, event, {
          required: refused.call.scopes,
          missing: refused.missing,
          kind: refused.call.kind,
          name: refused.call.name,
        })
        return refused.response
      }
    }

    let legacyInitialize = false
    if (eventsServed && event.req.method === 'POST' && hasAcceptedContentType(event)) {
      const reqVersion = event.req.headers.get('mcp-protocol-version')
      const isModern = reqVersion === MODERN_PROTOCOL_VERSION
      const isLegacy =
        !isModern &&
        (reqVersion === null || reqVersion.startsWith('2025-') || reqVersion === '2024-11-05')
      if (isModern && era !== 'legacy') {
        if (event.req.headers.get('mcp-method') === 'events/stream') {
          const refused = await accessGate(event)
          if (refused) return refused
          const body = await peekBody(event, engineBodyLimit(limits))
          if (isRecord(body) && body.method === 'events/stream') {
            buildEventsContext(event, body, true)
            return eventsServed.stream(event, body, true)
          }
        }
      } else if (isLegacy && era !== 'modern') {
        const body = await peekBody(event, engineBodyLimit(limits))
        if (isRecord(body) && typeof body.method === 'string') {
          if (body.method === 'initialize') {
            legacyInitialize = true
          } else if (body.method === 'events/stream') {
            const refused = await accessGate(event)
            if (refused) return refused
            buildEventsContext(event, body, false)
            return eventsServed.stream(event, body, false)
          } else if (body.method.startsWith('events/')) {
            const refused = await accessGate(event)
            if (refused) return refused
            buildEventsContext(event, body, false)
            return eventsServed.dispatchLegacy(event, body)
          }
        }
      }
    }

    const response = await handler.handle(event)
    if (response.status === 200) {
      if (legacyInitialize)
        return withEventsCapabilities(response, { extension: true, sketch: sketchCapability })
      if (sketchCapability && event.req.headers.get('mcp-method') === 'server/discover')
        return withEventsCapabilities(response, { extension: false, sketch: true })
    }
    return response
  }

  // What a request refused during authentication or `authorize` tells the client.
  function refusedBy(error: unknown, event: H3Event): McpRefusal | undefined {
    const subject = event.context.oauth?.sub
    const identified = subject ? { subject } : {}
    if (error instanceof AccessDenied)
      return {
        status: 403,
        code: 'forbidden',
        message: 'Forbidden',
        fix: 'Sign in with an account this server allows.',
        stage: 'authorize',
        ...identified,
      }
    const thrown = refusalOptions(error)
    if (!thrown) return undefined
    const stage = authorizing.has(event) ? 'authorize' : 'authenticate'
    notifyAuth(observers, { stage, outcome: 'denied', event, ...identified })
    return { ...thrown, stage, ...identified }
  }

  const answer = async (event: H3Event): Promise<Response> => {
    const anonymousRequest = admitsAnonymous?.(event) ?? false
    if (anonymous) signInChallenges.set(event, toolChallenge)
    // Claims only `validate` may set: middleware cannot sign an anonymous caller in.
    if (anonymousRequest) delete event.context.oauth
    let response: Response
    let refusal: McpRefusal | undefined
    try {
      response = await execute(event)
    } catch (error) {
      if (error instanceof ScopeRefusal) response = error.response
      else if (error instanceof OAuthUnavailable) response = await toResponse(error, event)
      else {
        refusal = refusedBy(error, event)
        if (!refusal) throw error
        response = await refusalResponse(
          refusal,
          event,
          onRefused,
          refusal.status === 401
            ? { 'www-authenticate': authChallenge(configured || undefined) }
            : {},
        )
      }
    }
    // The engine refuses a missing or malformed credential before `validate` runs.
    if (observedAuth && response.status === 401 && !authenticated.has(event) && !anonymousRequest)
      notifyAuth(observers, { stage: 'authenticate', outcome: 'denied', event })
    // The engine's own `401`, which carries its challenge, gets the same JSON-RPC body.
    if (!refusal && response.status === 401 && response.headers.has('www-authenticate')) {
      const reason = authFailures.get(event)
      await response.body?.cancel()
      response = await refusalResponse(
        {
          status: 401,
          code: reason ?? 'unauthorized',
          message: reason ? authFailureDescriptions[reason] : 'Unauthorized',
          fix:
            reason === 'api_key_rejected'
              ? 'Send a valid API key.'
              : oauth
                ? 'Sign in again to get a new access token.'
                : 'Send a valid credential.',
          stage: 'authenticate',
          ...(reason ? { reason } : {}),
        },
        event,
        onRefused,
        response.headers,
      )
    }
    return oauth ? withOAuthChallenge(response, event, oauth) : response
  }

  const engineLimits = {
    maxBodySize: engineBodyLimit(limits),
    maxBatchSize: engineBatchLimit(limits),
  }
  const traced = tracing ? (event: H3Event) => tracing.serve(event, answer, engineLimits) : answer
  const messaged = observers.some((observer) => observer.message)
    ? (event: H3Event) => serveMessages(observers, event, traced, engineLimits, stateful)
    : traced

  const run = observers.some((observer) => observer.request)
    ? async (event: H3Event): Promise<Response> => {
        const startedAt = performance.now()
        const info: McpRequestInfo = {
          event,
          server: name,
          version,
          method: event.req.headers.get('mcp-method') ?? undefined,
          startedAt,
        }
        const scopes = start(observers, (observer) => observer.request, info)
        const end = (fields: Omit<McpRequestEnd, 'durationMs'>) =>
          finish(scopes, { ...fields, durationMs: performance.now() - startedAt })
        let response: Response
        try {
          response = await messaged(event)
        } catch (error) {
          end({ status: 500, error })
          throw error
        }
        const rejected = rejection(response.status, event)
        const fields = { status: response.status, ...(rejected ? { rejected } : {}) }
        if (!response.headers.get('content-type')?.includes('text/event-stream')) {
          end(fields)
          return response
        }
        return onClose(response, () => end(fields))
      }
    : messaged

  const fetch = (request: Request, context?: H3EventContext) =>
    redirect && isBrowserVisit(request)
      ? Promise.resolve(
          new Response(null, { status: 302, headers: { location: redirect, vary: 'Accept' } }),
        )
      : run(explainMissingNode(new H3Event(request, context)))
  // The engine rewraps `event.req` in place, which breaks a request that reads the app event's `req` back,
  // such as the one a `nuxt/server` handler buffers, so serve every event on one of the toolkit's own.
  const serve = (event: H3Event | McpNodeEvent) =>
    isNodeEvent(event) ? serveNodeEvent(event, fetch) : fetch(event.req, event.context)

  return Object.assign(serve, {
    ...(oauth ? { oauth } : {}),
    fetch,
    definitions,
    notify,
    retryEvents: eventsServed?.retry ?? (async () => ({ ...EMPTY_RETRY_RESULT })),
    server: Object.freeze<McpServerInfo>({
      name,
      version,
      ...(title !== undefined ? { title } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(icons !== undefined ? { icons } : {}),
      ...(websiteUrl !== undefined ? { websiteUrl } : {}),
    }),
  })
}
