import type { McpEventCheckResult, McpEventOccurrence, McpEventPosition } from './definition.ts'
import type { McpEventsStorage } from './webhook.ts'

type Awaitable<T> = T | Promise<T>

const DEFAULT_MAX_ENTRIES = 1000
const DEFAULT_MAX_EVENTS = 100

/** Options for `createMcpEventLog()`. @experimental */
export interface McpEventLogOptions {
  /**
   * Where occurrences are kept. Nitro's `useStorage('mcp-events')` satisfies
   * this interface. In memory by default, which is lost on restart.
   */
  storage?: McpEventsStorage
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

/**
 * Create a monotonic cursor log for `events/poll` and webhook replay, backed
 * by memory or any `McpEventsStorage` (such as Nitro's `useStorage`).
 *
 * @experimental MCP Events is a Beta extension; this API may change in any release.
 *
 * @example
 * ```ts
 * const log = createMcpEventLog<DeployPayload>({ prefix: 'deploy.finished' })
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
  let memory = emptyLog<Data>()

  async function load(): Promise<StoredLog<Data>> {
    if (!storage) return memory
    const raw = (await storage.getItem(key)) as StoredLog<Data> | null
    return raw && Array.isArray(raw.entries) ? raw : emptyLog<Data>()
  }

  async function save(state: StoredLog<Data>): Promise<void> {
    if (!storage) {
      memory = state
      return
    }
    await storage.setItem(key, state)
  }

  return {
    async append(occurrence) {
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
      const state = await load()
      if (position.cursor === null) {
        return { events: [], cursor: String(state.headSeq) }
      }

      const parsed = Number.parseInt(position.cursor, 10)
      const validCursor =
        Number.isInteger(parsed) && parsed >= 0 && String(parsed) === position.cursor
      const sinceSeq = validCursor ? parsed : 0
      const truncated = !validCursor || sinceSeq < state.trimmedBefore
      const limit = position.maxEvents ?? DEFAULT_MAX_EVENTS
      const minTime = position.maxAgeMs !== undefined ? Date.now() - position.maxAgeMs : undefined

      const matched: LogEntry<Data>[] = []
      let hasMore = false
      for (const entry of state.entries) {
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
        : String(Math.max(sinceSeq, state.headSeq))

      return {
        events: matched.map((entry) => entry.occurrence),
        cursor: nextCursor,
        ...(truncated ? { truncated: true } : {}),
        ...(hasMore ? { hasMore: true } : {}),
      }
    },

    async clear() {
      memory = emptyLog<Data>()
      if (storage) await storage.removeItem(key)
    },
  }
}
