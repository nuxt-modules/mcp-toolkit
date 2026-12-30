import { LoggingLevelSchema, SetLevelRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { LoggingLevel } from '@modelcontextprotocol/sdk/types.js'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { H3Event } from 'h3'
import { useEvent } from 'nitropack/runtime'
import { getSdkServer } from './internals'
import type { McpRequestExtra } from './definitions/sdk-extra'

/**
 * Sends a notification down the stream the client is already reading for the
 * request being handled. This is `sendNotification` from the SDK's
 * `RequestHandlerExtra`.
 */
export type McpRequestNotifier = McpRequestExtra['sendNotification']

type RequestHandle = Pick<McpRequestExtra, 'sendNotification' | 'requestId'>

const requests = new WeakMap<H3Event, RequestHandle>()
const floors = new WeakMap<McpServer, LoggingLevel>()

const SEVERITY = new Map(LoggingLevelSchema.options.map((level, index) => [level, index]))

function severityOf(level: LoggingLevel): number {
  return SEVERITY.get(level) ?? 0
}

function currentEvent(): H3Event | null {
  try {
    return useEvent()
  }
  catch {
    return null
  }
}

/**
 * The SDK hands each definition handler a notifier and the id of the request;
 * the request's own stream is the only channel that reaches a client which has
 * not opened the standalone SSE stream. Duck-typed because `extra` arrives as
 * the callback's last argument, whose position depends on the shape the
 * definition declared.
 */
function requestOf(value: unknown): RequestHandle | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { sendNotification, requestId } = value as { sendNotification?: unknown, requestId?: unknown }
  if (typeof sendNotification !== 'function') return undefined
  if (typeof requestId !== 'string' && typeof requestId !== 'number') return undefined
  return { sendNotification: sendNotification as McpRequestNotifier, requestId }
}

/**
 * Remember the request being handled, so `useMcpLogger` and
 * `useMcpElicitation` can answer on its stream. Called with a definition
 * callback's own arguments.
 *
 * @internal
 */
export function rememberRequestNotifier(args: readonly unknown[]): void {
  const request = requestOf(args.at(-1))
  const event = currentEvent()
  if (request && event) {
    requests.set(event, request)
  }
}

/** @internal */
export function getRequestNotifier(event: H3Event | null | undefined): McpRequestNotifier | undefined {
  return event ? requests.get(event)?.sendNotification : undefined
}

/** @internal */
export function getRequestId(event: H3Event | null | undefined): McpRequestExtra['requestId'] | undefined {
  return event ? requests.get(event)?.requestId : undefined
}

/**
 * Track `logging/setLevel` for this server. The SDK records it too, but keeps
 * it private and applies it only in `sendLoggingMessage` — the channel a
 * mid-request notification cannot use — so the filter has to be readable here.
 *
 * One level per server instance is enough: a server serves one session when
 * sessions are on, and one request when they are off.
 *
 * @internal
 */
export function trackLoggingLevel(server: McpServer): void {
  getSdkServer(server).setRequestHandler(SetLevelRequestSchema, async (request) => {
    const parsed = LoggingLevelSchema.safeParse(request.params.level)
    if (parsed.success) {
      floors.set(server, parsed.data)
    }
    return {}
  })
}

/**
 * Whether the client still wants messages of this level.
 *
 * @internal
 */
export function isLevelEnabled(server: McpServer, level: LoggingLevel): boolean {
  const floor = floors.get(server)
  return floor === undefined || severityOf(level) >= severityOf(floor)
}
