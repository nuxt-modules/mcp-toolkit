import { configError, isRecord } from './errors.ts'
import { callerOf } from './caller.ts'
import { envValue } from './oauth/env.ts'
import { traceparent } from './tracing.ts'
import type { McpFeedbackDestination } from './feedback.ts'
import type { H3Event } from 'h3'
import type {
  McpAuthDecision,
  McpFeedbackReport,
  McpMessage,
  McpObserver,
  McpOperationEnd,
  McpOperationInfo,
} from './observe.ts'

type Fields = Record<string, string | number>

export interface McpClerkOptions {
  /**
   * The secret key of the Clerk instance the data belongs to. Defaults to
   * `CLERK_SECRET_KEY`; pass it explicitly on a runtime that has no `process.env`.
   */
  secretKey?: string
  /** The Clerk Backend API origin. Defaults to `CLERK_API_URL`, then `https://api.clerk.com`. */
  apiUrl?: string
}

export interface McpClerkAnalyticsOptions extends McpClerkOptions {
  /**
   * Send the Clerk user, OAuth client, access token and organization IDs of
   * a caller the endpoint identified as a Clerk user.
   *
   * @default true
   */
  identity?: boolean
  /**
   * Store reports from the [feedback tool](https://mcp-toolkit.nuxt.dev/observability/feedback)
   * on the Clerk instance, as `clerkFeedback()` does.
   *
   * @default true
   */
  feedback?: boolean
}

const DEFAULT_API_URL = 'https://api.clerk.com'
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const SDK = { name: 'nitro-mcp-toolkit' }
const MAX_BATCH = 100
const TIMEOUT_MS = 10_000
// Events wait this long for others to share their batch, unless the endpoint goes idle first.
const FLUSH_DELAY_MS = 1000
const MAX_QUEUED = 1000
// Clerk answers 403 or 404 while MCP analytics is off for the instance.
const PAUSES: Record<number, number> = { 403: 300_000, 404: 300_000, 429: 60_000 }
const HINTS: Record<number, string> = {
  401: ' Check the secret key.',
  403: ' MCP analytics may not be enabled for this instance.',
  404: ' MCP analytics may not be enabled for this instance.',
}

// The values Clerk accepts for each field.
const SERVER_NAME = /^[\w .:@/-]{1,128}$/
const TOOL_NAME = /^[\w./-]{1,128}$/
const METHOD = /^[\w./-]{1,64}$/
const CLIENT_NAME = /^[\w .:@()+/-]{1,128}$/
const CLIENT_VERSION = /^[\w .:@()+/-]{1,64}$/
const PROTOCOL_VERSION = /^[\w.-]{1,32}$/
const URI_SCHEME = /^[a-z][a-z\d+.-]{0,31}$/
const ERROR_CODE = /^[\w.:-]{1,64}$/
const IDENTIFIER = /^[a-z][\w.]{0,63}$/i
const ID = /^[\w.:~-]{1,128}$/
const CLIENT_ID_URL = /^https:\/\/[^/?#@\\\s]+\/[!-~]{0,500}$/
const USER_ID = /^user_\w{27}$/
const ORG_ID = /^org_\w{27}$/

const OPERATIONS: Partial<Record<McpOperationInfo['method'], string>> = {
  'tools/call': 'tool_call',
  'resources/read': 'resource_read',
  'prompts/get': 'prompt_get',
}
const LISTS: Record<string, string> = {
  'tools/list': 'tools',
  'resources/list': 'resources',
  'resources/templates/list': 'resourceTemplates',
  'prompts/list': 'prompts',
}
const ERROR_CODE_META = 'clerk.com/error_code'
const CLIENT_INFO_META = 'io.modelcontextprotocol/clientInfo'
const PROTOCOL_VERSION_META = 'io.modelcontextprotocol/protocolVersion'

function pick(key: string, value: unknown, pattern: RegExp): Fields {
  return typeof value === 'string' && pattern.test(value) ? { [key]: value } : {}
}

function cut(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value
}

function randomTraceId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

function apiOrigin(caller: string, value: string): URL {
  let url: URL | undefined
  try {
    url = new URL(value)
  } catch {}
  // The secret key goes only to HTTPS, or to a loopback host in development.
  if (
    url &&
    (url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname)))
  )
    return url
  throw configError(
    'mcp.INVALID_CLERK_CONFIG',
    `\`${caller}\` \`apiUrl\` must use HTTPS, or HTTP on a loopback host.`,
  )
}

/** The Clerk IDs of a caller the endpoint identified as a Clerk user, such as through `clerk()`. */
function identityOf(event: H3Event): Fields {
  const caller = callerOf(event)
  const claims = event.context.oauth
  if (caller?.type !== 'user' || !USER_ID.test(caller.id) || !claims) return {}
  const clientId = claims.client_id ?? claims.azp
  return {
    user_id: caller.id,
    ...(typeof clientId === 'string' && (ID.test(clientId) || CLIENT_ID_URL.test(clientId))
      ? { client_id: clientId }
      : {}),
    ...pick('oauth_access_token_id', claims.jti, ID),
    ...pick('org_id', claims.org_id, ORG_ID),
  }
}

/** Clerk's error code for a failed operation: never the error's message. */
function errorCode(end: McpOperationEnd): string | undefined {
  if (end.outcome === 'cancelled') return 'cancelled'
  if (end.code !== undefined) return `jsonrpc:${end.code}`
  if (end.outcome === 'error') {
    const { error } = end
    const name =
      error instanceof Error ? (error.name !== 'Error' ? error.name : error.constructor.name) : ''
    return cut(`thrown:${IDENTIFIER.test(name) ? name : 'unknown'}`, 64)
  }
  const meta = isRecord(end.result) && isRecord(end.result._meta) ? end.result._meta : undefined
  const code = meta?.[ERROR_CODE_META]
  return typeof code === 'string' && ERROR_CODE.test(code) ? code : undefined
}

function target(
  type: string,
  operation: McpOperationInfo,
  end: McpOperationEnd,
): Fields | undefined {
  if (type === 'tool_call')
    return TOOL_NAME.test(operation.name) ? { tool_name: operation.name } : undefined
  if (type === 'prompt_get') {
    if (!TOOL_NAME.test(operation.name)) return undefined
    const messages = isRecord(end.result) ? end.result.messages : undefined
    return {
      prompt_name: operation.name,
      ...(Array.isArray(messages) ? { message_count: messages.length } : {}),
    }
  }
  // The URI read is never sent, only its scheme.
  const scheme = operation.uri?.slice(0, operation.uri.indexOf(':')).toLowerCase()
  return {
    ...pick('resource_name', operation.name, SERVER_NAME),
    ...pick('resource_uri_scheme', scheme, URI_SCHEME),
  }
}

function authFailure(decision: McpAuthDecision, identity: boolean): Fields | undefined {
  if (decision.outcome !== 'denied') return undefined
  const { headers } = decision.event.req
  const method = headers.get('mcp-method') ?? undefined
  const request = {
    ...pick('method', method, METHOD),
    ...(method === 'tools/call' ? pick('tool_name', headers.get('mcp-name'), TOOL_NAME) : {}),
  }
  if (decision.stage === 'authenticate') {
    const { reason, scheme } = decision
    // The engine refuses a missing or malformed credential before any scheme reads it.
    return {
      reason:
        reason === 'malformed'
          ? 'malformed_token'
          : reason !== undefined || scheme !== undefined
            ? 'invalid_token'
            : headers.has('authorization')
              ? 'malformed_token'
              : 'missing_token',
      http_status: 401,
      ...pick('verifier_code', reason, IDENTIFIER),
      ...request,
    }
  }
  if (decision.stage === 'scope')
    return {
      reason: 'insufficient_scope',
      http_status: 403,
      ...request,
      ...(decision.kind === 'tool' ? pick('tool_name', decision.name, TOOL_NAME) : {}),
      ...(identity ? identityOf(decision.event) : {}),
    }
  return undefined
}

function feedbackBody(report: McpFeedbackReport, identity: Fields) {
  const description = [report.summary, report.details].filter(Boolean).join('\n\n')
  return {
    kind: report.kind,
    task: cut(report.task ?? report.summary, 200),
    description: cut(description, 4000),
    ...(report.impact ? { impact: report.impact } : {}),
    ...(report.toolName ? { operation: cut(report.toolName, 200) } : {}),
    ...(report.suggestion ? { suggestion: cut(report.suggestion, 2000) } : {}),
    source: { type: 'mcp', name: cut(report.server.name, 100) },
    ...(report.client
      ? {
          reporter: {
            type: 'agent',
            name: cut(report.client.name, 100),
            ...(report.client.version ? { version: cut(report.client.version, 50) } : {}),
          },
        }
      : {}),
    ...(identity.user_id ? { user_id: identity.user_id } : {}),
    ...(identity.client_id ? { client_id: identity.client_id } : {}),
  }
}

// Reports `clerkAnalytics()` already sent, so a `clerkFeedback()` destination on the same endpoint skips them.
const sentReports = new WeakSet<McpFeedbackReport>()

/** A client for the Clerk Backend API that never throws and warns once per failure. */
function clerkBackend(caller: string, options: McpClerkOptions) {
  const secretKey = options.secretKey ?? envValue(['CLERK_SECRET_KEY'])
  if (!secretKey?.trim().startsWith('sk_'))
    throw configError(
      'mcp.INVALID_CLERK_CONFIG',
      `\`${caller}\` needs \`secretKey\`, or \`CLERK_SECRET_KEY\`.`,
    )
  const api = apiOrigin(caller, options.apiUrl ?? envValue(['CLERK_API_URL']) ?? DEFAULT_API_URL)
  const warned = new Set<string>()

  function warnOnce(key: string, message: string): void {
    if (warned.has(key)) return
    warned.add(key)
    console.warn(`[nitro-mcp-toolkit] ${message}`)
  }

  /** POST `body` to `path`, and return the response status, or `undefined` when it was not sent. */
  async function post(path: string, body: unknown): Promise<number | undefined> {
    try {
      const response = await fetch(new URL(path, api), {
        method: 'POST',
        headers: { authorization: `Bearer ${secretKey}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      const answer: unknown = response.ok ? await response.json().catch(() => undefined) : undefined
      if (!response.ok) await response.body?.cancel()
      // Clerk skips events whose fields or timestamps it does not accept.
      if (isRecord(answer) && typeof answer.skipped === 'number' && answer.skipped > 0)
        warnOnce(
          `${path}:skipped`,
          `Clerk skipped ${answer.skipped} MCP events. Check the server clock, and update nitro-mcp-toolkit.`,
        )
      if (!response.ok)
        warnOnce(
          `${path}:${response.status}`,
          `Clerk answered ${path} with status ${response.status}.${HINTS[response.status] ?? ''}`,
        )
      return response.status
    } catch (error) {
      // The name only: a message can carry the request's URL or headers.
      const name = error instanceof Error && IDENTIFIER.test(error.name) ? error.name : 'Error'
      warnOnce(`${path}:${name}`, `Could not send to Clerk ${path}: ${name}.`)
      return undefined
    }
  }

  async function postFeedback(report: McpFeedbackReport, identity: Fields): Promise<void> {
    // Clerk has no kind for praise.
    if (report.kind === 'praise' || sentReports.has(report)) return
    sentReports.add(report)
    await post('/v1/feedback', feedbackBody(report, identity))
  }

  return { post, postFeedback }
}

/**
 * Store reports from the [feedback tool](https://mcp-toolkit.nuxt.dev/observability/feedback)
 * on the Clerk instance, where Clerk's Dashboard, MCP server and webhooks
 * read them, with the Clerk user and OAuth client the agent worked for.
 * `clerkAnalytics()` does the same by default; use this destination to send
 * feedback without analytics.
 *
 * @example
 * ```ts
 * import { feedback } from 'nitro-mcp-toolkit/feedback'
 * import { clerkFeedback } from 'nitro-mcp-toolkit/clerk'
 *
 * createMcpHandler({ tools, feedback: feedback({ send: clerkFeedback() }) })
 * ```
 */
export function clerkFeedback(options: McpClerkOptions = {}): McpFeedbackDestination {
  const { postFeedback } = clerkBackend('clerkFeedback', options)
  return (report, event) => postFeedback(report, identityOf(event))
}

interface Pending {
  server: string
  traceId: string
  /** Events waiting for the request to end; `undefined` once they were sent. */
  events?: Fields[]
}

/**
 * Send MCP activity to Clerk's MCP analytics, where the Clerk Dashboard shows
 * tool calls by day and by tool, each tool's error rate and latency, and the
 * agents that connect. Reports from the feedback tool are stored on the Clerk
 * instance too.
 *
 * Sends tool calls, resource reads, prompt gets, client connections, list
 * requests and refused requests, with their Clerk user and OAuth client when
 * the endpoint verified a Clerk token. Never sends arguments, results, URIs or
 * error messages. Events from requests that end together share one batch, sent once the
 * endpoint is idle, the batch holds 100 events, or a second passed, and
 * `event.waitUntil` keeps serverless runtimes alive until it is sent.
 *
 * @example
 * ```ts
 * import { clerk } from 'nitro-mcp-toolkit/oauth/clerk'
 * import { clerkAnalytics } from 'nitro-mcp-toolkit/clerk'
 *
 * createMcpHandler({ tools, oauth: clerk({ resource: '/mcp', client }), observers: [clerkAnalytics()] })
 * ```
 */
export function clerkAnalytics(options: McpClerkAnalyticsOptions = {}): McpObserver {
  const { post, postFeedback } = clerkBackend('clerkAnalytics', options)
  const { identity = true, feedback = true } = options
  const pending = new WeakMap<H3Event, Pending>()
  let pausedUntil = 0
  let active = 0
  let queue: Fields[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let flushed: { promise: Promise<void>; resolve: () => void } | undefined

  async function sendEvents(events: Fields[]): Promise<void> {
    for (let index = 0; index < events.length; index += MAX_BATCH) {
      if (Date.now() < pausedUntil) return
      const status = await post('/v1/mcp_events', {
        sdk: SDK,
        events: events.slice(index, index + MAX_BATCH),
      })
      const pause = status === undefined ? undefined : PAUSES[status]
      if (pause) pausedUntil = Date.now() + pause
    }
  }

  function flush(): void {
    clearTimeout(timer)
    timer = undefined
    const batch = queue
    const done = flushed
    queue = []
    flushed = undefined
    void sendEvents(batch).finally(() => done?.resolve())
  }

  // Requests that end together share a batch: it goes when the endpoint is idle, holds 100 events, or waited a second.
  function send(event: H3Event, events: Fields[]): void {
    if (!events.length || Date.now() < pausedUntil) return
    queue.push(...events)
    if (queue.length > MAX_QUEUED) queue.splice(0, queue.length - MAX_QUEUED)
    if (!flushed) {
      let resolve!: () => void
      flushed = { promise: new Promise<void>((done) => (resolve = done)), resolve }
    }
    // Serverless and edge runtimes stay alive until the batch holding these events is sent.
    event.waitUntil(flushed.promise)
    if (active === 0 || queue.length >= MAX_BATCH) flush()
    else timer ??= setTimeout(flush, FLUSH_DELAY_MS)
  }

  function enqueue(
    event: H3Event,
    type: string,
    occurredAt: number,
    traceId: string | undefined,
    fields: Fields,
  ): void {
    const state = pending.get(event)
    const record: Fields = {
      type,
      occurred_at: occurredAt,
      ...pick('server_name', state?.server, SERVER_NAME),
      traceId: traceId ?? state?.traceId ?? randomTraceId(),
      traceIdSource: traceId ? 'caller' : 'generated',
      ...fields,
    }
    // Work that outlives its request, such as a task, sends on its own.
    if (state?.events) state.events.push(record)
    else send(event, [record])
  }

  const who = (event: H3Event): Fields => (identity ? identityOf(event) : {})

  return {
    name: 'clerk',
    request(info) {
      const state: Pending = { server: info.server, traceId: randomTraceId(), events: [] }
      pending.set(info.event, state)
      active++
      return {
        end() {
          active--
          const events = state.events ?? []
          state.events = undefined
          send(info.event, events)
        },
      }
    },
    messageMethods: ['initialize', 'server/discover', ...Object.keys(LISTS)],
    message(message: McpMessage) {
      const occurredAt = Date.now() - Math.round(message.durationMs)
      const { event, params } = message
      const meta = isRecord(params?._meta) ? params._meta : undefined
      const traceId = traceparent(
        meta?.traceparent ?? event.req.headers.get('traceparent'),
      )?.traceId
      const result = isRecord(message.result) ? message.result : undefined
      const items = LISTS[message.method]
      if (items) {
        const listed = result?.[items]
        enqueue(event, 'list_request', occurredAt, traceId, {
          method: message.method,
          ...(Array.isArray(listed) ? { item_count: listed.length } : {}),
          ...pick(
            'protocol_version',
            meta?.[PROTOCOL_VERSION_META] ?? event.req.headers.get('mcp-protocol-version'),
            PROTOCOL_VERSION,
          ),
          ...who(event),
        })
        return
      }
      if (message.error) return
      const initialize = message.method === 'initialize'
      const client = initialize ? params?.clientInfo : meta?.[CLIENT_INFO_META]
      const requested = initialize ? params?.protocolVersion : meta?.[PROTOCOL_VERSION_META]
      enqueue(event, 'client_initialized', occurredAt, traceId, {
        ...pick('client_name', isRecord(client) ? client.name : undefined, CLIENT_NAME),
        ...pick('client_version', isRecord(client) ? client.version : undefined, CLIENT_VERSION),
        ...pick('requested_protocol_version', requested, PROTOCOL_VERSION),
        ...pick(
          'protocol_version',
          initialize ? result?.protocolVersion : requested,
          PROTOCOL_VERSION,
        ),
        ...who(event),
      })
    },
    operation(operation) {
      const type = OPERATIONS[operation.method]
      if (!type) return
      const occurredAt = Date.now()
      return {
        end(end) {
          // A refused call is reported as an auth failure; one waiting for input reports when it completes.
          if (end.outcome === 'refused' || end.outcome === 'input_required') return
          const fields = target(type, operation, end)
          if (!fields) return
          const failed = end.outcome !== 'success'
          const code = failed ? errorCode(end) : undefined
          enqueue(operation.event, type, occurredAt, operation.traceId, {
            ...fields,
            ...pick('protocol_version', operation.protocolVersion, PROTOCOL_VERSION),
            status: failed ? 'error' : 'success',
            ...(code ? { error_code: code } : {}),
            duration_ms: Math.round(end.durationMs),
            ...who(operation.event),
          })
        },
      }
    },
    auth(decision) {
      const fields = authFailure(decision, identity)
      if (!fields) return
      const { event } = decision
      const traceId = traceparent(event.req.headers.get('traceparent'))?.traceId
      enqueue(event, 'auth_failure', Date.now(), traceId, fields)
    },
    feedback(report, event) {
      if (feedback) event.waitUntil(postFeedback(report, who(event)))
    },
  }
}
