import { asProtocolError } from './errors.ts'
import { intentOf, modelOf } from './intent.ts'
import { isInputRequired, thrownErrors } from './results.ts'
import { insufficientScope } from './scopes.ts'
import { operationTraceId } from './tracing.ts'
import { callerOf } from './caller.ts'
import type { H3Event } from 'h3'
import type {
  CallToolResult,
  Implementation,
  InputRequiredResult,
  ToolAnnotations,
} from './spec.ts'
import type { McpAuthScheme } from './auth.ts'
import type { McpCaller } from './caller.ts'
import type { McpAuthFailure } from './oauth.ts'
import type { McpRequestContext } from './context.ts'
import type { McpCatalog, McpDefinition } from './definition.ts'
import type { McpModel } from './intent.ts'
import type { McpEventDelivery } from './webhook.ts'

type Awaitable<T> = T | Promise<T>

/** What an observer receives when an MCP HTTP request reaches the endpoint. */
export interface McpRequestInfo {
  event: H3Event
  /** The server name the endpoint advertises. */
  server: string
  /** The server version the endpoint advertises. */
  version: string
  /** The JSON-RPC method, read from `Mcp-Method` on 2026-07-28 requests. Absent on 2025 requests. */
  method?: string
  /** `performance.now()` when the request started. */
  startedAt: number
}

export interface McpRequestEnd {
  status: number
  durationMs: number
  /** Why the toolkit refused the request before any definition ran. */
  rejected?: 'unauthenticated' | 'forbidden' | 'unknown-tools'
  /** An error the handler threw instead of answering. */
  error?: unknown
}

/**
 * A JSON-RPC request or notification the endpoint answered, on either
 * revision. Requests the toolkit refused before the engine, and requests whose
 * stream closed before their answer, are not reported.
 */
export interface McpMessage {
  event: H3Event
  method: string
  /** Absent for a notification. */
  id?: string | number
  /** What the client sent. Untrusted: redact before logging. */
  params?: Record<string, unknown>
  /** The answer's `result`. Absent for a notification or an error. */
  result?: unknown
  /** The answer's JSON-RPC error. */
  error?: { code: number; message: string; data?: unknown }
  /** The HTTP status of the response that carried the answer. */
  status: number
  /** The legacy session the answer belongs to, including the one `initialize` opened. */
  sessionId?: string
  /** `performance.now()` when the request started. */
  startedAt: number
  durationMs: number
}

/** A definition handler about to run, after the engine validated its input. */
export interface McpOperationInfo {
  kind: McpDefinition['kind']
  method:
    | 'tools/call'
    | 'resources/read'
    | 'resources/list'
    | 'prompts/get'
    | 'completion/complete'
    | 'events/poll'
    | 'events/subscribe'
    | 'events/stream'
  name: string
  /** The definition's description, as advertised. */
  description?: string
  /** The URI read, for resources. */
  uri?: string
  group?: string
  tags?: string[]
  annotations?: ToolAnnotations
  /** Validated arguments, by reference. Untrusted user data: redact before logging. */
  arguments?: unknown
  /**
   * Why the agent called the tool, from the `context` argument the `intent`
   * option advertises. Scrubbed of credentials and personal data, at most 2048
   * characters, and still agent-written: treat it as untrusted.
   */
  intent?: string
  /**
   * The model behind a tool call, from the client's `_meta` or the
   * `llm_model` argument the `model` option advertises. Unverified: fine for
   * comparing tools by model, not for billing or security.
   */
  model?: McpModel
  requestId?: string | number
  sessionId?: string
  protocolVersion?: string
  era?: 'modern' | 'legacy'
  client?: Implementation
  trace?: McpRequestContext['trace']
  /**
   * The trace this operation belongs to, as 32 hex characters: its MCP span's
   * when the request is traced, otherwise the one the client sent in
   * `_meta.traceparent`. evlog, PostHog and feedback reports record the same value.
   */
  traceId?: string
  /**
   * Who authenticated the call, when the endpoint knows its `sub` is the app's
   * user ID (`accounts()`, `betterAuth()`, `clerk()`, `workos()`, `subjectIsUserId`) or a service
   * token, API key or app token made it. Never an email address.
   */
  caller?: McpCaller
  signal?: AbortSignal
  event: H3Event
}

export type McpOperationOutcome =
  | 'success'
  /** The tool returned `isError`: a failure it handled. */
  | 'tool_error'
  /** The handler threw. `error` holds what it threw. */
  | 'error'
  /** The token lacked a scope the definition declares. */
  | 'refused'
  | 'cancelled'
  | 'input_required'

export interface McpOperationEnd {
  outcome: McpOperationOutcome
  durationMs: number
  result?: unknown
  /** The original thrown value, also for a tool whose client sees an `isError` result. */
  error?: unknown
  /** The JSON-RPC error code the client receives, when there is one. */
  code?: number
  /** UTF-8 bytes of `result` serialized as JSON. Absent without a result. */
  responseBytes?: number
  /**
   * The tokens `result` adds to the agent's context, estimated as
   * `responseBytes / 4` rounded up. Compare tools with it; it is not a count.
   */
  estimatedResponseTokens?: number
}

/** An authentication or authorization decision the toolkit made. Never carries the credential. */
export interface McpAuthDecision {
  /** `enabled`: a call named a tool that `enabled` or `toolEnabled` hides from this caller. */
  stage: 'authenticate' | 'authorize' | 'scope' | 'enabled'
  outcome: 'granted' | 'denied'
  event: H3Event
  scheme?: McpAuthScheme
  /** `authenticate` stage: why OAuth refused the token, when it can tell. */
  reason?: McpAuthFailure
  /** The verified `sub` claim, when OAuth identified one. */
  subject?: string
  /** `scope` stage: what the definition declares, and what the token lacked. */
  required?: string[]
  missing?: string[]
  /** `scope` and `enabled` stages: the refused definition. */
  kind?: McpDefinition['kind']
  name?: string
}

/** What an agent reports through the feedback tool. Only `kind` and `summary` are required. */
export interface McpFeedback {
  kind: 'missing' | 'broken' | 'confusing' | 'idea' | 'praise'
  /** One self-contained sentence, suitable as an issue title or for grouping similar reports. */
  summary: string
  /** The existing tool the report is about. Absent for a missing capability. */
  toolName?: string
  impact?: 'blocked' | 'worked_around' | 'friction'
  /** What the agent tried, with exact arguments and error text, and any workaround it used. */
  details?: string
  /** The concrete change that would have helped. */
  suggestion?: string
  /** An anonymised paraphrase of what the user asked for. */
  task?: string
}

/** A feedback report as destinations receive it: the agent's fields, scrubbed, plus what the server knows. */
export interface McpFeedbackReport extends McpFeedback {
  id: string
  receivedAt: string
  server: { name: string }
  client?: { name: string; version?: string }
  /** The verified OAuth `sub` claim. Never sent by the webhook destination. */
  subject?: string
  sessionId?: string
  /** The trace of the feedback tool's call, as `McpOperationInfo.traceId` reads it. */
  traceId?: string
  /** The model the agent runs as, when the client or the agent reported it. */
  model?: McpModel
  /** Whether `toolName` names a tool this endpoint serves. */
  tool?: { exists: boolean }
}

/** What a start hook may return: `end` runs once when the work finishes. */
export interface McpScope<End> {
  end?: (end: End) => Awaitable<void>
  /**
   * Wrap the work, for instance in OpenTelemetry's `context.with`, so spans
   * created inside it parent correctly. Must call `next` exactly once.
   */
  run?: <T>(next: () => T) => T
}

/**
 * Key of the internal hook an observer (such as `posthog()`) may attach to mint
 * a stateless `Mcp-Session-Id` header on legacy `initialize` responses when
 * server-side sessions are off.
 *
 * @internal
 */
export const statelessSessionHeader: unique symbol = Symbol.for(
  'nitro-mcp-toolkit.stateless-session-header',
)

/** @internal */
export interface McpStatelessSessionInit {
  clientName?: string
  clientVersion?: string
  protocolVersion?: string
}

/**
 * Watches an endpoint's requests, operations and auth decisions. Every hook is
 * optional; an error one throws is logged and never reaches the client.
 */
export interface McpObserver {
  name: string
  request?: (info: McpRequestInfo) => McpScope<McpRequestEnd> | void
  operation?: (info: McpOperationInfo) => McpScope<McpOperationEnd> | void
  auth?: (decision: McpAuthDecision) => void
  /**
   * The endpoint answered a JSON-RPC message. Defining it makes the endpoint
   * read each POST body once more, within the engine's body limit.
   */
  message?: (message: McpMessage) => void
  /**
   * The methods `message` receives, such as `['initialize', 'tools/list']`.
   * The endpoint reads an answer only when an observer receives its method,
   * so naming them spares every other response, such as a large tool result,
   * a second parse. Without it, `message` receives every method.
   */
  messageMethods?: readonly string[]
  /** An agent sent feedback, with `feedback` enabled on the endpoint. */
  feedback?: (report: McpFeedbackReport, event: H3Event) => void | Promise<void>
  /** A webhook delivery of an emitted event succeeded, failed, waits for a retry, or was skipped by `payload`. */
  delivery?: (delivery: McpEventDelivery) => void | Promise<void>
  /** @internal */
  [statelessSessionHeader]?: (init: McpStatelessSessionInit) => string | undefined
}

/**
 * Type an observer. An identity function, like the `defineMcp*` helpers.
 *
 * @example
 * ```ts
 * defineMcpObserver({
 *   name: 'metrics',
 *   operation: (op) => ({
 *     end: ({ outcome, durationMs }) => histogram.record(durationMs, { name: op.name, outcome }),
 *   }),
 * })
 * ```
 */
export function defineMcpObserver(observer: McpObserver): McpObserver {
  return observer
}

// The legacy-range code `mcp.INSUFFICIENT_SCOPE` keeps for compatibility (see `errors.ts`).
const INSUFFICIENT_SCOPE = -32003

function report(observer: McpObserver, error: unknown): void {
  console.error(`[nitro-mcp-toolkit] MCP observer "${observer.name}" failed:`, error)
}

/** Call a hook without letting it fail the request. @internal */
export function safely<T>(observer: McpObserver, hook: () => T): T | undefined {
  try {
    const value = hook()
    if (value instanceof Promise) value.catch((error: unknown) => report(observer, error))
    return value
  } catch (error) {
    report(observer, error)
    return undefined
  }
}

/** @internal */
export function notifyAuth(observers: readonly McpObserver[], decision: McpAuthDecision): void {
  for (const observer of observers) {
    if (observer.auth) safely(observer, () => observer.auth!(decision))
  }
}

/** Report a call refused for scopes, or for signing in, to the `auth` hooks. @internal */
export function notifyScopeDenied(
  observers: readonly McpObserver[],
  event: H3Event,
  denied: Pick<McpAuthDecision, 'kind' | 'name' | 'required' | 'missing'>,
): void {
  notifyAuth(observers, {
    stage: 'scope',
    outcome: 'denied',
    event,
    subject: subjectOf(event),
    ...denied,
  })
}

type Scopes<End> = { observer: McpObserver; scope: McpScope<End> }[]

/** Start every observer's scope for one unit of work. @internal */
export function start<Info, End>(
  observers: readonly McpObserver[],
  hook: (observer: McpObserver) => ((info: Info) => McpScope<End> | void) | undefined,
  info: Info,
): Scopes<End> {
  const scopes: Scopes<End> = []
  for (const observer of observers) {
    const begin = hook(observer)
    if (!begin) continue
    const scope = safely(observer, () => begin(info))
    if (scope) scopes.push({ observer, scope })
  }
  return scopes
}

/** @internal */
export function finish<End>(scopes: Scopes<End>, end: End): void {
  for (const { observer, scope } of scopes) {
    if (scope.end) safely(observer, () => scope.end!(end))
  }
}

function within<End, T>(scopes: Scopes<End>, next: () => T): T {
  let run = next
  for (let index = scopes.length - 1; index >= 0; index--) {
    const wrap = scopes[index]!.scope.run
    if (!wrap) continue
    const inner = run
    run = () => wrap(inner)
  }
  return run()
}

type Settled = Pick<McpOperationEnd, 'outcome' | 'result' | 'error' | 'code'>

function settledResult(method: McpOperationInfo['method'], result: unknown): Settled {
  if (method !== 'tools/call') return { outcome: 'success', result }
  const toolResult = result as CallToolResult | InputRequiredResult
  if (isInputRequired(toolResult)) return { outcome: 'input_required', result }
  if (!toolResult.isError) return { outcome: 'success', result }
  return thrownErrors.has(toolResult)
    ? { outcome: 'error', result, error: thrownErrors.get(toolResult) }
    : { outcome: 'tool_error', result }
}

const encoder = new TextEncoder()

/** `McpOperationEnd.estimatedResponseTokens` for a size in bytes. @internal */
export function estimateTokens(bytes: number): number {
  return Math.ceil(bytes / 4)
}

function responseSize(
  result: unknown,
): Pick<McpOperationEnd, 'responseBytes' | 'estimatedResponseTokens'> {
  const json = result === undefined ? undefined : JSON.stringify(result)
  if (json === undefined) return {}
  const responseBytes = encoder.encode(json).byteLength
  return { responseBytes, estimatedResponseTokens: estimateTokens(responseBytes) }
}

function scopeList(value: unknown): string[] | undefined {
  return Array.isArray(value)
    ? value.filter((scope): scope is string => typeof scope === 'string')
    : undefined
}

function settledError(error: unknown): Settled {
  const protocol = asProtocolError(error)
  if (!protocol) return { outcome: 'error', error }
  return {
    outcome: protocol.code === INSUFFICIENT_SCOPE ? 'refused' : 'error',
    error,
    code: protocol.code,
  }
}

type Operation = Omit<
  McpOperationInfo,
  'event' | 'arguments' | 'uri' | 'intent' | 'model' | keyof ContextFields
>
type ContextFields = Pick<
  McpOperationInfo,
  | 'requestId'
  | 'sessionId'
  | 'protocolVersion'
  | 'era'
  | 'client'
  | 'trace'
  | 'traceId'
  | 'caller'
  | 'signal'
>

async function observe<R>(
  observers: readonly McpObserver[],
  operation: Operation,
  event: H3Event,
  details: Pick<McpOperationInfo, 'arguments' | 'uri'>,
  call: () => Promise<R>,
): Promise<R> {
  const mcp = event.context.mcp
  const intent = operation.kind === 'tool' ? intentOf(details.arguments) : undefined
  const model = operation.kind === 'tool' ? modelOf(details.arguments, mcp?.meta) : undefined
  const traceId = operationTraceId(event)
  const caller = callerOf(event)
  const info: McpOperationInfo = {
    ...operation,
    ...details,
    ...(intent ? { intent } : {}),
    ...(model ? { model } : {}),
    requestId: mcp?.requestId,
    sessionId: mcp?.sessionId,
    protocolVersion: mcp?.protocolVersion,
    era: mcp?.era,
    client: mcp?.clientInfo,
    trace: mcp?.trace,
    ...(traceId ? { traceId } : {}),
    ...(caller ? { caller } : {}),
    signal: mcp?.signal,
    event,
  }
  const startedAt = performance.now()
  const scopes = start(observers, (observer) => observer.operation, info)

  let settled: Settled
  try {
    const result = await within(scopes, call)
    settled = settledResult(operation.method, result)
    return result
  } catch (error) {
    settled = settledError(error)
    if (settled.outcome === 'refused') {
      const data = asProtocolError(error)?.data
      notifyScopeDenied(observers, event, {
        required: scopeList(data?.requiredScopes),
        missing: scopeList(data?.missingScopes),
        kind: operation.kind,
        name: operation.name,
      })
    }
    throw error
  } finally {
    // Sizing serializes the whole result, so only an operation someone observes pays for it.
    if (scopes.some(({ scope }) => scope.end)) {
      if (info.signal?.aborted) settled = { ...settled!, outcome: 'cancelled' }
      const durationMs = performance.now() - startedAt
      finish(scopes, { ...settled!, ...responseSize(settled!.result), durationMs })
    }
  }
}

/** Why the toolkit refused a request before any definition ran, from its response status. @internal */
export function rejection(status: number, event: H3Event): McpRequestEnd['rejected'] {
  if (status === 401) return 'unauthenticated'
  if (status === 403 && !insufficientScope.has(event)) return 'forbidden'
  if (status === 400 && event.req.headers.has('x-mcp-tools')) return 'unknown-tools'
  return undefined
}

/** @internal */
export function subjectOf(event: H3Event): string | undefined {
  const sub = event.context.oauth?.sub
  return typeof sub === 'string' ? sub : undefined
}

interface Owner {
  name: string
  group?: string
  tags?: string[]
}

/** Where each list stood before a definition added itself. @internal */
export function catalogMark(catalog: McpCatalog) {
  return {
    tools: catalog.tools.length,
    resources: catalog.resources.length,
    resourceTemplates: catalog.resourceTemplates.length,
    prompts: catalog.prompts.length,
    events: catalog.events.length,
  }
}

/** Wrap an event `poll` callback with operation observers. @internal */
export function observeEventPoll(
  observers: readonly McpObserver[],
  owner: Owner,
  poll: NonNullable<McpCatalog['events'][number]['poll']>,
): NonNullable<McpCatalog['events'][number]['poll']> {
  const base = { name: owner.name, group: owner.group, tags: owner.tags }
  const polling: Operation = { ...base, kind: 'event', method: 'events/poll' }
  const subscribing: Operation = { ...base, kind: 'event', method: 'events/subscribe' }
  const streaming: Operation = { ...base, kind: 'event', method: 'events/stream' }
  return (args, position, event, method = 'events/poll') =>
    observe(
      observers,
      method === 'events/subscribe'
        ? subscribing
        : method === 'events/stream'
          ? streaming
          : polling,
      event,
      { arguments: args },
      () => poll(args, position, event, method),
    )
}

/**
 * Wrap the entries one definition added since `mark`, so every engine reports
 * them the same way.
 *
 * @internal
 */
export function observeAdded(
  catalog: McpCatalog,
  mark: ReturnType<typeof catalogMark>,
  observers: readonly McpObserver[],
  owner: Owner,
): void {
  const base = { name: owner.name, group: owner.group, tags: owner.tags }

  for (let index = mark.tools; index < catalog.tools.length; index++) {
    const tool = catalog.tools[index]!
    const operation: Operation = {
      ...base,
      kind: 'tool',
      method: 'tools/call',
      description: tool.description,
      annotations: tool.annotations,
    }
    const { call } = tool
    catalog.tools[index] = {
      ...tool,
      call: (args, event) =>
        observe(observers, operation, event, { arguments: args }, () => call(args, event)),
    }
  }

  for (let index = mark.resources; index < catalog.resources.length; index++) {
    const resource = catalog.resources[index]!
    const operation: Operation = {
      ...base,
      kind: 'resource',
      method: 'resources/read',
      description: resource.description,
    }
    const { read } = resource
    catalog.resources[index] = {
      ...resource,
      read: (uri, event) =>
        observe(observers, operation, event, { uri: uri.href }, () => read(uri, event)),
    }
  }

  for (let index = mark.resourceTemplates; index < catalog.resourceTemplates.length; index++) {
    const template = catalog.resourceTemplates[index]!
    const { read, list, complete } = template
    const shared = { ...base, description: template.description }
    const reading: Operation = { ...shared, kind: 'resource', method: 'resources/read' }
    const listing: Operation = { ...shared, kind: 'resource', method: 'resources/list' }
    const completing: Operation = { ...shared, kind: 'resource', method: 'completion/complete' }
    catalog.resourceTemplates[index] = {
      ...template,
      read: (uri, variables, event) =>
        observe(observers, reading, event, { uri: uri.href, arguments: variables }, () =>
          read(uri, variables, event),
        ),
      list: list && ((event) => observe(observers, listing, event, {}, async () => list(event))),
      complete:
        complete &&
        ((context, event) =>
          observe(observers, completing, event, { arguments: context }, async () =>
            complete(context, event),
          )),
    }
  }

  for (let index = mark.events; index < catalog.events.length; index++) {
    const type = catalog.events[index]!
    const { poll } = type
    if (!poll) continue
    catalog.events[index] = {
      ...type,
      poll: observeEventPoll(observers, owner, poll),
    }
  }

  for (let index = mark.prompts; index < catalog.prompts.length; index++) {
    const prompt = catalog.prompts[index]!
    const shared = { ...base, description: prompt.description }
    const getting: Operation = { ...shared, kind: 'prompt', method: 'prompts/get' }
    const completing: Operation = { ...shared, kind: 'prompt', method: 'completion/complete' }
    const { get, arguments: args } = prompt
    catalog.prompts[index] = {
      ...prompt,
      arguments: Array.isArray(args)
        ? args.map((argument) => {
            const { complete } = argument
            return {
              ...argument,
              complete:
                complete &&
                ((context, event) =>
                  observe(observers, completing, event, { arguments: context }, async () =>
                    complete(context, event),
                  )),
            }
          })
        : args,
      get: (input, event) =>
        observe(observers, getting, event, { arguments: input }, () => get(input, event)),
    }
  }
}
