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
  /** Maximum active webhook subscriptions on one endpoint. @default 1024 */
  maxSubscriptions?: number
  /** Maximum active webhook subscriptions per principal on one endpoint. @default 32 */
  maxSubscriptionsPerPrincipal?: number
  /**
   * Maximum cumulative wall-clock milliseconds one principal may spend during a
   * single `emit()` fanout before its remaining deliveries defer to retry.
   * @default 5000
   */
  deliveryBudgetMsPerPrincipal?: number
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
  | 'budget_exceeded'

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

function parseIPv4(host: string): [number, number, number, number] | undefined {
  const parts = host.split('.')
  if (parts.length !== 4) return undefined
  const nums: number[] = []
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d*)$/.test(part)) return undefined
    const num = Number(part)
    if (!Number.isInteger(num) || num < 0 || num > 255) return undefined
    nums.push(num)
  }
  return nums as [number, number, number, number]
}

function isPrivateIPv4(host: string): boolean {
  const parts = parseIPv4(host)
  if (!parts) return false
  const [a, b, c] = parts
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  )
}

function parseIPv6Groups(host: string): number[] | undefined {
  let address = host.replace(/^\[|\]$/g, '').toLowerCase()
  const zoneIndex = address.indexOf('%')
  if (zoneIndex !== -1) address = address.slice(0, zoneIndex)
  if (!address.includes(':')) return undefined

  // Normalize trailing dotted-quad IPv4 (for example `::ffff:127.0.0.1`) to two 16-bit hex groups.
  const lastColon = address.lastIndexOf(':')
  const tail = address.slice(lastColon + 1)
  if (tail.includes('.')) {
    const v4 = parseIPv4(tail)
    if (!v4) return undefined
    const hi = ((v4[0] << 8) | v4[1]).toString(16)
    const lo = ((v4[2] << 8) | v4[3]).toString(16)
    address = `${address.slice(0, lastColon + 1)}${hi}:${lo}`
  }

  const halves = address.split('::')
  if (halves.length > 2) return undefined
  const parsePart = (part: string): number[] | undefined => {
    if (!part) return []
    const segments = part.split(':')
    const out: number[] = []
    for (const seg of segments) {
      if (!/^[\da-f]{1,4}$/.test(seg)) return undefined
      out.push(Number.parseInt(seg, 16))
    }
    return out
  }
  const left = parsePart(halves[0]!)
  const right = halves.length === 2 ? parsePart(halves[1]!) : undefined
  if (!left || (halves.length === 2 && !right)) return undefined
  if (halves.length === 1) return left.length === 8 ? left : undefined
  const missing = 8 - left.length - right!.length
  if (missing < 1) return undefined
  return [...left, ...Array.from<number>({ length: missing }).fill(0), ...right!]
}

function ipv4FromGroups(high: number, low: number): string {
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`
}

function isPrivateIPv6(host: string): boolean {
  const groups = parseIPv6Groups(host)
  if (!groups) return false
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ]
  const firstFourZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0
  // Unspecified (::) and loopback (::1)
  if (firstFourZero && g4 === 0 && g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1)) return true
  // IPv4-compatible (::a.b.c.d)
  if (firstFourZero && g4 === 0 && g5 === 0) return isPrivateIPv4(ipv4FromGroups(g6, g7))
  // IPv4-mapped (::ffff:a.b.c.d)
  if (firstFourZero && g4 === 0 && g5 === 0xffff) return isPrivateIPv4(ipv4FromGroups(g6, g7))
  // IPv4-translated (::ffff:0:a.b.c.d)
  if (firstFourZero && g4 === 0xffff && g5 === 0) return isPrivateIPv4(ipv4FromGroups(g6, g7))
  // NAT64 well-known prefix (64:ff9b::/96)
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0)
    return isPrivateIPv4(ipv4FromGroups(g6, g7))
  // NAT64 local-use prefix (64:ff9b:1::/48)
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001) return true
  // Discard prefix (100::/64)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true
  // Documentation prefix (2001:db8::/32)
  if (g0 === 0x2001 && g1 === 0x0db8) return true
  // Unique local (fc00::/7), link-local (fe80::/10), site-local (fec0::/10), multicast (ff00::/8)
  return (
    (g0 & 0xfe00) === 0xfc00 ||
    (g0 & 0xffc0) === 0xfe80 ||
    (g0 & 0xffc0) === 0xfec0 ||
    (g0 & 0xff00) === 0xff00
  )
}

function isLoopbackIp(ip: string): boolean {
  const v4 = parseIPv4(ip)
  if (v4) return v4[0] === 127
  const groups = parseIPv6Groups(ip)
  if (!groups) return false
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ]
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1)
    return true
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff)
    return g6 >> 8 === 127
  return false
}

function isDisallowedIp(ip: string, allowInsecure: boolean): boolean {
  if (allowInsecure && isLoopbackIp(ip)) return false
  if (ip.includes(':')) {
    const groups = parseIPv6Groups(ip)
    return !groups || isPrivateIPv6(ip)
  }
  const v4 = parseIPv4(ip)
  return !v4 || isPrivateIPv4(ip)
}

function isLoopbackHost(host: string): boolean {
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host === '[::1]') return true
  return isLoopbackIp(host)
}

/**
 * Why a callback URL is refused, or `undefined` when it is acceptable: HTTPS,
 * no credentials or fragment, and not a local or private address literal.
 * When `allowInsecure` is `true`, `http:` and loopback addresses (`localhost`,
 * `127.0.0.1`, `[::1]`) are also accepted for local development and testing.
 * DNS resolution and IP pinning run in `createPinnedWebhookFetch`.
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

class ForbiddenDestinationError extends Error {
  constructor(message = 'Callback resolved to a non-public address.') {
    super(message)
    this.name = 'ForbiddenDestinationError'
  }
}

interface LookupAddress {
  address: string
  family: number
}

export type WebhookDnsLookup = (
  hostname: string,
  options: { all: true; verbatim: true },
) => Promise<LookupAddress[]>

interface NodeHttpMessageLike {
  statusCode?: number
  headers: Record<string, string | string[] | undefined>
  on(event: 'data', listener: (chunk: Uint8Array) => void): void
  on(event: 'end', listener: () => void): void
  on(event: 'error', listener: (error: Error) => void): void
  destroy(): void
}

interface NodeClientRequestLike {
  on(event: 'error', listener: (error: Error) => void): void
  write(chunk: string | Uint8Array): void
  end(): void
  destroy(error?: Error): void
}

type NodeLookupCallback = (
  err: Error | null,
  address: string | LookupAddress[],
  family?: number,
) => void

interface NodeRequestOptionsLike {
  hostname: string
  port: number
  path: string
  method: string
  headers: Record<string, string>
  signal?: AbortSignal
  servername?: string
  lookup: (
    hostname: string,
    options: { all?: boolean } | NodeLookupCallback,
    callback?: NodeLookupCallback,
  ) => void
}

interface NodeHttpTransport {
  lookup: WebhookDnsLookup
  httpRequest: (
    options: NodeRequestOptionsLike,
    callback: (res: NodeHttpMessageLike) => void,
  ) => NodeClientRequestLike
  httpsRequest: (
    options: NodeRequestOptionsLike,
    callback: (res: NodeHttpMessageLike) => void,
  ) => NodeClientRequestLike
}

const MAX_CALLBACK_RESPONSE_BYTES = 64 * 1024
const NULL_BODY_STATUSES = new Set([204, 205, 304])

let nodeTransportPromise: Promise<NodeHttpTransport | null> | undefined

function loadNodeTransport(): Promise<NodeHttpTransport | null> {
  if (!nodeTransportPromise) {
    nodeTransportPromise = (async () => {
      try {
        const dnsSpec = 'node:dns/promises'
        const httpSpec = 'node:http'
        const httpsSpec = 'node:https'
        const [dnsMod, httpMod, httpsMod] = await Promise.all([
          import(/* @vite-ignore */ dnsSpec) as Promise<{ lookup?: WebhookDnsLookup }>,
          import(/* @vite-ignore */ httpSpec) as Promise<{
            request?: NodeHttpTransport['httpRequest']
          }>,
          import(/* @vite-ignore */ httpsSpec) as Promise<{
            request?: NodeHttpTransport['httpsRequest']
          }>,
        ])
        if (
          typeof dnsMod.lookup !== 'function' ||
          typeof httpMod.request !== 'function' ||
          typeof httpsMod.request !== 'function'
        ) {
          return null
        }
        return {
          lookup: dnsMod.lookup,
          httpRequest: httpMod.request,
          httpsRequest: httpsMod.request,
        }
      } catch {
        return null
      }
    })()
  }
  return nodeTransportPromise
}

/**
 * Default webhook sender: resolves callback hostnames, rejects non-public IPs
 * (including private IPv4/IPv6, link-local, loopback, and IPv4-mapped IPv6),
 * and pins the validated IP on the socket while keeping original `Host` and TLS
 * SNI/hostname verification. Falls back to `globalThis.fetch` on runtimes
 * without Node networking modules.
 *
 * @internal
 */
export function createPinnedWebhookFetch(
  allowInsecure = false,
  lookupOverride?: WebhookDnsLookup,
): typeof globalThis.fetch {
  return async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (refuseCallbackUrl(rawUrl, allowInsecure)) {
      throw new ForbiddenDestinationError()
    }
    const url = new URL(rawUrl)
    const transport = await loadNodeTransport()
    if (!transport) {
      return globalThis.fetch(input, init)
    }

    const host = url.hostname.replace(/^\[|\]$/g, '')
    const isIpLiteral = Boolean(parseIPv4(host) || parseIPv6Groups(host))
    let pinned: LookupAddress
    if (isIpLiteral) {
      if (isDisallowedIp(host, allowInsecure)) {
        throw new ForbiddenDestinationError()
      }
      pinned = { address: host, family: host.includes(':') ? 6 : 4 }
    } else {
      const dnsLookup = lookupOverride ?? transport.lookup
      const resolved = await dnsLookup(host, { all: true, verbatim: true })
      if (!resolved.length) {
        throw new Error(`DNS lookup for ${host} returned no addresses.`)
      }
      for (const entry of resolved) {
        if (isDisallowedIp(entry.address, allowInsecure)) {
          throw new ForbiddenDestinationError()
        }
      }
      pinned = resolved[0]!
    }

    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value
    })
    const bodyBytes =
      typeof init?.body === 'string'
        ? encoder.encode(init.body)
        : init?.body instanceof Uint8Array
          ? init.body
          : undefined
    if (bodyBytes !== undefined && !headers['content-length']) {
      headers['content-length'] = String(bodyBytes.byteLength)
    }
    const isHttps = url.protocol === 'https:'
    const port = url.port ? Number(url.port) : isHttps ? 443 : 80
    const requestFn = isHttps ? transport.httpsRequest : transport.httpRequest

    return await new Promise<Response>((resolve, reject) => {
      let settled = false
      let req: NodeClientRequestLike | undefined
      const fail = (error: unknown, res?: NodeHttpMessageLike) => {
        if (settled) return
        settled = true
        res?.destroy()
        req?.destroy()
        reject(error instanceof Error ? error : new Error(String(error)))
      }

      try {
        req = requestFn(
          {
            hostname: host,
            port,
            path: `${url.pathname}${url.search}`,
            method: init?.method ?? 'POST',
            headers,
            signal: init?.signal ?? undefined,
            ...(isHttps && !isIpLiteral ? { servername: host } : {}),
            lookup: (_hostname, opts, cb) => {
              if (typeof opts === 'function') {
                opts(null, pinned.address, pinned.family)
                return
              }
              if (!cb) return
              if (opts?.all) {
                cb(null, [{ address: pinned.address, family: pinned.family }])
                return
              }
              cb(null, pinned.address, pinned.family)
            },
          },
          (res) => {
            try {
              const status = res.statusCode ?? 500
              if (!Number.isInteger(status) || status < 200 || status > 599) {
                fail(new RangeError(`Callback returned unsupported HTTP status ${status}.`), res)
                return
              }
              const responseHeaders = new Headers()
              for (const [key, value] of Object.entries(res.headers)) {
                if (Array.isArray(value)) {
                  for (const item of value) responseHeaders.append(key, item)
                } else if (value !== undefined) {
                  responseHeaders.set(key, value)
                }
              }
              const chunks: Uint8Array[] = []
              let total = 0
              const finish = () => {
                if (settled) return
                try {
                  let response: Response
                  if (NULL_BODY_STATUSES.has(status)) {
                    response = new Response(null, { status, headers: responseHeaders })
                  } else {
                    const merged = new Uint8Array(total)
                    let offset = 0
                    for (const chunk of chunks) {
                      merged.set(chunk, offset)
                      offset += chunk.byteLength
                    }
                    response = new Response(merged, { status, headers: responseHeaders })
                  }
                  settled = true
                  resolve(response)
                } catch (error) {
                  fail(error, res)
                }
              }
              res.on('data', (chunk) => {
                if (settled) return
                try {
                  const remaining = MAX_CALLBACK_RESPONSE_BYTES - total
                  if (remaining <= 0) {
                    res.destroy()
                    finish()
                    return
                  }
                  const slice = chunk.byteLength > remaining ? chunk.subarray(0, remaining) : chunk
                  chunks.push(slice)
                  total += slice.byteLength
                } catch (error) {
                  fail(error, res)
                }
              })
              res.on('end', finish)
              res.on('error', (error) => fail(error, res))
            } catch (error) {
              fail(error, res)
            }
          },
        )

        req.on('error', (error) => fail(error))
        if (bodyBytes !== undefined) req.write(bodyBytes)
        req.end()
      } catch (error) {
        fail(error)
      }
    })
  }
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
    if (error instanceof ForbiddenDestinationError) return { reason: 'forbidden_destination' }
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
  unlink(...keys: string[]): Promise<unknown>
  mget(...keys: string[]): Promise<(string | null)[]>
  hmget(key: string, ...fields: string[]): Promise<(string | null)[]>
  eval(script: string, numkeys: number, ...args: (string | number)[]): Promise<unknown>
  scan(
    cursor: string,
    matchToken: 'MATCH',
    pattern: string,
    countToken: 'COUNT',
    count: number,
  ): Promise<[string, string[]]>
}

/** @internal Minimal Redis command surface for atomic event logs. */
export interface AtomicRedisBackend {
  eval<T = unknown>(script: string, keys: string[], args: (string | number)[]): Promise<T>
  mget(keys: string[]): Promise<(string | null)[]>
  hmget(key: string, fields: string[]): Promise<(string | null)[]>
  unlink(keys: string[]): Promise<void>
}

/** @internal */
export function isProductionRuntime(): boolean {
  const nodeEnv = envValue(['NODE_ENV'])
  const vercel = envValue(['VERCEL'])
  return nodeEnv === 'production' || vercel === '1' || vercel === 'true'
}

function isTestRuntime(): boolean {
  return envValue(['NODE_ENV']) === 'test'
}

function escapeRedisGlob(value: string): string {
  return value.replaceAll(/([*?[\]\\])/g, '\\$1')
}

const PRESET_NAMESPACE = 'mcp-events:'

function toPresetKey(key: string): string {
  return `${PRESET_NAMESPACE}${key}`
}

function createUpstashCommand(
  url: string,
  token: string,
  send: typeof globalThis.fetch = globalThis.fetch,
) {
  const endpoint = url.replace(/\/+$/, '')

  return async function command<T>(args: (string | number)[]): Promise<T> {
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
}

function createUpstashRestStorage(
  url: string,
  token: string,
  send: typeof globalThis.fetch = globalThis.fetch,
): McpEventsStorage {
  const command = createUpstashCommand(url, token, send)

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

function createUpstashAtomicBackend(
  url: string,
  token: string,
  send: typeof globalThis.fetch = globalThis.fetch,
): AtomicRedisBackend {
  const command = createUpstashCommand(url, token, send)
  return {
    eval: <T = unknown>(script: string, keys: string[], args: (string | number)[]) =>
      command<T>(['EVAL', script, keys.length, ...keys, ...args]),
    mget: (keys) => command<(string | null)[]>(['MGET', ...keys]),
    hmget: (key, fields) => command<(string | null)[]>(['HMGET', key, ...fields]),
    async unlink(keys) {
      if (keys.length) await command(['UNLINK', ...keys])
    },
  }
}

function createLazyRedisClient(url: string): () => Promise<RedisClientLike> {
  let clientPromise: Promise<RedisClientLike> | undefined

  return async function getClient(): Promise<RedisClientLike> {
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
            "MCP Events storage preset 'redis' requires the `ioredis` package. Install `ioredis`, or use `storage: 'upstash'`.",
          )
        }
        const Redis = mod.default ?? mod.Redis
        if (typeof Redis !== 'function') {
          throw configError(
            'mcp.WEBHOOK_STORAGE_UNSUPPORTED',
            "MCP Events storage preset 'redis' could not construct an `ioredis` client.",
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
}

function createRedisUrlStorage(url: string): McpEventsStorage {
  const getClient = createLazyRedisClient(url)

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

function createRedisAtomicBackend(url: string): AtomicRedisBackend {
  const getClient = createLazyRedisClient(url)
  return {
    async eval<T = unknown>(script: string, keys: string[], args: (string | number)[]) {
      const client = await getClient()
      return (await client.eval(script, keys.length, ...keys, ...args)) as T
    },
    async mget(keys) {
      const client = await getClient()
      return client.mget(...keys)
    },
    async hmget(key, fields) {
      const client = await getClient()
      return client.hmget(key, ...fields)
    },
    async unlink(keys) {
      if (!keys.length) return
      const client = await getClient()
      await client.unlink(...keys)
    },
  }
}

type PresetCredentials =
  | { kind: 'upstash'; url: string; token: string }
  | { kind: 'redis'; url: string }
  | { kind: 'memory' }

function resolvePresetCredentials(preset: McpWebhookStoragePreset): PresetCredentials {
  if (isTestRuntime() && !isProductionRuntime()) return { kind: 'memory' }

  if (preset === 'upstash') {
    const url = envValue(['UPSTASH_REDIS_REST_URL', 'KV_REST_API_URL'])?.trim()
    const token = envValue(['UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_TOKEN'])?.trim()
    if (url && token) return { kind: 'upstash', url, token }
    if (isProductionRuntime()) {
      throw configError(
        'mcp.WEBHOOK_STORAGE_UNSUPPORTED',
        "MCP Events storage preset 'upstash' requires UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN (or KV_REST_API_URL and KV_REST_API_TOKEN) in production.",
      )
    }
    return { kind: 'memory' }
  }

  const redisUrl = envValue(['REDIS_URL'])?.trim()
  const kvUrl = envValue(['KV_URL'])?.trim()
  const url = redisUrl || (kvUrl && /^rediss?:\/\//i.test(kvUrl) ? kvUrl : undefined)
  if (url) return { kind: 'redis', url }
  if (isProductionRuntime()) {
    throw configError(
      'mcp.WEBHOOK_STORAGE_UNSUPPORTED',
      "MCP Events storage preset 'redis' requires REDIS_URL (or a redis:// / rediss:// KV_URL) in production.",
    )
  }
  return { kind: 'memory' }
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
    const creds = resolvePresetCredentials(preset)
    if (creds.kind === 'upstash') {
      resolved = createUpstashRestStorage(creds.url, creds.token, send)
    } else if (creds.kind === 'redis') {
      resolved = createRedisUrlStorage(creds.url)
    } else {
      resolved = fallback()
    }
    return resolved
  }

  return {
    getItem: (key) => resolve().getItem(key),
    setItem: (key, value) => resolve().setItem(key, value),
    removeItem: (key) => resolve().removeItem(key),
    getKeys: (base) => resolve().getKeys(base),
  }
}

/**
 * Resolves an atomic Redis/Upstash backend for `createMcpEventLog()` lazily at
 * runtime, returning `null` when falling back to in-memory storage in dev/test.
 *
 * @internal
 */
export function resolveAtomicRedisBackend(
  preset: McpWebhookStoragePreset,
  send?: typeof globalThis.fetch,
): () => AtomicRedisBackend | null {
  let resolved: AtomicRedisBackend | null | undefined

  return () => {
    if (resolved !== undefined) return resolved
    const creds = resolvePresetCredentials(preset)
    if (creds.kind === 'upstash') {
      resolved = createUpstashAtomicBackend(creds.url, creds.token, send)
    } else if (creds.kind === 'redis') {
      resolved = createRedisAtomicBackend(creds.url)
    } else {
      resolved = null
    }
    return resolved
  }
}
