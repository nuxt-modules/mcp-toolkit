import type { CallToolResult, GetPromptResult, ReadResourceResult } from '../runtime/index.ts'

export type TextCarrier = Partial<CallToolResult & ReadResourceResult & GetPromptResult>

/**
 * The text a result carries, joined by newlines.
 *
 * Works on a tool call, a resource read and a prompt render alike, so an
 * assertion can read `expect(textOf(result)).toBe('Hello Ada')` instead of
 * spelling out the content-block shape.
 */
export function textOf(result: TextCarrier): string {
  const blocks = [
    ...(result.content ?? []),
    ...(result.contents ?? []),
    ...(result.messages ?? []).map((message) => message.content),
  ]

  return blocks
    .map((block) => ('text' in block && typeof block.text === 'string' ? block.text : ''))
    .filter((text) => text !== '')
    .join('\n')
}

/**
 * Extract typed `structuredContent` from a tool call result, throwing a clear
 * error when none is present (including when the tool returned an `isError`
 * result without structured data).
 *
 * @example
 * ```ts
 * const result = await client.callTool({ name: 'greet', arguments: { name: 'Ada' } })
 * expect(structuredOf<{ greeting: string }>(result)).toEqual({ greeting: 'Hello Ada!' })
 * ```
 */
export function structuredOf<T = unknown>(result: Partial<CallToolResult>): T {
  if (result.structuredContent === undefined) {
    const text = textOf(result)
    throw new Error(
      result.isError
        ? `Tool returned an error without structuredContent${text ? `: ${text}` : '.'}`
        : 'Tool result does not carry structuredContent.',
    )
  }
  return result.structuredContent as T
}
