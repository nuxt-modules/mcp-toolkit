import { configError } from '../runtime/errors.ts'
import type { Icon } from '../runtime/spec.ts'
import type { DefinitionDir } from './discover.ts'
import type { McpEra, McpLimitsOptions } from '../runtime/handler.ts'
import type { McpOAuthSetup } from '../runtime/oauth.ts'
import type { McpEventsOptions, McpPollOptions, McpStreamOptions } from '../runtime/events.ts'
import type { McpWebhookOptions, McpWebhookStoragePreset } from '../runtime/webhook.ts'

/**
 * What the server advertises and how it answers — everything a definition file
 * cannot express. These cross into generated code, so they are data only:
 * live authentication callbacks belong in the module's `auth` file.
 */
export interface McpServerOptions {
  /**
   * Advertised to clients during initialization. Defaults to the app's
   * `package.json` name and version, read at build time.
   */
  name?: string
  version?: string
  title?: string
  /** What this server is, for a human reading a client's server list. */
  description?: string
  /** Shown beside the server's name by clients that render one. */
  icons?: Icon[]
  /** Where a human can read more about this server. */
  websiteUrl?: string
  /**
   * Where a browser opening the endpoint's URL is sent with a `302`: a path on
   * this site or an `http(s)` URL. `false` answers browsers `406 Not Acceptable`
   * instead.
   *
   * @default '/'
   * @example
   * ```ts
   * mcp({ browserRedirect: '/docs/mcp' })
   * ```
   */
  browserRedirect?: string | false
  /** Guidance the client shows to the model about this server as a whole. */
  instructions?: string
  /**
   * Which protocol eras to serve. `dual` answers both 2026-07-28 and the
   * 2025 revisions; `modern` is 2026-07-28 only.
   *
   * @default 'dual'
   */
  era?: McpEra
  /** Enable the engine's legacy protocol sessions. */
  session?: boolean | { enabled?: boolean; maxSessions?: number }
  /** Advertise client logging support. */
  logging?: boolean
  /**
   * Advertise list-changed and resource-updated notifications, and keep
   * `subscriptions/listen` streams open for `handler.notify` and
   * `event.context.mcp.notifier`. Off by default so endpoints that never push
   * changes do not hold idle streams open.
   */
  notifications?: boolean
  /** Request body, batch, and header limits, enforced by the engine. */
  limits?: false | McpLimitsOptions
  /**
   * Browser origins allowed beyond the app's own loopback pages, which pass by
   * default. Requests carrying no `Origin` — every MCP client proper — are
   * unaffected. `false` drops the check.
   *
   * @example
   * ```ts
   * mcp({ origin: { allow: ['https://app.example.com'] } })
   * ```
   */
  origin?: false | { allow?: string[]; allowMissing?: boolean }
  /**
   * OpenTelemetry server spans, one per MCP message, written to the app's
   * tracer provider. On Vercel, with no provider, spans go to Vercel's
   * tracing directly. `false` turns spans off.
   *
   * @example
   * ```ts
   * mcp({ tracing: { captureArguments: true } })
   * ```
   */
  tracing?: false | { route?: string; captureArguments?: boolean; captureResult?: boolean }
  /**
   * Ask agents why they call each tool, through an optional `context`
   * argument observers read as `intent`.
   *
   * @example
   * ```ts
   * mcp({ intent: true })
   * ```
   */
  intent?: boolean | { description?: string }
  /**
   * Ask agents which model they run as, through an optional `llm_model`
   * argument observers read as `model`.
   *
   * @example
   * ```ts
   * mcp({ model: true })
   * ```
   */
  model?: boolean | { description?: string }
  /**
   * With `oauth`, serve requests without a token: they may list everything
   * and call the definitions marked `public`.
   *
   * @example
   * ```ts
   * mcp({ oauth: { issuer: 'https://auth.example.com' }, anonymous: true })
   * ```
   */
  anonymous?: boolean
  /**
   * Require a bearer token or API key on every request — the
   * JSON-serializable subset of `AuthOptions`: a static `tokens` list, no
   * `validate` callback. Use an auth module for dynamic verification.
   *
   * @example
   * ```ts
   * mcp({ auth: { tokens: [process.env.MCP_TOKEN!] } })
   * ```
   */
  auth?: {
    schemes?: ('bearer' | 'api-key')[]
    header?: string
    tokens: string[]
    resourceMetadataUrl?: string
  }
  /**
   * How the event types under `events/` are served.
   *
   * Storage, the principal and the sender are runtime values: set them in the
   * definitions directory index with `defineMcpServer({ eventsOptions })`.
   *
   * @experimental MCP Events is a Beta extension.
   */
  eventsOptions?: McpModuleEventsOptions
}

/** The JSON-serializable subset of `eventsOptions`. @experimental */
export interface McpModuleEventsOptions extends Pick<McpEventsOptions, 'chatgpt'> {
  /**
   * Shared built-in runtime storage preset (`'redis'` reads `REDIS_URL`/`KV_URL`; `'upstash'` reads
   * `UPSTASH_REDIS_REST_URL`+`UPSTASH_REDIS_REST_TOKEN` or `KV_REST_API_URL`+`KV_REST_API_TOKEN`)
   * for both webhook subscriptions/retries and auto-poll event logs.
   * Pass a custom `McpEventsStorage` (such as `useStorage('mcp-events')`) in `server/mcp/index.ts` instead.
   */
  storage?: McpWebhookStoragePreset
  /**
   * Automatically serve `events/poll` (and replay on `events/subscribe` and `events/stream`)
   * for event types without a custom `check` function by logging every `emit()`.
   */
  poll?:
    | boolean
    | (Pick<McpPollOptions, 'maxEntries'> & {
        /**
         * Built-in runtime storage preset overriding `eventsOptions.storage` for auto-poll logs.
         */
        storage?: McpWebhookStoragePreset
        /**
         * Static default `nextPollMs` hint for events without their own `pollIntervalMs`.
         * Pass a function in `server/mcp/index.ts` for per-caller intervals.
         */
        intervalMs?: number
      })
  stream?:
    | boolean
    | Pick<
        McpStreamOptions,
        | 'heartbeatMs'
        | 'minHeartbeatMs'
        | 'maxHeartbeatMs'
        | 'maxStreams'
        | 'maxStreamsPerPrincipal'
      >
  webhook?:
    | boolean
    | (Pick<
        McpWebhookOptions,
        | 'ttlMs'
        | 'maxTtlMs'
        | 'maxSubscriptions'
        | 'maxSubscriptionsPerPrincipal'
        | 'deliveryBudgetMsPerPrincipal'
        | 'allowInsecureCallbacks'
      > & {
        /**
         * Built-in runtime storage preset (`'redis'` reads `REDIS_URL`/`KV_URL`; `'upstash'` reads
         * `UPSTASH_REDIS_REST_URL`+`UPSTASH_REDIS_REST_TOKEN` or `KV_REST_API_URL`+`KV_REST_API_TOKEN`).
         * Inherits `eventsOptions.storage` when omitted.
         * Pass a custom `McpEventsStorage` (such as `useStorage('mcp-events')`) in `server/mcp/index.ts` instead.
         */
        storage?: McpWebhookStoragePreset
        /**
         * When the Nitro scheduled task retrying failed deliveries runs, or
         * `false` to call `handler.retryEvents()` yourself.
         * @default '* * * * *'
         */
        retryCron?: string | false
      })
}

/**
 * JWT resource-server config for `mcp()`. JSON-serializable, so it can cross
 * into generated code. Configure `verify`, `serviceTokens` and `apiKeys` in the MCP
 * directory index instead.
 */
export type McpModuleOAuthOptions = McpOAuthSetup

/** What generated code passes to `createMcpHandler` as `oauth`: `resource` defaults to the route. */
export type ResolvedMcpOAuthOptions = McpOAuthSetup & { resource: string }

export interface McpModuleOptions extends Omit<McpServerOptions, 'auth'> {
  /**
   * Static credentials, or a file default-exporting `defineMcpAuth()` options.
   * Relative files resolve from the project root. Runtime callbacks can read
   * private configuration without embedding its values in generated code.
   */
  auth?: McpServerOptions['auth'] | string
  /** Additional modules imported alongside discovered definitions and plugins. */
  include?: Partial<Record<DefinitionDir | 'plugins', readonly string[]>>
  /**
   * Where the endpoint is mounted.
   *
   * @default '/mcp'
   */
  route?: string
  /**
   * Directories scanned for definitions, relative to the Nitro root. Earlier
   * directories override matching relative files in later directories.
   *
   * @default 'server/mcp'
   */
  dir?: string | readonly string[]
  /**
   * More folders of Agent Skills to serve, relative to the Nitro root, such as
   * a repository's own `skills/` or `.agents/skills/`. Each holds one
   * directory per skill, like `<dir>/skills/`, which comes first.
   *
   * @experimental The skills extension may change in any release.
   * @example
   * ```ts
   * mcp({ skills: ['skills', '.agents/skills'] })
   * ```
   */
  skills?: string | readonly string[]
  /**
   * Protect this endpoint as an OAuth 2.1 resource server: JWT verify against
   * a JWKS, RFC 9728 metadata mounted for you. Cannot be combined with `auth`.
   *
   * @example
   * ```ts
   * import { clerk } from 'nitro-mcp-toolkit/oauth/clerk'
   *
   * mcp({
   *   oauth: clerk({ resource: 'https://api.example.com/mcp' }),
   * })
   * ```
   */
  oauth?: McpModuleOAuthOptions
  /**
   * The protocol engine serving this endpoint. `sdk` uses the official MCP
   * TypeScript SDK and needs `@modelcontextprotocol/server` installed.
   *
   * @experimental `sdk` refuses extension plugins.
   * @default 'h3-mcp'
   */
  engine?: 'h3-mcp' | 'sdk'
  /**
   * Put MCP fields on evlog's wide event for each request. On by default when
   * evlog's Nitro or Nuxt module is installed, whose event the fields join;
   * `false` turns it off. Argument and result capture is opt-in.
   *
   * @example
   * ```ts
   * mcp({ evlog: { arguments: { maxLength: 500 } } })
   * ```
   */
  evlog?: boolean | McpModuleEvlogOptions
  /**
   * Serve a `send-feedback` tool agents call to report a missing capability or
   * a broken or confusing tool. Reports are logged and passed to the
   * `mcp:feedback` hook, and to a webhook when one is set.
   *
   * @example
   * ```ts
   * mcp({ feedback: { webhook: { url: { env: 'FEEDBACK_WEBHOOK_URL' } } } })
   * ```
   */
  feedback?: boolean | McpModuleFeedbackOptions
  /**
   * Publish this endpoint for discovery: its MCP Server Card at
   * `<route>/server-card`, and an entry in the app's
   * `/.well-known/ai-catalog.json`. The card names the endpoint and its URL,
   * never its tools, resources or prompts. Leave it off for an endpoint whose
   * URL should not be advertised.
   *
   * @experimental Follows the Server Card extension, which is still in Beta.
   * @default false
   */
  discovery?: boolean
}

/** A credential the module reads from the environment at runtime, never a literal value. */
export interface McpModuleSecret {
  env: string | string[]
}

/** The JSON-serializable subset of `nitro-mcp-toolkit/feedback` options. */
export interface McpModuleFeedbackOptions {
  name?: string
  description?: string
  public?: boolean
  hints?: boolean
  limit?: false | { max: number; windowMs: number }
  webhook?: { url: string | McpModuleSecret; headers?: Record<string, string | McpModuleSecret> }
}

type McpModuleCapture = boolean | { maxLength?: number }

/** The JSON-serializable subset of `nitro-mcp-toolkit/evlog` options. */
export interface McpModuleEvlogOptions {
  arguments?: McpModuleCapture
  result?: McpModuleCapture
}

export interface ResolvedMcpModuleOptions {
  engine?: 'sdk'
  feedback?: McpModuleFeedbackOptions
  /** `false` turns evlog off; left unset, the module follows evlog's own module. */
  evlog?: McpModuleEvlogOptions | false
  route: string
  dir: string | readonly string[]
  skills: readonly string[]
  server: McpServerOptions
  auth?: string
  oauth?: ResolvedMcpOAuthOptions
  include?: McpModuleOptions['include']
  discovery: boolean
}

/** `/Mcp/` and `mcp` alike become `/mcp`, so a route always matches as written. */
function normalizeRoute(route: string): string {
  const trimmed = route.trim().replace(/\/+$/, '')

  if (trimmed === '') {
    throw configError('mcp.INVALID_ROUTE', '`route` cannot be empty.')
  }

  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`
}

export function resolveOAuthOptions(
  oauth: McpModuleOAuthOptions,
  route: string,
): ResolvedMcpOAuthOptions {
  if (!oauth.issuer || (Array.isArray(oauth.issuer) && oauth.issuer.length === 0)) {
    throw configError(
      'mcp.INVALID_OAUTH',
      '`oauth.issuer` needs at least one authorization server.',
    )
  }
  for (const key of ['verify', 'serviceTokens', 'apiKeys'] as const) {
    if (key in oauth)
      throw configError(
        'mcp.INVALID_OAUTH',
        `\`oauth.${key}\` runs at request time and cannot go in module options. Configure OAuth in the MCP directory index file instead.`,
      )
  }
  return { ...oauth, resource: oauth.resource ?? route }
}

export function resolveModuleOptions(options: McpModuleOptions = {}): ResolvedMcpModuleOptions {
  const {
    route = '/mcp',
    dir = 'server/mcp',
    skills = [],
    auth,
    oauth,
    include,
    engine,
    evlog,
    feedback,
    discovery = false,
    ...server
  } = options

  if (oauth && auth !== undefined) {
    throw configError(
      'mcp.AUTH_CONFLICT',
      '`oauth` and `auth` cannot both be set. `oauth` already requires a bearer token.',
    )
  }

  if (typeof auth === 'string' && auth.trim() === '') {
    throw configError('mcp.INVALID_AUTH_MODULE', '`auth` must name an authentication module.')
  }

  if (engine !== undefined && engine !== 'h3-mcp' && engine !== 'sdk') {
    throw configError('mcp.INVALID_ENGINE', "`engine` must be 'h3-mcp' or 'sdk'.")
  }

  const normalizedRoute = normalizeRoute(route)

  return {
    ...(engine === 'sdk' ? { engine } : {}),
    ...(evlog === undefined ? {} : { evlog: evlog === true ? {} : evlog }),
    ...(feedback ? { feedback: feedback === true ? {} : feedback } : {}),
    route: normalizedRoute,
    dir,
    skills: typeof skills === 'string' ? [skills] : skills,
    discovery,
    server: { ...server, ...(auth && typeof auth !== 'string' ? { auth } : {}) },
    ...(typeof auth === 'string' ? { auth } : {}),
    ...(include ? { include } : {}),
    ...(oauth ? { oauth: resolveOAuthOptions(oauth, normalizedRoute) } : {}),
  }
}
