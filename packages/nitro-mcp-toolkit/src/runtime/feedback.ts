import { defineMcpTool } from './tool.ts'
import type { StandardJSONSchemaV1, StandardSchemaV1 } from 'h3-mcp'
import type { McpEvent } from './context.ts'
import type { McpTool } from './definition.ts'
import type { McpToolDefinition, McpToolReturn } from './tool.ts'

type Awaitable<T> = T | Promise<T>

const KINDS = ['missing', 'broken', 'confusing', 'idea', 'praise'] as const
const IMPACTS = ['blocked', 'worked_around', 'friction'] as const

/** What an agent reports through a feedback tool. Only `kind` and `summary` are required. */
export interface McpFeedback {
  kind: (typeof KINDS)[number]
  /** One self-contained sentence, suitable as an issue title or for grouping similar reports. */
  summary: string
  /** The existing tool the report is about. Absent for a missing capability. */
  toolName?: string
  impact?: (typeof IMPACTS)[number]
  /** What the agent tried, with exact arguments and error text, and any workaround it used. */
  details?: string
  /** The concrete change that would have helped. */
  suggestion?: string
  /** An anonymised paraphrase of what the user asked for. */
  task?: string
}

export interface McpFeedbackToolDefinition extends Omit<
  McpToolDefinition<StandardSchemaV1<McpFeedback>>,
  'inputSchema' | 'outputSchema' | 'handler'
> {
  /** Receives every report. Return nothing to answer the agent with the default acknowledgement. */
  handler: (feedback: McpFeedback, event: McpEvent) => Awaitable<McpToolReturn<undefined> | void>
}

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

/**
 * Define a tool agents call to report a missing capability, a broken or
 * confusing tool, or something that worked well. Each validated report goes
 * to `handler`, which sends it wherever you want: an issue tracker, a chat
 * channel, your logs, an error tracker.
 *
 * @example
 * ```ts
 * // server/mcp/tools/send-feedback.ts
 * export default defineMcpFeedbackTool({
 *   handler: async (feedback, event) => {
 *     await createIssue({ title: feedback.summary, body: feedback.details })
 *   },
 * })
 * ```
 */
export function defineMcpFeedbackTool(definition: McpFeedbackToolDefinition): McpTool {
  const { handler, ...metadata } = definition
  return defineMcpTool({
    title: 'Send Feedback',
    description: DESCRIPTION,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    ...metadata,
    inputSchema: feedbackSchema,
    handler: async (feedback, event) => (await handler(feedback, event)) ?? ACKNOWLEDGEMENT,
  })
}
