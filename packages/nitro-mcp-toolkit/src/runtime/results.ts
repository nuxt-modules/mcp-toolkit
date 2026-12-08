import { formatError } from 'evlog/catalog'
import { errorGuidance, mcpErrors } from './errors.ts'
import { envValue } from './oauth/env.ts'
import type { CallToolResult, ContentBlock, InputRequiredResult } from './spec.ts'

const TOOL_RESULT = Symbol.for('nitro-mcp-toolkit.toolResult')

/** An explicit protocol envelope, including when a tool declares an output schema. */
export interface McpToolResult<T = unknown> {
  readonly [TOOL_RESULT]: true
  readonly result: CallToolResult
  /** Phantom structured output marker for outputSchema checking. @internal */
  readonly __mcpStructuredOutput?: T
}

export function toolResult<const T>(
  result: Omit<CallToolResult, 'structuredContent'> & { structuredContent: T },
): McpToolResult<T>
export function toolResult(
  result: Omit<CallToolResult, 'structuredContent'> & {
    isError: true
    structuredContent?: undefined
  },
): McpToolResult<never>
export function toolResult(result: CallToolResult): McpToolResult<unknown>
export function toolResult(result: CallToolResult): McpToolResult {
  return { [TOOL_RESULT]: true, result }
}

/** @internal */
export function isExplicitResult(value: unknown): value is McpToolResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    TOOL_RESULT in value &&
    value[TOOL_RESULT] === true
  )
}

/**
 * A plain value a handler may return instead of a full `CallToolResult`.
 */
export type McpToolValue =
  | string
  | number
  | boolean
  | null
  | readonly unknown[]
  | Record<string, unknown>

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * @internal
 */
export function isInputRequired(value: unknown): value is InputRequiredResult {
  return isObject(value) && value.resultType === 'input_required'
}

function isCallToolResult(value: object): value is CallToolResult {
  return (
    ('content' in value && Array.isArray((value as CallToolResult).content)) ||
    'structuredContent' in value ||
    'isError' in value
  )
}

function textBlock(text: string): ContentBlock[] {
  return [{ type: 'text', text }]
}

/**
 * Coerce a handler return into a `CallToolResult`.
 *
 * A tool that declares an `outputSchema` promises to return that shape, so the
 * value goes straight to `structuredContent` for the engine to validate.
 * Sniffing it for protocol keys instead would break any schema that happens
 * to describe a `content` array, and the schema could never be satisfied.
 * Without a schema, an object result is structured content too, but only when
 * it serializes to a JSON object: 2025 revisions refuse anything else there.
 *
 * @internal
 */
export function toCallToolResult(value: unknown, hasOutputSchema: boolean): CallToolResult {
  if (isExplicitResult(value)) return toCallToolResult(value.result, false)
  if (hasOutputSchema && value !== undefined) {
    return { content: textBlock(JSON.stringify(value)), structuredContent: value }
  }
  if (typeof value === 'string') {
    return { content: textBlock(value) }
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return { content: textBlock(String(value)) }
  }
  if (value === null || value === undefined) {
    return { content: [] }
  }
  if (typeof value !== 'object') {
    return { content: textBlock(String(value)) }
  }

  if (!isCallToolResult(value)) {
    const text = JSON.stringify(value)
    return text.startsWith('{')
      ? { content: textBlock(text), structuredContent: value }
      : { content: textBlock(text) }
  }

  if (value.isError && !value.content?.length) {
    const text =
      value.structuredContent !== undefined
        ? JSON.stringify(value.structuredContent)
        : 'Tool execution failed'
    return { ...value, content: textBlock(text) }
  }

  if (value.structuredContent !== undefined && !value.content?.length) {
    return { ...value, content: textBlock(JSON.stringify(value.structuredContent)) }
  }

  return value
}

/**
 * The value a handler threw, keyed by the error result it became, so observers
 * receive the original error rather than its text.
 *
 * @internal
 */
export const thrownErrors = new WeakMap<object, unknown>()

function guidedText(error: Error): string | undefined {
  const guidance = errorGuidance(error)
  if (!guidance) return undefined
  const lines = [formatError(error)]
  if (guidance.data !== undefined) lines.push(JSON.stringify(guidance.data))
  return lines.join('\n')
}

function errorResult(error: unknown, tool: string): CallToolResult {
  const guided = error instanceof Error ? guidedText(error) : undefined
  if (guided) return { content: textBlock(guided), isError: true }

  console.error(`[nitro-mcp-toolkit] The tool ${JSON.stringify(tool)} failed:`, error)
  const text =
    envValue(['NODE_ENV']) === 'development'
      ? error instanceof Error
        ? error.message
        : String(error)
      : formatError(mcpErrors.TOOL_FAILED({ tool }))
  return { content: textBlock(text), isError: true }
}

/**
 * Turn a thrown value into an error result, so a throwing handler answers the
 * client in-band instead of failing the whole request. Only H3, Nitro, Nuxt and
 * evlog errors, which exist to reach a client, keep their message; any other
 * error is logged and stays on the server outside development.
 *
 * @internal
 */
export function toErrorResult(error: unknown, tool: string): CallToolResult {
  const result = errorResult(error, tool)
  thrownErrors.set(result, error)
  return result
}

/**
 * Build an image result. Use it when a tool answers with an image rather than
 * text; anything else can be returned directly from the handler.
 *
 * @param data Base64-encoded image data
 * @param mimeType e.g. `image/png`
 */
export function imageResult(data: string, mimeType: string): CallToolResult {
  return { content: [{ type: 'image', data, mimeType }] }
}

/**
 * Build an audio result.
 *
 * @param data Base64-encoded audio data
 * @param mimeType e.g. `audio/mp3`
 */
export function audioResult(data: string, mimeType: string): CallToolResult {
  return { content: [{ type: 'audio', data, mimeType }] }
}
