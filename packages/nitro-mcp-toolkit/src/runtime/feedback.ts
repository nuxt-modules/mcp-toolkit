import { asProtocolError, configError } from './errors.ts'
import { envValue } from './oauth/env.ts'
import { modelOf } from './intent.ts'
import { scrub } from './scrub.ts'
import { defineMcpTool } from './tool.ts'
import type { StandardJSONSchemaV1, StandardSchemaV1 } from './spec.ts'
import type { McpEvent } from './context.ts'
import type { McpFeedbackFeature, McpFeedbackServer } from './handler.ts'
import type { McpFeedback, McpFeedbackReport } from './observe.ts'

export type { McpFeedback, McpFeedbackReport } from './observe.ts'

type Awaitable<T> = T | Promise<T>

/**
 * A credential, read when a report arrives and never at build time: the first
 * environment variable that is set, or what a function returns, such as a
 * runtime config value or a Cloudflare binding.
 */
export type McpSecret =
  | { env: string | readonly string[] }
  | ((event: McpEvent) => Awaitable<string | undefined>)

/** Receives every accepted report. A destination that throws is logged; the agent never sees it. */
export type McpFeedbackDestination = (report: McpFeedbackReport, event: McpEvent) => Awaitable<void>

export interface McpFeedbackWebhookOptions {
  /** Where the report is POSTed as JSON. Use an `McpSecret` when the URL itself is a credential. */
  url: string | McpSecret
  headers?: Record<string, string | McpSecret>
}

export interface McpFeedbackOptions {
  /** @default 'send-feedback' */
  name?: string
  /** Replaces the description agents read. */
  description?: string
  /** Point failed calls to other tools at the feedback tool. @default true */
  hints?: boolean
  /**
   * Guards against an agent stuck in a loop: reports accepted per server
   * instance per window, whoever sends them. The rest are acknowledged and
   * dropped. `false` turns it off.
   *
   * @default { max: 60, windowMs: 60_000 }
   */
  limit?: false | { max: number; windowMs: number }
  /** POST each report as JSON. */
  webhook?: McpFeedbackWebhookOptions
  /** Your own destinations. */
  send?: McpFeedbackDestination | readonly McpFeedbackDestination[]
}

const KINDS = ['missing', 'broken', 'confusing', 'idea', 'praise'] as const
const IMPACTS = ['blocked', 'worked_around', 'friction'] as const

const properties = {
  kind: {
    type: 'string',
    enum: KINDS,
    description:
      'missing: no tool does what you needed, even if you worked around it; broken: a tool failed or returned wrong data; confusing: a tool description, input schema, output or error message misled you; idea: a suggestion; praise: something worked notably well.',
  },
  summary: {
    type: 'string',
    minLength: 1,
    maxLength: 300,
    description:
      "One self-contained sentence naming the tool and the problem, or the capability you needed, e.g. 'No tool to cancel several orders in one call.'",
  },
  toolName: {
    type: 'string',
    maxLength: 100,
    description:
      'The existing tool this is about. Omit for missing: the point is that no tool fits.',
  },
  impact: {
    type: 'string',
    enum: IMPACTS,
    description:
      'blocked: you could not finish the task; worked_around: you finished another way; friction: you finished, but it was harder than it should be. Omit for praise.',
  },
  details: {
    type: 'string',
    maxLength: 4000,
    description:
      'What you tried, quoting exact tool names, arguments and error text, and the workaround you used, if any.',
  },
  suggestion: {
    type: 'string',
    maxLength: 1000,
    description:
      'The single concrete change that would have helped, such as a tool to add or a description to reword.',
  },
  task: {
    type: 'string',
    maxLength: 300,
    description:
      'A short, anonymised paraphrase of what the user asked you to do. No names, customer data or query contents.',
  },
} as const

const jsonSchema = {
  type: 'object',
  properties,
  required: ['kind', 'summary'],
  additionalProperties: false,
}

type Issue = StandardSchemaV1.Issue
type Fields = Record<string, unknown>
type TextField = 'summary' | 'toolName' | 'details' | 'suggestion' | 'task'

function text(input: Fields, key: TextField, required: boolean, issues: Issue[]) {
  const value = input[key]
  if (value === undefined && !required) return undefined
  if (typeof value !== 'string') {
    issues.push({ message: 'Expected a string', path: [key] })
    return undefined
  }
  const trimmed = value.trim()
  const max = properties[key].maxLength
  if ((required && !trimmed) || trimmed.length > max)
    issues.push({ message: `Expected ${required ? 1 : 0} to ${max} characters`, path: [key] })
  return trimmed || undefined
}

function choice<T extends string>(
  input: Fields,
  key: string,
  options: readonly T[],
  required: boolean,
  issues: Issue[],
) {
  if (input[key] === undefined && !required) return undefined
  const found = options.find((option) => option === input[key])
  if (!found) issues.push({ message: `Expected one of ${options.join(', ')}`, path: [key] })
  return found
}

function validate(value: unknown): StandardSchemaV1.Result<McpFeedback> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return { issues: [{ message: 'Expected an object' }] }
  const input: Fields = { ...value }
  // Some clients rename arguments to snake_case.
  if (input.toolName === undefined) input.toolName = input.tool_name
  const issues: Issue[] = []
  const kind = choice(input, 'kind', KINDS, true, issues)
  const summary = text(input, 'summary', true, issues)
  const optional = {
    toolName: text(input, 'toolName', false, issues),
    impact: choice(input, 'impact', IMPACTS, false, issues),
    details: text(input, 'details', false, issues),
    suggestion: text(input, 'suggestion', false, issues),
    task: text(input, 'task', false, issues),
  }
  if (!kind || !summary || issues.length) return { issues }
  const feedback: McpFeedback = { kind, summary }
  for (const [key, field] of Object.entries(optional))
    if (field) Object.assign(feedback, { [key]: field })
  return { value: feedback }
}

// Written by hand so the runtime ships no schema library.
const feedbackSchema: StandardSchemaV1<McpFeedback> & StandardJSONSchemaV1<McpFeedback> = {
  '~standard': {
    version: 1,
    vendor: 'nitro-mcp-toolkit',
    validate,
    jsonSchema: { input: () => jsonSchema, output: () => jsonSchema },
  },
}

interface Acknowledgement {
  message: string
}

const acknowledgementJsonSchema = {
  type: 'object',
  properties: { message: { type: 'string' } },
  required: ['message'],
  additionalProperties: false,
}

const acknowledgementSchema: StandardSchemaV1<Acknowledgement> &
  StandardJSONSchemaV1<Acknowledgement> = {
  '~standard': {
    version: 1,
    vendor: 'nitro-mcp-toolkit',
    validate: (value) =>
      typeof value === 'object' &&
      value !== null &&
      'message' in value &&
      typeof value.message === 'string' &&
      Object.keys(value).length === 1
        ? { value: { message: value.message } }
        : { issues: [{ message: 'Expected { message: string }' }] },
    jsonSchema: {
      input: () => acknowledgementJsonSchema,
      output: () => acknowledgementJsonSchema,
    },
  },
}

const DESCRIPTION =
  'Send feedback about this MCP server to its maintainers. Report a capability you needed that no tool provides, even if you worked around it; a tool that failed, returned wrong data or misled you; or something that worked notably well. Call it once per task, when you finish or get stuck, and never to log progress or to test it. It records the report and does not add or change tools. Leave out secrets, personal data and data returned by tools.'

const ACKNOWLEDGEMENT =
  "Feedback recorded for this server's maintainers. It does not change the available tools: continue the user's task with them."

function traceId(traceparent: string | undefined): string | undefined {
  const match = traceparent && /^[\da-f]{2}-([\da-f]{32})-[\da-f]{16}-[\da-f]{2}$/.exec(traceparent)
  return match ? match[1] : undefined
}

async function resolveSecret(
  secret: McpSecret | undefined,
  defaults: readonly string[],
  event: McpEvent,
): Promise<string | undefined> {
  if (typeof secret === 'function') return secret(event)
  const names = secret ? (typeof secret.env === 'string' ? [secret.env] : secret.env) : defaults
  return envValue(names)
}

function describeSecret(secret: McpSecret | undefined, defaults: readonly string[]): string {
  if (typeof secret === 'function') return 'its token function'
  const names = secret ? (typeof secret.env === 'string' ? [secret.env] : secret.env) : defaults
  return names.join(' or ')
}

function assertSecret(value: unknown, field: string): void {
  if (value === undefined || typeof value === 'function') return
  if (typeof value === 'object' && value !== null && 'env' in value) return
  throw configError(
    'mcp.INVALID_FEEDBACK_SECRET',
    `feedback ${field} must be { env: 'VARIABLE' } or a function, so it is never written into the build.`,
  )
}

const CLIENT_ERRORS = new Set([-32700, -32600, -32601, -32602, -32002, -32003])

/** Upstream 4xx responses and protocol client errors are the caller's to fix, not the server's. */
function isServerFailure(failure: unknown): boolean {
  const protocol = asProtocolError(failure)
  if (protocol) return !CLIENT_ERRORS.has(protocol.code)
  if (typeof failure !== 'object' || failure === null) return true
  const fields: Fields = { ...failure }
  const response = fields.response
  const status =
    fields.status ??
    fields.statusCode ??
    (typeof response === 'object' && response !== null && 'status' in response
      ? response.status
      : undefined)
  return !(typeof status === 'number' && status >= 400 && status < 500)
}

function webhook(options: McpFeedbackWebhookOptions): McpFeedbackDestination {
  return async (report, event) => {
    const url =
      typeof options.url === 'string' ? options.url : await resolveSecret(options.url, [], event)
    if (!url) {
      console.warn(
        `[nitro-mcp-toolkit] Feedback not sent to the webhook: ${describeSecret(typeof options.url === 'string' ? undefined : options.url, [])} is not set.`,
      )
      return
    }
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    for (const [name, value] of Object.entries(options.headers ?? {})) {
      const resolved = typeof value === 'string' ? value : await resolveSecret(value, [], event)
      if (resolved) headers[name] = resolved
    }
    // The user and session stay on the server; only in-process code receives them.
    const { subject: _subject, sessionId: _sessionId, ...payload } = report
    const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload) })
    if (!response.ok) throw new Error(`The feedback webhook answered ${response.status}.`)
  }
}

/** The part of a Sentry SDK (`@sentry/nuxt`, `@sentry/node`, …) the destination uses. */
export interface McpFeedbackSentry {
  getClient(): unknown
  captureFeedback(params: {
    message: string
    source?: string
    tags?: Record<string, string>
  }): string
}

/**
 * Send each report to Sentry User Feedback through the SDK your app already
 * initialised, so it joins the request's trace. Pass the SDK itself: Sentry
 * keeps one client per SDK version, which a copy of its own would not see.
 *
 * @example
 * ```ts
 * import * as Sentry from '@sentry/node'
 *
 * feedback({ send: sentry(Sentry) })
 * ```
 */
export function sentry(sdk: McpFeedbackSentry): McpFeedbackDestination {
  return (report) => {
    if (!sdk.getClient()) throw new Error('Sentry is not initialised.')
    const label = report.impact ? `${report.kind}, ${report.impact}` : report.kind
    const message = [
      `[${label}] ${report.summary}`,
      report.details,
      report.suggestion && `Suggestion: ${report.suggestion}`,
      report.task && `Task: ${report.task}`,
    ]
    const tags: Record<string, string> = {
      'mcp.feedback.id': report.id,
      'mcp.feedback.kind': report.kind,
      'mcp.server.name': report.server.name,
    }
    if (report.impact) tags['mcp.feedback.impact'] = report.impact
    if (report.toolName) tags['mcp.tool.name'] = report.toolName
    if (report.client) tags['mcp.client.name'] = report.client.name
    // Like the webhook, the user and session stay on the server.
    sdk.captureFeedback({ message: message.filter(Boolean).join('\n\n'), source: 'mcp', tags })
  }
}

/**
 * Serve a tool agents call to report a missing capability, a broken or
 * confusing tool, or something that worked well. Reports reach the
 * endpoint's observers (and the `mcp:feedback` Nitro hook) and every
 * configured destination; other tools' errors point agents at the tool.
 *
 * @example
 * ```ts
 * createMcpHandler({ tools, feedback: feedback({ webhook: { url: 'https://hooks.example.com/mcp' } }) })
 * ```
 */
export function feedback(options: McpFeedbackOptions = {}): McpFeedbackFeature {
  if (options.webhook && typeof options.webhook.url !== 'string')
    assertSecret(options.webhook.url, 'webhook.url')

  const name = options.name ?? 'send-feedback'
  const destinations = [
    ...(options.webhook ? [webhook(options.webhook)] : []),
    ...(options.send ? [options.send].flat() : []),
  ]
  const limit =
    options.limit === false ? undefined : (options.limit ?? { max: 60, windowMs: 60_000 })
  let window = { start: 0, count: 0 }

  function allowed(): boolean {
    if (!limit) return true
    const now = Date.now()
    if (now - window.start >= limit.windowMs) window = { start: now, count: 0 }
    window.count++
    if (window.count === limit.max + 1)
      console.warn(
        `[nitro-mcp-toolkit] More than ${limit.max} feedback reports in ${limit.windowMs} ms; dropping the rest of this window.`,
      )
    return window.count <= limit.max
  }

  return {
    build(server: McpFeedbackServer) {
      async function receive(feedback: McpFeedback, event: McpEvent): Promise<void> {
        const mcp = event.context.mcp
        const subject =
          typeof event.context.oauth?.sub === 'string' ? event.context.oauth.sub : undefined
        if (!allowed()) return

        const scrubbed: McpFeedback = { ...feedback }
        for (const key of ['summary', 'details', 'suggestion', 'task'] as const) {
          const value = scrubbed[key]
          if (value) scrubbed[key] = scrub(value)
        }
        const trace = traceId(mcp.trace?.traceparent)
        const model = modelOf(feedback, mcp.meta)
        const report: McpFeedbackReport = {
          ...scrubbed,
          id: crypto.randomUUID(),
          receivedAt: new Date().toISOString(),
          server: { name: server.name },
          ...(mcp.clientInfo
            ? { client: { name: mcp.clientInfo.name, version: mcp.clientInfo.version } }
            : {}),
          ...(subject ? { subject } : {}),
          ...(mcp.sessionId ? { sessionId: mcp.sessionId } : {}),
          ...(trace ? { traceId: trace } : {}),
          ...(model ? { model } : {}),
          ...(feedback.toolName ? { tool: { exists: server.hasTool(feedback.toolName) } } : {}),
        }

        if (!destinations.length)
          console.info(`[nitro-mcp-toolkit] Agent feedback (${report.kind}): ${report.summary}`)
        await server.report(report, event)
        const results = await Promise.allSettled(
          destinations.map(async (send) => send(report, event)),
        )
        for (const result of results)
          if (result.status === 'rejected')
            console.error('[nitro-mcp-toolkit] A feedback destination failed:', result.reason)
      }

      const tool = defineMcpTool({
        name,
        title: 'Send Feedback',
        description: options.description ?? DESCRIPTION,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
        },
        inputSchema: feedbackSchema,
        outputSchema: acknowledgementSchema,
        handler: async (feedback, event) => {
          await receive(feedback, event)
          return { message: ACKNOWLEDGEMENT }
        },
      })
      const hint = `If this keeps failing after you adjust your request, report it with \`${name}\`.`

      return {
        tool,
        ...(options.hints === false
          ? {}
          : { hint: (failure: unknown) => (isServerFailure(failure) ? hint : undefined) }),
      }
    },
  }
}
