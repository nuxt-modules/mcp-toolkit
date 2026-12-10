import { ENGINE_MAX_BODY_SIZE, peekBody } from './cancellation.ts'
import { errorGuidance } from './errors.ts'
import { estimateTokens, rejection } from './observe.ts'
import { readMessages } from './stream.ts'
import { vercelTracer } from './vercel-telemetry.ts'
import type { H3Event } from 'h3'
import type { McpObserver, McpOperationEnd, McpOperationInfo } from './observe.ts'

// The slice of the OpenTelemetry API the spans need, read from its global
// registry so the toolkit carries no dependency on `@opentelemetry/api`.

/** @internal */
export interface McpTraceContext {
  getValue(key: symbol): unknown
  setValue(key: symbol, value: unknown): McpTraceContext
}

/** @internal */
export interface McpSpanContext {
  traceId: string
  spanId: string
  traceFlags: number
  isRemote?: boolean
}

/** @internal */
export interface McpSpan {
  spanContext(): McpSpanContext
  setAttribute(key: string, value: string | number): unknown
  setStatus(status: { code: number }): unknown
  updateName(name: string): unknown
  recordException(exception: Error): unknown
  end(): void
}

/** The tracer methods the toolkit calls, which any OpenTelemetry `Tracer` has. */
export interface McpTracer {
  startSpan(
    name: string,
    options: { kind: number; startTime: number; links: { context: McpSpanContext }[] },
    context?: McpTraceContext,
  ): McpSpan
}

interface Carrier<T> {
  get(carrier: T, key: string): string | undefined
  keys(carrier: T): string[]
}

interface OpenTelemetry {
  trace?: { getTracer(name: string): McpTracer }
  context?: { active(): McpTraceContext; with<T>(context: McpTraceContext, next: () => T): T }
  propagation?: {
    extract<T>(context: McpTraceContext, carrier: T, getter: Carrier<T>): McpTraceContext
  }
}

type Capture = boolean | ((value: unknown, operation: McpOperationInfo) => unknown)

export interface McpTracingOptions {
  /** @default the registered provider's `nitro-mcp-toolkit` tracer */
  tracer?: McpTracer
  /** Low-cardinality name for this endpoint, written as `vercel.rpc.route`. @default 'mcp' */
  route?: string
  /**
   * Record arguments as `gen_ai.tool.call.arguments` (or `gen_ai.prompt.variables`),
   * and a resource's URI as `mcp.resource.uri`. Arguments are user data: pass a
   * function to redact them first.
   *
   * @default false
   */
  captureArguments?: Capture
  /** Record a tool's result as `gen_ai.tool.call.result`. @default false */
  captureResult?: Capture
}

const API_KEY = Symbol.for('opentelemetry.js.api.1')
const SPAN_KEY = Symbol.for('OpenTelemetry Context Key SPAN')
const SPAN_KIND_SERVER = 1
const STATUS_ERROR = 2
const MAX_REQUEST_ID_LENGTH = 128
const PROTOCOL_VERSION_META = 'io.modelcontextprotocol/protocolVersion'
const CLIENT_INFO_META = 'io.modelcontextprotocol/clientInfo'
const URL_ELICITATION_REQUIRED = -32042

const MCP_METHODS = new Set([
  'initialize',
  'server/discover',
  'ping',
  'tools/list',
  'tools/call',
  'resources/list',
  'resources/read',
  'resources/templates/list',
  'resources/subscribe',
  'resources/unsubscribe',
  'prompts/list',
  'prompts/get',
  'completion/complete',
  'logging/setLevel',
  'notifications/initialized',
  'notifications/cancelled',
  'notifications/roots/list_changed',
  'notifications/progress',
  'notifications/tasks/status',
  'tasks/get',
  'tasks/result',
  'tasks/list',
  'tasks/cancel',
  'subscriptions/listen',
  'events/list',
  'events/poll',
  'events/subscribe',
  'events/unsubscribe',
])

const TARGETS: Record<string, string> = {
  'tools/call': 'gen_ai.tool.name',
  'prompts/get': 'gen_ai.prompt.name',
}

const REQUEST_ERRORS = new Map([
  [-32700, 'invalid_request'],
  [-32600, 'invalid_request'],
  [-32601, 'not_found'],
  [-32602, 'invalid_request'],
  [-32002, 'not_found'],
  [-32003, 'forbidden'],
  [-32004, 'not_found'],
  [-32021, 'invalid_request'],
  // MCP Events (SEP-3415): NotFound and Forbidden.
  [-32023, 'not_found'],
  [-32024, 'forbidden'],
  [-32022, 'invalid_request'],
  [-32011, 'not_found'],
  [-32012, 'forbidden'],
  [-32013, 'rate_limited'],
  [-32014, 'invalid_request'],
  [-32015, 'invalid_request'],
])

// Each traced request's operation spans by JSON-RPC id, shared across handlers.
const operationSpans = new WeakMap<H3Event, (requestId: unknown) => McpSpan | undefined>()

/**
 * The trace an operation belongs to: the trace of its MCP span when the
 * request is traced, otherwise the one the client sent in `_meta.traceparent`.
 *
 * @internal
 */
export function operationTraceId(event: H3Event): string | undefined {
  const mcp = event.context.mcp
  const span = guard(() => operationSpans.get(event)?.(mcp?.requestId))
  return span?.spanContext().traceId ?? traceparent(mcp?.trace?.traceparent)?.traceId
}

const SERVER_FAILURES = new Set(['execution_failure', 'tool_error'])

// What a tool's thrown 4xx H3 or evlog error says about the caller's request.
const CALLER_ERRORS = new Map([
  [401, 'forbidden'],
  [403, 'forbidden'],
  [404, 'not_found'],
  [410, 'not_found'],
  [429, 'rate_limited'],
])

function callerError(status: number | undefined): string | undefined {
  if (status === undefined || status < 400 || status >= 500) return undefined
  return CALLER_ERRORS.get(status) ?? 'invalid_request'
}

// The client vocabulary Vercel's MCP observability groups by. Raw user agents
// are never recorded.
const SPECIFIC_CLIENTS: [RegExp, string][] = [
  [/claude-code/i, 'claude-code'],
  [/codex/i, 'codex'],
  [/Visual Studio Code|\bvscode\b|copilot/i, 'vscode'],
  [/windsurf|codeium/i, 'windsurf'],
  [/gemini/i, 'gemini'],
  [/grok/i, 'grok'],
  [/hermes-agent|nousresearch/i, 'hermes'],
  [/opencode/i, 'opencode'],
  [/perplexity/i, 'perplexity'],
  [/mcp-inspector|modelcontextprotocol\/inspector/i, 'mcp-inspector'],
]
const USER_AGENTS: [RegExp, string][] = [
  [/^Claude-User\b/i, 'claude'],
  [/^openai-mcp\b/i, 'chatgpt'],
  [/^Cursor\b/i, 'cursor'],
  [/^Muse\b/i, 'muse'],
  [/^v0\b/i, 'v0'],
  [/^Devin\b/i, 'devin'],
  [/^omp\b/i, 'omp'],
  // GitHub Copilot's CLI and agent (`github/cli`, `github/autopilot`), grouped with Copilot in VS Code.
  [/^github\//i, 'vscode'],
]
const CLIENT_HOSTS: [RegExp, string][] = [
  [/(^|\.)claude\.ai$/, 'claude'],
  [/(^|\.)(chatgpt|openai)\.com$/, 'chatgpt'],
  [/(^|\.)v0\.(app|dev)$/, 'v0'],
]
// An SDK or runtime names what made the request, not the product built on it,
// so these are checked last, after the client ID and `clientInfo` had their chance.
const RUNTIMES: [RegExp, string][] = [
  [/^ai-sdk\b/i, 'ai-sdk'],
  [/^(node|undici|node-fetch|axios)\b/i, 'node'],
  [/^(python-httpx2?|python-requests|python-urllib|aiohttp)\b/i, 'python'],
  [/^Go-http-client\b/i, 'go'],
  [/^Bun\b/i, 'bun'],
  [/^Deno\b/i, 'deno'],
  [/^zig\b/i, 'zig'],
  [/^curl\b/i, 'curl'],
  [/^(okhttp|Java)\b/i, 'java'],
]

const TRACEPARENT = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/

const headerCarrier: Carrier<Headers> = {
  get: (headers, key) => headers.get(key) ?? undefined,
  keys: (headers) => [...headers.keys()],
}
const metaCarrier: Carrier<Record<string, unknown>> = {
  get: (meta, key) => (typeof meta[key] === 'string' ? meta[key] : undefined),
  keys: (meta) => Object.keys(meta),
}

function firstMatch(rules: [RegExp, string][], candidate: string | undefined) {
  if (candidate) for (const [pattern, name] of rules) if (pattern.test(candidate)) return name
  return undefined
}

/** @internal */
export function mcpClientName(
  userAgent: string | null,
  clientId: unknown,
  clientInfoName?: string,
): string {
  const agent = userAgent?.slice(0, 256)
  const info = clientInfoName?.slice(0, 256)
  let url: URL | undefined
  if (typeof clientId === 'string' && /^https:\/\//i.test(clientId) && URL.canParse(clientId))
    url = new URL(clientId)
  return (
    firstMatch(SPECIFIC_CLIENTS, agent) ??
    firstMatch(USER_AGENTS, agent) ??
    firstMatch(SPECIFIC_CLIENTS, url && `${url.hostname}${url.pathname}`) ??
    firstMatch(CLIENT_HOSTS, url?.hostname) ??
    firstMatch(SPECIFIC_CLIENTS, info) ??
    firstMatch(USER_AGENTS, info) ??
    firstMatch(RUNTIMES, agent) ??
    'other'
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function dated(value: unknown): string | undefined {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined
}

function clientTrace(meta: Record<string, unknown> | undefined): McpSpanContext | undefined {
  return traceparent(meta?.traceparent)
}

function traceparent(value: unknown): McpSpanContext | undefined {
  const match = typeof value === 'string' && TRACEPARENT.exec(value.trim())
  if (!match) return undefined
  const [, version, traceId, spanId, flags] = match
  if (version === 'ff' || /^0+$/.test(traceId!) || /^0+$/.test(spanId!)) return undefined
  return { traceId: traceId!, spanId: spanId!, traceFlags: parseInt(flags!, 16), isRemote: true }
}

function captured(capture: Capture | undefined, value: unknown, operation: McpOperationInfo) {
  if (!capture || value === undefined) return undefined
  const kept = capture === true ? value : capture(value, operation)
  return kept === undefined ? undefined : JSON.stringify(kept)
}

function report(error: unknown): void {
  console.error('[nitro-mcp-toolkit] MCP tracing failed:', error)
}

interface Message {
  method: string
  id?: string | number
  name?: string
  meta?: Record<string, unknown>
  /** `clientInfo.name`, from `initialize` or a 2026-07-28 request's `_meta`. */
  client?: string
  startTime: number
  span?: McpSpan
  /** The HTTP status of the error a tool threw, when it carried one. */
  thrownStatus?: number
  /** The parent context with this message's span set, once it started. */
  active?: McpTraceContext
  settled?: McpOperationEnd['outcome']
  /** The results' size, summed over every definition callback the message ran. */
  responseBytes?: number
  done: boolean
}

interface Trace {
  event: H3Event
  tracer: McpTracer
  api: OpenTelemetry
  parent?: McpTraceContext
  /** Whether `parent` carries a span: the platform's, or one the HTTP request continued. */
  inbound: boolean
  protocolVersion?: string
  messages: Message[]
}

interface Answer {
  result?: { isError?: unknown; resultType?: unknown; protocolVersion?: unknown }
  error?: { code?: unknown }
}

function readMessage(value: unknown, startTime: number): Message | undefined {
  if (!isRecord(value) || typeof value.method !== 'string') return undefined
  const params = isRecord(value.params) ? value.params : undefined
  const meta = isRecord(params?._meta) ? params._meta : undefined
  const info = value.method === 'initialize' ? params?.clientInfo : meta?.[CLIENT_INFO_META]
  const client = isRecord(info) && typeof info.name === 'string' ? info.name : undefined
  return {
    method: MCP_METHODS.has(value.method) ? value.method : 'other',
    ...(typeof value.id === 'string' || typeof value.id === 'number' ? { id: value.id } : {}),
    ...(typeof params?.name === 'string' ? { name: params.name } : {}),
    ...(meta ? { meta } : {}),
    ...(client ? { client } : {}),
    startTime,
    done: false,
  }
}

function pending(trace: Trace, id: unknown): Message | undefined {
  return trace.messages.find((message) => !message.done && message.id === id)
}

function startSpan(trace: Trace, message: Message): McpSpan {
  if (message.span) return message.span
  const link = clientTrace(message.meta)
  let parent = trace.parent
  let links = link ? [{ context: link }] : []
  // With no request-level trace to join, continue the client's own instead.
  if (link && !trace.inbound && parent && trace.api.propagation) {
    parent = trace.api.propagation.extract(parent, message.meta!, metaCarrier)
    links = []
  }
  const span = trace.tracer.startSpan(
    message.method,
    { kind: SPAN_KIND_SERVER, startTime: message.startTime, links },
    parent,
  )
  message.span = span
  if (parent) message.active = parent.setValue(SPAN_KEY, span)
  return span
}

/** The engine's own POST limits, `undefined` where it has none. */
interface TracedLimits {
  maxBodySize: number | undefined
  maxBatchSize: number | undefined
}

type Outcome = { outcome: string; errorType?: string; code?: number }

function outcomeOf(
  message: Message,
  answer: Answer | undefined,
  status: number,
  cancelled: boolean,
): Outcome {
  if (message.id === undefined && status < 400) return { outcome: 'success' }
  if (message.settled === 'cancelled' || (!answer && cancelled))
    return { outcome: 'request_error', errorType: 'cancelled' }
  if (!answer) {
    return status >= 400 && status < 500
      ? { outcome: 'request_error', errorType: 'invalid_request' }
      : { outcome: 'execution_failure', errorType: 'internal_error' }
  }
  if (answer.error) {
    const code = typeof answer.error.code === 'number' ? answer.error.code : undefined
    if (code === URL_ELICITATION_REQUIRED) return { outcome: 'input_required', code }
    const errorType = code === undefined ? undefined : REQUEST_ERRORS.get(code)
    return errorType
      ? { outcome: 'request_error', errorType, code }
      : { outcome: 'execution_failure', errorType: 'internal_error', code }
  }
  if (answer.result?.resultType === 'input_required') return { outcome: 'input_required' }
  if (message.method !== 'tools/call' || answer.result?.isError !== true)
    return { outcome: 'success' }
  if (message.settled === 'tool_error') return { outcome: 'tool_error', errorType: 'tool_error' }
  // A failed call the tool never saw was refused by input validation.
  if (message.settled === undefined)
    return { outcome: 'request_error', errorType: 'invalid_request' }
  const refused = callerError(message.thrownStatus)
  if (refused) return { outcome: 'request_error', errorType: refused }
  return { outcome: 'execution_failure', errorType: 'internal_error' }
}

/**
 * Built-in MCP tracing: one OpenTelemetry server span per JSON-RPC message,
 * written through whichever provider the app registered. With none, spans go
 * straight to Vercel's request telemetry on Vercel, and nowhere elsewhere.
 *
 * @internal
 */
export function createTracing(
  options: McpTracingOptions,
  authenticated: boolean,
  /** Whether the endpoint serves the tool or prompt a message names. */
  serves: (method: string, name: string) => boolean,
) {
  const { route = 'mcp' } = options
  const traces = new WeakMap<H3Event, Trace>()

  function finish(
    trace: Trace,
    message: Message,
    answer: Answer | undefined,
    status: number,
    cancelled: boolean,
  ) {
    message.done = true
    const { outcome, errorType, code } = outcomeOf(message, answer, status, cancelled)
    const span = startSpan(trace, message)
    // Name only what the endpoint serves, so a refused call still counts
    // against its tool while invented names never reach the span.
    const target =
      TARGETS[message.method] && message.name && serves(message.method, message.name)
        ? message.name
        : undefined
    const id = message.id === undefined ? undefined : String(message.id)
    const protocolVersion =
      message.method === 'initialize'
        ? dated(answer?.result?.protocolVersion)
        : (dated(message.meta?.[PROTOCOL_VERSION_META]) ?? trace.protocolVersion)
    const oauth = trace.event.context.oauth
    const attributes: Record<string, string | undefined> = {
      'mcp.method.name': message.method,
      'vercel.rpc.route': route,
      'vercel.rpc.client.name': mcpClientName(
        trace.event.req.headers.get('user-agent'),
        oauth?.client_id ?? oauth?.azp,
        message.client,
      ),
      // Requests refused at the door get no span, so every traced one passed.
      'vercel.rpc.auth.outcome': authenticated ? 'authorized' : 'anonymous',
      'vercel.rpc.outcome': outcome,
      'gen_ai.operation.name': message.method === 'tools/call' ? 'execute_tool' : undefined,
      'jsonrpc.request.id': id && id.length <= MAX_REQUEST_ID_LENGTH ? id : undefined,
      'mcp.protocol.version': protocolVersion,
      'error.type': errorType,
      'rpc.response.status_code': code === undefined ? undefined : String(code),
    }
    for (const [key, value] of Object.entries(attributes))
      if (value !== undefined) span.setAttribute(key, value)
    if (message.responseBytes !== undefined) {
      span.setAttribute('mcp.response.bytes', message.responseBytes)
      span.setAttribute('mcp.response.estimated_tokens', estimateTokens(message.responseBytes))
    }
    if (target) {
      span.setAttribute(TARGETS[message.method]!, target)
      span.updateName(`${message.method} ${target}`)
    }
    if (SERVER_FAILURES.has(outcome)) span.setStatus({ code: STATUS_ERROR })
    span.end()
  }

  function finishAll(trace: Trace, status: number, cancelled: boolean) {
    for (const message of trace.messages)
      if (!message.done) finish(trace, message, undefined, status, cancelled)
    traces.delete(trace.event)
  }

  function answered(trace: Trace, value: unknown, status: number) {
    if (!isRecord(value) || 'method' in value || !('result' in value || 'error' in value)) return
    const message = pending(trace, value.id)
    if (message) finish(trace, message, value, status, false)
  }

  function respond(trace: Trace, response: Response): Response {
    const { status } = response
    if (rejection(status, trace.event)) {
      traces.delete(trace.event)
      return response
    }
    for (const message of trace.messages)
      if (message.id === undefined) finish(trace, message, undefined, status, false)
    return readMessages(
      response,
      (value) => guard(() => answered(trace, value, status)),
      (cancelled) => guard(() => finishAll(trace, status, cancelled)),
    )
  }

  async function begin(
    event: H3Event,
    tracer: McpTracer,
    api: OpenTelemetry,
    limits: TracedLimits,
  ): Promise<Trace | undefined> {
    // Tracing reads before origin and auth run, so it never reads unbounded.
    const body = await peekBody(event, limits.maxBodySize ?? ENGINE_MAX_BODY_SIZE)
    // The engine refuses a batch over its limit; tracing does not span each entry.
    if (
      Array.isArray(body) &&
      limits.maxBatchSize !== undefined &&
      body.length > limits.maxBatchSize
    )
      return undefined
    const startTime = Date.now()
    const messages = (Array.isArray(body) ? body : [body])
      .map((value) => readMessage(value, startTime))
      .filter((message) => message !== undefined)
    if (!messages.length) return undefined
    const active = api.context?.active()
    const parent =
      active && api.propagation
        ? api.propagation.extract(active, event.req.headers, headerCarrier)
        : active
    return {
      event,
      tracer,
      api,
      parent,
      inbound: parent?.getValue(SPAN_KEY) !== undefined,
      protocolVersion: dated(event.req.headers.get('mcp-protocol-version')),
      messages,
    }
  }

  const observer: McpObserver = {
    name: 'tracing',
    operation(info) {
      const trace = traces.get(info.event)
      const message = trace && pending(trace, info.requestId)
      if (!trace || !message) return
      const span = startSpan(trace, message)
      const args = captured(options.captureArguments, info.arguments, info)
      if (args !== undefined)
        span.setAttribute(
          info.kind === 'prompt' ? 'gen_ai.prompt.variables' : 'gen_ai.tool.call.arguments',
          args,
        )
      if (info.uri && options.captureArguments) span.setAttribute('mcp.resource.uri', info.uri)
      if (info.intent) span.setAttribute('mcp.tool.intent', info.intent)
      if (info.model) span.setAttribute('mcp.client.model', info.model.name)
      const { active } = message
      const manager = trace.api.context
      return {
        ...(active && manager ? { run: <T>(next: () => T) => manager.with(active, next) } : {}),
        end(end) {
          // A list call may run several template callbacks; keep the worst.
          if (message.settled === undefined || message.settled === 'success')
            message.settled = end.outcome
          if (end.outcome === 'error') message.thrownStatus = errorGuidance(end.error)?.status
          if (end.outcome === 'error' && end.error instanceof Error) span.recordException(end.error)
          if (end.responseBytes !== undefined)
            message.responseBytes = (message.responseBytes ?? 0) + end.responseBytes
          if (end.outcome !== 'success' || info.method !== 'tools/call') return
          const result = captured(options.captureResult, end.result, info)
          if (result !== undefined) span.setAttribute('gen_ai.tool.call.result', result)
        },
      }
    },
  }

  return {
    observer,
    /** Serve one request through `next`, tracing its messages when a tracer is registered. */
    async serve(
      event: H3Event,
      next: (event: H3Event) => Promise<Response>,
      limits: TracedLimits,
    ): Promise<Response> {
      if (event.req.method !== 'POST') return next(event)
      const api: OpenTelemetry = Reflect.get(globalThis, API_KEY) ?? {}
      const tracer =
        options.tracer ??
        api.trace?.getTracer('nitro-mcp-toolkit') ??
        vercelTracer(traceparent(event.req.headers.get('traceparent')))
      if (!tracer) return next(event)

      const trace = await begin(event, tracer, api, limits).catch((error: unknown) => {
        report(error)
        return undefined
      })
      if (!trace) return next(event)
      traces.set(event, trace)
      // Started before the operation runs, so every observer reads the same trace.
      operationSpans.set(event, (id) => {
        const message = pending(trace, id)
        return message && startSpan(trace, message)
      })

      let response: Response
      try {
        response = await next(event)
      } catch (error) {
        guard(() => finishAll(trace, 500, false))
        throw error
      }
      return guard(() => respond(trace, response)) ?? response
    },
  }
}

function guard<T>(run: () => T): T | undefined {
  try {
    return run()
  } catch (error) {
    report(error)
    return undefined
  }
}
