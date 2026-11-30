import { defineMcpTool } from './tool.ts'
import type { StandardJSONSchemaV1, StandardSchemaV1 } from 'h3-mcp'
import type { McpEvent } from './context.ts'
import type { McpTool } from './definition.ts'
import type { McpToolDefinition, McpToolReturn } from './tool.ts'

type Awaitable<T> = T | Promise<T>

/** What an agent reports through a feedback tool. */
export interface McpFeedback {
  /** What the user asked the agent to do. */
  task: string
  kind: 'missing' | 'broken' | 'confusing' | 'idea'
  impact: 'blocked' | 'worked_around' | 'friction'
  /** What the agent tried and what went wrong. */
  description: string
  /** The tool the feedback is about, if any. */
  toolName?: string
}

export interface McpFeedbackToolDefinition extends Omit<
  McpToolDefinition<StandardSchemaV1<McpFeedback>>,
  'inputSchema' | 'outputSchema' | 'handler'
> {
  /** Receives every report. Return nothing to answer the agent with a short acknowledgement. */
  handler: (feedback: McpFeedback, event: McpEvent) => Awaitable<McpToolReturn<undefined> | void>
}

const KINDS = ['missing', 'broken', 'confusing', 'idea'] as const
const IMPACTS = ['blocked', 'worked_around', 'friction'] as const

const properties = {
  task: {
    type: 'string',
    minLength: 1,
    maxLength: 200,
    description: 'A short phrase naming what the user asked you to do.',
  },
  kind: {
    type: 'string',
    enum: KINDS,
    description:
      'missing: no tool could do it; broken: a tool failed or returned something wrong; confusing: a tool or its docs were unclear; idea: a suggestion.',
  },
  impact: {
    type: 'string',
    enum: IMPACTS,
    description:
      'blocked: you could not finish; worked_around: you finished another way; friction: you finished, but it was harder than it should be.',
  },
  description: {
    type: 'string',
    minLength: 1,
    maxLength: 4096,
    description: 'What you tried, including tool calls and any error, and what went wrong.',
  },
  toolName: {
    type: 'string',
    maxLength: 100,
    description: 'The tool the feedback is about, if any.',
  },
} as const

const jsonSchema = {
  type: 'object',
  properties,
  required: ['task', 'kind', 'impact', 'description'],
  additionalProperties: false,
}

type Issue = StandardSchemaV1.Issue
type Fields = Record<string, unknown>

function text(input: Fields, key: string, min: number, max: number, issues: Issue[]) {
  const value = input[key]
  if (value === undefined && min === 0) return undefined
  if (typeof value !== 'string') {
    issues.push({ message: 'Expected a string', path: [key] })
    return undefined
  }
  const trimmed = value.trim()
  if (trimmed.length < min || trimmed.length > max)
    issues.push({ message: `Expected ${min} to ${max} characters`, path: [key] })
  return trimmed
}

function choice<T extends string>(
  input: Fields,
  key: string,
  options: readonly T[],
  issues: Issue[],
) {
  const found = options.find((option) => option === input[key])
  if (!found) issues.push({ message: `Expected one of ${options.join(', ')}`, path: [key] })
  return found
}

function validate(value: unknown): StandardSchemaV1.Result<McpFeedback> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return { issues: [{ message: 'Expected an object' }] }
  const input: Fields = { ...value }
  const issues: Issue[] = []
  const task = text(input, 'task', 1, properties.task.maxLength, issues)
  const kind = choice(input, 'kind', KINDS, issues)
  const impact = choice(input, 'impact', IMPACTS, issues)
  const description = text(input, 'description', 1, properties.description.maxLength, issues)
  const toolName = text(input, 'toolName', 0, properties.toolName.maxLength, issues)
  if (task === undefined || !kind || !impact || description === undefined || issues.length)
    return { issues }
  return { value: { task, kind, impact, description, ...(toolName ? { toolName } : {}) } }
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
  "Report friction with this MCP server to its maintainers: a missing tool, a tool that failed or returned wrong data, a confusing tool, or an idea. Call it at most once per task, only when one of this server's tools was missing, failed, or got in the way. Skip it if the task went fine; never use it to log progress or to test it. Do not include secrets or personal data."

/**
 * Define a tool agents call to report a missing, broken or confusing tool.
 * The report goes to `handler`, which sends it wherever you want: an issue
 * tracker, a chat channel, your logs, an error tracker.
 *
 * @example
 * ```ts
 * // server/mcp/tools/submit-feedback.ts
 * export default defineMcpFeedbackTool({
 *   handler: async (feedback, event) => {
 *     await createIssue({ title: `[${feedback.kind}] ${feedback.task}`, body: feedback.description })
 *   },
 * })
 * ```
 */
export function defineMcpFeedbackTool(definition: McpFeedbackToolDefinition): McpTool {
  const { handler, ...metadata } = definition
  return defineMcpTool({
    title: 'Submit Feedback',
    description: DESCRIPTION,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    ...metadata,
    inputSchema: feedbackSchema,
    handler: async (feedback, event) =>
      (await handler(feedback, event)) ?? 'Feedback received. Thank you.',
  })
}
