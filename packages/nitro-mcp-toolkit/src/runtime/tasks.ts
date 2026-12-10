import { McpError, asProtocolError } from './errors.ts'
import {
  defineMcpExtension,
  hasClientExtension,
  requireClientExtension,
  servedExtensions,
} from './extension.ts'
import type { H3Event } from 'h3'
import type { McpExtension } from './extension.ts'
import type { McpEventsStorage } from './webhook.ts'
import type { CallToolResult, InputRequestMap, InputResponsesFor } from './spec.ts'

/** The tasks extension's identifier (SEP-2663). */
export const TASKS_EXTENSION = 'io.modelcontextprotocol/tasks'

const INVALID_PARAMS = -32602
const MAX_PENDING_INPUTS = 64

export type McpTaskStatus = 'working' | 'input_required' | 'completed' | 'cancelled' | 'failed'

/** A task as `tasks/get` reports it. */
export type McpTask = {
  taskId: string
  status: McpTaskStatus
  statusMessage?: string
  createdAt: string
  lastUpdatedAt: string
  ttlMs: number | null
  pollIntervalMs?: number
  inputRequests?: InputRequestMap
  result?: CallToolResult
  error?: { code: number; message: string; data?: unknown }
}

/** The running task, handed to `McpTaskSpec.run`. It outlives the request that created it. */
export interface McpTaskController {
  readonly taskId: string
  /** Aborted when the client cancels the task or its lifetime ends. */
  readonly signal: AbortSignal
  update(patch: { statusMessage?: string; pollIntervalMs?: number; ttlMs?: number | null }): void
  /** Park the task in `input_required` until the client answers every request through `tasks/update`. */
  requestInput<TRequests extends InputRequestMap>(
    requests: TRequests,
    options?: { statusMessage?: string },
  ): Promise<InputResponsesFor<TRequests>>
}

export interface McpTaskSpec {
  /**
   * The work, run after the handle is returned. A thrown `Error` completes the
   * task with an `isError` result; a protocol error fails it.
   */
  run: (task: McpTaskController) => CallToolResult | Promise<CallToolResult>
  statusMessage?: string
  /** Lifetime from creation in ms, overriding the extension's default. `null` for unlimited. */
  ttlMs?: number | null
  pollIntervalMs?: number
}

export interface McpTasksOptions {
  /** Tasks kept at once. Creation fails when full. @default 1000 */
  max?: number
  /** Lifetime from creation in ms; `null` for unlimited. @default 600000 */
  ttlMs?: number | null
  /** @default 1000 */
  pollIntervalMs?: number
  /** Ties each task to its caller; another caller sees it as unknown. */
  bind?: (event: H3Event) => string
  /**
   * Keeps task state where every instance can reach it, so `tasks/get`,
   * `tasks/update` and `tasks/cancel` work wherever a request lands. Nitro's
   * `useStorage('mcp-tasks')` satisfies it. The work still runs in the
   * instance that created the task. In memory by default.
   */
  storage?: McpEventsStorage
}

type StoredTask = McpTask & { owner?: string }
type InboxMessage = { cancel: true } | { inputResponses: Record<string, unknown> }

const inbox = (taskId: string) => `${taskId}:inbox:`

/** Removes a task's snapshot and whatever is left in its inbox. */
async function forget(storage: McpEventsStorage, taskId: string) {
  for (const key of await storage.getKeys(inbox(taskId))) await storage.removeItem(key)
  await storage.removeItem(taskId)
}

class TaskRecord implements McpTaskController {
  readonly taskId = crypto.randomUUID()
  readonly createdAt = Date.now()
  lastUpdatedAt = this.createdAt
  status: McpTaskStatus = 'working'
  statusMessage?: string
  ttlMs: number | null
  pollIntervalMs: number
  result?: CallToolResult
  error?: McpTask['error']
  readonly owner?: string
  private readonly abort = new AbortController()
  private pending = new Map<string, InputRequestMap[string]>()
  private waiters: {
    keys: string[]
    resolve: (answers: Record<string, unknown>) => void
    reject: (error: unknown) => void
  }[] = []
  private answers = new Map<string, unknown>()
  private minted = new Set<string>()
  /** Every snapshot write in order, so storage never holds an older state than memory. */
  saved: Promise<void> = Promise.resolve()

  readonly storage?: McpEventsStorage

  constructor(spec: McpTaskSpec, options: TaskStore['options'], owner?: string) {
    this.ttlMs = spec.ttlMs === undefined ? options.ttlMs : spec.ttlMs
    this.pollIntervalMs = spec.pollIntervalMs ?? options.pollIntervalMs
    if (spec.statusMessage !== undefined) this.statusMessage = spec.statusMessage
    if (owner !== undefined) this.owner = owner
    if (options.storage) this.storage = options.storage
  }

  save() {
    const storage = this.storage
    if (!storage) return
    const snapshot: StoredTask = {
      ...this.toDetailed(),
      ...(this.owner !== undefined ? { owner: this.owner } : {}),
    }
    this.saved = this.saved.then(() => storage.setItem(this.taskId, snapshot))
  }

  get signal() {
    return this.abort.signal
  }

  get terminal() {
    return this.status === 'completed' || this.status === 'cancelled' || this.status === 'failed'
  }

  expired(now: number) {
    return this.ttlMs !== null && now >= this.createdAt + this.ttlMs
  }

  update(patch: { statusMessage?: string; pollIntervalMs?: number; ttlMs?: number | null }) {
    if (this.terminal) return
    if (patch.statusMessage !== undefined) this.statusMessage = patch.statusMessage
    if (patch.pollIntervalMs !== undefined) this.pollIntervalMs = patch.pollIntervalMs
    if (patch.ttlMs !== undefined) this.ttlMs = patch.ttlMs
    this.lastUpdatedAt = Date.now()
    this.save()
  }

  requestInput<TRequests extends InputRequestMap>(
    requests: TRequests,
    options?: { statusMessage?: string },
  ): Promise<InputResponsesFor<TRequests>> {
    const names = Object.keys(requests)
    if (!names.length) throw new McpError({ message: 'requestInput needs at least one request' })
    if (this.terminal) throw new McpError({ message: 'Task is no longer running' })
    if (this.pending.size + names.length > MAX_PENDING_INPUTS)
      throw new McpError({ message: 'Too many outstanding input requests for one task' })
    // Unique for the task's lifetime, so a repeated question never matches an earlier answer.
    const keys = names.map((name) => {
      let key = name
      for (let index = 2; this.minted.has(key); index++) key = `${name}.${index}`
      this.minted.add(key)
      return key
    })
    keys.forEach((key, index) => this.pending.set(key, requests[names[index]!]!))
    this.status = 'input_required'
    this.update(
      options?.statusMessage !== undefined ? { statusMessage: options.statusMessage } : {},
    )
    return new Promise((resolve, reject) => {
      this.waiters.push({
        keys,
        resolve: (answers) =>
          resolve(
            Object.fromEntries(
              names.map((name, index) => [name, answers[keys[index]!]]),
            ) as InputResponsesFor<TRequests>,
          ),
        reject,
      })
    })
  }

  deliver(responses: Record<string, unknown>) {
    if (this.terminal) return
    for (const [key, value] of Object.entries(responses)) {
      if (!this.pending.delete(key)) continue
      this.answers.set(key, value)
    }
    this.waiters = this.waiters.filter((waiter) => {
      if (!waiter.keys.every((key) => this.answers.has(key))) return true
      const collected: Record<string, unknown> = {}
      for (const key of waiter.keys) {
        collected[key] = this.answers.get(key)
        this.answers.delete(key)
      }
      waiter.resolve(collected)
      return false
    })
    if (!this.pending.size && this.status === 'input_required') this.status = 'working'
    this.update({})
  }

  settle(status: 'completed' | 'cancelled' | 'failed', reason = 'Task is no longer running') {
    if (this.terminal) return
    this.status = status
    this.lastUpdatedAt = Date.now()
    this.abort.abort(reason)
    this.pending.clear()
    for (const waiter of this.waiters.splice(0)) waiter.reject(new McpError({ message: reason }))
    this.save()
  }

  toTask(): McpTask {
    return {
      taskId: this.taskId,
      status: this.status,
      ...(this.statusMessage !== undefined ? { statusMessage: this.statusMessage } : {}),
      createdAt: new Date(this.createdAt).toISOString(),
      lastUpdatedAt: new Date(this.lastUpdatedAt).toISOString(),
      ttlMs: this.ttlMs,
      pollIntervalMs: this.pollIntervalMs,
    }
  }

  toDetailed(): McpTask {
    const task = this.toTask()
    if (this.status === 'input_required') task.inputRequests = Object.fromEntries(this.pending)
    if (this.status === 'completed' && this.result) task.result = this.result
    if (this.status === 'failed' && this.error) task.error = this.error
    return task
  }
}

interface TaskStore {
  tasks: Map<string, TaskRecord>
  options: Required<Omit<McpTasksOptions, 'bind' | 'storage'>> &
    Pick<McpTasksOptions, 'bind' | 'storage'>
}

const stores = new WeakMap<McpExtension, TaskStore>()

function storeFor(event: H3Event): TaskStore | undefined {
  const extension = servedExtensions.get(event)?.find((entry) => entry.id === TASKS_EXTENSION)
  return extension && stores.get(extension)
}

function sweep(store: TaskStore) {
  const now = Date.now()
  for (const [id, record] of store.tasks)
    if (record.expired(now)) {
      store.tasks.delete(id)
      record.settle('cancelled', 'Task expired')
      const storage = record.storage
      if (storage) record.saved = record.saved.then(() => forget(storage, id))
    }
}

const notFound = () => new McpError({ code: INVALID_PARAMS, message: 'Task not found' })

/** The task this instance runs, or the snapshot another instance stored. */
async function findTask(
  event: H3Event,
  params: Record<string, unknown> | undefined,
): Promise<{ store: TaskStore; record: TaskRecord } | { store: TaskStore; stored: StoredTask }> {
  requireClientExtension(event, TASKS_EXTENSION)
  const store = storeFor(event)!
  const taskId = params?.taskId
  if (typeof taskId !== 'string' || !taskId)
    throw new McpError({ code: INVALID_PARAMS, message: 'Missing or invalid "taskId" parameter' })
  sweep(store)
  const owner = store.options.bind?.(event)
  const record = store.tasks.get(taskId)
  // A task bound to another caller answers like an unknown one, so it is not an oracle.
  if (record) {
    if (record.owner !== owner) throw notFound()
    return { store, record }
  }
  const storage = store.options.storage
  const stored = storage && ((await storage.getItem(taskId)) as StoredTask | null)
  if (!storage || !stored || stored.owner !== owner) throw notFound()
  if (stored.ttlMs !== null && Date.now() >= Date.parse(stored.createdAt) + stored.ttlMs) {
    await forget(storage, taskId)
    throw notFound()
  }
  return { store, stored }
}

function withoutOwner({ owner: _owner, ...task }: StoredTask): McpTask {
  return task
}

/** Applies what other instances left in the task's inbox until the task settles. */
async function watch(record: TaskRecord, storage: McpEventsStorage) {
  while (!record.terminal) {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        record.signal.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, record.pollIntervalMs)
      record.signal.addEventListener('abort', done)
    })
    for (const key of await storage.getKeys(inbox(record.taskId))) {
      const message = (await storage.getItem(key)) as InboxMessage | null
      await storage.removeItem(key)
      if (!message) continue
      if ('cancel' in message) record.settle('cancelled', 'Cancelled by client')
      else record.deliver(message.inputResponses)
    }
  }
  for (const key of await storage.getKeys(inbox(record.taskId))) await storage.removeItem(key)
}

async function run(record: TaskRecord, spec: McpTaskSpec) {
  const watching = record.storage && watch(record, record.storage)
  try {
    const result = await spec.run(record)
    if (record.terminal) return
    record.result = result
    record.settle('completed')
  } catch (error) {
    if (record.terminal) return
    const protocol = asProtocolError(error)
    if (protocol) {
      record.error = {
        code: protocol.code,
        message: protocol.message,
        ...(protocol.data !== undefined ? { data: protocol.data } : {}),
      }
      record.settle('failed')
      return
    }
    record.result = {
      content: [
        {
          type: 'text',
          text: error instanceof Error && error.message ? error.message : 'Tool execution failed',
        },
      ],
      isError: true,
    }
    record.settle('completed')
  } finally {
    await watching
    await record.saved
  }
}

/**
 * The tasks extension (SEP-2663): a tool can answer with a task handle that
 * the client polls with `tasks/get`. Runs on every engine. One instance serves
 * one endpoint; tasks live in memory unless `storage` is set.
 *
 * @experimental Follows the extension contract, which may change in any release.
 *
 * @example
 * ```ts
 * // server/mcp/extensions.ts
 * export default defineMcpExtensions([mcpTasks({ max: 100 })])
 * ```
 */
export function mcpTasks(options: McpTasksOptions = {}): McpExtension {
  const store: TaskStore = {
    tasks: new Map(),
    options: {
      max: options.max ?? 1000,
      ttlMs: options.ttlMs === undefined ? 600_000 : options.ttlMs,
      pollIntervalMs: options.pollIntervalMs ?? 1000,
      ...(options.bind ? { bind: options.bind } : {}),
      ...(options.storage ? { storage: options.storage } : {}),
    },
  }
  let installed = false
  const extension = defineMcpExtension({
    id: TASKS_EXTENSION,
    setup() {
      if (installed)
        throw new TypeError('mcpTasks() serves one endpoint: call it again for each endpoint.')
      installed = true
    },
    methods: {
      'tasks/get': async (params, event) => {
        const found = await findTask(event, params)
        return 'record' in found ? { ...found.record.toDetailed() } : withoutOwner(found.stored)
      },
      'tasks/update': async (params, event) => {
        const found = await findTask(event, params)
        const responses = params?.inputResponses
        if (!responses || typeof responses !== 'object' || Array.isArray(responses))
          throw new McpError({
            code: INVALID_PARAMS,
            message: 'Missing or invalid "inputResponses" parameter',
          })
        const inputResponses = responses as Record<string, unknown>
        if ('record' in found) {
          found.record.deliver(inputResponses)
          return {}
        }
        const { stored } = found
        if (stored.status !== 'input_required' || !stored.inputRequests) return {}
        // One key per outstanding request: repeated answers overwrite instead of piling up.
        for (const [key, value] of Object.entries(inputResponses))
          if (Object.hasOwn(stored.inputRequests, key))
            await found.store.options.storage!.setItem(`${inbox(stored.taskId)}input:${key}`, {
              inputResponses: { [key]: value },
            } satisfies InboxMessage)
        return {}
      },
      'tasks/cancel': async (params, event) => {
        const found = await findTask(event, params)
        if ('record' in found) {
          found.record.settle('cancelled', 'Cancelled by client')
          return {}
        }
        const { stored } = found
        if (
          stored.status === 'completed' ||
          stored.status === 'cancelled' ||
          stored.status === 'failed'
        )
          return {}
        const storage = found.store.options.storage!
        await storage.setItem(`${inbox(stored.taskId)}cancel`, {
          cancel: true,
        } satisfies InboxMessage)
        // Report the cancellation at once; the running instance aborts the work on its next poll.
        const { inputRequests: _inputRequests, ...rest } = stored
        await storage.setItem(stored.taskId, {
          ...rest,
          status: 'cancelled',
          lastUpdatedAt: new Date().toISOString(),
        } satisfies StoredTask)
        return {}
      },
    },
    results: {
      task: (result) => {
        if (typeof result.taskId !== 'string' || !result.taskId)
          throw new McpError({ message: 'A task result must carry a taskId' })
      },
    },
  })
  stores.set(extension, store)
  return extension
}

/** Whether this request may be answered with a task: the endpoint serves tasks and the client declared them. */
export function canCreateTask(event: H3Event): boolean {
  return storeFor(event) !== undefined && hasClientExtension(event, TASKS_EXTENSION)
}

/**
 * Answer a `tools/call` with a task handle and run the work in the
 * background. Throws `-32021` when the client did not declare tasks on this
 * request; check `canCreateTask` to fall back to a direct result. With
 * `storage`, resolves once the task is stored, so any instance can find it.
 *
 * @experimental Follows the extension contract, which may change in any release.
 */
export async function mcpTask(
  event: H3Event,
  spec: McpTaskSpec,
): Promise<McpTask & { resultType: 'task' }> {
  const store = storeFor(event)
  if (!store) throw new McpError({ message: 'Tasks are not enabled on this endpoint' })
  requireClientExtension(event, TASKS_EXTENSION)
  if (store.tasks.size >= store.options.max) sweep(store)
  if (store.tasks.size >= store.options.max)
    throw new McpError({ message: 'Too many active tasks' })
  const record = new TaskRecord(spec, store.options, store.options.bind?.(event))
  // Counted against `max` before the write, so concurrent calls can't all pass the check.
  store.tasks.set(record.taskId, record)
  record.save()
  try {
    await record.saved
  } catch (error) {
    store.tasks.delete(record.taskId)
    throw error
  }
  // Serverless runtimes stop the function once the response is sent; `waitUntil` keeps it running.
  event.waitUntil(run(record, spec))
  return { resultType: 'task', ...record.toTask() }
}
