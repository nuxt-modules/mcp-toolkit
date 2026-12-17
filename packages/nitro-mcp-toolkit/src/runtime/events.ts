import { createMcpEventLog } from './event-log.ts'
import { explicitPollInterval } from './event.ts'
import {
  asProtocolError,
  configError,
  isRecord,
  McpError,
  protocolData,
  SEP_3415_ERROR_CODES,
} from './errors.ts'
import { defineMcpExtension } from './extension.ts'
import { OAuthUnavailable } from './oauth.ts'
import { envValue } from './oauth/env.ts'
import { refusalOptions } from './refusal.ts'
import { describeIssues, jsonSchema, validate } from './schema.ts'
import { ScopeRefusal } from './scopes.ts'
import { sha256 } from './encoding.ts'
import { eventData, splitEvents } from './stream.ts'
import { vercelDeadline } from './vercel-telemetry.ts'
import {
  EMPTY_RETRY_RESULT,
  VERIFIED_FOR_MS,
  canonicalJson,
  RETRY_SCHEDULE_MS,
  attemptDelivery,
  createPinnedWebhookFetch,
  memoryStorage,
  randomId,
  refuseCallbackUrl,
  resolveAtomicRedisBackend,
  resolveWebhookStoragePreset,
  secretBytes,
  verifyCallback,
} from './webhook.ts'
import type { H3Event } from 'h3'
import type { McpEventLog } from './event-log.ts'
import type { McpExtension } from './extension.ts'
import type {
  McpCatalogEvent,
  McpEventCheckResult,
  McpEventOccurrence,
  McpEventPosition,
  McpEventSubscriber,
} from './definition.ts'
import type {
  McpEventDelivery,
  McpEventsRetryResult,
  McpEventsStorage,
  McpEventSubscriptionStore,
  McpSchemaShape,
  McpWebhookOptions,
  McpWebhookStoragePreset,
  McpWebhookSubscription,
} from './webhook.ts'

/** The extension identifier SEP-3415 assigns to MCP Events. */
export const EVENTS_EXTENSION = 'io.modelcontextprotocol/events'

const SUBSCRIPTION_ID_META = 'io.modelcontextprotocol/subscriptionId'
const INVALID_PARAMS = -32602
const METHOD_NOT_FOUND = -32601
const INTERNAL_ERROR = -32603
const {
  HeaderMismatch: HEADER_MISMATCH,
  NotFound: NOT_FOUND,
  Forbidden: FORBIDDEN,
  ResourceExhausted: RESOURCE_EXHAUSTED,
  Unsupported: UNSUPPORTED,
  CallbackEndpointError: CALLBACK_ENDPOINT_ERROR,
} = SEP_3415_ERROR_CODES
const DEFAULT_TTL_MS = 86_400_000
const MAX_TTL_MS = 604_800_000
const DEFAULT_MAX_EVENTS = 100
const MAX_EVENTS = 1000
/** The most occurrences a subscribe or stream replays from its cursor. */
const MAX_REPLAY = 1000
const DEFAULT_HEARTBEAT_MS = 30_000
const MIN_HEARTBEAT_MS = 1_000
const MAX_HEARTBEAT_MS = 60_000
const DEFAULT_MAX_STREAMS = 1024
const DEFAULT_MAX_STREAMS_PER_PRINCIPAL = 32
/** Maximum buffered SSE frames before a stalled reader is disconnected. */
const MAX_STREAM_QUEUE = 128
/** Time left before a platform deadline (Vercel `maxDuration`) to close a stream cleanly. */
const STREAM_DEADLINE_MARGIN_MS = 5000

type Params = Record<string, unknown>
type EventsMethod = (params: Params, event: H3Event) => Promise<Record<string, unknown>>
type JsonRpcId = string | number

/** Options for SSE push delivery (`events/stream`). @experimental */
export interface McpStreamOptions {
  /** Default heartbeat interval in milliseconds. @default 30000 */
  heartbeatMs?: number
  /** Minimum heartbeat interval clients may request in milliseconds. @default 1000 */
  minHeartbeatMs?: number
  /** Maximum heartbeat interval clients may request in milliseconds. @default 60000 */
  maxHeartbeatMs?: number
  /** Maximum concurrent open `events/stream` connections on one endpoint. @default 1024 */
  maxStreams?: number
  /** Maximum concurrent open `events/stream` connections per principal. @default 32 */
  maxStreamsPerPrincipal?: number
  /**
   * Identify the subscribing caller for `subscriber.principal` and `terminate()`.
   * Defaults to `webhook.principal` if configured, else `event.context.oauth?.sub`.
   */
  principal?: (event: H3Event) => string | undefined | Promise<string | undefined>
}

/** Options for automatic `events/poll` delivery from `emit()`. @experimental */
export interface McpPollOptions {
  /**
   * Where auto-logged occurrences are kept. Inherits `eventsOptions.storage`
   * (or `eventsOptions.webhook.storage`) when omitted. Pass an `McpEventsStorage`
   * or `'redis'` / `'upstash'` for an atomic Redis-backed cursor log.
   */
  storage?: McpEventsStorage | McpWebhookStoragePreset
  /** Key prefix for auto-logged event streams (each event appends `:<eventName>`). @default 'event-log' */
  prefix?: string
  /** Maximum occurrences retained per event type before oldest entries are trimmed. @default 1000 */
  maxEntries?: number
  /**
   * Default `nextPollMs` hint for events that do not declare their own `pollIntervalMs`.
   * Pass a function to compute the interval per caller or event (for example, by user plan).
   */
  intervalMs?:
    | number
    | ((event: H3Event, context: { name: string; arguments: unknown }) => number | Promise<number>)
}

/** Options for MCP Events on one endpoint. @experimental */
export interface McpEventsOptions {
  /**
   * Speak the dialect ChatGPT reads as well: advertise a top-level
   * `capabilities.events`, send each webhook delivery with `webhook-id` set to
   * the `eventId`, and number errors as the design sketch does (`-32011` to
   * `-32015` rather than SEP-3415's `-32023` to `-32027`).
   * @default true
   */
  chatgpt?: boolean
  /**
   * Key namespace prefix applied to webhook subscriptions, retry queues, and
   * auto-poll event logs when their own `prefix` is omitted. Set automatically
   * from the endpoint route slug by the Nuxt and Nitro modules so multiple
   * endpoints sharing one storage backend stay isolated.
   */
  prefix?: string
  /**
   * Shared persistence backend for MCP Events (webhook subscriptions, retry
   * queues, and auto-poll event logs). Pass an `McpEventsStorage` (such as
   * Nitro's `useStorage('mcp-events')`), or `'redis'` / `'upstash'` to read
   * credentials lazily from environment variables at runtime.
   * Individual `webhook.storage` or `poll.storage` options override this.
   */
  storage?: McpEventsStorage | McpWebhookStoragePreset
  /**
   * Automatically serve `events/poll` (and cursor-based replay on
   * `events/subscribe` and `events/stream`) for event types that omit a custom
   * `check` function, by recording each `emit()` into a per-event cursor log
   * backed by `poll.storage ?? storage ?? webhook.storage`.
   */
  poll?: boolean | McpPollOptions
  /**
   * Serve SSE push delivery (`events/stream`): a long-lived POST returning
   * `text/event-stream` notifications (`notifications/events/active`,
   * `notifications/events/event`, `notifications/events/heartbeat`,
   * `notifications/events/terminated`) followed by a `complete` result when
   * the server closes the stream.
   */
  stream?: boolean | McpStreamOptions
  /**
   * Serve webhook delivery: `events/subscribe`, `events/unsubscribe`, and a
   * signed POST to each subscriber when an event type is emitted. Requires an
   * authenticated caller.
   */
  webhook?: boolean | McpWebhookOptions
}

/** ChatGPT follows the pre-SEP design sketch, which numbers the same errors -32011 to -32015. */
function sketchCode(code: number): number {
  return code <= NOT_FOUND && code >= CALLBACK_ENDPOINT_ERROR ? code + 12 : code
}

function sketchError(error: unknown): never {
  if (error instanceof McpError && sketchCode(error.code) !== error.code)
    throw new McpError({
      code: sketchCode(error.code),
      status: error.status,
      message: error.message,
      ...(error.data ? { data: error.data } : {}),
    })
  throw error
}

function invalidParams(message: string): McpError {
  return new McpError({ code: INVALID_PARAMS, message })
}

function optionalInteger(params: Params, key: string): number | undefined {
  const value = params[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0)
    throw invalidParams(`${key} must be a non-negative integer.`)
  return value
}

async function argumentsOf(type: McpCatalogEvent, params: Params): Promise<unknown> {
  if (!type.inputSchema) return undefined
  const { value, issues } = await validate(type.inputSchema, params.arguments ?? {})
  if (issues) throw invalidParams(`Invalid arguments: ${describeIssues(issues)}`)
  return value
}

/** Read a page from `check`, refusing occurrences a client could not rely on. */
async function read(
  type: McpCatalogEvent,
  args: unknown,
  position: McpEventPosition,
  event: H3Event,
  method: 'events/poll' | 'events/subscribe' | 'events/stream' = 'events/poll',
): Promise<McpEventCheckResult> {
  const checked = await type.poll!(args, position, event, method)
  // A read that starts from now returns only the position to resume from.
  const occurrences = position.cursor === null ? [] : checked.events
  for (const occurrence of occurrences) {
    if (typeof occurrence.eventId !== 'string' || occurrence.eventId === '')
      throw new McpError({
        message: `The event ${JSON.stringify(type.name)} returned an occurrence without an eventId.`,
      })
    const { issues } = await validate(type.payloadSchema, occurrence.data)
    if (issues)
      throw new McpError({
        message: `The event ${JSON.stringify(type.name)} returned data that does not match its payloadSchema: ${describeIssues(issues)}.`,
      })
  }
  return { ...checked, events: occurrences }
}

function positionOf(params: Params): Pick<McpEventPosition, 'cursor' | 'maxAgeMs'> {
  const cursor = params.cursor ?? null
  if (cursor !== null && typeof cursor !== 'string')
    throw invalidParams('cursor must be a string or null.')
  const maxAgeMs = optionalInteger(params, 'maxAgeMs')
  return { cursor, ...(maxAgeMs !== undefined ? { maxAgeMs } : {}) }
}

function optionalPositiveInteger(params: Params, key: string): number | undefined {
  const value = params[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0)
    throw invalidParams(`${key} must be a positive integer.`)
  return value
}

function jsonRpcIdOf(body: Record<string, unknown>): JsonRpcId {
  const { id } = body
  if (typeof id === 'string' || (typeof id === 'number' && Number.isInteger(id))) return id
  throw invalidParams('Request id must be a string or integer.')
}

function isHandlerRefusal(error: unknown): boolean {
  return (
    error instanceof ScopeRefusal ||
    error instanceof OAuthUnavailable ||
    refusalOptions(error) !== undefined
  )
}

function jsonRpcResponse(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function errorResponse(
  error: unknown,
  id: JsonRpcId | null,
  isModern: boolean,
  chatgpt: boolean,
): Response {
  const mapped = (() => {
    try {
      if (chatgpt) sketchError(error)
      throw error
    } catch (caught) {
      return caught
    }
  })()
  const protocol = asProtocolError(mapped)
  const code = protocol ? protocol.code : INTERNAL_ERROR
  const message = protocol ? protocol.message : 'Internal error'
  const data = protocol ? protocolData(protocol) : undefined
  // On 2026-07-28, JSON-RPC errors carry their HTTP status; on 2025-*, only
  // 401/403 OAuth challenges keep their HTTP status while JSON-RPC errors use 200.
  const status = protocol
    ? isModern || protocol.status === 401 || protocol.status === 403
      ? protocol.status
      : 200
    : isModern
      ? 500
      : 200
  return jsonRpcResponse(
    {
      jsonrpc: '2.0',
      id,
      error: { code, message, ...(data ? { data } : {}) },
    },
    status,
  )
}

function wireOccurrence(
  name: string,
  { eventId, timestamp, data, _meta }: McpEventOccurrence,
  now: string,
) {
  return { eventId, name, timestamp: timestamp ?? now, data, ...(_meta ? { _meta } : {}) }
}

/** @internal */
export interface McpEventsBinding {
  extension: McpExtension
  retry: () => Promise<McpEventsRetryResult>
  chatgpt: boolean
  /** Serve `events/stream` SSE push on both 2026-07-28 and 2025-*. */
  stream: (event: H3Event, body: Record<string, unknown>, isModern: boolean) => Promise<Response>
  /** Serve `events/*` JSON-RPC methods for 2025-* clients. */
  dispatchLegacy: (event: H3Event, body: Record<string, unknown>) => Promise<Response>
}

interface ActiveEventStream {
  id: string
  requestId: JsonRpcId
  name: string
  principal: string
  args: unknown
  subscriber: McpEventSubscriber
  cursor: string | null
  meta: Record<string, unknown>
  write: (message: Record<string, unknown>) => void
  resetHeartbeat: () => void
  closeGracefully: () => void
}

/** @internal */
export function createEventsBinding(
  events: readonly McpCatalogEvent[],
  options: McpEventsOptions = {},
  report: (delivery: McpEventDelivery) => void,
  observePoll?: (
    type: McpCatalogEvent,
    poll: NonNullable<McpCatalogEvent['poll']>,
  ) => NonNullable<McpCatalogEvent['poll']>,
): McpEventsBinding {
  const chatgpt = options.chatgpt ?? true
  const pollOptions = options.poll === true ? {} : options.poll || undefined
  const streamOptions = options.stream === true ? {} : options.stream || undefined
  const autoWebhook =
    options.webhook === undefined &&
    !streamOptions &&
    !pollOptions &&
    events.some((type) => !type.poll)
  const rawWebhook = options.webhook === true || autoWebhook ? {} : options.webhook || undefined
  const webhook = rawWebhook
    ? {
        ...rawWebhook,
        ...(rawWebhook.prefix === undefined && options.prefix !== undefined
          ? { prefix: options.prefix }
          : {}),
        ...(rawWebhook.storage === undefined && options.storage !== undefined
          ? { storage: options.storage }
          : {}),
      }
    : undefined
  const pollStorage = pollOptions?.storage ?? options.storage ?? webhook?.storage

  async function projectForSubscriber(
    type: McpCatalogEvent,
    subscriber: McpEventSubscriber,
    occurrence: McpEventOccurrence,
  ): Promise<unknown> {
    if (!type.payload) return occurrence.data
    const data = await type.payload(occurrence, subscriber)
    if (data === null) return null
    const { issues } = await validate(type.payloadSchema, data)
    if (issues)
      throw new TypeError(
        `The payload of ${JSON.stringify(type.name)} for a subscriber does not match its payloadSchema: ${describeIssues(issues)}.`,
      )
    return data
  }

  const defaultPrincipalOf =
    streamOptions?.principal ??
    webhook?.principal ??
    ((e: H3Event) => {
      const sub = e.context.oauth?.sub
      return typeof sub === 'string' && sub ? sub : undefined
    })

  const autoLogs = new Map<string, McpEventLog>()
  const basePollPrefix =
    pollOptions?.prefix ??
    (webhook?.prefix
      ? `${webhook.prefix}:event-log`
      : options.prefix
        ? `${options.prefix}:event-log`
        : 'event-log')

  if (
    pollOptions &&
    !pollStorage &&
    envValue(['NODE_ENV']) === 'production' &&
    events.some((type) => !type.poll)
  ) {
    console.warn(
      "[nitro-mcp-toolkit] MCP Events auto-poll is using in-memory storage in production. Event history and cursors are lost on restart and are not shared across serverless instances. Pass `eventsOptions.storage` (for example `'redis'`, `'upstash'`, or `useStorage('mcp-events')`) to persist them.",
    )
  }

  const boundEvents: McpCatalogEvent[] = events.map((type) => {
    const fallbackInterval = pollOptions?.intervalMs
    const pollIntervalMs: McpCatalogEvent['pollIntervalMs'] =
      !(explicitPollInterval in type) && fallbackInterval !== undefined
        ? typeof fallbackInterval === 'function'
          ? (args, event) => fallbackInterval(event, { name: type.name, arguments: args })
          : fallbackInterval
        : type.pollIntervalMs
    if (!pollOptions || type.poll) {
      return pollIntervalMs === type.pollIntervalMs ? type : { ...type, pollIntervalMs }
    }

    const autoLog = createMcpEventLog({
      ...(pollStorage !== undefined ? { storage: pollStorage } : {}),
      prefix: `${basePollPrefix}:${type.name}`,
      ...(pollOptions.maxEntries !== undefined ? { maxEntries: pollOptions.maxEntries } : {}),
    })
    autoLogs.set(type.name, autoLog)

    const syntheticPoll: NonNullable<McpCatalogEvent['poll']> = async (
      args,
      position,
      event,
      method = 'events/poll',
    ) => {
      await type.authorize(args, event)
      const principal = (await defaultPrincipalOf(event)) ?? ''
      const subscriber: McpEventSubscriber = {
        id: `poll:${principal || 'anonymous'}`,
        principal,
        name: type.name,
        arguments: args ?? null,
      }
      const checked = await autoLog.poll(
        position,
        type.match ? (occurrence) => type.match!(args, occurrence, subscriber) : undefined,
      )
      if (
        method !== 'events/poll' ||
        !type.payload ||
        position.cursor === null ||
        checked.events.length === 0
      )
        return checked
      const projected: McpEventOccurrence[] = []
      for (const occurrence of checked.events) {
        const data = await projectForSubscriber(type, subscriber, occurrence)
        if (data !== null) projected.push({ ...occurrence, data })
      }
      return { ...checked, events: projected }
    }

    return {
      ...type,
      pollIntervalMs,
      poll: observePoll ? observePoll(type, syntheticPoll) : syntheticPoll,
    }
  })

  const undeliverable = webhook || streamOptions ? [] : boundEvents.filter((type) => !type.poll)
  if (undeliverable.length)
    throw configError(
      'mcp.EVENT_NOT_DELIVERABLE',
      `The event types ${undeliverable.map((type) => JSON.stringify(type.name)).join(', ')} have no check function, and the endpoint does not serve poll, stream, or webhook delivery.`,
    )
  const byName = new Map(boundEvents.map((type) => [type.name, type]))
  // Converted once, so a schema that cannot be advertised fails at startup.
  const listed = boundEvents.map((type) => ({
    name: type.name,
    ...(type.title ? { title: type.title } : {}),
    ...(type.description ? { description: type.description } : {}),
    delivery: [
      ...(type.poll ? ['poll'] : []),
      ...(streamOptions ? ['push'] : []),
      ...(webhook ? ['webhook'] : []),
    ],
    inputSchema: type.inputSchema ? jsonSchema(type.inputSchema, 'input') : { type: 'object' },
    payloadSchema: jsonSchema(type.payloadSchema, 'output'),
    ...(type._meta ? { _meta: type._meta } : {}),
  }))

  function typeOf(params: Params): McpCatalogEvent {
    if (typeof params.name !== 'string') throw invalidParams('name must be a string.')
    const type = byName.get(params.name)
    if (!type)
      throw new McpError({
        code: NOT_FOUND,
        status: 404,
        message: `Unknown event ${JSON.stringify(params.name)}.`,
        data: { kind: 'event' },
      })
    return type
  }

  async function poll(params: Params, event: H3Event) {
    const type = typeOf(params)
    if (!type.poll)
      throw new McpError({
        code: UNSUPPORTED,
        message: `The event ${JSON.stringify(type.name)} does not support poll delivery.`,
        data: { feature: 'deliveryMode', value: 'poll' },
      })
    const args = await argumentsOf(type, params)
    const maxEvents = Math.min(
      optionalInteger(params, 'maxEvents') ?? DEFAULT_MAX_EVENTS,
      MAX_EVENTS,
    )
    const checked = await read(type, args, { ...positionOf(params), maxEvents }, event)

    const resolvedInterval =
      checked.nextPollMs !== undefined
        ? checked.nextPollMs
        : typeof type.pollIntervalMs === 'function'
          ? await type.pollIntervalMs(args, event)
          : type.pollIntervalMs
    if (
      typeof resolvedInterval !== 'number' ||
      !Number.isFinite(resolvedInterval) ||
      resolvedInterval <= 0
    )
      throw new McpError({
        message: `The event ${JSON.stringify(type.name)} returned an invalid nextPollMs: ${String(resolvedInterval)}.`,
      })
    const nextPollMs = Math.max(1, Math.round(resolvedInterval))

    const now = new Date().toISOString()
    return {
      resultType: 'complete',
      events: checked.events.map((occurrence) => wireOccurrence(type.name, occurrence, now)),
      cursor: checked.cursor,
      // An event type that cannot replay has no position to have skipped past.
      truncated: checked.cursor !== null && checked.truncated === true,
      hasMore: checked.hasMore === true,
      nextPollMs,
    }
  }

  // Live SSE push subscriptions (`events/stream`).
  const activeStreams = new Set<ActiveEventStream>()
  const reservedByPrincipal = new Map<string, number>()
  let reservedStreams = 0
  const minHeartbeatMs = Math.max(10, streamOptions?.minHeartbeatMs ?? MIN_HEARTBEAT_MS)
  const maxHeartbeatMs = Math.max(minHeartbeatMs, streamOptions?.maxHeartbeatMs ?? MAX_HEARTBEAT_MS)
  const defaultHeartbeatMs = Math.min(
    Math.max(streamOptions?.heartbeatMs ?? DEFAULT_HEARTBEAT_MS, minHeartbeatMs),
    maxHeartbeatMs,
  )
  const maxStreams = Math.max(1, streamOptions?.maxStreams ?? DEFAULT_MAX_STREAMS)
  const maxStreamsPerPrincipal = Math.min(
    maxStreams,
    Math.max(1, streamOptions?.maxStreamsPerPrincipal ?? DEFAULT_MAX_STREAMS_PER_PRINCIPAL),
  )

  function countPrincipalStreams(principal: string): number {
    let count = reservedByPrincipal.get(principal) ?? 0
    for (const entry of activeStreams) {
      if (entry.principal === principal) count++
    }
    return count
  }

  async function deliverToStreams(
    type: McpCatalogEvent,
    occurrences: McpEventOccurrence[],
  ): Promise<void> {
    if (!streamOptions) return
    const subscribers = [...activeStreams].filter((entry) => entry.name === type.name)
    if (!subscribers.length) return
    await Promise.all(
      subscribers.map(async (entry) => {
        for (const occurrence of occurrences) {
          try {
            if (type.match && !(await type.match(entry.args, occurrence, entry.subscriber)))
              continue
            const data = await projectForSubscriber(type, entry.subscriber, occurrence)
            if (data === null) continue
            const nextCursor = type.poll ? (occurrence.cursor ?? entry.cursor) : null
            entry.cursor = nextCursor
            entry.write({
              jsonrpc: '2.0',
              method: 'notifications/events/event',
              params: {
                ...wireOccurrence(type.name, { ...occurrence, data }, new Date().toISOString()),
                cursor: nextCursor,
                _meta: entry.meta,
              },
            })
            entry.resetHeartbeat()
          } catch (error) {
            const protocol = asProtocolError(error)
            entry.write({
              jsonrpc: '2.0',
              method: 'notifications/events/error',
              params: {
                error: {
                  code: protocol ? protocol.code : INTERNAL_ERROR,
                  message: protocol ? protocol.message : 'Internal error',
                },
                _meta: entry.meta,
              },
            })
          }
        }
      }),
    )
  }

  if (streamOptions) {
    for (const type of boundEvents) {
      type.onTerminate(async ({ principal: who, match }) => {
        if (!who) return
        const subscribers = [...activeStreams].filter(
          (entry) => entry.name === type.name && entry.principal === who,
        )
        for (const entry of subscribers) {
          if (match && !(await match(entry.args))) continue
          entry.write({
            jsonrpc: '2.0',
            method: 'notifications/events/terminated',
            params: {
              error: {
                code: chatgpt ? sketchCode(FORBIDDEN) : FORBIDDEN,
                message: `Access to ${JSON.stringify(type.name)} was revoked.`,
                data: { reason: 'access_revoked' },
              },
              _meta: entry.meta,
            },
          })
          entry.closeGracefully()
        }
      })
    }
  }

  async function openStream(
    event: H3Event,
    body: Record<string, unknown>,
    isModern: boolean,
  ): Promise<Response> {
    let id: JsonRpcId
    try {
      id = jsonRpcIdOf(body)
    } catch (error) {
      return errorResponse(error, null, isModern, chatgpt)
    }

    let reservedPrincipal: string | undefined
    const releaseReservation = () => {
      if (reservedPrincipal === undefined) return
      reservedStreams = Math.max(0, reservedStreams - 1)
      const next = (reservedByPrincipal.get(reservedPrincipal) ?? 1) - 1
      if (next <= 0) reservedByPrincipal.delete(reservedPrincipal)
      else reservedByPrincipal.set(reservedPrincipal, next)
      reservedPrincipal = undefined
    }

    try {
      const params = isRecord(body.params) ? body.params : {}
      if (isModern) {
        const headerMethod = event.req.headers.get('mcp-method')
        if (headerMethod && headerMethod !== 'events/stream')
          throw new McpError({
            code: HEADER_MISMATCH,
            status: 400,
            message: `Mcp-Method header ${JSON.stringify(headerMethod)} does not match method "events/stream".`,
          })
        const headerName = event.req.headers.get('mcp-name')
        if (headerName !== null && typeof params.name === 'string' && headerName !== params.name)
          throw new McpError({
            code: HEADER_MISMATCH,
            status: 400,
            message: `Mcp-Name header ${JSON.stringify(headerName)} does not match params.name ${JSON.stringify(params.name)}.`,
          })
      }

      if (!streamOptions)
        throw new McpError({
          code: UNSUPPORTED,
          status: 400,
          message: 'events/stream push delivery is not enabled on this endpoint.',
          data: { feature: 'deliveryMode', value: 'push' },
        })

      const type = typeOf(params)
      const args = await argumentsOf(type, params)
      const position = positionOf(params)
      const requestedHeartbeat = optionalPositiveInteger(params, 'heartbeatMs')
      const heartbeatMs = Math.min(
        Math.max(requestedHeartbeat ?? defaultHeartbeatMs, minHeartbeatMs),
        maxHeartbeatMs,
      )

      await type.authorize(args, event)

      const streamPrincipalOf =
        streamOptions.principal ??
        webhook?.principal ??
        ((e: H3Event) => {
          const sub = e.context.oauth?.sub
          return typeof sub === 'string' && sub ? sub : undefined
        })
      const streamPrincipal = (await streamPrincipalOf(event)) ?? ''

      // Reserve a slot synchronously before any async replay so concurrent opens cannot bypass caps.
      if (activeStreams.size + reservedStreams >= maxStreams)
        throw new McpError({
          code: RESOURCE_EXHAUSTED,
          status: 429,
          message: 'Too many active event streams.',
          data: { limit: 'subscriptions', max: maxStreams },
        })
      if (countPrincipalStreams(streamPrincipal) >= maxStreamsPerPrincipal)
        throw new McpError({
          code: RESOURCE_EXHAUSTED,
          status: 429,
          message: 'Too many active event streams for this principal.',
          data: { limit: 'subscriptions', max: maxStreamsPerPrincipal },
        })

      reservedStreams++
      reservedByPrincipal.set(streamPrincipal, (reservedByPrincipal.get(streamPrincipal) ?? 0) + 1)
      reservedPrincipal = streamPrincipal

      const streamId = `stream_${randomId()}`
      const subscriber: McpEventSubscriber = {
        id: streamId,
        principal: streamPrincipal,
        name: type.name,
        arguments: args ?? null,
      }

      let replay: Array<{ occurrence: McpEventOccurrence; data: unknown }> = []
      let truncated = false
      let initialCursor: string | null = null
      let afterReplayCursor: string | null = null
      if (type.poll) {
        const checked = await read(
          type,
          args,
          { ...position, maxEvents: MAX_REPLAY },
          event,
          'events/stream',
        )
        truncated =
          checked.cursor !== null && (checked.truncated === true || checked.hasMore === true)
        initialCursor = checked.events.length ? position.cursor : checked.cursor
        afterReplayCursor = checked.cursor
        for (const occurrence of checked.events) {
          const data = await projectForSubscriber(type, subscriber, occurrence)
          if (data !== null) replay.push({ occurrence, data })
        }
      }

      const encoder = new TextEncoder()
      const meta: Record<string, unknown> = { [SUBSCRIPTION_ID_META]: id }
      let closed = false
      let heartbeatTimer: ReturnType<typeof setTimeout> | undefined
      let deadlineTimer: ReturnType<typeof setTimeout> | undefined
      let entry: ActiveEventStream | undefined
      let onAbort: (() => void) | undefined

      const cleanup = () => {
        releaseReservation()
        if (closed) return
        closed = true
        if (entry) activeStreams.delete(entry)
        if (heartbeatTimer) clearTimeout(heartbeatTimer)
        if (deadlineTimer) clearTimeout(deadlineTimer)
        if (onAbort) event.req.signal?.removeEventListener('abort', onAbort)
      }

      const readable = new ReadableStream<Uint8Array>(
        {
          start(controller) {
            const write = (message: Record<string, unknown>, enforceBackpressure = true) => {
              if (closed) return
              if (
                enforceBackpressure &&
                controller.desiredSize !== null &&
                controller.desiredSize <= -MAX_STREAM_QUEUE
              ) {
                cleanup()
                try {
                  controller.close()
                } catch {
                  // Stream already closed by peer.
                }
                return
              }
              try {
                controller.enqueue(encoder.encode(`data: ${JSON.stringify(message)}\n\n`))
              } catch {
                cleanup()
              }
            }

            const resetHeartbeat = () => {
              if (heartbeatTimer) clearTimeout(heartbeatTimer)
              if (closed) return
              heartbeatTimer = setTimeout(() => {
                if (closed || !entry) return
                write({
                  jsonrpc: '2.0',
                  method: 'notifications/events/heartbeat',
                  params: { cursor: entry.cursor, _meta: meta },
                })
                resetHeartbeat()
              }, heartbeatMs)
            }

            const closeGracefully = () => {
              if (closed) return
              write(
                {
                  jsonrpc: '2.0',
                  id,
                  result: { resultType: 'complete', _meta: meta },
                },
                false,
              )
              cleanup()
              try {
                controller.close()
              } catch {
                // Stream already closed by peer.
              }
            }

            onAbort = () => {
              cleanup()
              try {
                controller.close()
              } catch {
                // Stream already closed by peer.
              }
            }

            entry = {
              id: streamId,
              requestId: id,
              name: type.name,
              principal: streamPrincipal,
              args: args ?? null,
              subscriber,
              cursor: initialCursor,
              meta,
              write,
              resetHeartbeat,
              closeGracefully,
            }

            activeStreams.add(entry)
            releaseReservation()
            if (event.req.signal?.aborted) {
              onAbort()
              return
            }
            event.req.signal?.addEventListener('abort', onAbort, { once: true })

            // Confirm subscription first, then deliver any replayed backlog.
            write(
              {
                jsonrpc: '2.0',
                method: 'notifications/events/active',
                params: {
                  cursor: initialCursor,
                  truncated,
                  heartbeatMs,
                  _meta: meta,
                },
              },
              false,
            )

            const now = new Date().toISOString()
            for (const [index, item] of replay.entries()) {
              const occurrenceCursor =
                index === replay.length - 1
                  ? afterReplayCursor
                  : (item.occurrence.cursor ?? afterReplayCursor)
              entry.cursor = occurrenceCursor
              write(
                {
                  jsonrpc: '2.0',
                  method: 'notifications/events/event',
                  params: {
                    ...wireOccurrence(type.name, { ...item.occurrence, data: item.data }, now),
                    cursor: occurrenceCursor,
                    _meta: meta,
                  },
                },
                false,
              )
            }
            if (afterReplayCursor !== null) entry.cursor = afterReplayCursor

            resetHeartbeat()

            const deadline = vercelDeadline()
            if (deadline !== undefined) {
              deadlineTimer = setTimeout(
                () => closeGracefully(),
                Math.max(0, deadline - Date.now() - STREAM_DEADLINE_MARGIN_MS),
              )
            }
          },
          cancel() {
            cleanup()
          },
        },
        new CountQueuingStrategy({ highWaterMark: MAX_STREAM_QUEUE }),
      )

      return new Response(readable, {
        status: 200,
        headers: {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
        },
      })
    } catch (error) {
      releaseReservation()
      if (isHandlerRefusal(error)) throw error
      return errorResponse(error, id, isModern, chatgpt)
    }
  }

  const methods: Record<string, EventsMethod> = {
    'events/list': async () => ({ resultType: 'complete', events: listed }),
    'events/poll': poll,
  }
  const served = webhook
    ? webhookMethods(
        boundEvents,
        webhook,
        chatgpt,
        report,
        typeOf,
        new Map(
          listed.map((type) => [
            type.name,
            { input: shapeOf(type.inputSchema), payload: shapeOf(type.payloadSchema) },
          ]),
        ),
      )
    : undefined
  if (served) Object.assign(methods, served.methods)

  // Coordinate per-event emit order: append to auto-poll log first so streams
  // and webhooks receive cursor-stamped occurrences, while isolating log write
  // failures so push and webhook delivery never stall.
  for (const type of boundEvents) {
    const autoLog = autoLogs.get(type.name)
    const deliverWebhooks = served?.onEmit.get(type.name)
    if (!autoLog && !streamOptions && !deliverWebhooks) continue
    type.onEmit(async (occurrences) => {
      let recorded = occurrences
      if (autoLog) {
        const appended: McpEventOccurrence[] = []
        for (const occurrence of occurrences) {
          try {
            appended.push(await autoLog.append(occurrence))
          } catch (error) {
            console.error(
              `[nitro-mcp-toolkit] Failed to record ${JSON.stringify(type.name)} occurrence ${JSON.stringify(occurrence.eventId)} for events/poll:`,
              error,
            )
            appended.push(occurrence)
          }
        }
        recorded = appended
      }
      await Promise.all([
        streamOptions ? deliverToStreams(type, recorded) : undefined,
        deliverWebhooks ? deliverWebhooks(recorded) : undefined,
      ])
    })
  }

  const wrappedMethods = Object.fromEntries(
    Object.entries(methods).map(([name, run]) => [
      name,
      chatgpt
        ? (params: Params | undefined, event: H3Event) =>
            run(params ?? {}, event).catch(sketchError)
        : (params: Params | undefined, event: H3Event) => run(params ?? {}, event),
    ]),
  )

  async function dispatchLegacy(event: H3Event, body: Record<string, unknown>): Promise<Response> {
    const method = typeof body.method === 'string' ? body.method : ''
    let id: JsonRpcId
    try {
      id = jsonRpcIdOf(body)
    } catch (error) {
      return errorResponse(error, null, false, chatgpt)
    }

    const run = Object.hasOwn(methods, method) ? methods[method] : undefined
    if (!run) {
      return errorResponse(
        new McpError({
          code: METHOD_NOT_FOUND,
          status: 404,
          message: `Method not found: ${method}`,
        }),
        id,
        false,
        chatgpt,
      )
    }

    try {
      const params = isRecord(body.params) ? body.params : {}
      const result = await run(params, event)
      return jsonRpcResponse({ jsonrpc: '2.0', id, result }, 200)
    } catch (error) {
      if (isHandlerRefusal(error)) throw error
      return errorResponse(error, id, false, chatgpt)
    }
  }

  return {
    chatgpt,
    // Served by every engine as a toolkit extension on 2026-07-28, and via
    // `dispatchLegacy` / `stream` for 2025-* and SSE push streams.
    extension: defineMcpExtension({
      id: EVENTS_EXTENSION,
      methods: wrappedMethods,
    }),
    retry: served?.retry ?? (async () => ({ ...EMPTY_RETRY_RESULT })),
    stream: openStream,
    dispatchLegacy,
  }
}

/** A delivery waiting for its next attempt, kept in the events storage. */
interface PendingDelivery {
  /** A `terminated` envelope outlives its subscription, so it carries where to send it. */
  kind: 'occurrence' | 'terminated'
  subscriptionId: string
  /** Event name of the subscription, allowing direct key lookup on retry. */
  subscriptionName?: string
  /** Subscriber principal for fair per-principal retry scheduling and budgets. */
  principal?: string
  target?: Target
  eventId?: string
  webhookId: string
  /** Serialized once, so every attempt signs the same bytes. */
  body: string
  attempts: number
  /** Unix milliseconds. */
  nextAt: number
  /** Absolute Unix millisecond expiry so deferred or retried deliveries cannot accumulate indefinitely. */
  expiresAt?: number
}

/** Caps outbound webhook fanout per call to fit Cloudflare Workers' 6-connection limit. */
const MAX_DELIVERY_CONCURRENCY = 6
const MAX_PRINCIPAL_DELIVERY_CONCURRENCY = 2
const DEFAULT_MAX_SUBSCRIPTIONS = 1024
const DEFAULT_MAX_SUBSCRIPTIONS_PER_PRINCIPAL = 32
const DEFAULT_DELIVERY_BUDGET_MS_PER_PRINCIPAL = 5_000
const VERIFY_RESERVATION_MS = 60_000
const MAX_PENDING_PER_PRINCIPAL = 128
const MAX_PENDING_AGE_MS = 20 * 60 * 1000

const RESERVE_SUBSCRIPTION_LUA = `
local allKey = KEYS[1]
local principalKey = KEYS[2]
local subId = ARGV[1]
local now = tonumber(ARGV[2])
local expiresAt = tonumber(ARGV[3])
local maxPerPrincipal = tonumber(ARGV[4])
local maxTotal = tonumber(ARGV[5])

redis.call('ZREMRANGEBYSCORE', allKey, '-inf', now)
redis.call('ZREMRANGEBYSCORE', principalKey, '-inf', now)

if redis.call('ZSCORE', allKey, subId) ~= false then
  redis.call('ZADD', allKey, expiresAt, subId)
  redis.call('ZADD', principalKey, expiresAt, subId)
  return {0, 1}
end

if redis.call('ZCARD', principalKey) >= maxPerPrincipal then
  return {1, 0}
end

if redis.call('ZCARD', allKey) >= maxTotal then
  return {2, 0}
end

redis.call('ZADD', allKey, expiresAt, subId)
redis.call('ZADD', principalKey, expiresAt, subId)
return {0, 0}
`

const UPDATE_SUBSCRIPTION_EXPIRY_LUA = `
redis.call('ZADD', KEYS[1], tonumber(ARGV[2]), ARGV[1])
redis.call('ZADD', KEYS[2], tonumber(ARGV[2]), ARGV[1])
return 1
`

const RELEASE_SUBSCRIPTION_LUA = `
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('ZREM', KEYS[2], ARGV[1])
return 1
`

interface PrincipalDeliveryLane<T> {
  principal: string
  items: T[]
  nextIndex: number
  inFlight: number
  spentMs: number
  activeStarts: Set<number>
}

function laneSpentMs(lane: PrincipalDeliveryLane<unknown>): number {
  const now = performance.now()
  let total = lane.spentMs
  for (const started of lane.activeStarts) total += now - started
  return total
}

/**
 * Run `fn` over items grouped by principal with fair round-robin scheduling,
 * bounding both total concurrency (`maxTotal`) and per-principal concurrency
 * (`maxPerPrincipal`), so one noisy principal cannot starve others.
 */
async function runFairByPrincipal<T>(
  items: readonly T[],
  principalOfItem: (item: T) => string,
  fn: (item: T, lane: PrincipalDeliveryLane<T>) => Promise<void>,
  maxTotal = MAX_DELIVERY_CONCURRENCY,
  maxPerPrincipal = MAX_PRINCIPAL_DELIVERY_CONCURRENCY,
): Promise<{ hasError: boolean; firstError: unknown }> {
  if (items.length === 0) return { hasError: false, firstError: undefined }
  const byPrincipal = new Map<string, PrincipalDeliveryLane<T>>()
  for (const item of items) {
    const who = principalOfItem(item)
    let lane = byPrincipal.get(who)
    if (!lane) {
      lane = {
        principal: who,
        items: [],
        nextIndex: 0,
        inFlight: 0,
        spentMs: 0,
        activeStarts: new Set(),
      }
      byPrincipal.set(who, lane)
    }
    lane.items.push(item)
  }
  const lanes = [...byPrincipal.values()]
  let cursor = 0
  let remaining = items.length
  let hasError = false
  let firstError: unknown
  const waiters: Array<() => void> = []

  function wakeWaiters() {
    while (waiters.length) waiters.pop()!()
  }

  function pickLane(): { lane: PrincipalDeliveryLane<T>; item: T } | null {
    for (let pass = 0; pass < 2; pass++) {
      const cap = pass === 0 ? 1 : maxPerPrincipal
      for (let step = 0; step < lanes.length; step++) {
        const index = (cursor + step) % lanes.length
        const lane = lanes[index]!
        if (lane.nextIndex < lane.items.length && lane.inFlight < cap) {
          cursor = (index + 1) % lanes.length
          const item = lane.items[lane.nextIndex++]!
          lane.inFlight++
          remaining--
          return { lane, item }
        }
      }
    }
    return null
  }

  const workers = Array.from({ length: Math.min(maxTotal, items.length) }, async () => {
    while (true) {
      const picked = pickLane()
      if (!picked) {
        if (remaining === 0) return
        await new Promise<void>((resolve) => {
          waiters.push(resolve)
        })
        continue
      }
      const { lane, item } = picked
      try {
        await fn(item, lane)
      } catch (error) {
        if (!hasError) {
          hasError = true
          firstError = error
        }
      } finally {
        lane.inFlight--
        wakeWaiters()
      }
    }
  })

  await Promise.all(workers)
  return { hasError, firstError }
}

function pendingBucketOf(key: string): string {
  const marker = key.indexOf('pending:')
  if (marker === -1) return key
  const rest = key.slice(marker + 'pending:'.length)
  const sep = rest.indexOf(':')
  return sep === -1 ? rest : rest.slice(0, sep)
}

/**
 * Run `fn` over `items` with bounded concurrency, isolating failures so every
 * item finishes before surfacing the first error.
 */
async function runBounded<T>(
  items: readonly T[],
  fn: (item: T) => Promise<void>,
  concurrency = MAX_DELIVERY_CONCURRENCY,
): Promise<{ hasError: boolean; firstError: unknown }> {
  if (items.length === 0) return { hasError: false, firstError: undefined }
  let index = 0
  let hasError = false
  let firstError: unknown
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const item = items[index++]!
      try {
        await fn(item)
      } catch (error) {
        if (!hasError) {
          hasError = true
          firstError = error
        }
      }
    }
  })
  await Promise.all(workers)
  return { hasError, firstError }
}

type Target = Pick<McpWebhookSubscription, 'id' | 'name' | 'url' | 'secret'>

function subscriptionKey(name: string, id = ''): string {
  return `subscriptions:${encodeURIComponent(name)}:${id}`
}

/** Subscriptions kept under `subscriptions:<name>:<id>` in the events storage. */
function storedSubscriptions(
  storage: McpEventsStorage,
  at: (key: string) => string,
): McpEventSubscriptionStore {
  // An id is derived from the event name, so it is stored under exactly one name.
  async function keyOf(id: string) {
    return (await storage.getKeys(at('subscriptions:'))).find((key) => key.endsWith(`:${id}`))
  }
  async function read(key: string | undefined) {
    return key ? ((await storage.getItem(key)) as McpWebhookSubscription | null) : null
  }
  return {
    get: async (id) => read(await keyOf(id)),
    async list({ name, principal }) {
      const base = name === undefined ? at('subscriptions:') : at(subscriptionKey(name))
      const found = await Promise.all((await storage.getKeys(base)).map(read))
      return found.filter(
        (subscription): subscription is McpWebhookSubscription =>
          !!subscription && (principal === undefined || subscription.principal === principal),
      )
    },
    save: (subscription) =>
      storage.setItem(at(subscriptionKey(subscription.name, subscription.id)), subscription),
    async update(id, cursors) {
      const subscription = await read(await keyOf(id))
      if (subscription)
        await storage.setItem(at(subscriptionKey(subscription.name, id)), {
          ...subscription,
          ...cursors,
        })
    },
    async remove(id) {
      const key = await keyOf(id)
      if (key) await storage.removeItem(key)
    },
  }
}

function shapeOf(schema: unknown): McpSchemaShape {
  const record = isRecord(schema) ? schema : {}
  const properties = isRecord(record.properties) ? record.properties : {}
  return {
    required: Array.isArray(record.required)
      ? record.required.filter((name): name is string => typeof name === 'string')
      : [],
    types: Object.fromEntries(
      Object.entries(properties).map(([name, property]) => [
        name,
        canonicalJson(isRecord(property) ? (property.type ?? null) : null),
      ]),
    ),
  }
}

/**
 * Whether `to` requires a property `from` did not, or gives a property
 * both have another type.
 */
function breaks(from: McpSchemaShape, to: McpSchemaShape): boolean {
  return (
    to.required.some((name) => !from.required.includes(name)) ||
    Object.entries(to.types).some(([name, type]) => name in from.types && from.types[name] !== type)
  )
}

function changedSchema(
  before: McpWebhookSubscription['shapes'],
  now: McpWebhookSubscription['shapes'],
): 'inputSchema' | 'payloadSchema' | undefined {
  // An argument the subscription never sent is now required.
  if (breaks(before.input, now.input)) return 'inputSchema'
  // A field the subscriber relied on is no longer guaranteed.
  if (breaks(now.payload, before.payload)) return 'payloadSchema'
  return undefined
}

/** Cache drivers that evict entries and/or return `[]` from `getKeys()`, silently dropping webhooks. */
const UNSUPPORTED_STORAGE_DRIVERS = new Set(['vercel-runtime-cache', 'lru-cache'])

interface MountableStorage {
  getMount?: (key?: string) => { driver?: { name?: string } } | undefined
}

function unsupportedDriverName(storage: McpEventsStorage, prefix: string): string | undefined {
  const getMount = (storage as MountableStorage).getMount
  if (typeof getMount !== 'function') return undefined
  for (const base of ['', prefix]) {
    const name = getMount.call(storage, base)?.driver?.name
    if (name && UNSUPPORTED_STORAGE_DRIVERS.has(name)) return name
  }
  return undefined
}

function webhookMethods(
  events: readonly McpCatalogEvent[],
  webhook: McpWebhookOptions,
  chatgpt: boolean,
  report: (delivery: McpEventDelivery) => void,
  typeOf: (params: Params) => McpCatalogEvent,
  /** The shape each event type's schemas have now. */
  shapes: Map<string, McpWebhookSubscription['shapes']>,
): {
  methods: Record<string, EventsMethod>
  retry: () => Promise<McpEventsRetryResult>
  onEmit: Map<string, (occurrences: McpEventOccurrence[]) => Promise<void>>
} {
  if (!webhook.storage && !webhook.subscriptions && envValue(['NODE_ENV']) === 'production') {
    console.warn(
      "[nitro-mcp-toolkit] MCP Events webhook delivery is using in-memory storage in production. Subscriptions and pending retries are lost on restart and are not shared across serverless instances. Pass `eventsOptions.webhook.storage` (for example `'redis'`, `'upstash'`, or `useStorage('mcp-events')`) to persist them.",
    )
  }
  const prefix = webhook.prefix ? `${webhook.prefix}:` : ''
  const rawStorage = webhook.storage
  if (rawStorage && typeof rawStorage !== 'string') {
    const badDriver = unsupportedDriverName(rawStorage, prefix)
    if (badDriver) {
      throw configError(
        'mcp.WEBHOOK_STORAGE_UNSUPPORTED',
        `MCP Events webhook storage cannot use the ${JSON.stringify(badDriver)} cache driver: it evicts entries or returns an empty list from getKeys(), which silently drops subscriptions and retries.`,
      )
    }
  }
  const storage =
    typeof rawStorage === 'string'
      ? resolveWebhookStoragePreset(rawStorage, memoryStorage)
      : (rawStorage ?? memoryStorage())
  const getAtomicRedis =
    typeof rawStorage === 'string' && !webhook.subscriptions
      ? resolveAtomicRedisBackend(rawStorage)
      : undefined
  const allowInsecure = webhook.allowInsecureCallbacks === true
  const send = webhook.fetch ?? createPinnedWebhookFetch(allowInsecure)
  const maxTtlMs = webhook.maxTtlMs ?? MAX_TTL_MS
  const defaultTtlMs = Math.min(webhook.ttlMs ?? DEFAULT_TTL_MS, maxTtlMs)
  const maxSubscriptions = Math.max(1, webhook.maxSubscriptions ?? DEFAULT_MAX_SUBSCRIPTIONS)
  const maxSubscriptionsPerPrincipal = Math.min(
    maxSubscriptions,
    Math.max(1, webhook.maxSubscriptionsPerPrincipal ?? DEFAULT_MAX_SUBSCRIPTIONS_PER_PRINCIPAL),
  )
  const deliveryBudgetMsPerPrincipal = Math.max(
    1,
    webhook.deliveryBudgetMsPerPrincipal ?? DEFAULT_DELIVERY_BUDGET_MS_PER_PRINCIPAL,
  )
  const at = (key: string) => prefix + key
  const customSubscriptions = webhook.subscriptions
  const subscriptions = customSubscriptions ?? storedSubscriptions(storage, at)
  let storageVerified = !webhook.storage

  const quotaTag = webhook.prefix || 'default'
  const redisAllSubsKey = `{mcp-events:${quotaTag}:subs}:all`
  const redisPrincipalSubsKey = (principalHash: string) =>
    `{mcp-events:${quotaTag}:subs}:principal:${principalHash}`
  const quotaAllKey = at('quota:all')
  const quotaPrincipalKey = (principalHash: string) => at(`quota:principal:${principalHash}`)
  const inFlightReservations = new Map<
    string,
    { principal: string; count: number; saved: boolean; usedRedis: boolean }
  >()
  let quotaTail: Promise<void> = Promise.resolve()

  function withQuotaLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = quotaTail.then(fn, fn)
    quotaTail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  async function readQuotaMap(key: string, now: number): Promise<Record<string, number>> {
    const raw = await storage.getItem(key)
    const pruned: Record<string, number> = {}
    if (!isRecord(raw)) return pruned
    for (const [subId, expiresAt] of Object.entries(raw)) {
      if (typeof expiresAt === 'number' && expiresAt > now) pruned[subId] = expiresAt
    }
    return pruned
  }

  function principalLimitError() {
    return new McpError({
      code: RESOURCE_EXHAUSTED,
      status: 429,
      message: 'Too many webhook subscriptions for this principal.',
      data: { limit: 'subscriptions', max: maxSubscriptionsPerPrincipal },
    })
  }

  function endpointLimitError() {
    return new McpError({
      code: RESOURCE_EXHAUSTED,
      status: 429,
      message: 'Too many active webhook subscriptions on this endpoint.',
      data: { limit: 'subscriptions', max: maxSubscriptions },
    })
  }

  async function reserveQuota(
    id: string,
    who: string,
    isLive: boolean,
    now: number,
  ): Promise<{ reserved: boolean; usedRedis: boolean }> {
    const principalHash = (await sha256(who)).slice(0, 32)
    return withQuotaLock(async () => {
      if (isLive) return { reserved: false, usedRedis: false }
      const existingFlight = inFlightReservations.get(id)
      if (existingFlight) {
        existingFlight.count++
        return { reserved: true, usedRedis: existingFlight.usedRedis }
      }
      const holdExpiresAt = now + VERIFY_RESERVATION_MS
      const atomicRedis = getAtomicRedis?.() ?? null
      if (atomicRedis && !customSubscriptions) {
        const result = await atomicRedis.eval<[number, number]>(
          RESERVE_SUBSCRIPTION_LUA,
          [redisAllSubsKey, redisPrincipalSubsKey(principalHash)],
          [id, now, holdExpiresAt, maxSubscriptionsPerPrincipal, maxSubscriptions],
        )
        const code = Number(result?.[0] ?? 0)
        const isRefresh = Number(result?.[1] ?? 0) === 1
        if (code === 1) throw principalLimitError()
        if (code === 2) throw endpointLimitError()
        if (isRefresh) return { reserved: false, usedRedis: true }
        inFlightReservations.set(id, { principal: who, count: 1, saved: false, usedRedis: true })
        return { reserved: true, usedRedis: true }
      }
      if (!customSubscriptions) {
        const [allMap, principalMap] = await Promise.all([
          readQuotaMap(quotaAllKey, now),
          readQuotaMap(quotaPrincipalKey(principalHash), now),
        ])
        if (id in allMap) return { reserved: false, usedRedis: false }
        if (Object.keys(principalMap).length >= maxSubscriptionsPerPrincipal)
          throw principalLimitError()
        if (Object.keys(allMap).length >= maxSubscriptions) throw endpointLimitError()
        allMap[id] = holdExpiresAt
        principalMap[id] = holdExpiresAt
        await Promise.all([
          storage.setItem(quotaAllKey, allMap),
          storage.setItem(quotaPrincipalKey(principalHash), principalMap),
        ])
        inFlightReservations.set(id, { principal: who, count: 1, saved: false, usedRedis: false })
        return { reserved: true, usedRedis: false }
      }
      const all = await subscriptions.list({})
      const activeIds = new Set<string>()
      let activeTotal = 0
      let activeForPrincipal = 0
      for (const sub of all) {
        if (sub.expiresAt <= now || sub.id === id) continue
        activeIds.add(sub.id)
        activeTotal++
        if (sub.principal === who) activeForPrincipal++
      }
      for (const [resId, entry] of inFlightReservations) {
        if (resId === id || activeIds.has(resId)) continue
        activeTotal++
        if (entry.principal === who) activeForPrincipal++
      }
      if (activeForPrincipal >= maxSubscriptionsPerPrincipal) throw principalLimitError()
      if (activeTotal >= maxSubscriptions) throw endpointLimitError()
      inFlightReservations.set(id, { principal: who, count: 1, saved: false, usedRedis: false })
      return { reserved: true, usedRedis: false }
    })
  }

  async function confirmQuota(id: string, who: string, expiresAt: number): Promise<void> {
    const principalHash = (await sha256(who)).slice(0, 32)
    await withQuotaLock(async () => {
      const entry = inFlightReservations.get(id)
      if (entry) entry.saved = true
      const atomicRedis = getAtomicRedis?.() ?? null
      if (atomicRedis && !customSubscriptions) {
        await atomicRedis.eval(
          UPDATE_SUBSCRIPTION_EXPIRY_LUA,
          [redisAllSubsKey, redisPrincipalSubsKey(principalHash)],
          [id, expiresAt],
        )
        return
      }
      if (!customSubscriptions) {
        const now = Date.now()
        const [allMap, principalMap] = await Promise.all([
          readQuotaMap(quotaAllKey, now),
          readQuotaMap(quotaPrincipalKey(principalHash), now),
        ])
        allMap[id] = expiresAt
        principalMap[id] = expiresAt
        await Promise.all([
          storage.setItem(quotaAllKey, allMap),
          storage.setItem(quotaPrincipalKey(principalHash), principalMap),
        ])
      }
    })
  }

  async function releaseQuotaEntry(id: string, who: string, usedRedis: boolean): Promise<void> {
    const principalHash = (await sha256(who)).slice(0, 32)
    if (usedRedis) {
      const atomicRedis = getAtomicRedis?.() ?? null
      if (atomicRedis) {
        await atomicRedis.eval(
          RELEASE_SUBSCRIPTION_LUA,
          [redisAllSubsKey, redisPrincipalSubsKey(principalHash)],
          [id],
        )
      }
      return
    }
    if (!customSubscriptions) {
      const now = Date.now()
      const [allMap, principalMap] = await Promise.all([
        readQuotaMap(quotaAllKey, now),
        readQuotaMap(quotaPrincipalKey(principalHash), now),
      ])
      if (id in allMap || id in principalMap) {
        delete allMap[id]
        delete principalMap[id]
        await Promise.all([
          storage.setItem(quotaAllKey, allMap),
          storage.setItem(quotaPrincipalKey(principalHash), principalMap),
        ])
      }
    }
  }

  async function finishReservation(id: string, who: string, reserved: boolean): Promise<void> {
    if (!reserved) return
    await withQuotaLock(async () => {
      const entry = inFlightReservations.get(id)
      if (!entry) return
      entry.count--
      if (entry.count > 0) return
      inFlightReservations.delete(id)
      if (!entry.saved) await releaseQuotaEntry(id, who, entry.usedRedis)
    })
  }

  async function releaseQuota(id: string, who: string | undefined): Promise<void> {
    if (!who || customSubscriptions) return
    await withQuotaLock(async () => {
      const atomicRedis = getAtomicRedis?.() ?? null
      await releaseQuotaEntry(id, who, atomicRedis !== null)
    })
  }

  /** Verify once per handler that custom storage actually returns written keys via `getKeys()`. */
  async function assertStorageListable(): Promise<void> {
    if (storageVerified) return
    const probeBase = at('__probe__:')
    const probeKey = at(`__probe__:${randomId()}`)
    await storage.setItem(probeKey, 1)
    try {
      const keys = await storage.getKeys(probeBase)
      if (!keys.includes(probeKey)) {
        const err = configError(
          'mcp.WEBHOOK_STORAGE_UNSUPPORTED',
          'MCP Events webhook storage did not return a newly written key from getKeys(). Subscriptions and pending retries cannot be delivered reliably.',
        )
        console.error(err.message)
        throw err
      }
      storageVerified = true
    } finally {
      await storage.removeItem(probeKey)
    }
  }
  const principalOf =
    webhook.principal ??
    ((event: H3Event) => {
      const sub = event.context.oauth?.sub
      return typeof sub === 'string' && sub ? sub : undefined
    })

  async function getSubscription(
    id: string,
    name?: string,
  ): Promise<McpWebhookSubscription | null | undefined> {
    if (!customSubscriptions && name !== undefined) {
      return (await storage.getItem(at(subscriptionKey(name, id)))) as McpWebhookSubscription | null
    }
    return subscriptions.get(id)
  }

  async function removeSubscription(id: string, name?: string, who?: string): Promise<void> {
    if (!customSubscriptions && name !== undefined) {
      await storage.removeItem(at(subscriptionKey(name, id)))
      await releaseQuota(id, who)
      return
    }
    await subscriptions.remove(id)
    await releaseQuota(id, who)
  }

  async function principal(event: H3Event): Promise<string> {
    const found = await principalOf(event)
    if (!found)
      throw new McpError({
        code: FORBIDDEN,
        status: 403,
        message: 'Webhook subscriptions require an authenticated caller.',
      })
    return found
  }

  async function identify(params: Params, event: H3Event) {
    const type = typeOf(params)
    const args = await argumentsOf(type, params)
    const delivery = params.delivery
    if (!delivery || typeof delivery !== 'object' || Array.isArray(delivery))
      throw invalidParams('delivery must be an object.')
    const { mode, url, secret } = delivery as Params
    if (mode !== undefined && mode !== 'webhook')
      throw new McpError({
        code: UNSUPPORTED,
        message: 'events/subscribe serves webhook delivery only.',
        data: { feature: 'deliveryMode', value: mode },
      })
    const refused = refuseCallbackUrl(url, allowInsecure)
    if (refused) throw invalidParams(refused)
    const who = await principal(event)
    const id = `sub_${(await sha256(canonicalJson([who, url, type.name, args ?? null]))).slice(0, 32)}`
    return { type, args, url: url as string, secret, principal: who, id }
  }

  let pendingTail: Promise<void> = Promise.resolve()

  function withPendingLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = pendingTail.then(fn, fn)
    pendingTail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  async function principalTagOf(who: string): Promise<string> {
    return `p_${(await sha256(who)).slice(0, 16)}`
  }

  function pendingKeyOf(
    principalTag: string,
    kind: PendingDelivery['kind'],
    subscriptionId: string,
    wid: string,
  ): string {
    const id = encodeURIComponent(wid)
    return at(
      kind === 'terminated'
        ? `pending:${principalTag}:terminated:${id}`
        : `pending:${principalTag}:${subscriptionId}:${id}`,
    )
  }

  async function reservePendingSlot(
    principalTag: string,
    key: string,
    record: PendingDelivery,
  ): Promise<boolean> {
    return withPendingLock(async () => {
      const existing = await storage.getKeys(at(`pending:${principalTag}:`))
      if (!existing.includes(key) && existing.length >= MAX_PENDING_PER_PRINCIPAL) return false
      await storage.setItem(key, record)
      return true
    })
  }

  async function pendingFor(
    subscription: Pick<McpWebhookSubscription, 'id' | 'principal'>,
  ): Promise<boolean> {
    const tag = await principalTagOf(subscription.principal)
    return (await storage.getKeys(at(`pending:${tag}:${subscription.id}:`))).length > 0
  }

  /**
   * Attempt one delivery. Persists a write-ahead record before the initial
   * outbound POST so a serverless kill mid-request is still picked up by
   * `retryEvents()`, then clears it on success or permanent failure.
   */
  async function attempt(
    target: Target,
    pending: PendingDelivery,
    existingKey?: string,
  ): Promise<'delivered' | 'retrying' | 'failed'> {
    const startedAt = performance.now()
    const tag = await principalTagOf(pending.principal ?? target.id)
    const key = existingKey ?? pendingKeyOf(tag, pending.kind, target.id, pending.webhookId)
    const now = Date.now()
    const expiresAt = pending.expiresAt ?? now + MAX_PENDING_AGE_MS
    let persisted = existingKey !== undefined
    // Write ahead on attempt 0 with a 60s grace window so a timeout/kill during fetch still retries.
    if (pending.attempts === 0 && !persisted && RETRY_SCHEDULE_MS[0] !== undefined) {
      persisted = await reservePendingSlot(tag, key, {
        ...pending,
        expiresAt,
        attempts: 1,
        nextAt: now + RETRY_SCHEDULE_MS[0],
      })
    }
    const result = await attemptDelivery(
      send,
      target,
      pending.body,
      pending.webhookId,
      allowInsecure,
    )
    const attempts = pending.attempts + 1
    const delay = RETRY_SCHEDULE_MS[attempts - 1]
    const nextAt = Date.now() + (delay ?? 0)
    const retrying = !result.final && delay !== undefined && persisted && nextAt <= expiresAt
    if (retrying) await storage.setItem(key, { ...pending, expiresAt, attempts, nextAt })
    else if (persisted) await storage.removeItem(key)
    const outcome = !result.reason ? 'delivered' : retrying ? 'retrying' : 'failed'
    report({
      kind: pending.kind,
      name: target.name,
      ...(pending.eventId !== undefined ? { eventId: pending.eventId } : {}),
      subscriptionId: target.id,
      outcome,
      ...(result.status !== undefined ? { status: result.status } : {}),
      ...(result.reason ? { reason: result.reason } : {}),
      attempts,
      durationMs: performance.now() - startedAt,
    })
    return outcome
  }

  /** The `data` this subscriber receives, or `null` when `payload` skips it. */
  async function project(
    type: McpCatalogEvent,
    subscription: McpWebhookSubscription,
    occurrence: McpEventOccurrence,
  ): Promise<unknown> {
    if (!type.payload) return occurrence.data
    const data = await type.payload(occurrence, subscriberOf(subscription))
    if (data === null) return null
    const { issues } = await validate(type.payloadSchema, data)
    if (issues)
      throw new TypeError(
        `The payload of ${JSON.stringify(type.name)} for a subscriber does not match its payloadSchema: ${describeIssues(issues)}.`,
      )
    return data
  }

  /**
   * Deliver one occurrence. `position` is where `check` stands after it; the
   * subscription's cursor only reaches it once nothing older is pending, so
   * the cursor a subscriber persists never skips an undelivered occurrence.
   * An occurrence `payload` skips counts as delivered.
   */
  async function deliver(
    type: McpCatalogEvent,
    subscription: McpWebhookSubscription,
    occurrence: McpEventOccurrence,
    position: string | undefined,
  ) {
    const startedAt = performance.now()
    const data = await project(type, subscription, occurrence)
    const advance = position !== undefined && !(await pendingFor(subscription))
    let pending = false
    if (data === null)
      report({
        kind: 'occurrence',
        name: subscription.name,
        eventId: occurrence.eventId,
        subscriptionId: subscription.id,
        outcome: 'skipped',
        attempts: 0,
        durationMs: performance.now() - startedAt,
      })
    else
      pending =
        (await attempt(subscription, {
          kind: 'occurrence',
          subscriptionId: subscription.id,
          subscriptionName: subscription.name,
          principal: subscription.principal,
          eventId: occurrence.eventId,
          webhookId: webhookId(occurrence),
          body: JSON.stringify({
            ...wireOccurrence(subscription.name, { ...occurrence, data }, new Date().toISOString()),
            cursor: advance ? position : subscription.cursor,
          }),
          attempts: 0,
          nextAt: Date.now(),
        })) === 'retrying'
    if (position === undefined) return
    subscription.latest = position
    if (advance && !pending) subscription.cursor = position
    await subscriptions.update(subscription.id, {
      cursor: subscription.cursor,
      latest: subscription.latest,
    })
  }

  /** Once its last pending delivery settles, a subscription's cursor catches up. */
  async function catchUp(subscription: McpWebhookSubscription) {
    if (subscription.latest === subscription.cursor || (await pendingFor(subscription))) return
    await subscriptions.update(subscription.id, {
      cursor: subscription.latest,
      latest: subscription.latest,
    })
  }

  /**
   * Queue a delivery for `retryEvents()` without calling `fetch()` when a
   * principal has already consumed its per-emit execution budget.
   */
  async function deferDelivery(
    type: McpCatalogEvent,
    subscription: McpWebhookSubscription,
    occurrence: McpEventOccurrence,
    position: string | undefined,
  ) {
    const startedAt = performance.now()
    const data = await project(type, subscription, occurrence)
    if (data === null) {
      report({
        kind: 'occurrence',
        name: subscription.name,
        eventId: occurrence.eventId,
        subscriptionId: subscription.id,
        outcome: 'skipped',
        attempts: 0,
        durationMs: performance.now() - startedAt,
      })
      if (position !== undefined) {
        const advance = !(await pendingFor(subscription))
        subscription.latest = position
        if (advance) subscription.cursor = position
        await subscriptions.update(subscription.id, {
          cursor: subscription.cursor,
          latest: subscription.latest,
        })
      }
      return
    }
    const wid = webhookId(occurrence)
    const tag = await principalTagOf(subscription.principal)
    const key = pendingKeyOf(tag, 'occurrence', subscription.id, wid)
    const delay = RETRY_SCHEDULE_MS[0] ?? 60_000
    const now = Date.now()
    const queued = await reservePendingSlot(tag, key, {
      kind: 'occurrence',
      subscriptionId: subscription.id,
      subscriptionName: subscription.name,
      principal: subscription.principal,
      eventId: occurrence.eventId,
      webhookId: wid,
      body: JSON.stringify({
        ...wireOccurrence(subscription.name, { ...occurrence, data }, new Date().toISOString()),
        cursor: subscription.cursor,
      }),
      attempts: 0,
      nextAt: now + delay,
      expiresAt: now + MAX_PENDING_AGE_MS,
    })
    report({
      kind: 'occurrence',
      name: subscription.name,
      eventId: occurrence.eventId,
      subscriptionId: subscription.id,
      outcome: queued ? 'retrying' : 'failed',
      reason: 'budget_exceeded',
      attempts: 0,
      durationMs: performance.now() - startedAt,
    })
    if (position === undefined) return
    subscription.latest = position
    await subscriptions.update(subscription.id, {
      cursor: subscription.cursor,
      latest: subscription.latest,
    })
  }

  /** Delete a subscription, then tell its callback with a signed `terminated` envelope. */
  async function terminate(
    subscription: McpWebhookSubscription,
    error: { code: number; message: string; data: Record<string, unknown> },
  ) {
    await removeSubscription(subscription.id, subscription.name, subscription.principal)
    const tag = await principalTagOf(subscription.principal)
    for (const pendingKey of await storage.getKeys(at(`pending:${tag}:${subscription.id}:`)))
      await storage.removeItem(pendingKey)
    for (const pendingKey of await storage.getKeys(at(`pending:${subscription.id}:`)))
      await storage.removeItem(pendingKey)
    const { id, name, url, secret } = subscription
    const target = { id, name, url, secret }
    await attempt(target, {
      kind: 'terminated',
      subscriptionId: id,
      subscriptionName: name,
      principal: subscription.principal,
      target,
      webhookId: `msg_terminated_${randomId()}`,
      body: JSON.stringify({
        type: 'terminated',
        error: { ...error, code: chatgpt ? sketchCode(error.code) : error.code },
      }),
      attempts: 0,
      nextAt: Date.now(),
    })
  }

  // Each endpoint delivers what is emitted to the subscriptions in its own storage.
  const onEmit = new Map<string, (occurrences: McpEventOccurrence[]) => Promise<void>>()
  for (const type of events) {
    onEmit.set(type.name, async (occurrences) => {
      const now = Date.now()
      const list = await subscriptions.list({ name: type.name })
      const { hasError, firstError } = await runFairByPrincipal(
        list,
        (subscription) => subscription.principal,
        async (subscription, lane) => {
          if (subscription.expiresAt <= now) {
            await removeSubscription(subscription.id, subscription.name, subscription.principal)
            return
          }
          for (const occurrence of occurrences) {
            if (
              type.match &&
              !(await type.match(subscription.arguments, occurrence, subscriberOf(subscription)))
            )
              continue
            // Only an event type that can replay has positions to persist.
            const position = type.poll ? occurrence.cursor : undefined
            if (laneSpentMs(lane) >= deliveryBudgetMsPerPrincipal) {
              await deferDelivery(type, subscription, occurrence, position)
              continue
            }
            const started = performance.now()
            lane.activeStarts.add(started)
            try {
              await deliver(type, subscription, occurrence, position)
            } finally {
              lane.activeStarts.delete(started)
              lane.spentMs += performance.now() - started
            }
          }
        },
      )
      if (hasError) throw firstError
    })
    type.onTerminate(async ({ principal: who, match }) => {
      const list = await subscriptions.list({ name: type.name, principal: who })
      await runBounded(list, async (subscription) => {
        if (match && !(await match(subscription.arguments))) return
        await terminate(subscription, {
          code: FORBIDDEN,
          message: `Access to ${JSON.stringify(type.name)} was revoked.`,
          data: { reason: 'access_revoked' },
        })
      })
    })
  }

  async function retry(): Promise<McpEventsRetryResult> {
    const now = Date.now()
    const stats: McpEventsRetryResult = { ...EMPTY_RETRY_RESULT }

    const pendingKeys = await storage.getKeys(at('pending:'))
    await runFairByPrincipal(pendingKeys, pendingBucketOf, async (key, lane) => {
      if (laneSpentMs(lane) >= deliveryBudgetMsPerPrincipal) return
      const pending = (await storage.getItem(key)) as PendingDelivery | null
      if (!pending) return
      if (pending.expiresAt !== undefined && pending.expiresAt <= now) {
        await storage.removeItem(key)
        if (!pending.target) {
          const subscription = await getSubscription(
            pending.subscriptionId,
            pending.subscriptionName,
          )
          if (subscription && subscription.expiresAt > now) await catchUp(subscription)
        }
        return
      }
      if (pending.nextAt > now) return
      if (pending.target) {
        const started = performance.now()
        lane.activeStarts.add(started)
        try {
          stats.retried++
          const outcome = await attempt(pending.target, pending, key)
          if (outcome === 'delivered') stats.delivered++
          else stats.failed++
        } finally {
          lane.activeStarts.delete(started)
          lane.spentMs += performance.now() - started
        }
        return
      }
      const subscription = await getSubscription(pending.subscriptionId, pending.subscriptionName)
      // An unsubscribed or expired subscription takes its pending deliveries with it.
      if (!subscription || subscription.expiresAt <= now) {
        await storage.removeItem(key)
        return
      }
      const started = performance.now()
      lane.activeStarts.add(started)
      try {
        stats.retried++
        const outcome = await attempt(subscription, pending, key)
        if (outcome === 'delivered') {
          stats.delivered++
          await catchUp(subscription)
        } else {
          stats.failed++
          if (outcome === 'failed') await catchUp(subscription)
        }
      } finally {
        lane.activeStarts.delete(started)
        lane.spentMs += performance.now() - started
      }
    })

    // End subscriptions whose contract no longer holds on this endpoint.
    const active = await subscriptions.list({})
    await runBounded(active, async (subscription) => {
      if (subscription.expiresAt <= now) {
        await removeSubscription(subscription.id, subscription.name, subscription.principal)
        stats.expired++
        return
      }
      const current = shapes.get(subscription.name)
      if (!current) {
        await terminate(subscription, {
          code: NOT_FOUND,
          message: `The event ${JSON.stringify(subscription.name)} is no longer served.`,
          data: { kind: 'event' },
        })
        return
      }
      const feature = changedSchema(subscription.shapes, current)
      if (feature)
        await terminate(subscription, {
          code: UNSUPPORTED,
          message: `The ${feature} of ${JSON.stringify(subscription.name)} changed incompatibly.`,
          data: { feature, reason: 'schema_changed' },
        })
    })

    return stats
  }

  function webhookId(occurrence: McpEventOccurrence): string {
    return chatgpt ? occurrence.eventId : `msg_${randomId()}`
  }

  return {
    retry,
    onEmit,
    methods: {
      async 'events/subscribe'(params, event) {
        await assertStorageListable()
        const { type, args, url, secret, principal: who, id } = await identify(params, event)
        if (!secretBytes(secret))
          throw invalidParams(
            'delivery.secret must be whsec_ followed by the base64 of 24 to 64 random bytes.',
          )
        const ttl = params.ttlMs
        if (ttl !== undefined && ttl !== null && (typeof ttl !== 'number' || ttl < 0))
          throw invalidParams('ttlMs must be a non-negative number or null.')
        const position = positionOf(params)
        await type.authorize(args, event)

        const now = Date.now()
        const existing = await getSubscription(id, type.name)
        // Refreshing a live subscription keeps its position: the supplied cursor is a no-op.
        const live = existing && existing.expiresAt > now ? existing : undefined
        const subscription: McpWebhookSubscription = {
          id,
          principal: who,
          name: type.name,
          arguments: args ?? null,
          url,
          secret: secret as string,
          expiresAt:
            now +
            (ttl === undefined ? defaultTtlMs : ttl === null ? maxTtlMs : Math.min(ttl, maxTtlMs)),
          cursor: live?.cursor ?? null,
          latest: live?.latest ?? null,
          shapes: live?.shapes ?? shapes.get(type.name)!,
        }

        const { reserved } = await reserveQuota(id, who, Boolean(live), now)
        let replay: McpEventOccurrence[] = []
        let truncated = false
        try {
          const verifiedKey = at(`verified:${await sha256(canonicalJson([who, url, secret]))}`)
          const verifiedUntil = (await storage.getItem(verifiedKey)) as number | null
          if (!verifiedUntil || verifiedUntil <= Date.now()) {
            const failure = await verifyCallback(send, subscription, allowInsecure)
            if (failure)
              throw new McpError({
                code: CALLBACK_ENDPOINT_ERROR,
                message: `The callback URL did not accept verification (${failure}).`,
                data: { reason: failure },
              })
            await storage.setItem(verifiedKey, Date.now() + VERIFIED_FOR_MS)
          }

          // A new or lapsed subscription to an event type with `check` starts at the
          // supplied cursor, or at the current position for `null`.
          if (!live && type.poll) {
            const checked = await read(
              type,
              args,
              { ...position, maxEvents: MAX_REPLAY },
              event,
              'events/subscribe',
            )
            replay = checked.events
            // Occurrences past the replay ceiling are skipped as well.
            truncated =
              checked.cursor !== null && (checked.truncated === true || checked.hasMore === true)
            subscription.cursor = replay.length ? position.cursor : checked.cursor
            subscription.latest = checked.cursor
          }

          await subscriptions.save(subscription, event)
          await confirmQuota(id, who, subscription.expiresAt)
        } finally {
          await finishReservation(id, who, reserved)
        }

        for (const [index, occurrence] of replay.entries())
          await deliver(
            type,
            subscription,
            occurrence,
            index === replay.length - 1 ? (subscription.latest ?? undefined) : undefined,
          )
        return {
          resultType: 'complete',
          id,
          refreshBefore: new Date(subscription.expiresAt).toISOString(),
          cursor: subscription.cursor,
          truncated,
        }
      },
      async 'events/unsubscribe'(params, event) {
        const { type, id, principal: who } = await identify(params, event)
        if (!(await getSubscription(id, type.name)))
          throw new McpError({
            code: NOT_FOUND,
            status: 404,
            message: 'No subscription matches this event, these arguments and this URL.',
            data: { kind: 'subscription' },
          })
        await removeSubscription(id, type.name, who)
        return { resultType: 'complete' }
      },
    },
  }
}

function subscriberOf({ id, principal, name, arguments: args }: McpWebhookSubscription) {
  return { id, principal, name, arguments: args }
}

function injectCapabilities(
  message: unknown,
  options: { extension: boolean; sketch: boolean },
): unknown {
  if (!isRecord(message) || !isRecord(message.result) || !isRecord(message.result.capabilities))
    return message
  const capabilities = { ...message.result.capabilities }
  if (options.extension) {
    const existing = isRecord(capabilities.extensions) ? capabilities.extensions : {}
    capabilities.extensions = { ...existing, [EVENTS_EXTENSION]: {} }
  }
  if (options.sketch) capabilities.events = {}
  return { ...message, result: { ...message.result, capabilities } }
}

/**
 * Add MCP Events capabilities (`capabilities.extensions["io.modelcontextprotocol/events"]`
 * on legacy `initialize` and/or top-level `capabilities.events` for ChatGPT sketch
 * compatibility) to a `server/discover` or `initialize` response, whether JSON or SSE.
 *
 * @internal
 */
export async function withEventsCapabilities(
  response: Response,
  options: { extension: boolean; sketch: boolean },
): Promise<Response> {
  if (!options.extension && !options.sketch) return response
  const type = response.headers.get('content-type') ?? ''
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  if (type.includes('application/json')) {
    const body: unknown = await response.json()
    return new Response(JSON.stringify(injectCapabilities(body, options)), {
      status: response.status,
      headers,
    })
  }
  if (!type.includes('text/event-stream') || !response.body) return response
  const encoder = new TextEncoder()
  const events = splitEvents()
  const rewriteBlock = (block: string) =>
    block
      .split('\n')
      .map((line) => {
        if (!line.startsWith('data:')) return line
        try {
          return `data: ${JSON.stringify(injectCapabilities(JSON.parse(eventData(line)), options))}`
        } catch {
          return line
        }
      })
      .join('\n')
  return new Response(
    response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          for (const block of events.push(chunk))
            controller.enqueue(encoder.encode(`${rewriteBlock(block)}\n\n`))
        },
        flush(controller) {
          const rest = events.rest()
          if (rest) controller.enqueue(encoder.encode(rewriteBlock(rest)))
        },
      }),
    ),
    { status: response.status, headers },
  )
}
