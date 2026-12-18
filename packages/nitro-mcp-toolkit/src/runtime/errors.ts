import { defineErrorCatalog } from 'evlog/catalog'
import { HTTPError } from 'h3'

// Registry-shared brands, so a copy of the class inlined into another bundle still matches.
const MCP_ERROR = Symbol.for('nitro-mcp-toolkit.McpError')
const H3_MCP_ERROR = Symbol.for('h3-mcp.McpJsonRpcError')
const EVLOG_ERROR = Symbol.for('evlog.error.brand')

const INTERNAL_ERROR = -32603
const INVALID_PARAMS = -32602

/**
 * Provisional JSON-RPC codes for MCP Events, as assigned by SEP-3415
 * (https://modelcontextprotocol.io/seps/3415-events-extension), a Beta
 * extension MCP 2026-07-28 has not adopted. They sit in the `-32020` to
 * `-32099` range that specification reserves for itself, so they may change
 * when the extension is adopted.
 *
 * @internal
 */
export const SEP_3415_ERROR_CODES = {
  HeaderMismatch: -32020,
  NotFound: -32023,
  Forbidden: -32024,
  ResourceExhausted: -32025,
  Unsupported: -32026,
  CallbackEndpointError: -32027,
} as const

/** Where every error the toolkit raises is documented, one heading per id. */
const MCP_ERRORS_URL = 'https://mcp-toolkit.nuxt.dev/1.x/reference/errors'

interface McpErrorOptions {
  message: string
  /** JSON-RPC error code. @default -32603 */
  code?: number
  /** HTTP status on the modern revision. @default 500 for -32603, 404 for -32601, 400 otherwise */
  status?: number
  id?: string
  why?: string
  fix?: string
  link?: string
  /** Details sent in `data`, with the guidance fields merged over them. */
  data?: Record<string, unknown>
}

function defaultStatus(code: number): number {
  if (code === INTERNAL_ERROR) return 500
  if (code === -32601) return 404
  // SEP-3415 errors are in-band: SDK clients read a JSON-RPC error only from a 200 or 400.
  if (code <= SEP_3415_ERROR_CODES.NotFound && code >= SEP_3415_ERROR_CODES.CallbackEndpointError)
    return 200
  return 400
}

/**
 * A JSON-RPC error the toolkit sends, whichever engine serves the endpoint. Its
 * guidance fields match evlog's `createError` and are merged into `data`.
 *
 * @internal Applications throw H3, Nitro, Nuxt or evlog errors instead.
 */
export class McpError extends Error {
  readonly code: number
  readonly status: number
  readonly id?: string
  readonly why?: string
  readonly fix?: string
  readonly link?: string
  readonly data?: Record<string, unknown>

  constructor(options: McpErrorOptions) {
    super(options.message)
    this.name = 'McpError'
    this.code = options.code ?? INTERNAL_ERROR
    this.status = options.status ?? defaultStatus(this.code)
    if (options.id !== undefined) this.id = options.id
    if (options.why !== undefined) this.why = options.why
    if (options.fix !== undefined) this.fix = options.fix
    if (options.link !== undefined) this.link = options.link
    if (options.data !== undefined) this.data = options.data
  }
}

Object.defineProperty(McpError.prototype, MCP_ERROR, { value: true })

function isMcpError(value: unknown): value is McpError {
  return typeof value === 'object' && value !== null && MCP_ERROR in value
}

/**
 * The errors the toolkit itself raises. Each one is documented under its code
 * at {@link MCP_ERRORS_URL}, and `meta.jsonrpc` is the JSON-RPC code it is sent
 * with.
 */
export const mcpErrors = defineErrorCatalog(
  'mcp',
  {
    INSUFFICIENT_SCOPE: {
      status: 403,
      // MCP 2026-07-28 marks -32000 to -32019 as legacy and defines no scope error; kept for clients that match on it.
      meta: { jsonrpc: -32003 },
      message: ({ kind, name, missing }: { kind: string; name: string; missing: string[] }) =>
        `The ${kind} ${JSON.stringify(name)} requires ${missing.join(', ')}.`,
      why: 'The access token does not grant every scope this definition declares.',
      fix: 'Sign in again and grant the missing scopes, or call a definition the token already covers.',
    },
    SIGN_IN_REQUIRED: {
      status: 401,
      meta: { jsonrpc: -32001 },
      message: ({ kind, name }: { kind: string; name: string }) =>
        `The ${kind} ${JSON.stringify(name)} requires signing in.`,
      why: 'The endpoint serves public definitions without a token, but this definition is not public.',
      fix: 'Sign in with the OAuth flow the resource metadata describes, then call it again with the access token.',
    },
    OUTPUT_SCHEMA_MISMATCH: {
      status: 500,
      meta: { jsonrpc: INTERNAL_ERROR },
      message: ({ tool, issues }: { tool: string; issues?: string }) =>
        issues === undefined
          ? `The tool ${JSON.stringify(tool)} returned no structuredContent, but declares an outputSchema.`
          : `The tool ${JSON.stringify(tool)} returned a result that does not match its outputSchema: ${issues}.`,
      why: 'The tool declares an outputSchema, and the MCP specification requires its structured results to conform to it.',
      fix: 'Return data that matches the outputSchema from the handler, or change the schema to describe what it returns.',
    },
    TOOL_FAILED: {
      status: 500,
      meta: { jsonrpc: INTERNAL_ERROR },
      message: ({ tool }: { tool: string }) =>
        `The tool ${JSON.stringify(tool)} failed on the server.`,
      why: 'The tool threw an error that is not meant for the client, so its details stay in the server logs.',
      fix: 'Try again later, or continue without this tool. Server developers: throw an H3 or evlog error for a message the client should read.',
    },
    INPUT_UNAVAILABLE: {
      status: 500,
      meta: { jsonrpc: INTERNAL_ERROR },
      message: 'Input requests require protocol version 2026-07-28',
      why: 'Only the 2026-07-28 protocol revision can ask the client for input mid-call; this request came from an older client.',
      fix: 'Check canRequestInput(event, request) before inputRequired(), and fall back to tool arguments or an error result for older clients.',
    },
    INVALID_INPUT_REQUEST: {
      status: 500,
      meta: { jsonrpc: INTERNAL_ERROR },
      message: 'Invalid input request',
      why: 'The tool built an input request the protocol cannot send: no inputRequests or requestState, an unknown method or elicitation mode, an oversized requestState, or a request state sealed without what it needs.',
      fix: 'Build requests with mcpElicit() or mcpElicitUrl(), keep requestState under 64 KiB, and pass the event when sealing a bound defineRequestState().',
    },
    MISSING_CLIENT_CAPABILITY: {
      status: 400,
      meta: { jsonrpc: -32021 },
      message: 'Missing required client capability',
      why: 'The tool asked for input the client did not declare it can provide, such as a URL elicitation from a client that only supports forms.',
      fix: 'Use a client that declares the capabilities listed in data.requiredCapabilities, or have the tool check canRequestInput() first.',
    },
    INVALID_REQUEST_STATE: {
      status: 400,
      meta: { jsonrpc: INVALID_PARAMS },
      message: 'Invalid request state',
      why: 'The requestState sent back was altered, has expired, or was sealed for another caller.',
      fix: 'Call the tool again without requestState to start over.',
    },
  },
  { link: ({ code }) => errorLink(code) },
)

/**
 * Misconfigurations the toolkit refuses while building or starting a server.
 * Each entry is the fix; the specific problem is in the message.
 */
export const mcpConfigErrorCatalog = {
  'mcp.INVALID_ROUTE': 'Set `route` to a path such as `/mcp`, or leave it out to use `/mcp`.',
  'mcp.ROUTE_CONFLICT': 'Give each `mcp()` its own `route`.',
  'mcp.DUPLICATE_SERVER_FILE':
    'Keep one `index` and one `extensions` file per definitions directory, and delete the others.',
  'mcp.SERVERS_NOT_GENERATED':
    'Add `mcp()` to your Nitro modules, or import `createMcpHandler` from `nitro-mcp-toolkit` and mount it yourself.',
  'mcp.INVALID_SERVER_CONFIG':
    'Default-export `defineMcpServer({ ... })` from the definitions directory index file.',
  'mcp.INVALID_DEFINITIONS':
    'Fix each definition the message lists: give every tool, resource and prompt a name, keep names and resource URIs unique per endpoint, pass complete Standard Schemas, such as `z.object({ ... })` rather than a raw Zod shape, and move what the schema library cannot convert to JSON Schema, such as a Valibot `toLowerCase` action, into the handler.',
  'mcp.INVALID_SKILL':
    'Start each `SKILL.md` with YAML frontmatter whose `name` matches its directory and whose `description` says when to use it, and keep a skill within 512 files and 16 MiB.',
  'mcp.INVALID_PROMPT':
    'Give each Markdown prompt a non-empty body, frontmatter with only non-empty string `name`, `title` and `description` fields, and a name no other prompt on the endpoint uses.',
  'mcp.NO_MCP_REQUEST':
    'Call definitions through the handler `createMcpHandler` returns, or through `createMcpTestClient` in tests.',
  'mcp.INVALID_ENGINE': "Set `engine` to `'h3-mcp'` (the default) or `'sdk'`.",
  'mcp.UNSUPPORTED_EVLOG':
    'Install `evlog` 2.38.0 or later, or set `evlog: false` on the endpoint to turn the evlog observer off.',
  'mcp.UNSUPPORTED_BY_ENGINE':
    'Remove the option, or serve the endpoint with an engine that supports it. The engines page lists what each engine supports.',
  'mcp.INVALID_SCHEMA':
    'Write schemas with a Standard JSON Schema library (Zod 4, ArkType, Valibot), and describe tool input as an object.',
  'mcp.INVALID_AUTH_MODULE':
    'Point `auth` at a file, relative to the project root, that default-exports `defineMcpAuth({ ... })`.',
  'mcp.INVALID_AUTH_OPTIONS':
    'Give `auth` at least one token or a `validate` callback, a header name of letters, digits and dashes, and use `resourceMetadataUrl` only with the bearer scheme.',
  'mcp.INVALID_ORIGIN':
    'List each allowed origin as `scheme://host[:port]`, such as `https://app.example.com`.',
  'mcp.INVALID_BROWSER_REDIRECT':
    'Set `browserRedirect` to a path on this site, such as `/docs/mcp`, or an `http://` or `https://` URL, with spaces and non-ASCII characters percent-encoded, or to `false` to turn the redirect off.',
  'mcp.AUTH_CONFLICT':
    'Configure either `auth` or `oauth`, and in one place: the module options or the definitions directory index file. `oauth` already requires a bearer token.',
  'mcp.AUTHORIZE_WITHOUT_AUTH':
    "Configure `oauth`, or `auth` whose `validate` returns the caller's claims with a `sub`.",
  'mcp.ANONYMOUS_WITHOUT_OAUTH':
    'Configure `oauth` next to `anonymous`. An endpoint without authentication already serves everyone.',
  'mcp.PUBLIC_WITHOUT_ANONYMOUS':
    'Set `anonymous: true` on the endpoint, or remove `public` from the definitions.',
  'mcp.PUBLIC_WITH_SCOPES':
    'Remove `scopes` from the public definition and read `event.context.oauth` in its handler, or remove `public`.',
  'mcp.INVALID_OAUTH':
    'Pass `oauth` options with `resource` and at least one `issuer`, or a provider adapter (`betterAuth`, `clerk`, `okta`, `workos`). Keep `verify`, `serviceTokens` and `apiKeys` in the server index, not in module options.',
  'mcp.OAUTH_RESOURCE_MISMATCH':
    "Set the index file's OAuth `resource` to the endpoint's own URL, so its metadata is served where `mcp()` mounts it.",
  'mcp.INVALID_OAUTH_URL':
    'Use an absolute `https://` URL with no credentials, query or fragment. Plain `http://` is accepted only on a loopback host.',
  'mcp.UNKNOWN_SITE_ORIGIN':
    'Set `NUXT_PUBLIC_SITE_URL` (Nuxt) or `NITRO_PUBLIC_SITE_URL` (Nitro) to the public URL of the site, or pass an absolute `resource`.',
  'mcp.INVALID_CLERK_CONFIG':
    'Pass `publishableKey`, or set `CLERK_PUBLISHABLE_KEY`, to the `pk_test_…` or `pk_live_…` key from the Clerk dashboard. For `clerkAnalytics()`, pass `secretKey`, or set `CLERK_SECRET_KEY`, to the `sk_test_…` or `sk_live_…` key, and an HTTPS `apiUrl`.',
  'mcp.INVALID_OKTA_CONFIG':
    'Pass `issuer` (`https://{domain}/oauth2/{id}`) or `domain` (`acme.okta.com`), not both, or set `OKTA_ISSUER` or `OKTA_DOMAIN`.',
  'mcp.INVALID_WORKOS_CONFIG':
    'Pass `issuer`, or set `WORKOS_AUTHKIT_ISSUER`, to your AuthKit domain.',
  'mcp.INVALID_ACCOUNTS_CONFIG':
    'In Nuxt, set `NUXT_APP_SECRET`, from which the secret is derived. Elsewhere, pass `secret`, or set `NITRO_MCP_OAUTH_SECRET`, to a random value of at least 32 characters, such as the output of `openssl rand -base64 32`. Set `consent` to a path such as `/oauth/consent`, and have `user` return an object with a non-empty `sub` for a signed-in user.',
  'mcp.INVALID_FEEDBACK_SECRET':
    "Pass `{ env: 'VARIABLE' }` or a function that reads the secret at runtime, so it is never written into the build.",
  'mcp.INVALID_REQUEST_STATE_OPTIONS':
    'Pass `defineRequestState` a key of at least 32 bytes and a positive `ttlMs`, on a runtime with the Web Crypto API.',
  'mcp.EVENT_NOT_DELIVERABLE':
    'Give each listed event type a `check` function, or set `eventsOptions.stream` or `eventsOptions.webhook` so emitted occurrences reach subscribers.',
  'mcp.WEBHOOK_STORAGE_UNSUPPORTED':
    'Pass a durable `eventsOptions.webhook.storage` whose `getKeys()` lists stored keys (such as Redis, Upstash, Cloudflare KV, Netlify Blobs, Deno KV, or a database), not a cache driver like `vercel-runtime-cache` or `lru-cache`.',
} satisfies Record<string, string>

type McpConfigErrorId = keyof typeof mcpConfigErrorCatalog

// The docs slug a heading the way GitHub does, which drops the dot.
function errorLink(id: string): string {
  return `${MCP_ERRORS_URL}#${id.toLowerCase().replaceAll('.', '')}`
}

/**
 * A misconfiguration, for the developer and their coding agent. It is a plain
 * `Error`, never relayed to a client as JSON-RPC data.
 *
 * @internal
 */
export function configError(
  id: McpConfigErrorId,
  message: string,
): Error & { id: McpConfigErrorId; fix: string; link: string } {
  const fix = mcpConfigErrorCatalog[id]
  const link = errorLink(id)
  return Object.assign(
    new Error(`[nitro-mcp-toolkit] ${message}\nFix: ${fix}\nMore info: ${link}`),
    { id, fix, link },
  )
}

function isObject(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === 'object' && value !== null
}

/** @internal */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return isObject(value) && !Array.isArray(value)
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * The JSON-RPC error a thrown value stands for, or `undefined` when it is an
 * ordinary failure: one the toolkit raised, or one h3-mcp raised, such as a
 * missing client capability from `requireClientCapability`.
 *
 * @internal
 */
export function asProtocolError(error: unknown): McpError | undefined {
  if (isMcpError(error)) return error
  if (mcpErrors.is(error)) {
    const { code, message, status, why, fix, link, payload } = error
    return new McpError({
      message,
      code: error.definition.meta.jsonrpc,
      ...(status !== undefined ? { status } : {}),
      id: code,
      ...(why !== undefined ? { why } : {}),
      ...(fix !== undefined ? { fix } : {}),
      ...(link !== undefined ? { link } : {}),
      ...(payload !== undefined ? { data: payload } : {}),
    })
  }
  if (
    error instanceof Error &&
    H3_MCP_ERROR in error &&
    'code' in error &&
    typeof error.code === 'number'
  ) {
    const data = 'data' in error ? error.data : undefined
    return new McpError({
      message: error.message,
      code: error.code,
      ...('status' in error && typeof error.status === 'number' ? { status: error.status } : {}),
      ...(isRecord(data) ? { data } : {}),
    })
  }
  return undefined
}

/**
 * What a JSON-RPC error carries in `data`: the details, with `id`, `why`, `fix`
 * and `link` merged over them, as evlog serializes its own errors.
 *
 * @internal
 */
export function protocolData(error: McpError): Record<string, unknown> | undefined {
  const { id, why, fix, link } = error
  const guidance = {
    ...(id !== undefined ? { id } : {}),
    ...(why !== undefined ? { why } : {}),
    ...(fix !== undefined ? { fix } : {}),
    ...(link !== undefined ? { link } : {}),
  }
  if (!error.data && Object.keys(guidance).length === 0) return undefined
  return { ...error.data, ...guidance }
}

/** What an app meant the client to read from an error it threw. */
interface McpErrorGuidance {
  status?: number
  why?: string
  fix?: string
  link?: string
  data?: unknown
}

/**
 * The details of an error thrown through evlog or H3, both of which exist to
 * send them to a client. Other errors carry nothing beyond their message: one
 * with a status, such as a `$fetch` failure, holds an upstream response body.
 *
 * @internal
 */
export function errorGuidance(error: unknown): McpErrorGuidance | undefined {
  if (!isObject(error)) return undefined

  if (error[EVLOG_ERROR] === true) {
    const { status, why, fix, link, data } = error
    // evlog merges its guidance into `data`; keep only the payload under it.
    const payload = isObject(data)
      ? Object.fromEntries(
          Object.entries(data).filter(([key]) => !['code', 'why', 'fix', 'link'].includes(key)),
        )
      : undefined
    const whyText = text(why)
    const fixText = text(fix)
    const linkText = text(link)
    return {
      ...(typeof status === 'number' ? { status } : {}),
      ...(whyText ? { why: whyText } : {}),
      ...(fixText ? { fix: fixText } : {}),
      ...(linkText ? { link: linkText } : {}),
      ...(payload && Object.keys(payload).length > 0 ? { data: payload } : {}),
    }
  }

  if (!(error instanceof Error)) return undefined
  const status = h3Status(error)
  if (status === undefined) return undefined
  return { status, ...('data' in error && error.data != null ? { data: error.data } : {}) }
}

function h3Status(error: Error): number | undefined {
  if (HTTPError.isError(error)) return error.status
  // H3 v1 errors, including Nuxt's `createError`, mark their class instead.
  if (
    '__h3_error__' in error.constructor &&
    error.constructor.__h3_error__ === true &&
    'statusCode' in error &&
    typeof error.statusCode === 'number'
  ) {
    return error.statusCode
  }
  return undefined
}

/**
 * What a resource read or prompt failure becomes. Resources and prompts have no
 * `isError` result, so the MCP specification asks for `-32602` when the request
 * names something that is not there (`-32002` for a resource on 2025-era
 * revisions), and `-32603` for anything else. An app says
 * which one it means the way it would in any Nitro route: a 4xx H3, Nitro, Nuxt
 * or evlog error. Every other error stays an internal error, with its message
 * kept on the server.
 *
 * @internal
 */
export function asRequestError(
  error: unknown,
  details?: Record<string, unknown>,
  code = INVALID_PARAMS,
): unknown {
  if (asProtocolError(error)) return error
  const guidance = errorGuidance(error)
  if (
    !guidance?.status ||
    guidance.status < 400 ||
    guidance.status >= 500 ||
    !(error instanceof Error)
  ) {
    return error
  }

  const { why, fix, link, data } = guidance
  const payload = {
    ...(data === undefined ? {} : isRecord(data) ? data : { details: data }),
    ...details,
  }
  return new McpError({
    code,
    message: error.message,
    ...(why ? { why } : {}),
    ...(fix ? { fix } : {}),
    ...(link ? { link } : {}),
    ...(Object.keys(payload).length > 0 ? { data: payload } : {}),
  })
}
