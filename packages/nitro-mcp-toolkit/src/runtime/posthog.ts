import { asProtocolError } from './errors.ts'
import { scrub } from './scrub.ts'
import type { H3Event } from 'h3'
import type {
  McpFeedbackReport,
  McpObserver,
  McpOperationEnd,
  McpOperationInfo,
  McpRequestInfo,
} from './observe.ts'

type Awaitable<T> = T | Promise<T>
type Properties = Record<string, unknown>

/** An event as `posthog-node`'s `capture()` takes it. */
export interface McpPostHogMessage {
  distinctId: string
  event: string
  properties: Properties
  groups?: Record<string, string | number>
  timestamp?: Date
  uuid?: string
}

/** The part of a `posthog-node` 6 client the observer uses. */
export interface McpPostHogClient {
  capture(message: McpPostHogMessage): void
  captureException?(
    error: unknown,
    options?: { distinctId?: string; properties?: Properties },
  ): void
  flush?(): Promise<unknown>
}

/** Who made a request, as PostHog should attribute it. */
export interface McpPostHogIdentity {
  distinctId: string
  /** Person properties, sent as `$set`. */
  properties?: Properties
  /** Group type to group key, sent as `$groups`. */
  groups?: Record<string, string | number>
}

export interface McpPostHogOptions {
  /**
   * Attribute events to a person. Without one, events carry the session as
   * their distinct id and create no person profile.
   */
  identify?: (event: H3Event) => Awaitable<McpPostHogIdentity | undefined>
  /** An immutable build id, such as a Git SHA, sent as `$mcp_server_build`. */
  serverBuild?: string
  /** Send an `$exception` for each tool that throws. @default true */
  exceptions?: boolean
  /**
   * Flush the client when each request ends, through `event.waitUntil`. Turn
   * it on for serverless and edge deployments.
   *
   * @default false
   */
  flush?: boolean
  /**
   * The feedback tool's name, whose calls are sent as `$mcp_feedback` rather
   * than as tool calls. Match `feedback({ name })`.
   *
   * @default 'send-feedback'
   */
  feedbackTool?: string
}

const SOURCE = 'posthog_mcp_analytics'
const MAX_NAME = 256
const MAX_TEXT = 2048

const FEEDBACK_TYPES: Record<McpFeedbackReport['kind'], string> = {
  missing: 'missing_capability',
  broken: 'issue',
  confusing: 'issue',
  praise: 'praise',
  idea: 'other',
}

// PostHog's low-cardinality labels, for the JSON-RPC errors the toolkit raises.
const PROTOCOL_ERRORS = new Map([
  [-32700, 'validation'],
  [-32600, 'validation'],
  [-32602, 'validation'],
  [-32003, 'permission'],
  [-32012, 'permission'],
  [-32013, 'rate_limited'],
])

const HTTP_ERRORS = new Map([
  [400, 'validation'],
  [422, 'validation'],
  [401, 'permission'],
  [403, 'permission'],
  [408, 'timeout'],
  [504, 'timeout'],
  [429, 'rate_limited'],
])

function cut(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value
}

function present<T>(key: string, value: T | undefined): Properties {
  return value === undefined || value === '' ? {} : { [key]: value }
}

function statusOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const fields: Properties = { ...error }
  const status = fields.status ?? fields.statusCode
  return typeof status === 'number' ? status : undefined
}

function errorType(end: McpOperationEnd): string {
  if (end.outcome === 'refused') return 'permission'
  if (end.outcome === 'cancelled') return 'cancelled'
  if (end.outcome === 'tool_error') return 'Error'
  const code = end.code ?? asProtocolError(end.error)?.code
  if (code !== undefined) return PROTOCOL_ERRORS.get(code) ?? 'internal'
  const status = statusOf(end.error)
  const label = status === undefined ? undefined : HTTP_ERRORS.get(status)
  if (label) return label
  return end.error instanceof Error ? end.error.name : 'Error'
}

function errorMessage(end: McpOperationEnd): string | undefined {
  if (end.error !== undefined)
    return end.error instanceof Error ? end.error.message : String(end.error)
  const result = end.result
  if (typeof result !== 'object' || result === null || !('content' in result)) return undefined
  const content = Array.isArray(result.content) ? result.content : []
  const text = content
    .map((block: unknown) =>
      typeof block === 'object' && block !== null && 'text' in block ? String(block.text) : '',
    )
    .filter(Boolean)
    .join('\n')
  return text || undefined
}

/** The thrown error with its message and stack scrubbed, keeping its type. */
function redacted(error: unknown): unknown {
  if (!(error instanceof Error)) return scrub(String(error))
  const copy = new Error(scrub(error.message))
  copy.name = error.name
  if (error.stack) copy.stack = scrub(error.stack)
  return copy
}

async function hashed(sessionId: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sessionId))
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0'))
  return `ses_${hex.join('').slice(0, 32)}`
}

/**
 * Send MCP tool calls, failures and agent feedback to PostHog MCP Analytics,
 * through the `posthog-node` client your app already created. Events follow
 * PostHog's MCP event schema, so they fill the MCP Analytics dashboards.
 *
 * Arguments and results are never sent. Agent intent, error messages and
 * feedback text are scrubbed of credentials and personal data first.
 *
 * @example
 * ```ts
 * import { PostHog } from 'posthog-node'
 * import { posthog } from 'nitro-mcp-toolkit/posthog'
 *
 * const client = new PostHog(process.env.POSTHOG_PROJECT_TOKEN!, { host: 'https://eu.i.posthog.com' })
 *
 * createMcpHandler({ tools, intent: true, observers: [posthog(client)] })
 * ```
 */
export function posthog(client: McpPostHogClient, options: McpPostHogOptions = {}): McpObserver {
  const { identify, serverBuild, exceptions = true, flush = false } = options
  const feedbackTool = options.feedbackTool ?? 'send-feedback'
  const requests = new WeakMap<H3Event, McpRequestInfo>()
  const sessions = new WeakMap<H3Event, string>()
  const pending = new WeakMap<H3Event, Promise<unknown>[]>()

  function track(event: H3Event, work: Promise<unknown>): Promise<unknown> {
    const list = pending.get(event) ?? []
    list.push(work)
    pending.set(event, list)
    return work
  }

  async function session(event: H3Event, sessionId: string | undefined): Promise<string> {
    if (sessionId) return hashed(sessionId)
    let id = sessions.get(event)
    if (!id) {
      id = `ses_${crypto.randomUUID().replaceAll('-', '')}`
      sessions.set(event, id)
    }
    return id
  }

  async function attribution(event: H3Event, sessionId: string | undefined) {
    const id = await session(event, sessionId)
    const identity = identify ? await identify(event) : undefined
    return {
      sessionId: id,
      distinctId: identity?.distinctId ?? id,
      // Anonymous sessions must not each create a person profile.
      person: identity ? {} : { $process_person_profile: false },
      set: identity?.properties ? { $set: identity.properties } : {},
      groups: identity?.groups,
    }
  }

  function serverProperties(event: H3Event, name: string | undefined): Properties {
    const request = requests.get(event)
    const headers = event.req.headers
    return {
      $mcp_source: SOURCE,
      ...present('$mcp_server_name', cut(name ?? request?.server ?? '', MAX_NAME)),
      ...present('$mcp_server_version', request?.version && cut(request.version, MAX_NAME)),
      ...present('$mcp_server_build', serverBuild && cut(serverBuild, MAX_NAME)),
      ...present('$mcp_client_user_agent', cut(headers.get('user-agent') ?? '', MAX_NAME)),
      ...present('$mcp_vendor_client', cut(headers.get('x-anthropic-client') ?? '', MAX_NAME)),
    }
  }

  function clientProperties(client: { name: string; version?: string } | undefined): Properties {
    return {
      ...present('$mcp_client_name', client && cut(client.name, MAX_NAME)),
      ...present('$mcp_client_version', client?.version && cut(client.version, MAX_NAME)),
    }
  }

  async function toolCall(operation: McpOperationInfo, end: McpOperationEnd, startedAt: Date) {
    const { event, name } = operation
    const who = await attribution(event, operation.sessionId)
    const failed = end.outcome !== 'success'
    const message = failed ? errorMessage(end) : undefined
    const status = failed ? statusOf(end.error) : undefined
    const shared = {
      ...serverProperties(event, undefined),
      ...clientProperties(operation.client),
      ...present('$mcp_protocol_version', operation.protocolVersion),
      $session_id: who.sessionId,
      $mcp_tool_name: cut(name, MAX_NAME),
      ...who.person,
    }

    client.capture({
      distinctId: who.distinctId,
      event: '$mcp_tool_call',
      timestamp: startedAt,
      ...(who.groups ? { groups: who.groups } : {}),
      properties: {
        ...shared,
        $mcp_resource_name: cut(name, MAX_NAME),
        ...present(
          '$mcp_tool_description',
          operation.description && cut(operation.description, MAX_TEXT),
        ),
        ...present('$mcp_tool_category', operation.group),
        $mcp_is_error: failed,
        $mcp_duration_ms: Math.round(end.durationMs),
        ...(operation.intent
          ? { $mcp_intent: operation.intent, $mcp_intent_source: 'context_parameter' }
          : {}),
        ...(failed ? { $mcp_error_type: errorType(end) } : {}),
        ...present('$mcp_error_message', message && cut(scrub(message), MAX_TEXT)),
        ...present('$mcp_error_status', status),
        ...who.set,
      },
    })

    if (exceptions && end.outcome === 'error' && client.captureException)
      client.captureException(redacted(end.error), {
        distinctId: who.distinctId,
        properties: shared,
      })
  }

  async function feedback(report: McpFeedbackReport, event: H3Event) {
    const who = await attribution(event, report.sessionId)
    const intent = [report.summary, report.details].filter(Boolean).join('\n\n')
    client.capture({
      distinctId: who.distinctId,
      event: '$mcp_feedback',
      uuid: report.id,
      timestamp: new Date(report.receivedAt),
      ...(who.groups ? { groups: who.groups } : {}),
      properties: {
        ...serverProperties(event, report.server.name),
        ...clientProperties(report.client),
        ...present('$mcp_protocol_version', event.context.mcp?.protocolVersion),
        $session_id: who.sessionId,
        $mcp_resource_name: feedbackTool,
        // The report's text was scrubbed when the feedback tool received it.
        $mcp_feedback_type: FEEDBACK_TYPES[report.kind],
        $mcp_feedback_kind: report.kind,
        $mcp_feedback_summary: cut(report.summary, MAX_TEXT),
        ...present('$mcp_feedback_details', report.details && cut(report.details, MAX_TEXT)),
        ...present(
          '$mcp_feedback_suggested_improvement',
          report.suggestion && cut(report.suggestion, MAX_TEXT),
        ),
        ...present('$mcp_feedback_task', report.task && cut(report.task, MAX_TEXT)),
        ...present('$mcp_feedback_tool', report.toolName && cut(report.toolName, MAX_NAME)),
        ...present('$mcp_feedback_impact', report.impact),
        ...present(
          '$mcp_feedback_task_completed',
          report.impact === undefined ? undefined : report.impact !== 'blocked',
        ),
        $mcp_intent: cut(intent, MAX_TEXT),
        $mcp_intent_source: 'context_parameter',
        ...who.person,
        ...who.set,
      },
    })
  }

  return {
    name: 'posthog',
    request(info) {
      requests.set(info.event, info)
      if (!flush || !client.flush) return
      const flushClient = client.flush.bind(client)
      return {
        end() {
          info.event.waitUntil(Promise.allSettled(pending.get(info.event) ?? []).then(flushClient))
        },
      }
    },
    operation(operation) {
      if (operation.method !== 'tools/call' || operation.name === feedbackTool) return
      const startedAt = new Date()
      return {
        end(end) {
          if (end.outcome === 'input_required') return
          return track(operation.event, toolCall(operation, end, startedAt)).then(() => undefined)
        },
      }
    },
    feedback: (report, event) => track(event, feedback(report, event)).then(() => undefined),
  }
}
