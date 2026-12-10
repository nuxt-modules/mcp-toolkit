import { ENGINE_MAX_BODY_SIZE, peekBody } from './cancellation.ts'
import { rejection, safely } from './observe.ts'
import { readJson, readMessages } from './stream.ts'
import type { H3Event } from 'h3'
import type { McpMessage, McpObserver } from './observe.ts'

type Request = Pick<McpMessage, 'method' | 'id' | 'params'>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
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
  limits: { maxBodySize?: number; maxBatchSize?: number },
): Promise<Response> {
  if (event.req.method !== 'POST') return next(event)
  const startedAt = performance.now()
  // Read under tracing's limit, so the two share one parse of the body.
  const body = await peekBody(event, limits.maxBodySize ?? ENGINE_MAX_BODY_SIZE)
  const values = Array.isArray(body) ? body : [body]
  const watching = (observer: McpObserver, method: string) =>
    observer.message !== undefined &&
    (!observer.messageMethods || observer.messageMethods.includes(method))
  // Only messages someone watches are reported, so no other answer is read.
  const requests =
    Array.isArray(body) && limits.maxBatchSize !== undefined && body.length > limits.maxBatchSize
      ? []
      : values
          .map(readRequest)
          .filter(
            (request): request is Request =>
              request !== undefined &&
              observers.some((observer) => watching(observer, request.method)),
          )

  const response = await next(event)
  if (!requests.length || rejection(response.status, event)) return response

  const { status } = response
  const sessionId =
    response.headers.get('mcp-session-id') ?? event.req.headers.get('mcp-session-id') ?? undefined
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
  // A JSON answer is complete: report it before the request's observers end.
  if (response.headers.get('content-type')?.includes('json')) {
    const answer = await readJson(response)
    for (const value of Array.isArray(answer) ? answer : [answer]) answered(value)
    return response
  }
  return readMessages(response, answered, () => pending.clear())
}
