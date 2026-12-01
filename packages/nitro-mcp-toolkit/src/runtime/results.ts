import { errorGuidance } from './errors.ts'
import type { CallToolResult, ContentBlock, InputRequiredResult } from './spec.ts'

const TOOL_RESULT = Symbol.for('nitro-mcp-toolkit.toolResult')

/** An explicit protocol envelope, including when a tool declares an output schema. */
export interface McpToolResult {
  readonly [TOOL_RESULT]: true
  readonly result: CallToolResult
}

export function toolResult(result: CallToolResult): McpToolResult {
  return { [TOOL_RESULT]: true, result }
}

function isExplicitResult(value: unknown): value is McpToolResult {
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
 *
 * @internal
 */
export function toCallToolResult(value: unknown, hasOutputSchema: boolean): CallToolResult {
  if (isExplicitResult(value)) return toCallToolResult(value.result, false)
  if (hasOutputSchema && isObject(value)) {
    return { content: textBlock(JSON.stringify(value, null, 2)), structuredContent: value }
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
    return { content: textBlock(JSON.stringify(value, null, 2)) }
  }

  if (value.isError && !value.content?.length) {
    const text = value.structuredContent
      ? JSON.stringify(value.structuredContent)
      : 'Tool execution failed'
    return { ...value, content: textBlock(text) }
  }

  if (value.structuredContent && !value.content?.length) {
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

function errorResult(error: unknown): CallToolResult {
  if (!(error instanceof Error)) return { content: textBlock(String(error)), isError: true }
  const guidance = errorGuidance(error)
  if (!guidance) return { content: textBlock(error.message), isError: true }

  const { status, why, fix, link, data } = guidance
  const lines = [status === undefined ? error.message : `[${status}] ${error.message}`]
  if (why) lines.push(`Why: ${why}`)
  if (fix) lines.push(`Fix: ${fix}`)
  if (link) lines.push(`More info: ${link}`)
  if (data !== undefined) lines.push(JSON.stringify(data, null, 2))
  return { content: textBlock(lines.join('\n')), isError: true }
}

/**
 * Turn a thrown value into an error result, so a throwing handler answers the
 * client in-band instead of failing the whole request.
 *
 * @internal
 */
export function toErrorResult(error: unknown): CallToolResult {
  const result = errorResult(error)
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
