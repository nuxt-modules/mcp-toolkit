import { assertBodySize } from 'h3'
import type { H3Event } from 'h3'

const CANCELLATION_METHODS = new Set(['notifications/cancelled', 'notifications/canceled'])
// h3-mcp 0.2.0's default request body limit.
const ENGINE_MAX_BODY_SIZE = 4 * 1024 * 1024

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
 * Whether a POST body carries a cancellation notification, read within the
 * engine's own body limit. Bodies the engine would refuse are left to it.
 *
 * @internal
 */
export async function findCancellation(
  event: H3Event,
  maxBodySize: number | undefined,
): Promise<'single' | 'batch' | undefined> {
  // Limit a copy: h3 wraps `req` in place, and the engine wrapping it again fails.
  const probe = { req: event.req.clone() }
  if (maxBodySize !== undefined) {
    try {
      assertBodySize(probe, maxBodySize)
    } catch {
      return undefined
    }
  }
  const body: unknown = await probe.req.json().catch(() => undefined)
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
