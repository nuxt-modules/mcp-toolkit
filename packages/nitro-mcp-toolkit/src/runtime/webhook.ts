import type { H3Event } from 'h3'

type Awaitable<T> = T | Promise<T>

/**
 * Where webhook subscriptions are kept. Nitro's `useStorage('mcp-events')`
 * satisfies it, so any unstorage driver (Redis, KV, a database) works.
 *
 * @experimental
 */
export interface McpEventsStorage {
  getItem(key: string): Awaitable<unknown>
  setItem(key: string, value: unknown): Awaitable<void>
  removeItem(key: string): Awaitable<void>
  getKeys(base: string): Awaitable<string[]>
}

/**
 * Webhook subscriptions the application keeps itself, such as rows of its own
 * table. Serves one endpoint: every endpoint ends the subscriptions it lists
 * to event types it does not serve.
 *
 * @experimental
 */
export interface McpEventSubscriptionStore {
  get(id: string): Awaitable<McpWebhookSubscription | null | undefined>
  /** Subscriptions to one event type, or of one principal, when given. */
  list(filter: { name?: string; principal?: string }): Awaitable<McpWebhookSubscription[]>
  /** Create or refresh a subscription. `event` is the subscribing request. */
  save(subscription: McpWebhookSubscription, event: H3Event): Awaitable<void>
  /** Move a subscription's cursors after a delivery. Does nothing once it was removed. */
  update(id: string, cursors: Pick<McpWebhookSubscription, 'cursor' | 'latest'>): Awaitable<void>
  remove(id: string): Awaitable<void>
}

/** Webhook delivery for one endpoint. @experimental */
export interface McpWebhookOptions {
  /**
   * Where pending retries and verified callback URLs are kept, and
   * subscriptions too without `subscriptions`. In memory by default, which
   * loses them on restart and is not shared between instances.
   */
  storage?: McpEventsStorage
  /** Keep subscriptions in the application's own store instead of `storage`. */
  subscriptions?: McpEventSubscriptionStore
  /**
   * Who is subscribing. Webhook subscriptions require one, so a caller cannot
   * replace another's. Defaults to the verified OAuth `sub` claim.
   */
  principal?: (event: H3Event) => Awaitable<string | undefined>
  /**
   * Sends deliveries. Pass a `fetch` that resolves and pins public addresses,
   * such as one built on an undici dispatcher, where the runtime allows it.
   */
  fetch?: typeof globalThis.fetch
  /** Lifetime granted when the client suggests none. @default 86_400_000 (1 day) */
  ttlMs?: number
  /** Longest lifetime granted, also for a client that asks for no expiry. @default 604_800_000 (7 days) */
  maxTtlMs?: number
  /**
   * Prefix of this endpoint's keys, so endpoints can share one storage: each
   * terminates stored subscriptions to event types it no longer serves. The
   * `mcp()` module sets the endpoint's route.
   */
  prefix?: string
}

/** A stored webhook subscription. */
export interface McpWebhookSubscription {
  id: string
  principal: string
  name: string
  arguments: unknown
  url: string
  secret: string
  /** Unix milliseconds. */
  expiresAt: number
  /** The safe-to-persist watermark: every occurrence before it was delivered or abandoned. */
  cursor: string | null
  /** The newest position handed to this subscription, which `cursor` reaches once nothing is pending. */
  latest: string | null
  /** The top-level shape of both schemas when subscribed, to detect a breaking change. */
  shapes: { input: McpSchemaShape; payload: McpSchemaShape }
}

/** Required properties and the JSON Schema `type` of each property. */
export interface McpSchemaShape {
  required: string[]
  types: Record<string, string>
}

/** The outcome of one delivery, as observers receive it. */
export interface McpEventDelivery {
  /** `terminated` for the envelope that tells a subscriber its subscription ended. */
  kind: 'occurrence' | 'terminated'
  /** Event type name. */
  name: string
  /** Absent on a `terminated` envelope. */
  eventId?: string
  subscriptionId: string
  /**
   * `retrying` when the delivery waits for `handler.retryEvents()`, `skipped`
   * when the event type's `payload` returned `null` for this subscriber.
   */
  outcome: 'delivered' | 'retrying' | 'failed' | 'skipped'
  /** HTTP status of the last attempt, when the receiver answered. */
  status?: number
  /** Why the last attempt failed, as a SEP-3415 `lastError` category. */
  reason?: McpEventDeliveryFailure
  attempts: number
  durationMs: number
}

export type McpEventDeliveryFailure =
  | 'connection_refused'
  | 'timeout'
  | 'http_3xx'
  | 'http_4xx'
  | 'http_5xx'
  | 'payload_too_large'
  | 'challenge_failed'
  | 'forbidden_destination'

const MAX_BODY_BYTES = 256 * 1024
const REQUEST_TIMEOUT_MS = 10_000
/** Waits before each retry: 4 attempts within 15 minutes, as SEP-3415 recommends. */
export const RETRY_SCHEDULE_MS = [60_000, 240_000, 600_000]
/** How long a verified `(principal, url)` skips the challenge. */
export const VERIFIED_FOR_MS = 86_400_000

const encoder = new TextEncoder()

function hex(bytes: ArrayBuffer | Uint8Array): string {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function sha256(value: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)))
}

export function randomId(): string {
  return hex(crypto.getRandomValues(new Uint8Array(16)))
}

/** JSON with sorted keys, so equal arguments always hash to the same subscription. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .map(
        (key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`,
      )
      .join(',')}}`
  return JSON.stringify(value) ?? 'null'
}

/** The bytes of a Standard Webhooks `whsec_` secret, or `undefined` when it is not one. */
export function secretBytes(secret: unknown): Uint8Array<ArrayBuffer> | undefined {
  if (typeof secret !== 'string' || !secret.startsWith('whsec_')) return undefined
  let decoded: string
  try {
    decoded = atob(secret.slice('whsec_'.length))
  } catch {
    return undefined
  }
  if (decoded.length < 24 || decoded.length > 64) return undefined
  return Uint8Array.from(decoded, (char) => char.charCodeAt(0))
}

async function sign(secret: string, id: string, timestamp: string, body: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    secretBytes(secret)!,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(`${id}.${timestamp}.${body}`))
  return `v1,${btoa(String.fromCharCode(...new Uint8Array(mac)))}`
}

function isPrivateIPv4(host: string): boolean {
  const parts = host.split('.').map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) return false
  const [a, b] = parts as [number, number]
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  )
}

function isPrivateIPv6(host: string): boolean {
  const address = host.replace(/^\[|\]$/g, '').toLowerCase()
  if (address === '::' || address === '::1') return true
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address)
  if (mapped) return isPrivateIPv4(mapped[1]!)
  return /^(fc|fd|fe[89ab])/.test(address)
}

/**
 * Why a callback URL is refused, or `undefined` when it is acceptable: HTTPS,
 * no credentials or fragment, and not a local or private address literal.
 * Hostnames are not resolved here; a pinning `fetch` covers DNS.
 */
export function refuseCallbackUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return 'delivery.url must be a string.'
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return 'delivery.url must be an absolute URL.'
  }
  if (url.protocol !== 'https:') return 'delivery.url must use https.'
  if (url.username || url.password || url.hash)
    return 'delivery.url must not carry credentials or a fragment.'
  const host = url.hostname.toLowerCase()
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    isPrivateIPv4(host) ||
    (host.startsWith('[') && isPrivateIPv6(host))
  )
    return 'delivery.url must point at a public address.'
  return undefined
}

function failureOf(status: number): McpEventDeliveryFailure {
  if (status >= 500) return 'http_5xx'
  if (status >= 300 && status < 400) return 'http_3xx'
  return 'http_4xx'
}

interface Post {
  status?: number
  reason?: McpEventDeliveryFailure
  response?: Response
}

async function post(
  send: typeof globalThis.fetch,
  subscription: Pick<McpWebhookSubscription, 'id' | 'url' | 'secret'>,
  webhookId: string,
  body: string,
): Promise<Post> {
  if (refuseCallbackUrl(subscription.url)) return { reason: 'forbidden_destination' }
  const timestamp = String(Math.floor(Date.now() / 1000))
  let response: Response
  try {
    response = await send(subscription.url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        'content-type': 'application/json',
        'webhook-id': webhookId,
        'webhook-timestamp': timestamp,
        'webhook-signature': await sign(subscription.secret, webhookId, timestamp, body),
        'x-mcp-subscription-id': subscription.id,
      },
      body,
    })
  } catch (error) {
    return {
      reason:
        error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
          ? 'timeout'
          : 'connection_refused',
    }
  }
  if (response.status >= 200 && response.status < 300) return { status: response.status, response }
  await response.body?.cancel()
  return { status: response.status, reason: failureOf(response.status) }
}

/**
 * Prove the callback wants deliveries: POST a signed single-use challenge and
 * require it echoed back in a `2xx` body.
 */
export async function verifyCallback(
  send: typeof globalThis.fetch,
  subscription: Pick<McpWebhookSubscription, 'id' | 'url' | 'secret'>,
): Promise<McpEventDeliveryFailure | undefined> {
  const challenge = randomId()
  const { reason, response } = await post(
    send,
    subscription,
    `msg_verification_${randomId()}`,
    JSON.stringify({ type: 'verification', challenge }),
  )
  if (reason) return reason
  const text = await response!.text()
  let echoed: unknown
  try {
    echoed = text.length <= 4096 ? JSON.parse(text)?.challenge : undefined
  } catch {
    echoed = undefined
  }
  return typeof echoed === 'string' && equal(echoed, challenge) ? undefined : 'challenge_failed'
}

function equal(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let difference = 0
  for (let index = 0; index < a.length; index++)
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return difference === 0
}

/** One delivery attempt, and whether another would be pointless. */
export interface McpDeliveryAttempt {
  status?: number
  reason?: McpEventDeliveryFailure
  /** Delivered, or a failure no retry can fix: `410`, `413`, a redirect, an oversized body or a refused destination. */
  final: boolean
}

/** POST one occurrence's serialized body once. */
export async function attemptDelivery(
  send: typeof globalThis.fetch,
  subscription: Pick<McpWebhookSubscription, 'id' | 'url' | 'secret'>,
  body: string,
  webhookId: string,
): Promise<McpDeliveryAttempt> {
  if (encoder.encode(body).byteLength > MAX_BODY_BYTES)
    return { reason: 'payload_too_large', final: true }
  const { status, reason, response } = await post(send, subscription, webhookId, body)
  await response?.body?.cancel()
  return {
    ...(status !== undefined ? { status } : {}),
    ...(reason ? { reason } : {}),
    final:
      !reason ||
      reason === 'forbidden_destination' ||
      reason === 'http_3xx' ||
      status === 410 ||
      status === 413,
  }
}

/** A storage kept in this process, for development and single-instance servers. */
export function memoryStorage(): McpEventsStorage {
  const items = new Map<string, unknown>()
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    getKeys: (base) => [...items.keys()].filter((key) => key.startsWith(base)),
  }
}
