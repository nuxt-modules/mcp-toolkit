import { resolveAtomicRedisBackend } from './webhook.ts'
import type { McpEventCheckResult, McpEventOccurrence, McpEventPosition } from './definition.ts'
import type { AtomicRedisBackend, McpEventsStorage, McpWebhookStoragePreset } from './webhook.ts'

type Awaitable<T> = T | Promise<T>

const DEFAULT_MAX_ENTRIES = 1000
const DEFAULT_MAX_EVENTS = 100

/**
 * Atomic Redis append: deduplicates by `eventId`, assigns a monotonic sequence
 * cursor with `INCR`, stores the raw JSON occurrence verbatim (avoiding Lua
 * `cjson` re-encoding quirks), and trims entries past `maxEntries`.
 */
const ATOMIC_APPEND_LUA = `
local existingSeq = redis.call('HGET', KEYS[4], ARGV[1])
if existingSeq then
  local existing = redis.call('HGET', KEYS[3], existingSeq)
  if existing then
    return { existingSeq, existing }
  end
end
local seq = redis.call('INCR', KEYS[1])
local seqStr = tostring(seq)
redis.call('HSET', KEYS[3], seqStr, ARGV[2])
redis.call('HSET', KEYS[4], ARGV[1], seqStr)
redis.call('HSET', KEYS[5], seqStr, ARGV[1])
local maxEntries = tonumber(ARGV[3])
if maxEntries and maxEntries > 0 then
  local trimTo = seq - maxEntries
  local trimmed = tonumber(redis.call('GET', KEYS[2]) or '0')
  if trimTo > trimmed then
    for s = trimmed + 1, trimTo do
      local oldSeq = tostring(s)
      local oldId = redis.call('HGET', KEYS[5], oldSeq)
      if oldId then
        redis.call('HDEL', KEYS[4], oldId)
        redis.call('HDEL', KEYS[5], oldSeq)
      end
      redis.call('HDEL', KEYS[3], oldSeq)
    end
    redis.call('SET', KEYS[2], tostring(trimTo))
  end
end
return { seqStr, ARGV[2] }
`.trim()

/** Options for `createMcpEventLog()`. @experimental */
export interface McpEventLogOptions {
  /**
   * Where occurrences are kept. Pass an `McpEventsStorage` (such as Nitro's
   * `useStorage('mcp-events')`), or `'redis'` / `'upstash'` for an atomic
   * Redis-backed cursor log that reads credentials lazily at runtime.
   * In memory by default, which is lost on restart.
   */
  storage?: McpEventsStorage | McpWebhookStoragePreset
  /** Key prefix when sharing one storage across multiple event types. @default 'event-log' */
  prefix?: string
  /** Maximum occurrences retained before oldest entries are trimmed. @default 1000 */
  maxEntries?: number
}

/** A cursor-addressable occurrence log for `defineMcpEvent({ check })`. @experimental */
export interface McpEventLog<Data = unknown> {
  /**
   * Record an occurrence and return it with its assigned monotonic `cursor`,
   * ready to pass straight to `event.emit(recorded)`. Repeated `eventId`s
   * return the previously recorded occurrence without creating a duplicate.
   */
  append(occurrence: Omit<McpEventOccurrence<Data>, 'cursor'>): Promise<McpEventOccurrence<Data>>
  /** Serve `defineMcpEvent({ check })` from the log. */
  poll(
    position: Omit<McpEventPosition, 'maxEvents'> & { maxEvents?: number },
    match?: (occurrence: McpEventOccurrence<Data>) => Awaitable<boolean>,
  ): Promise<McpEventCheckResult<Data>>
  /** Remove all stored occurrences and reset the cursor watermark. */
  clear(): Promise<void>
}

interface LogEntry<Data> {
  seq: number
  occurrence: McpEventOccurrence<Data>
}

interface StoredLog<Data> {
  headSeq: number
  trimmedBefore: number
  entries: LogEntry<Data>[]
}

function emptyLog<Data>(): StoredLog<Data> {
  return { headSeq: 0, trimmedBefore: 0, entries: [] }
}

function parseCursor(cursor: string): { valid: boolean; sinceSeq: number } {
  const parsed = Number.parseInt(cursor, 10)
  const valid = Number.isInteger(parsed) && parsed >= 0 && String(parsed) === cursor
  return { valid, sinceSeq: valid ? parsed : 0 }
}

async function selectEntries<Data>(
  entries: readonly LogEntry<Data>[],
  headSeq: number,
  trimmedBefore: number,
  position: Omit<McpEventPosition, 'maxEvents'> & { maxEvents?: number },
  match?: (occurrence: McpEventOccurrence<Data>) => Awaitable<boolean>,
): Promise<McpEventCheckResult<Data>> {
  if (position.cursor === null) {
    return { events: [], cursor: String(headSeq) }
  }

  const { valid, sinceSeq } = parseCursor(position.cursor)
  const truncated = !valid || sinceSeq < trimmedBefore
  const limit = position.maxEvents ?? DEFAULT_MAX_EVENTS
  const minTime = position.maxAgeMs !== undefined ? Date.now() - position.maxAgeMs : undefined

  const matched: LogEntry<Data>[] = []
  let hasMore = false
  for (const entry of entries) {
    if (entry.seq <= sinceSeq) continue
    if (minTime !== undefined && entry.occurrence.timestamp) {
      const ts = Date.parse(entry.occurrence.timestamp)
      if (!Number.isNaN(ts) && ts < minTime) continue
    }
    if (match && !(await match(entry.occurrence))) continue
    if (matched.length >= limit) {
      hasMore = true
      break
    }
    matched.push(entry)
  }

  const nextCursor = hasMore
    ? matched.length > 0
      ? String(matched[matched.length - 1]!.seq)
      : String(sinceSeq)
    : String(Math.max(sinceSeq, headSeq))

  return {
    events: matched.map((entry) => entry.occurrence),
    cursor: nextCursor,
    ...(truncated ? { truncated: true } : {}),
    ...(hasMore ? { hasMore: true } : {}),
  }
}

function redisLogKeys(prefix: string): [string, string, string, string, string] {
  // Hash tag keeps all 5 keys in one Redis Cluster slot for atomic `EVAL`.
  const tag = `{mcp-events:${prefix.replaceAll(/[{}]/g, '_')}}`
  return [`${tag}:seq`, `${tag}:trimmed`, `${tag}:data`, `${tag}:ids`, `${tag}:seq-ids`]
}

async function appendRedis<Data>(
  backend: AtomicRedisBackend,
  keys: [string, string, string, string, string],
  maxEntries: number,
  occurrence: Omit<McpEventOccurrence<Data>, 'cursor'>,
): Promise<McpEventOccurrence<Data>> {
  const stamped: Omit<McpEventOccurrence<Data>, 'cursor'> = {
    ...occurrence,
    timestamp: occurrence.timestamp ?? new Date().toISOString(),
  }
  const [seqStr, rawJson] = await backend.eval<[string, string]>(ATOMIC_APPEND_LUA, keys, [
    stamped.eventId,
    JSON.stringify(stamped),
    maxEntries,
  ])
  const stored = JSON.parse(rawJson) as Omit<McpEventOccurrence<Data>, 'cursor'>
  return { ...stored, cursor: String(seqStr) }
}

async function pollRedis<Data>(
  backend: AtomicRedisBackend,
  keys: [string, string, string, string, string],
  position: Omit<McpEventPosition, 'maxEvents'> & { maxEvents?: number },
  match?: (occurrence: McpEventOccurrence<Data>) => Awaitable<boolean>,
): Promise<McpEventCheckResult<Data>> {
  const [seqRaw, trimmedRaw] = await backend.mget([keys[0], keys[1]])
  const headSeq = seqRaw ? Number.parseInt(seqRaw, 10) || 0 : 0
  const trimmedBefore = trimmedRaw ? Number.parseInt(trimmedRaw, 10) || 0 : 0

  if (position.cursor === null) {
    return { events: [], cursor: String(headSeq) }
  }

  const { valid, sinceSeq } = parseCursor(position.cursor)
  const startSeq = Math.max(sinceSeq, trimmedBefore) + 1
  if (startSeq > headSeq) {
    const truncated = !valid || sinceSeq < trimmedBefore
    return {
      events: [],
      cursor: String(Math.max(sinceSeq, headSeq)),
      ...(truncated ? { truncated: true } : {}),
    }
  }

  const fields: string[] = []
  for (let seq = startSeq; seq <= headSeq; seq++) fields.push(String(seq))
  const raws = await backend.hmget(keys[2], fields)
  const entries: LogEntry<Data>[] = []
  for (let index = 0; index < fields.length; index++) {
    const raw = raws[index]
    if (!raw) continue
    const seq = startSeq + index
    const stored = JSON.parse(raw) as Omit<McpEventOccurrence<Data>, 'cursor'>
    entries.push({ seq, occurrence: { ...stored, cursor: String(seq) } })
  }

  return selectEntries(entries, headSeq, trimmedBefore, position, match)
}

/**
 * Create a monotonic cursor log for `events/poll` and webhook replay, backed
 * by memory, any `McpEventsStorage` (such as Nitro's `useStorage`), or an
 * atomic `'redis'` / `'upstash'` preset.
 *
 * @experimental MCP Events is a Beta extension; this API may change in any release.
 *
 * @example
 * ```ts
 * const log = createMcpEventLog<DeployPayload>({ storage: 'upstash', prefix: 'deploy.finished' })
 *
 * export default defineMcpEvent({
 *   name: 'deploy.finished',
 *   payloadSchema,
 *   check: (args, position) => log.poll(position, (occ) => occ.data.project === args.project),
 * })
 *
 * const recorded = await log.append({ eventId: deploy.id, data: payload })
 * await deployFinished.emit(recorded)
 * ```
 */
export function createMcpEventLog<Data = unknown>(
  options: McpEventLogOptions = {},
): McpEventLog<Data> {
  const { storage, prefix = 'event-log', maxEntries = DEFAULT_MAX_ENTRIES } = options
  const key = `${prefix}:state`
  const redisKeys = typeof storage === 'string' ? redisLogKeys(prefix) : undefined
  const resolveRedis = typeof storage === 'string' ? resolveAtomicRedisBackend(storage) : undefined
  const customStorage = typeof storage === 'string' ? undefined : storage
  let memory = emptyLog<Data>()

  async function load(): Promise<StoredLog<Data>> {
    if (!customStorage) return memory
    const raw = (await customStorage.getItem(key)) as StoredLog<Data> | null
    return raw && Array.isArray(raw.entries) ? raw : emptyLog<Data>()
  }

  async function save(state: StoredLog<Data>): Promise<void> {
    if (!customStorage) {
      memory = state
      return
    }
    await customStorage.setItem(key, state)
  }

  return {
    async append(occurrence) {
      const redis = resolveRedis?.()
      if (redis && redisKeys) return appendRedis(redis, redisKeys, maxEntries, occurrence)

      const state = await load()
      const existing = state.entries.find(
        (entry) => entry.occurrence.eventId === occurrence.eventId,
      )
      if (existing) return existing.occurrence

      const seq = state.headSeq + 1
      const recorded: McpEventOccurrence<Data> = {
        ...occurrence,
        timestamp: occurrence.timestamp ?? new Date().toISOString(),
        cursor: String(seq),
      }
      const entries = [...state.entries, { seq, occurrence: recorded }]
      let trimmedBefore = state.trimmedBefore
      if (maxEntries > 0 && entries.length > maxEntries) {
        const overflow = entries.length - maxEntries
        const dropped = entries.splice(0, overflow)
        trimmedBefore = Math.max(trimmedBefore, dropped[dropped.length - 1]!.seq)
      }
      await save({ headSeq: seq, trimmedBefore, entries })
      return recorded
    },

    async poll(position, match) {
      const redis = resolveRedis?.()
      if (redis && redisKeys) return pollRedis(redis, redisKeys, position, match)

      const state = await load()
      return selectEntries(state.entries, state.headSeq, state.trimmedBefore, position, match)
    },

    async clear() {
      const redis = resolveRedis?.()
      if (redis && redisKeys) {
        await redis.unlink(redisKeys)
        return
      }
      memory = emptyLog<Data>()
      if (customStorage) await customStorage.removeItem(key)
    },
  }
}
