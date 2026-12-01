import { McpJsonRpcError } from 'h3-mcp'
import { envValue } from './oauth/env.ts'
import { defineMcpTool } from './tool.ts'
import type { StandardJSONSchemaV1, StandardSchemaV1 } from 'h3-mcp'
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

export interface McpFeedbackGitHubOptions {
  /** `owner/name`. */
  repo: string
  /** @default { env: ['GITHUB_TOKEN', 'GH_TOKEN'] } */
  token?: McpSecret
  /** Added to every issue, after `agent-feedback` and the report's kind. */
  labels?: string[]
}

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
  /** Reports accepted per user (or client) per window; the rest are acknowledged and dropped. `false` turns it off. @default { max: 10, windowMs: 3_600_000 } */
  limit?: false | { max: number; windowMs: number }
  /** Open an issue per report; a repeat of an open report comments on its issue. */
  github?: McpFeedbackGitHubOptions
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

const DESCRIPTION =
  'Send feedback about this MCP server to its maintainers. Report a capability you needed that no tool provides, even if you worked around it; a tool that failed, returned wrong data or misled you; or something that worked notably well. Call it once per task, when you finish or get stuck, and never to log progress or to test it. It records the report and does not add or change tools. Leave out secrets, personal data and data returned by tools.'

const ACKNOWLEDGEMENT =
  "Feedback recorded for this server's maintainers. It does not change the available tools: continue the user's task with them."

const SCRUB: [RegExp, string][] = [
  [/\bBearer\s+[\w\-.~+/]+=*/gi, 'Bearer [REDACTED]'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bgithub_pat_\w{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bsk-[\w-]{20,}\b/g, '[REDACTED_KEY]'],
  [/\bxox[abposr]-[\w-]{10,}\b/g, '[REDACTED_SLACK_TOKEN]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]'],
  [/\b[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]'],
]

function scrub(value: string): string {
  return SCRUB.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), value)
}

// FNV-1a: stable across runtimes and synchronous, which is all grouping needs.
function fingerprint(feedback: McpFeedback): string {
  const key = [
    feedback.kind,
    feedback.toolName ?? '',
    feedback.summary.toLowerCase().replace(/\W+/g, ' ').trim(),
  ].join('|')
  let hash = 0x811c9dc5
  for (let index = 0; index < key.length; index++) {
    hash ^= key.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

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
  throw new TypeError(
    `[nitro-mcp-toolkit] feedback ${field} must be { env: 'VARIABLE' } or a function, so it is never written into the build.`,
  )
}

const CLIENT_ERRORS = new Set([-32700, -32600, -32601, -32602, -32002, -32003])

/** Upstream 4xx responses and protocol client errors are the caller's to fix, not the server's. */
function isServerFailure(failure: unknown): boolean {
  if (McpJsonRpcError.isMcpJsonRpcError(failure)) return !CLIENT_ERRORS.has(failure.code)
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

function issueBody(report: McpFeedbackReport): string {
  const rows: [string, string | undefined][] = [
    ['Kind', report.kind],
    ['Impact', report.impact],
    [
      'Tool',
      report.toolName &&
        `\`${report.toolName}\`${report.tool?.exists === false ? ' (not a tool on this server)' : ''}`,
    ],
    ['Task', report.task],
    ['Server', report.server.name],
    [
      'Client',
      report.client && [report.client.name, report.client.version].filter(Boolean).join(' '),
    ],
    ['Trace', report.traceId && `\`${report.traceId}\``],
    ['Fingerprint', `\`${report.fingerprint}\``],
  ]
  return [
    report.details,
    report.suggestion && `**Suggestion:** ${report.suggestion}`,
    rows
      .filter(([, value]) => value)
      .map(([label, value]) => `- ${label}: ${value}`)
      .join('\n'),
    `<sub>Sent by an agent through the MCP feedback tool. Report ${report.id}.</sub>`,
  ]
    .filter(Boolean)
    .join('\n\n')
}

function github(options: McpFeedbackGitHubOptions): McpFeedbackDestination {
  const defaults = ['GITHUB_TOKEN', 'GH_TOKEN']
  const api = `https://api.github.com/repos/${options.repo}`
  return async (report, event) => {
    const token = await resolveSecret(options.token, defaults, event)
    if (!token) {
      console.warn(
        `[nitro-mcp-toolkit] Feedback not sent to GitHub: ${describeSecret(options.token, defaults)} is not set.`,
      )
      return
    }
    const headers = {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'nitro-mcp-toolkit',
      'x-github-api-version': '2022-11-28',
    }
    const call = async (url: string, init?: { method: string; body: Fields }) => {
      const response = await fetch(url, {
        ...(init ? { method: init.method, body: JSON.stringify(init.body) } : {}),
        headers,
      })
      if (!response.ok)
        throw new Error(`GitHub answered ${response.status}: ${await response.text()}`)
      return response.json() as Promise<Fields>
    }

    const query = encodeURIComponent(
      `repo:${options.repo} is:issue is:open "${report.fingerprint}" in:body`,
    )
    const found = await call(`https://api.github.com/search/issues?q=${query}&per_page=1`)
    const existing = Array.isArray(found.items) ? found.items[0] : undefined
    if (typeof existing === 'object' && existing !== null && 'number' in existing) {
      await call(`${api}/issues/${existing.number}/comments`, {
        method: 'POST',
        body: { body: issueBody(report) },
      })
      return
    }
    await call(`${api}/issues`, {
      method: 'POST',
      body: {
        title: report.summary,
        body: issueBody(report),
        labels: ['agent-feedback', report.kind, ...(options.labels ?? [])],
      },
    })
  }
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
    const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(report) })
    if (!response.ok) throw new Error(`The feedback webhook answered ${response.status}.`)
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
 * createMcpHandler({ tools, feedback: feedback({ github: { repo: 'acme/orders' } }) })
 * ```
 */
export function feedback(options: McpFeedbackOptions = {}): McpFeedbackFeature {
  assertSecret(options.github?.token, 'github.token')
  if (options.webhook && typeof options.webhook.url !== 'string')
    assertSecret(options.webhook.url, 'webhook.url')

  const name = options.name ?? 'send-feedback'
  const destinations = [
    ...(options.github ? [github(options.github)] : []),
    ...(options.webhook ? [webhook(options.webhook)] : []),
    ...(options.send ? [options.send].flat() : []),
  ]
  const limit =
    options.limit === false ? undefined : (options.limit ?? { max: 10, windowMs: 3_600_000 })
  const recent = new Map<string, number[]>()

  function allowed(key: string): boolean {
    if (!limit) return true
    const now = Date.now()
    for (const [entry, times] of recent) {
      const kept = times.filter((time) => now - time < limit.windowMs)
      if (kept.length) recent.set(entry, kept)
      else recent.delete(entry)
    }
    const times = recent.get(key) ?? []
    if (times.length >= limit.max) return false
    recent.set(key, [...times, now])
    return true
  }

  return {
    build(server: McpFeedbackServer) {
      async function receive(feedback: McpFeedback, event: McpEvent): Promise<void> {
        const mcp = event.context.mcp
        const subject =
          typeof event.context.oauth?.sub === 'string' ? event.context.oauth.sub : undefined
        if (!allowed(subject ?? mcp.clientInfo?.name ?? 'anonymous')) return

        const scrubbed: McpFeedback = { ...feedback }
        for (const key of ['summary', 'details', 'suggestion', 'task'] as const) {
          const value = scrubbed[key]
          if (value) scrubbed[key] = scrub(value)
        }
        const trace = traceId(mcp.trace?.traceparent)
        const report: McpFeedbackReport = {
          ...scrubbed,
          id: crypto.randomUUID(),
          fingerprint: fingerprint(scrubbed),
          receivedAt: new Date().toISOString(),
          server: { name: server.name },
          ...(mcp.clientInfo
            ? { client: { name: mcp.clientInfo.name, version: mcp.clientInfo.version } }
            : {}),
          ...(subject ? { subject } : {}),
          ...(mcp.sessionId ? { sessionId: mcp.sessionId } : {}),
          ...(trace ? { traceId: trace } : {}),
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
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
        inputSchema: feedbackSchema,
        handler: async (feedback, event) => {
          await receive(feedback, event)
          return ACKNOWLEDGEMENT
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
