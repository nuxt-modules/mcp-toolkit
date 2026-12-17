import { constantTimeEqual } from './engines/gate.ts'
import { hex, toBase64 } from './encoding.ts'
import { configError } from './errors.ts'
import { isNodeEvent } from './node-event.ts'
import { envValue } from './oauth/env.ts'
import type { H3Event } from 'h3'
import type { H3Event as McpRequestEvent } from 'h3/generic'
import type { McpHandler } from './handler.ts'
import type { McpNodeEvent } from './node-event.ts'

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

/** Built-in runtime storage presets that read connection credentials from environment variables at runtime. */
export type McpWebhookStoragePreset = 'redis' | 'upstash'

/** Webhook delivery for one endpoint. @experimental */
export interface McpWebhookOptions {
  /**
   * Where pending retries and verified callback URLs are kept, and
   * subscriptions too without `subscriptions`. Pass a storage instance (such as
   * `useStorage('mcp-events')`), or `'redis'` / `'upstash'` to read connection
   * credentials from environment variables at runtime (`REDIS_URL` / `KV_URL`, or
   * `UPSTASH_REDIS_REST_URL`+`UPSTASH_REDIS_REST_TOKEN` / `KV_REST_API_URL`+`KV_REST_API_TOKEN`).
   * In memory by default, which loses them on restart and is not shared between instances.
   */
  storage?: McpEventsStorage | McpWebhookStoragePreset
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
  /**
   * Accept `http://` and loopback callback URLs (`localhost`, `127.0.0.1`,
   * `[::1]`) for local development and integration testing. Leave `false` in
   * production.
   * @default false
   */
  allowInsecureCallbacks?: boolean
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
  return `v1,${toBase64(new Uint8Array(mac))}`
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
  // An IPv4 address inside IPv6 (mapped, compatible, translated or NAT64), which
  // `URL` always writes in hex: `[::ffff:127.0.0.1]` becomes `[::ffff:7f00:1]`.
  const embedded = /^(?:::(?:ffff:(?:0:)?)?|64:ff9b::)([\da-f]{1,4}):([\da-f]{1,4})$/.exec(address)
  if (embedded) {
    const [high, low] = [Number.parseInt(embedded[1]!, 16), Number.parseInt(embedded[2]!, 16)]
    return isPrivateIPv4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`)
  }
  return /^(fc|fd|fe[89ab])/.test(address)
}

function isLoopbackHost(host: string): boolean {
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host === '[::1]') return true
  const parts = host.split('.').map(Number)
  return parts.length === 4 && parts.every((part) => Number.isInteger(part)) && parts[0] === 127
}

/**
 * Why a callback URL is refused, or `undefined` when it is acceptable: HTTPS,
 * no credentials or fragment, and not a local or private address literal.
 * When `allowInsecure` is `true`, `http:` and loopback addresses (`localhost`,
 * `127.0.0.1`, `[::1]`) are also accepted for local development and testing.
 * Hostnames are not resolved here; a pinning `fetch` covers DNS.
 */
export function refuseCallbackUrl(value: unknown, allowInsecure = false): string | undefined {
  if (typeof value !== 'string') return 'delivery.url must be a string.'
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return 'delivery.url must be an absolute URL.'
  }
  const allowedProtocol = allowInsecure
    ? url.protocol === 'https:' || url.protocol === 'http:'
    : url.protocol === 'https:'
  if (!allowedProtocol)
    return allowInsecure ? 'delivery.url must use http or https.' : 'delivery.url must use https.'
  if (url.username || url.password || url.hash)
    return 'delivery.url must not carry credentials or a fragment.'
  const host = url.hostname.toLowerCase()
  if (allowInsecure && isLoopbackHost(host)) return undefined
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
  allowInsecure = false,
): Promise<Post> {
  if (refuseCallbackUrl(subscription.url, allowInsecure)) return { reason: 'forbidden_destination' }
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
  allowInsecure = false,
): Promise<McpEventDeliveryFailure | undefined> {
  const challenge = randomId()
  const { reason, response } = await post(
    send,
    subscription,
    `msg_verification_${randomId()}`,
    JSON.stringify({ type: 'verification', challenge }),
    allowInsecure,
  )
  if (reason) return reason
  const text = await response!.text()
  let echoed: unknown
  try {
    echoed = text.length <= 4096 ? JSON.parse(text)?.challenge : undefined
  } catch {
    echoed = undefined
  }
  return typeof echoed === 'string' && constantTimeEqual(challenge, echoed)
    ? undefined
    : 'challenge_failed'
}

/** One delivery attempt, and whether another would be pointless. */
interface McpDeliveryAttempt {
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
  allowInsecure = false,
): Promise<McpDeliveryAttempt> {
  if (encoder.encode(body).byteLength > MAX_BODY_BYTES)
    return { reason: 'payload_too_large', final: true }
  const { status, reason, response } = await post(
    send,
    subscription,
    webhookId,
    body,
    allowInsecure,
  )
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

/** Summary returned by `handler.retryEvents()`. @experimental */
export interface McpEventsRetryResult {
  /** Pending deliveries whose retry time was due and attempted. */
  retried: number
  /** Due pending deliveries that succeeded on this run. */
  delivered: number
  /** Due pending deliveries that failed (re-queued or dropped). */
  failed: number
  /** Expired subscriptions removed on this run. */
  expired: number
}

/** @internal */
export const EMPTY_RETRY_RESULT: McpEventsRetryResult = {
  retried: 0,
  delivered: 0,
  failed: 0,
  expired: 0,
}

/** Options for `mcpEventsRetryHandler`. @experimental */
export interface McpEventsRetryHandlerOptions {
  /**
   * Expected bearer token for `Authorization: Bearer <secret>`.
   * Defaults to `process.env.CRON_SECRET` at request time.
   */
  secret?: string
  /**
   * Custom request authorization check. Return `true` to allow the request,
   * or `false` to reject with `401 Unauthorized`. Overrides `secret`.
   */
  authorize?: (event: McpRequestEvent | McpNodeEvent) => Awaitable<boolean>
}

/**
 * Edge-safe HTTP handler that runs `handler.retryEvents()` for external
 * schedulers such as Vercel Cron Jobs, Upstash QStash, or GitHub Actions.
 *
 * Verifies `Authorization: Bearer <secret>` (`CRON_SECRET` by default) with
 * constant-time comparison and returns `{ ok: true, retried, delivered, failed, expired }`.
 *
 * @experimental MCP Events is a Beta extension.
 *
 * @example
 * ```ts
 * // server/api/cron/mcp-events-retry.get.ts
 * import { mcpEventsRetryHandler } from '@nuxtjs/mcp-toolkit/server'
 * import { mcp } from '@nuxtjs/mcp-toolkit/servers'
 *
 * export default mcpEventsRetryHandler(mcp)
 * ```
 */
export function mcpEventsRetryHandler(
  handler: Pick<McpHandler, 'retryEvents'>,
  options: McpEventsRetryHandlerOptions = {},
): (event: McpRequestEvent | McpNodeEvent) => Promise<Response> {
  return async (event) => {
    if (options.authorize) {
      if (!(await options.authorize(event))) {
        return Response.json({ error: 'Unauthorized' }, { status: 401 })
      }
    } else {
      const secret = (options.secret ?? envValue(['CRON_SECRET']))?.trim()
      if (!secret) {
        return Response.json({ error: 'CRON_SECRET is not configured' }, { status: 503 })
      }
      const headers = isNodeEvent(event) ? event.headers : event.req.headers
      const provided = headers.get('authorization') ?? ''
      if (!constantTimeEqual(provided, `Bearer ${secret}`)) {
        return Response.json({ error: 'Unauthorized' }, { status: 401 })
      }
    }

    const result = await handler.retryEvents()
    return Response.json({ ok: true, ...result })
  }
}

interface RedisClientLike {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<unknown>
  unlink(key: string): Promise<unknown>
  scan(
    cursor: string,
    matchToken: 'MATCH',
    pattern: string,
    countToken: 'COUNT',
    count: number,
  ): Promise<[string, string[]]>
}

function isProductionRuntime(): boolean {
  const nodeEnv = envValue(['NODE_ENV'])
  const vercel = envValue(['VERCEL'])
  return nodeEnv === 'production' || vercel === '1' || vercel === 'true'
}

function escapeRedisGlob(value: string): string {
  return value.replaceAll(/([*?[\]\\])/g, '\\$1')
}

const PRESET_NAMESPACE = 'mcp-events:'

function toPresetKey(key: string): string {
  return `${PRESET_NAMESPACE}${key}`
}

function createUpstashRestStorage(
  url: string,
  token: string,
  send: typeof globalThis.fetch = globalThis.fetch,
): McpEventsStorage {
  const endpoint = url.replace(/\/+$/, '')

  async function command<T>(args: (string | number)[]): Promise<T> {
    const response = await send(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(args),
    })
    if (!response.ok) {
      throw new Error(`Upstash REST request failed (${response.status}).`)
    }
    const body = (await response.json()) as { result?: T; error?: string }
    if (body.error) {
      throw new Error(`Upstash REST error: ${body.error}`)
    }
    return body.result as T
  }

  return {
    async getItem(key) {
      const raw = await command<string | null>(['GET', toPresetKey(key)])
      return raw === null || raw === undefined ? null : JSON.parse(raw)
    },
    async setItem(key, value) {
      await command(['SET', toPresetKey(key), JSON.stringify(value ?? null)])
    },
    async removeItem(key) {
      await command(['UNLINK', toPresetKey(key)])
    },
    async getKeys(base) {
      const pattern = `${escapeRedisGlob(toPresetKey(base))}*`
      const found = new Set<string>()
      let cursor = '0'
      do {
        const [next, keys] = await command<[string, string[]]>([
          'SCAN',
          cursor,
          'MATCH',
          pattern,
          'COUNT',
          100,
        ])
        for (const key of keys) {
          if (key.startsWith(PRESET_NAMESPACE)) found.add(key.slice(PRESET_NAMESPACE.length))
        }
        cursor = String(next)
      } while (cursor !== '0')
      return [...found]
    },
  }
}

function createRedisUrlStorage(url: string): McpEventsStorage {
  let clientPromise: Promise<RedisClientLike> | undefined

  async function getClient(): Promise<RedisClientLike> {
    if (!clientPromise) {
      clientPromise = (async () => {
        const specifier = 'ioredis'
        type RedisCtor = new (redisUrl: string) => RedisClientLike
        let mod: { default?: RedisCtor; Redis?: RedisCtor }
        try {
          mod = (await import(/* @vite-ignore */ specifier)) as {
            default?: RedisCtor
            Redis?: RedisCtor
          }
        } catch {
          throw configError(
            'mcp.WEBHOOK_STORAGE_UNSUPPORTED',
            "MCP Events webhook storage preset 'redis' requires the `ioredis` package. Install `ioredis`, or use `storage: 'upstash'`.",
          )
        }
        const Redis = mod.default ?? mod.Redis
        if (typeof Redis !== 'function') {
          throw configError(
            'mcp.WEBHOOK_STORAGE_UNSUPPORTED',
            "MCP Events webhook storage preset 'redis' could not construct an `ioredis` client.",
          )
        }
        return new Redis(url)
      })().catch((err) => {
        clientPromise = undefined
        throw err
      })
    }
    return clientPromise
  }

  return {
    async getItem(key) {
      const client = await getClient()
      const raw = await client.get(toPresetKey(key))
      return raw === null || raw === undefined ? null : JSON.parse(raw)
    },
    async setItem(key, value) {
      const client = await getClient()
      await client.set(toPresetKey(key), JSON.stringify(value ?? null))
    },
    async removeItem(key) {
      const client = await getClient()
      await client.unlink(toPresetKey(key))
    },
    async getKeys(base) {
      const client = await getClient()
      const pattern = `${escapeRedisGlob(toPresetKey(base))}*`
      const found = new Set<string>()
      let cursor = '0'
      do {
        const [next, keys] = await client.scan(cursor, 'MATCH', pattern, 'COUNT', 100)
        for (const key of keys) {
          if (key.startsWith(PRESET_NAMESPACE)) found.add(key.slice(PRESET_NAMESPACE.length))
        }
        cursor = String(next)
      } while (cursor !== '0')
      return [...found]
    },
  }
}

/**
 * Resolves a string storage preset (`'redis'` or `'upstash'`) lazily at runtime
 * so environment variables are never baked at build time.
 *
 * @internal
 */
export function resolveWebhookStoragePreset(
  preset: McpWebhookStoragePreset,
  fallback: () => McpEventsStorage,
  send?: typeof globalThis.fetch,
): McpEventsStorage {
  let resolved: McpEventsStorage | undefined

  function resolve(): McpEventsStorage {
    if (resolved) return resolved
    if (preset === 'upstash') {
      const url = envValue(['UPSTASH_REDIS_REST_URL', 'KV_REST_API_URL'])?.trim()
      const token = envValue(['UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_TOKEN'])?.trim()
      if (url && token) {
        resolved = createUpstashRestStorage(url, token, send)
        return resolved
      }
      if (isProductionRuntime()) {
        throw configError(
          'mcp.WEBHOOK_STORAGE_UNSUPPORTED',
          "MCP Events webhook storage preset 'upstash' requires UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN (or KV_REST_API_URL and KV_REST_API_TOKEN) in production.",
        )
      }
      resolved = fallback()
      return resolved
    }

    const redisUrl = envValue(['REDIS_URL'])?.trim()
    const kvUrl = envValue(['KV_URL'])?.trim()
    const url = redisUrl || (kvUrl && /^rediss?:\/\//i.test(kvUrl) ? kvUrl : undefined)
    if (url) {
      resolved = createRedisUrlStorage(url)
      return resolved
    }
    if (isProductionRuntime()) {
      throw configError(
        'mcp.WEBHOOK_STORAGE_UNSUPPORTED',
        "MCP Events webhook storage preset 'redis' requires REDIS_URL (or a redis:// / rediss:// KV_URL) in production.",
      )
    }
    resolved = fallback()
    return resolved
  }

  return {
    getItem: (key) => resolve().getItem(key),
    setItem: (key, value) => resolve().setItem(key, value),
    removeItem: (key) => resolve().removeItem(key),
    getKeys: (base) => resolve().getKeys(base),
  }
}
