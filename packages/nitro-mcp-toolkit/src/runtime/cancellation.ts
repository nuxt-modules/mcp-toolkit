import { assertBodySize } from 'h3'
import type { H3Event } from 'h3'

const CANCELLATION_METHODS = new Set(['notifications/cancelled', 'notifications/canceled'])
/** h3-mcp 0.2.0's default request body limit. @internal */
export const ENGINE_MAX_BODY_SIZE = 4 * 1024 * 1024
/** Legacy sessions an endpoint keeps when `maxSessions` is unset; h3-mcp 0.2.0 has no cap. @internal */
export const ENGINE_MAX_SESSIONS = 1000

/**
 * h3-mcp 0.2.0 keys in-flight requests by legacy session and JSON-RPC id only.
 * Without sessions, a legacy `notifications/cancelled` from any caller aborts
 * whichever request carries that id, in either era, so it must not reach the
 * engine serving them.
 *
 * @internal
 */
export function exposesCancellation(
  era: 'dual' | 'modern' | 'legacy' | undefined,
  session: boolean | { enabled?: boolean } | undefined,
): boolean {
  const sessions = session === true || (typeof session === 'object' && session.enabled !== false)
  return era !== 'modern' && !sessions
}

/** @internal */
export function engineBodyLimit(
  limits: false | { maxBodySize?: number | false } | undefined,
): number | undefined {
  if (limits === false || limits?.maxBodySize === false) return undefined
  return limits?.maxBodySize ?? ENGINE_MAX_BODY_SIZE
}

/** h3-mcp 0.2.0's default legacy batch limit, which both engines apply. @internal */
export function engineBatchLimit(
  limits: false | { maxBatchSize?: number | false } | undefined,
): number | undefined {
  if (limits === false || limits?.maxBatchSize === false) return undefined
  return limits?.maxBatchSize ?? 50
}

function isCancellation(message: unknown): boolean {
  return (
    typeof message === 'object' &&
    message !== null &&
    'method' in message &&
    typeof message.method === 'string' &&
    CANCELLATION_METHODS.has(message.method)
  )
}

/**
 * A POST body's JSON, read from a copy within the engine's own body limit.
 * Bodies the engine would refuse are left to it.
 *
 * @internal
 */
export function peekBody(event: H3Event, maxBodySize: number | undefined): Promise<unknown> {
  const cached = peeked.get(event)
  if (cached && cached.maxBodySize === maxBodySize) return cached.body
  const body = readCopy(event, maxBodySize)
  peeked.set(event, { maxBodySize, body })
  return body
}

// Tracing and the cancellation guard both read the body; parse it once when
// they read it under the same limit.
const peeked = new WeakMap<H3Event, { maxBodySize: number | undefined; body: Promise<unknown> }>()

async function readCopy(event: H3Event, maxBodySize: number | undefined): Promise<unknown> {
  // Limit a copy: h3 wraps `req` in place, and the engine wrapping it again fails.
  const probe = { req: event.req.clone() }
  if (maxBodySize !== undefined) {
    try {
      assertBodySize(probe, maxBodySize)
    } catch {
      return undefined
    }
  }
  return probe.req.json().catch(() => undefined)
}

/**
 * Whether a POST body carries a cancellation notification.
 *
 * @internal
 */
export async function findCancellation(
  event: H3Event,
  maxBodySize: number | undefined,
): Promise<'single' | 'batch' | undefined> {
  const body = await peekBody(event, maxBodySize)
  if (Array.isArray(body)) return body.some(isCancellation) ? 'batch' : undefined
  return isCancellation(body) ? 'single' : undefined
}

/** @internal */
export function batchedCancellationResponse(): Response {
  return new Response(
    JSON.stringify({
      statusCode: 400,
      message:
        'MCP cancellation notifications cannot be batched on an endpoint without legacy sessions.',
    }),
    { status: 400, headers: { 'content-type': 'application/json' } },
  )
}
