import { peekMessages } from './cancellation.ts'
import { isRecord } from './errors.ts'
import { rejection, safely, statelessSessionHeader } from './observe.ts'
import { MODERN_PROTOCOL_VERSION } from './protocol.ts'
import { readJson, readMessages } from './stream.ts'
import type { H3Event } from 'h3'
import type { EngineLimits } from './cancellation.ts'
import type { McpMessage, McpObserver, McpStatelessSessionInit } from './observe.ts'

type Request = Pick<McpMessage, 'method' | 'id' | 'params'>

const PROTOCOL_VERSION_META = 'io.modelcontextprotocol/protocolVersion'

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function withSessionHeader(response: Response, value: string): Response {
  const headers = new Headers(response.headers)
  headers.set('mcp-session-id', value)
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

function legacyInitializeInit(
  params: Record<string, unknown> | undefined,
  result?: Record<string, unknown>,
): McpStatelessSessionInit | undefined {
  const meta = isRecord(params?._meta) ? params._meta : undefined
  if (meta && PROTOCOL_VERSION_META in meta) return undefined
  const protocolVersion = nonEmpty(result?.protocolVersion) ?? nonEmpty(params?.protocolVersion)
  if (protocolVersion === MODERN_PROTOCOL_VERSION) return undefined
  const client = isRecord(params?.clientInfo) ? params.clientInfo : undefined
  return {
    clientName: nonEmpty(client?.name),
    clientVersion: nonEmpty(client?.version),
    protocolVersion,
  }
}

function findAnswer(answer: unknown, id: string | number): Record<string, unknown> | undefined {
  const items = Array.isArray(answer) ? answer : [answer]
  for (const item of items) {
    if (isRecord(item) && !('method' in item) && item.id === id) return item
  }
  return undefined
}

// An Events subscriber's webhook signing secret, which observers must never see.
function withoutSecret(method: string, params: Record<string, unknown>): Record<string, unknown> {
  const { delivery } = params
  if (!method.startsWith('events/') || !isRecord(delivery) || !('secret' in delivery)) return params
  return { ...params, delivery: { ...delivery, secret: '[REDACTED]' } }
}

function readRequest(value: unknown): Request | undefined {
  if (!isRecord(value) || typeof value.method !== 'string') return undefined
  const { id } = value
  return {
    method: value.method,
    ...(typeof id === 'string' || typeof id === 'number' ? { id } : {}),
    ...(isRecord(value.params) ? { params: withoutSecret(value.method, value.params) } : {}),
  }
}

function readError(value: unknown): McpMessage['error'] {
  if (!isRecord(value) || typeof value.code !== 'number') return undefined
  return {
    code: value.code,
    message: typeof value.message === 'string' ? value.message : '',
    ...('data' in value ? { data: value.data } : {}),
  }
}

/**
 * Serve a POST through `next`, and report each JSON-RPC message it answered to
 * the observers' `message` hooks.
 *
 * @internal
 */
export async function serveMessages(
  observers: readonly McpObserver[],
  event: H3Event,
  next: (event: H3Event) => Promise<Response>,
  limits: EngineLimits,
  stateful = false,
): Promise<Response> {
  if (event.req.method !== 'POST') return next(event)
  const startedAt = performance.now()
  // Read as tracing reads it, so the two share one parse of the body.
  const values = await peekMessages(event, limits)
  const watching = (observer: McpObserver, method: string) =>
    observer.message !== undefined &&
    (!observer.messageMethods || observer.messageMethods.includes(method))
  // Only messages someone watches are reported, so no other answer is read.
  const requests = values
    .map(readRequest)
    .filter(
      (request): request is Request =>
        request !== undefined && observers.some((observer) => watching(observer, request.method)),
    )

  let response = await next(event)
  if (!requests.length || rejection(response.status, event)) return response

  const { status } = response
  let sessionId =
    response.headers.get('mcp-session-id') ??
    (stateful ? event.req.headers.get('mcp-session-id') : null) ??
    undefined
  const minter = observers.find((observer) => observer[statelessSessionHeader] !== undefined)
  const initializeRequest =
    minter &&
    response.ok &&
    !stateful &&
    !sessionId &&
    !event.req.headers.has('mcp-method') &&
    requests.length === 1 &&
    requests[0]!.method === 'initialize' &&
    requests[0]!.id !== undefined
      ? requests[0]
      : undefined
  const mint = (init: McpStatelessSessionInit | undefined): string | undefined =>
    init && minter ? safely(minter, () => minter[statelessSessionHeader]!(init)) : undefined

  const report = (request: Request, answer: Partial<Pick<McpMessage, 'result' | 'error'>>) => {
    const message: McpMessage = {
      event,
      ...request,
      ...answer,
      status,
      ...(sessionId ? { sessionId } : {}),
      startedAt,
      durationMs: performance.now() - startedAt,
    }
    for (const observer of observers)
      if (watching(observer, request.method)) safely(observer, () => observer.message!(message))
  }

  const pending = new Map<string | number, Request>()
  for (const request of requests) {
    if (request.id === undefined) report(request, {})
    else pending.set(request.id, request)
  }
  if (!pending.size) return response

  const answered = (value: unknown) => {
    if (!isRecord(value) || 'method' in value) return
    const { id } = value
    if (typeof id !== 'string' && typeof id !== 'number') return
    const request = pending.get(id)
    if (!request) return
    pending.delete(id)
    const error = readError(value.error)
    report(request, error ? { error } : { result: value.result })
  }
  const type = response.headers.get('content-type') ?? ''
  // A JSON answer is complete: report it before the request's observers end.
  if (type.includes('json')) {
    const answer = await readJson(response)
    if (initializeRequest) {
      const item = findAnswer(answer, initializeRequest.id!)
      if (item && !readError(item.error) && isRecord(item.result)) {
        const minted = mint(legacyInitializeInit(initializeRequest.params, item.result))
        if (minted) {
          sessionId = minted
          response = withSessionHeader(response, minted)
        }
      }
    }
    for (const value of Array.isArray(answer) ? answer : [answer]) answered(value)
    return response
  }
  // SSE streams flush response headers before the body, so mint from the request's initialize params.
  if (initializeRequest && type.includes('text/event-stream')) {
    const minted = mint(legacyInitializeInit(initializeRequest.params))
    if (minted) {
      sessionId = minted
      response = withSessionHeader(response, minted)
    }
  }
  return readMessages(response, answered, () => pending.clear())
}
