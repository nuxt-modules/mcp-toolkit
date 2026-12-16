import { toBase64 } from '../runtime/encoding.ts'
import { constantTimeEqual } from '../runtime/engines/gate.ts'
import { EVENTS_EXTENSION } from '../runtime/events.ts'
import { secretBytes } from '../runtime/webhook.ts'
import { createFetchRpc } from './rpc.ts'
import type { FetchTarget } from './rpc.ts'

const encoder = new TextEncoder()

/** Options shared by the MCP Events testing helpers. */
export interface McpEventTestOptions {
  /** Request URL. @default 'http://localhost/mcp' */
  url?: string
  /** Extra HTTP headers on the request, such as `Authorization`. */
  headers?: Record<string, string>
  /** Per-request H3 event context, passed to `handler.fetch(request, context)`. */
  context?: Record<string, unknown>
}

/** An event entry returned by `events/list`. */
export interface McpListedEvent {
  name: string
  title?: string
  description?: string
  delivery: Array<'poll' | 'webhook'>
  inputSchema: Record<string, unknown>
  payloadSchema: Record<string, unknown>
  _meta?: Record<string, unknown>
}

/** An occurrence wire object returned by `events/poll` or delivered to a webhook. */
export interface McpWireEventOccurrence<Data = unknown> {
  eventId: string
  name: string
  timestamp: string
  data: Data
  _meta?: Record<string, unknown>
}

/** Parameters for `pollMcpEvent` / `client.pollEvent`. */
export interface PollMcpEventParams {
  name: string
  arguments?: Record<string, unknown>
  cursor?: string | null
  maxEvents?: number
  maxAgeMs?: number
}

/** Result returned by `events/poll`. */
export interface McpEventPollResult<Data = unknown> {
  events: McpWireEventOccurrence<Data>[]
  cursor: string | null
  truncated: boolean
  hasMore: boolean
  nextPollMs: number
}

/** Parameters for `subscribeMcpEvent` / `client.subscribeEvent`. */
export interface SubscribeMcpEventParams {
  name: string
  arguments?: Record<string, unknown>
  delivery: {
    mode?: 'webhook'
    url: string
    secret: string
  }
  cursor?: string | null
  maxAgeMs?: number
  ttlMs?: number | null
}

/** Result returned by `events/subscribe`. */
export interface McpEventSubscribeResult {
  id: string
  refreshBefore: string
  cursor: string | null
  truncated: boolean
}

/** Parameters for `unsubscribeMcpEvent` / `client.unsubscribeEvent`. */
export interface UnsubscribeMcpEventParams {
  name: string
  arguments?: Record<string, unknown>
  delivery: {
    mode?: 'webhook'
    url: string
  }
}

function eventsRpc(handler: FetchTarget, options: McpEventTestOptions = {}) {
  const { url = 'http://localhost/mcp', headers, context } = options
  return createFetchRpc(handler, {
    era: 'modern',
    url,
    headers,
    capabilities: { extensions: { [EVENTS_EXTENSION]: {} } },
    context: context ? () => ({ ...context }) : undefined,
  })
}

/** Call `events/list` on a handler in memory. */
export async function listMcpEvents(
  handler: FetchTarget,
  options?: McpEventTestOptions,
): Promise<McpListedEvent[]> {
  const rpc = eventsRpc(handler, options)
  try {
    const result = await rpc.call<{ events: McpListedEvent[] }>('events/list')
    return result.events
  } finally {
    await rpc.close()
  }
}

/** Call `events/poll` on a handler in memory. */
export async function pollMcpEvent<Data = unknown>(
  handler: FetchTarget,
  params: PollMcpEventParams,
  options?: McpEventTestOptions,
): Promise<McpEventPollResult<Data>> {
  const rpc = eventsRpc(handler, options)
  try {
    return await rpc.call<McpEventPollResult<Data>>('events/poll', {
      name: params.name,
      ...(params.arguments !== undefined ? { arguments: params.arguments } : {}),
      cursor: params.cursor ?? null,
      ...(params.maxEvents !== undefined ? { maxEvents: params.maxEvents } : {}),
      ...(params.maxAgeMs !== undefined ? { maxAgeMs: params.maxAgeMs } : {}),
    })
  } finally {
    await rpc.close()
  }
}

/** Call `events/subscribe` on a handler in memory. */
export async function subscribeMcpEvent(
  handler: FetchTarget,
  params: SubscribeMcpEventParams,
  options?: McpEventTestOptions,
): Promise<McpEventSubscribeResult> {
  const rpc = eventsRpc(handler, options)
  try {
    return await rpc.call<McpEventSubscribeResult>('events/subscribe', {
      name: params.name,
      ...(params.arguments !== undefined ? { arguments: params.arguments } : {}),
      delivery: { mode: 'webhook', ...params.delivery },
      ...(params.cursor !== undefined ? { cursor: params.cursor } : {}),
      ...(params.maxAgeMs !== undefined ? { maxAgeMs: params.maxAgeMs } : {}),
      ...(params.ttlMs !== undefined ? { ttlMs: params.ttlMs } : {}),
    })
  } finally {
    await rpc.close()
  }
}

/** Call `events/unsubscribe` on a handler in memory. */
export async function unsubscribeMcpEvent(
  handler: FetchTarget,
  params: UnsubscribeMcpEventParams,
  options?: McpEventTestOptions,
): Promise<void> {
  const rpc = eventsRpc(handler, options)
  try {
    await rpc.call('events/unsubscribe', {
      name: params.name,
      ...(params.arguments !== undefined ? { arguments: params.arguments } : {}),
      delivery: { mode: 'webhook', ...params.delivery },
    })
  } finally {
    await rpc.close()
  }
}

/** Input to `verifyMcpWebhookSignature()`. */
export interface VerifyMcpWebhookSignatureInput {
  secret: string
  webhookId: string
  webhookTimestamp: string
  webhookSignature: string
  rawBody: string
}

/** Verify a Standard Webhooks `v1,<base64>` HMAC-SHA256 signature. */
export async function verifyMcpWebhookSignature(
  input: VerifyMcpWebhookSignatureInput,
): Promise<boolean> {
  const rawKey = secretBytes(input.secret)
  if (!rawKey) return false
  const key = await crypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`${input.webhookId}.${input.webhookTimestamp}.${input.rawBody}`),
  )
  const expected = `v1,${toBase64(new Uint8Array(mac))}`
  return input.webhookSignature
    .split(/\s+/)
    .some((candidate) => candidate !== '' && constantTimeEqual(candidate, expected))
}

/** A verified occurrence recorded by `createMockWebhookReceiver()`. */
export interface MockWebhookDelivery<Data = unknown> extends McpWireEventOccurrence<Data> {
  cursor: string | null
  webhookId: string
  subscriptionId: string
  rawBody: string
}

/** A verified `terminated` envelope recorded by `createMockWebhookReceiver()`. */
export interface MockWebhookTermination {
  error: { code: number; message: string; data?: Record<string, unknown> }
  webhookId: string
  subscriptionId: string
}

export interface MockWebhookReceiverOptions {
  /** Callback URL advertised to `events/subscribe`. @default 'https://mock-webhook.example/mcp-events' */
  url?: string
  /** Standard Webhooks `whsec_` signing secret. Generated randomly when omitted. */
  secret?: string
}

/** An in-memory Standard Webhooks receiver for testing `events/subscribe` and `retryEvents()`. */
export interface MockWebhookReceiver<Data = unknown> {
  readonly url: string
  readonly secret: string
  /** Pass to `eventsOptions.webhook.fetch` to intercept deliveries without real sockets. */
  readonly fetch: typeof globalThis.fetch
  readonly challenges: string[]
  readonly deliveries: MockWebhookDelivery<Data>[]
  readonly terminated: MockWebhookTermination[]
  /** Fail the next `count` occurrence deliveries with `status` (default `503`) to test retries. */
  failNext(count: number, status?: number): void
  /** Clear recorded challenges, deliveries, terminations and queued failures. */
  reset(): void
}

function generateWebhookSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return `whsec_${toBase64(bytes)}`
}

/**
 * Create an in-memory webhook receiver that verifies Standard Webhooks
 * signatures, echoes verification challenges, records deliveries and
 * terminations, and can inject transient failures for retry tests.
 *
 * @example
 * ```ts
 * const receiver = createMockWebhookReceiver<ReleasePayload>()
 * const handler = createMcpHandler({
 *   events: [releasePublished],
 *   eventsOptions: { webhook: { fetch: receiver.fetch, principal: () => 'user_1' } },
 * })
 * await subscribeMcpEvent(handler, {
 *   name: 'release.published',
 *   delivery: { url: receiver.url, secret: receiver.secret },
 * })
 * ```
 */
export function createMockWebhookReceiver<Data = unknown>(
  options: MockWebhookReceiverOptions = {},
): MockWebhookReceiver<Data> {
  const url = options.url ?? 'https://mock-webhook.example/mcp-events'
  const secret = options.secret ?? generateWebhookSecret()
  const challenges: string[] = []
  const deliveries: MockWebhookDelivery<Data>[] = []
  const terminated: MockWebhookTermination[] = []
  const failureStatuses: number[] = []

  const mockFetch: typeof globalThis.fetch = async (input, init) => {
    const targetUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (targetUrl !== url) {
      return new Response('Unexpected callback URL', { status: 404 })
    }
    const headers = new Headers(init?.headers)
    const rawBody = typeof init?.body === 'string' ? init.body : ''
    const webhookId = headers.get('webhook-id') ?? ''
    const webhookTimestamp = headers.get('webhook-timestamp') ?? ''
    const webhookSignature = headers.get('webhook-signature') ?? ''
    const subscriptionId = headers.get('x-mcp-subscription-id') ?? ''

    const valid = await verifyMcpWebhookSignature({
      secret,
      webhookId,
      webhookTimestamp,
      webhookSignature,
      rawBody,
    })
    if (!valid) {
      return new Response('Invalid webhook signature', { status: 401 })
    }

    const envelope = JSON.parse(rawBody) as Record<string, unknown>
    if (envelope.type === 'verification' && typeof envelope.challenge === 'string') {
      challenges.push(envelope.challenge)
      return Response.json({ challenge: envelope.challenge })
    }

    if (failureStatuses.length > 0) {
      const status = failureStatuses.shift()!
      return new Response(`Simulated failure ${status}`, { status })
    }

    if (envelope.type === 'terminated' && envelope.error && typeof envelope.error === 'object') {
      terminated.push({
        error: envelope.error as MockWebhookTermination['error'],
        webhookId,
        subscriptionId,
      })
      return Response.json({ ok: true })
    }

    deliveries.push({
      eventId: String(envelope.eventId ?? ''),
      name: String(envelope.name ?? ''),
      timestamp: String(envelope.timestamp ?? ''),
      data: envelope.data as Data,
      cursor: typeof envelope.cursor === 'string' ? envelope.cursor : null,
      ...(envelope._meta && typeof envelope._meta === 'object'
        ? { _meta: envelope._meta as Record<string, unknown> }
        : {}),
      webhookId,
      subscriptionId,
      rawBody,
    })
    return Response.json({ ok: true })
  }

  return {
    url,
    secret,
    fetch: mockFetch,
    challenges,
    deliveries,
    terminated,
    failNext(count, status = 503) {
      for (let i = 0; i < count; i++) failureStatuses.push(status)
    },
    reset() {
      challenges.length = 0
      deliveries.length = 0
      terminated.length = 0
      failureStatuses.length = 0
    },
  }
}
