import { asProtocolError, isRecord } from './errors.ts'
import { fromBase64Url, sha256, toBase64Url } from './encoding.ts'
import { MODERN_PROTOCOL_VERSION } from './protocol.ts'
import { scrub } from './scrub.ts'
import { callerOf } from './caller.ts'
import { statelessSessionHeader } from './observe.ts'
import type { H3Event } from 'h3'
import type { McpModel } from './intent.ts'
import type {
  McpFeedbackReport,
  McpMessage,
  McpObserver,
  McpOperationEnd,
  McpOperationInfo,
  McpRequestInfo,
  McpStatelessSessionInit,
} from './observe.ts'

type Awaitable<T> = T | Promise<T>
type Properties = Record<string, unknown>
type ClientInfo = { name: string; version?: string }
type SessionSource = 'client_metadata' | 'transport' | 'generated'
type SessionToken = {
  sessionId: string
  client?: ClientInfo
  protocolVersion?: string
}
type Source = {
  client?: ClientInfo
  sessionId?: string
  protocolVersion?: string
  traceId?: string
}

/** An event as `posthog-node`'s `capture()` takes it. */
export interface McpPostHogMessage {
  distinctId: string
  event: string
  properties: Properties
  groups?: Record<string, string | number>
  timestamp?: Date
  uuid?: string
}

/** The part of a `posthog-node` 6 client the observer uses. */
export interface McpPostHogClient {
  capture(message: McpPostHogMessage): void
  captureException?(
    error: unknown,
    options?: { distinctId?: string; properties?: Properties },
  ): void
  flush?(): Promise<unknown>
}

/** Who made a request, as PostHog should attribute it. */
export interface McpPostHogIdentity {
  distinctId: string
  /** Person properties, sent as `$set`. */
  properties?: Properties
  /** Group type to group key, sent as `$groups`. */
  groups?: Record<string, string | number>
}

export interface McpPostHogOptions {
  /**
   * Attribute events to a person. By default a call is attributed to the
   * app's user ID when the endpoint knows `sub` is one (`accounts()`,
   * `betterAuth()`, `clerk()`, `workos()`, `subjectIsUserId`), with no person properties. Other calls,
   * service tokens and API keys included, carry the session as their distinct
   * id and create no person profile.
   */
  identify?: (event: H3Event) => Awaitable<McpPostHogIdentity | undefined>
  /** An immutable build id, such as a Git SHA, sent as `$mcp_server_build`. */
  serverBuild?: string
  /** Send an `$exception` for each tool that throws, except with a 4xx status. @default true */
  exceptions?: boolean
  /**
   * Flush the client when each request ends, through `event.waitUntil`. Turn
   * it on for serverless and edge deployments.
   *
   * @default false
   */
  flush?: boolean
  /**
   * Send each tool call's arguments as `$mcp_parameters` and its result as
   * `$mcp_response`. Credential keys, credentials and personal data in strings,
   * and media are redacted, and each event is kept under 100 KB. Resource
   * bodies are never sent.
   *
   * @default false
   */
  payloads?: boolean
  /**
   * The feedback tool's name, whose calls are sent as `$mcp_feedback` rather
   * than as tool calls. Match `feedback({ name })`.
   *
   * @default 'send-feedback'
   */
  feedbackTool?: string
}

const SOURCE = 'posthog_mcp_analytics'
const MAX_NAME = 256
const MAX_TEXT = 2048

const FEEDBACK_TYPES: Record<McpFeedbackReport['kind'], string> = {
  missing: 'missing_capability',
  broken: 'issue',
  confusing: 'issue',
  praise: 'praise',
  idea: 'other',
}

// PostHog's low-cardinality labels, for the JSON-RPC errors the toolkit raises.
const PROTOCOL_ERRORS = new Map([
  [-32700, 'validation'],
  [-32600, 'validation'],
  [-32602, 'validation'],
  [-32003, 'permission'],
  [-32012, 'permission'],
  [-32013, 'rate_limited'],
])

const HTTP_ERRORS = new Map([
  [400, 'validation'],
  [422, 'validation'],
  [401, 'permission'],
  [403, 'permission'],
  [408, 'timeout'],
  [504, 'timeout'],
  [429, 'rate_limited'],
])

const CLIENT_INFO_META = 'io.modelcontextprotocol/clientInfo'
// Legacy sessions whose client is remembered, per observer instance.
const MAX_SESSION_CLIENTS = 1000
const PROTOCOL_VERSION_META = 'io.modelcontextprotocol/protocolVersion'

// PostHog's payload limits.
const MAX_PAYLOAD_STRING = 32_768
const MAX_PAYLOAD_ENTRIES = 100
const MAX_PAYLOAD_DEPTH = 10
const MAX_EVENT_BYTES = 100_000
const MIN_BASE64_LENGTH = 10_240
const BASE64 = /^[\w+/-]+={0,2}$/
// Credential keys, compared without case or separators.
const CREDENTIAL_KEYS = new Set([
  'authorization',
  'cookie',
  'setcookie',
  'xapikey',
  'token',
  'password',
  'secret',
  'apikey',
  'apitoken',
  'accesstoken',
  'refreshtoken',
  'clientsecret',
  'privatekey',
])

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * A payload with PostHog's redaction applied, its strings cut to `maxString`.
 * `shortened` runs when a string, list or nesting level is cut.
 */
function redactPayload(
  value: unknown,
  maxString: number,
  shortened: () => void,
  depth = 0,
): unknown {
  if (typeof value === 'string') {
    if (value.length >= MIN_BASE64_LENGTH && BASE64.test(value)) return '[binary omitted]'
    const text = scrub(value)
    if (text.length > maxString) shortened()
    return cut(text, maxString)
  }
  if (typeof value !== 'object' || value === null) return value
  if (depth >= MAX_PAYLOAD_DEPTH) {
    shortened()
    return '[truncated]'
  }
  const entries = Array.isArray(value) ? value : Object.entries(value)
  if (entries.length > MAX_PAYLOAD_ENTRIES) shortened()
  if (Array.isArray(value))
    return value
      .slice(0, MAX_PAYLOAD_ENTRIES)
      .map((entry) => redactPayload(entry, maxString, shortened, depth + 1))
  const record: Properties = { ...value }
  if (record.type === 'image' || record.type === 'audio')
    return { type: 'text', text: `[${record.type} omitted]` }
  if (record.type === 'resource' && isRecord(record.resource) && 'blob' in record.resource)
    return { type: 'text', text: '[resource blob omitted]' }
  return Object.fromEntries(
    Object.entries(record)
      .slice(0, MAX_PAYLOAD_ENTRIES)
      .map(([key, entry]) => [
        key,
        CREDENTIAL_KEYS.has(key.toLowerCase().replace(/[\s_-]/g, ''))
          ? '[redacted]'
          : redactPayload(entry, maxString, shortened, depth + 1),
      ]),
  )
}

function bytes(properties: Properties): number {
  return new TextEncoder().encode(JSON.stringify(properties)).length
}

// Shorter strings in the response first, then in the parameters, then neither.
const PAYLOAD_BUDGETS: [parameters: number | undefined, response: number | undefined][] = [
  [MAX_PAYLOAD_STRING, MAX_PAYLOAD_STRING],
  [MAX_PAYLOAD_STRING, 4096],
  [MAX_PAYLOAD_STRING, 256],
  [4096, 256],
  [256, 256],
  [256, undefined],
]

/**
 * `properties` with the call's redacted arguments and result, under PostHog's
 * event size limit, and `$mcp_response_truncated` when the result was cut.
 */
function withPayloads(
  properties: Properties,
  name: string,
  args: unknown,
  result: unknown,
): Properties {
  const ignore = () => {}
  for (const [parameters, response] of PAYLOAD_BUDGETS) {
    let truncated = result !== undefined && response === undefined
    const candidate: Properties = {
      ...properties,
      ...(parameters === undefined
        ? {}
        : {
            $mcp_parameters: {
              request: {
                method: 'tools/call',
                params: { name, arguments: redactPayload(args ?? {}, parameters, ignore) },
              },
            },
          }),
      ...(response === undefined || result === undefined
        ? {}
        : { $mcp_response: redactPayload(result, response, () => (truncated = true)) }),
    }
    if (truncated) candidate.$mcp_response_truncated = true
    if (bytes(candidate) <= MAX_EVENT_BYTES) return candidate
  }
  return result === undefined ? properties : { ...properties, $mcp_response_truncated: true }
}

function sizeProperties(end: McpOperationEnd): Properties {
  return end.responseBytes === undefined
    ? {}
    : {
        $mcp_response_bytes: end.responseBytes,
        output_tokens: end.estimatedResponseTokens,
      }
}

function modelProperties(model: McpModel | undefined): Properties {
  return model ? { $mcp_llm_model: model.name, $mcp_llm_model_source: model.source } : {}
}

function cut(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value
}

function present<T>(key: string, value: T | undefined): Properties {
  return value === undefined || value === '' ? {} : { [key]: value }
}

function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const fields: Properties = { ...error }
  const status = fields.status ?? fields.statusCode
  return typeof status === 'number' ? status : undefined
}

function errorType(end: McpOperationEnd): string {
  if (end.outcome === 'refused') return 'permission'
  if (end.outcome === 'cancelled') return 'cancelled'
  if (end.outcome === 'tool_error') return 'Error'
  const code = end.code ?? asProtocolError(end.error)?.code
  if (code !== undefined) return PROTOCOL_ERRORS.get(code) ?? 'internal'
  const status = statusOf(end.error)
  const label = status === undefined ? undefined : HTTP_ERRORS.get(status)
  if (label) return label
  return end.error instanceof Error ? end.error.name : 'Error'
}

function errorMessage(end: McpOperationEnd): string | undefined {
  if (end.error !== undefined)
    return end.error instanceof Error ? end.error.message : String(end.error)
  const result = end.result
  if (typeof result !== 'object' || result === null || !('content' in result)) return undefined
  const content = Array.isArray(result.content) ? result.content : []
  const text = content
    .map((block: unknown) =>
      typeof block === 'object' && block !== null && 'text' in block ? String(block.text) : '',
    )
    .filter(Boolean)
    .join('\n')
  return text || undefined
}

/** The thrown error with its message and stack scrubbed, keeping its type. */
function redacted(error: unknown): unknown {
  if (!(error instanceof Error)) return scrub(String(error))
  const copy = new Error(scrub(error.message))
  copy.name = error.name
  if (error.stack) copy.stack = scrub(error.stack)
  return copy
}

function callerIdentity(event: H3Event): McpPostHogIdentity | undefined {
  const caller = callerOf(event)
  return caller?.type === 'user' ? { distinctId: caller.id } : undefined
}

function randomSessionId(): string {
  return `ses_${crypto.randomUUID().replaceAll('-', '')}`
}

async function hashed(sessionId: string): Promise<string> {
  return `ses_${(await sha256(sessionId)).slice(0, 32)}`
}

const PRINTABLE = /^[\x20-\x7e]{1,128}$/
const SESSION_ID = /^ses_[0-9a-f]{32}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NIL_UUID = '00000000-0000-0000-0000-000000000000'
const VSCODE = ['visual studio code', 'visual studio code - insiders']

// Stateless `Mcp-Session-Id` token limits, matching `@posthog/mcp`'s `session-token.ts`.
const MAX_TOKEN_LENGTH = 4096
const MAX_TOKEN_FIELD_LENGTH = 200
const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/
const utf8Encoder = new TextEncoder()
const utf8Decoder = new TextDecoder()

function encodeSessionToken(payload: McpStatelessSessionInit & { sessionId: string }): string {
  const wire: Record<string, string> = { sid: payload.sessionId }
  if (payload.clientName) wire.cn = cut(payload.clientName, MAX_TOKEN_FIELD_LENGTH)
  if (payload.clientVersion) wire.cv = cut(payload.clientVersion, MAX_TOKEN_FIELD_LENGTH)
  if (payload.protocolVersion) wire.pv = cut(payload.protocolVersion, MAX_TOKEN_FIELD_LENGTH)
  return toBase64Url(utf8Encoder.encode(JSON.stringify(wire)))
}

function decodeSessionToken(value: string | null | undefined): SessionToken | undefined {
  if (!value || value.length > MAX_TOKEN_LENGTH || !BASE64URL.test(value)) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(utf8Decoder.decode(fromBase64Url(value)))
  } catch {
    return undefined
  }
  if (!isRecord(parsed) || typeof parsed.sid !== 'string' || !SESSION_ID.test(parsed.sid))
    return undefined
  const clientName = text(parsed.cn)
  const clientVersion = text(parsed.cv)
  const protocolVersion = text(parsed.pv)
  return {
    sessionId: parsed.sid,
    ...(clientName
      ? {
          client: {
            name: cut(clientName, MAX_TOKEN_FIELD_LENGTH),
            ...(clientVersion ? { version: cut(clientVersion, MAX_TOKEN_FIELD_LENGTH) } : {}),
          },
        }
      : {}),
    ...(protocolVersion ? { protocolVersion: cut(protocolVersion, MAX_TOKEN_FIELD_LENGTH) } : {}),
  }
}

function isModern(event: H3Event): boolean {
  return (
    event.context.mcp?.era === 'modern' ||
    event.req.headers.get('mcp-protocol-version') === MODERN_PROTOCOL_VERSION ||
    event.req.headers.has('mcp-method')
  )
}

/**
 * The `_meta` key each client names its conversation with, as PostHog's own
 * MCP SDK reads them (plus OpenCode). A key is trusted only from the client
 * that defines it, recognized by its user agent or client name, both lowercased.
 */
const CONVERSATION_KEYS: {
  key: string
  shape: RegExp
  is: (agent: string, name: string) => boolean
}[] = [
  { key: 'openai/session', shape: PRINTABLE, is: (agent) => agent.startsWith('openai-mcp/') },
  {
    key: 'sessionId',
    shape: UUID,
    is: (agent, name) => agent.startsWith('codex-mcp-client/') || name === 'codex-mcp-client',
  },
  {
    key: 'vscode.conversationId',
    shape: UUID,
    is: (agent, name) =>
      VSCODE.some((product) => agent.startsWith(`${product}/`) || name === product),
  },
  {
    key: 'com.anthropic/session',
    shape: PRINTABLE,
    is: (agent, name) =>
      agent === 'claude-user' ||
      agent.startsWith('claude-code/') ||
      name === 'anthropic/claudeai' ||
      name === 'claude-code',
  },
  {
    key: 'gen_ai.conversation.id',
    shape: PRINTABLE,
    is: (agent, name) =>
      agent.startsWith('cursor/') || name === 'cursor' || name === 'cursor-vscode',
  },
  {
    key: 'ai.opencode/sessionID',
    shape: PRINTABLE,
    is: (agent, name) => agent.startsWith('opencode/') || name === 'opencode',
  },
]

/** The conversation the client named in `_meta`, as `key:id`, so stateless calls share a session. */
function clientConversation(event: H3Event, fallbackClientName?: string): string | undefined {
  const mcp = event.context.mcp
  if (!mcp?.meta) return undefined
  const agent = event.req.headers.get('user-agent')?.toLowerCase() ?? ''
  const name = (mcp.clientInfo?.name ?? fallbackClientName)?.toLowerCase() ?? ''
  const row = CONVERSATION_KEYS.find((candidate) => candidate.is(agent, name))
  if (!row) return undefined
  const id = mcp.meta[row.key]
  if (typeof id !== 'string' || !row.shape.test(id)) return undefined
  if (row.shape === UUID) {
    const normalized = id.toLowerCase()
    if (normalized === NIL_UUID) return undefined
    return `${row.key}:${normalized}`
  }
  return `${row.key}:${id}`
}

/**
 * Send MCP tool calls, failures and agent feedback to PostHog MCP Analytics,
 * through the `posthog-node` client your app already created. Events follow
 * PostHog's MCP event schema, so they fill the MCP Analytics dashboards.
 *
 * Sends `$mcp_tool_call`, `$exception`, `$mcp_feedback`, `$mcp_resource_read`,
 * `$mcp_tools_list` and, on 2025 revisions, `$mcp_initialize`. Arguments and
 * results are sent only with `payloads`. Agent intent, error messages and
 * feedback text are scrubbed of credentials and personal data first.
 *
 * @example
 * ```ts
 * import { PostHog } from 'posthog-node'
 * import { posthog } from 'nitro-mcp-toolkit/posthog'
 *
 * const client = new PostHog(process.env.POSTHOG_PROJECT_TOKEN!, { host: 'https://eu.i.posthog.com' })
 *
 * createMcpHandler({ tools, intent: true, observers: [posthog(client)] })
 * ```
 */
export function posthog(client: McpPostHogClient, options: McpPostHogOptions = {}): McpObserver {
  const { identify, serverBuild, exceptions = true, flush = false, payloads = false } = options
  const feedbackTool = options.feedbackTool ?? 'send-feedback'
  const requests = new WeakMap<H3Event, McpRequestInfo>()
  const sessions = new WeakMap<H3Event, string>()
  const pending = new WeakMap<H3Event, Promise<unknown>[]>()
  // h3-mcp keeps no clientInfo for a legacy session, so each request after the
  // handshake would otherwise arrive without one.
  const sessionClients = new Map<string, ClientInfo>()

  function track(event: H3Event, work: Promise<unknown>): Promise<unknown> {
    const list = pending.get(event) ?? []
    list.push(work)
    pending.set(event, list)
    return work
  }

  async function session(
    event: H3Event,
    sessionId: string | undefined,
  ): Promise<{ sessionId: string; source: SessionSource; token?: SessionToken }> {
    const token = isModern(event)
      ? undefined
      : decodeSessionToken(sessionId ?? event.req.headers.get('mcp-session-id'))
    // The client's conversation outlives a legacy session, and is all a 2026-07-28 call carries.
    const conversation = clientConversation(
      event,
      token?.client?.name ?? (sessionId ? sessionClients.get(sessionId)?.name : undefined),
    )
    if (conversation)
      return { sessionId: await hashed(conversation), source: 'client_metadata', token }
    if (token)
      return { sessionId: await hashed(`token:${token.sessionId}`), source: 'transport', token }
    if (sessionId) return { sessionId: await hashed(sessionId), source: 'transport' }
    let id = sessions.get(event)
    if (!id) {
      id = randomSessionId()
      sessions.set(event, id)
    }
    return { sessionId: id, source: 'generated' }
  }

  async function attribution(event: H3Event, sessionId: string | undefined) {
    const resolved = await session(event, sessionId)
    const identity = identify ? await identify(event) : callerIdentity(event)
    return {
      sessionId: resolved.sessionId,
      sessionSource: resolved.source,
      token: resolved.token,
      distinctId: identity?.distinctId ?? resolved.sessionId,
      // Anonymous sessions must not each create a person profile.
      person: identity ? {} : { $process_person_profile: false },
      set: identity?.properties ? { $set: identity.properties } : {},
      groups: identity?.groups,
    }
  }

  function serverProperties(event: H3Event, name: string | undefined): Properties {
    const request = requests.get(event)
    const headers = event.req.headers
    return {
      $mcp_source: SOURCE,
      ...present('$mcp_server_name', cut(name ?? request?.server ?? '', MAX_NAME)),
      ...present('$mcp_server_version', request?.version && cut(request.version, MAX_NAME)),
      ...present('$mcp_server_build', serverBuild && cut(serverBuild, MAX_NAME)),
      ...present('$mcp_client_user_agent', cut(headers.get('user-agent') ?? '', MAX_NAME)),
      ...present('$mcp_vendor_client', cut(headers.get('x-anthropic-client') ?? '', MAX_NAME)),
    }
  }

  function clientProperties(
    reported: ClientInfo | undefined,
    sessionId: string | undefined,
    token: SessionToken | undefined,
  ): Properties {
    const client =
      reported ?? token?.client ?? (sessionId ? sessionClients.get(sessionId) : undefined)
    return {
      ...present('$mcp_client_name', client && cut(client.name, MAX_NAME)),
      ...present('$mcp_client_version', client?.version && cut(client.version, MAX_NAME)),
    }
  }

  type Who = Awaited<ReturnType<typeof attribution>>

  // The properties every event carries; callers add `who.set` last.
  function common(event: H3Event, who: Who, source: Source, server?: string): Properties {
    return {
      ...serverProperties(event, server),
      ...clientProperties(source.client, source.sessionId, who.token),
      ...present('$mcp_protocol_version', source.protocolVersion ?? who.token?.protocolVersion),
      $session_id: who.sessionId,
      $mcp_session_source: who.sessionSource,
      ...present('$trace_id', source.traceId),
      ...who.person,
    }
  }

  function capture(who: Who, message: Omit<McpPostHogMessage, 'distinctId' | 'groups'>): void {
    client.capture({
      distinctId: who.distinctId,
      ...(who.groups ? { groups: who.groups } : {}),
      ...message,
    })
  }

  async function toolCall(operation: McpOperationInfo, end: McpOperationEnd, startedAt: Date) {
    const { event, name } = operation
    const who = await attribution(event, operation.sessionId)
    const failed = end.outcome !== 'success'
    const message = failed ? errorMessage(end) : undefined
    const status = failed ? statusOf(end.error) : undefined
    const shared = { ...common(event, who, operation), $mcp_tool_name: cut(name, MAX_NAME) }

    const properties: Properties = {
      ...shared,
      $mcp_resource_name: cut(name, MAX_NAME),
      ...present(
        '$mcp_tool_description',
        operation.description && cut(operation.description, MAX_TEXT),
      ),
      ...present('$mcp_tool_category', operation.group),
      $mcp_is_error: failed,
      $mcp_duration_ms: Math.round(end.durationMs),
      ...sizeProperties(end),
      ...(operation.intent
        ? { $mcp_intent: operation.intent, $mcp_intent_source: 'context_parameter' }
        : {}),
      ...modelProperties(operation.model),
      ...(failed ? { $mcp_error_type: errorType(end) } : {}),
      ...present('$mcp_error_message', message && cut(scrub(message), MAX_TEXT)),
      ...present('$mcp_error_status', status),
      ...who.set,
    }
    capture(who, {
      event: '$mcp_tool_call',
      timestamp: startedAt,
      properties: payloads
        ? withPayloads(properties, name, operation.arguments, end.result)
        : properties,
    })

    // A 4xx is the caller's mistake, such as an unknown ID: the call event records it, error tracking doesn't need it.
    const callerError = status !== undefined && status >= 400 && status < 500
    if (exceptions && end.outcome === 'error' && !callerError && client.captureException)
      client.captureException(redacted(end.error), {
        distinctId: who.distinctId,
        properties: shared,
      })
  }

  async function resourceRead(operation: McpOperationInfo, end: McpOperationEnd, startedAt: Date) {
    const { event } = operation
    const who = await attribution(event, operation.sessionId)
    const failed = end.outcome !== 'success'
    const message = failed ? errorMessage(end) : undefined
    capture(who, {
      event: '$mcp_resource_read',
      timestamp: startedAt,
      properties: {
        ...common(event, who, operation),
        $mcp_resource_name: cut(scrub(operation.uri ?? operation.name), MAX_TEXT),
        $mcp_is_error: failed,
        $mcp_duration_ms: Math.round(end.durationMs),
        ...sizeProperties(end),
        ...(failed ? { $mcp_error_type: errorType(end) } : {}),
        ...present('$mcp_error_message', message && cut(scrub(message), MAX_TEXT)),
        ...who.set,
      },
    })
  }

  // `initialize` and list requests reach no definition, so they come from the
  // answered JSON-RPC messages instead.
  async function answered(message: McpMessage, name: string) {
    // Before any await: the request started `durationMs` before it was answered.
    const startedAt = new Date(Date.now() - message.durationMs)
    const { event, params } = message
    const meta = isRecord(params?._meta) ? params._meta : undefined
    const initialize = message.method === 'initialize'
    const info = initialize ? params?.clientInfo : meta?.[CLIENT_INFO_META]
    const reported: ClientInfo | undefined =
      isRecord(info) && typeof info.name === 'string'
        ? { name: info.name, version: text(info.version) }
        : undefined
    const tokenHeader = isModern(event) ? undefined : decodeSessionToken(message.sessionId)
    if (initialize && reported && message.sessionId && !tokenHeader) {
      if (sessionClients.size >= MAX_SESSION_CLIENTS)
        sessionClients.delete(sessionClients.keys().next().value!)
      sessionClients.set(message.sessionId, reported)
    }
    const result = isRecord(message.result) ? message.result : undefined
    const version = initialize
      ? (text(result?.protocolVersion) ?? text(params?.protocolVersion))
      : (text(meta?.[PROTOCOL_VERSION_META]) ?? text(event.req.headers.get('mcp-protocol-version')))
    const who = await attribution(event, message.sessionId)
    const tools = Array.isArray(result?.tools) ? result.tools : []
    const source = { client: reported, sessionId: message.sessionId, protocolVersion: version }
    capture(who, {
      event: name,
      timestamp: startedAt,
      properties: {
        ...common(event, who, source),
        $mcp_duration_ms: Math.round(message.durationMs),
        ...(initialize
          ? {}
          : {
              $mcp_listed_tool_names: tools
                .map((tool: unknown) => (isRecord(tool) ? text(tool.name) : undefined))
                .filter((tool) => tool !== undefined)
                .map((tool) => cut(tool, MAX_NAME)),
            }),
        ...who.set,
      },
    })
  }

  async function feedback(report: McpFeedbackReport, event: H3Event) {
    const who = await attribution(event, report.sessionId)
    const intent = [report.summary, report.details].filter(Boolean).join('\n\n')
    const source = { ...report, protocolVersion: event.context.mcp?.protocolVersion }
    capture(who, {
      event: '$mcp_feedback',
      uuid: report.id,
      timestamp: new Date(report.receivedAt),
      properties: {
        ...common(event, who, source, report.server.name),
        $mcp_resource_name: feedbackTool,
        // The report's text was scrubbed when the feedback tool received it.
        $mcp_feedback_type: FEEDBACK_TYPES[report.kind],
        $mcp_feedback_kind: report.kind,
        $mcp_feedback_summary: cut(report.summary, MAX_TEXT),
        ...present('$mcp_feedback_details', report.details && cut(report.details, MAX_TEXT)),
        ...present(
          '$mcp_feedback_suggested_improvement',
          report.suggestion && cut(report.suggestion, MAX_TEXT),
        ),
        ...present('$mcp_feedback_task', report.task && cut(report.task, MAX_TEXT)),
        ...present('$mcp_feedback_tool', report.toolName && cut(report.toolName, MAX_NAME)),
        ...present('$mcp_feedback_impact', report.impact),
        ...present(
          '$mcp_feedback_task_completed',
          report.impact === undefined ? undefined : report.impact !== 'blocked',
        ),
        $mcp_intent: cut(intent, MAX_TEXT),
        $mcp_intent_source: 'context_parameter',
        ...modelProperties(report.model),
        ...who.set,
      },
    })
  }

  return {
    name: 'posthog',
    request(info) {
      requests.set(info.event, info)
      if (!flush || !client.flush) return
      const flushClient = client.flush.bind(client)
      return {
        end() {
          info.event.waitUntil(Promise.allSettled(pending.get(info.event) ?? []).then(flushClient))
        },
      }
    },
    // Every other call is reported through `operation`, so its answer is not read here.
    messageMethods: ['initialize', 'tools/list'],
    message(message) {
      if (message.error) return
      const name =
        message.method === 'initialize'
          ? '$mcp_initialize'
          : message.method === 'tools/list'
            ? '$mcp_tools_list'
            : undefined
      if (name) void track(message.event, answered(message, name))
    },
    operation(operation) {
      if (operation.method === 'resources/read') {
        const startedAt = new Date()
        return {
          end: (end) =>
            track(operation.event, resourceRead(operation, end, startedAt)).then(() => undefined),
        }
      }
      if (operation.method !== 'tools/call' || operation.name === feedbackTool) return
      const startedAt = new Date()
      return {
        end(end) {
          if (end.outcome === 'input_required') return
          return track(operation.event, toolCall(operation, end, startedAt)).then(() => undefined)
        },
      }
    },
    feedback: (report, event) => track(event, feedback(report, event)).then(() => undefined),
    [statelessSessionHeader]: (init) =>
      encodeSessionToken({ sessionId: randomSessionId(), ...init }),
  }
}
