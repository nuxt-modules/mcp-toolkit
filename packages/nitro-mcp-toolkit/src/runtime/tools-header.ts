import { badRequest } from './engines/gate.ts'

/**
 * Parse the `X-MCP-Tools` header. `undefined` means the header is absent
 * (no filter). An empty or whitespace-only value is an empty allowlist.
 *
 * @internal
 */
export function parseMcpToolsHeader(value: string | null | undefined): Set<string> | undefined {
  if (value == null) {
    return undefined
  }
  return new Set(
    value
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean),
  )
}

/**
 * Names in `requested` that are not a registered tool. Resources and prompts
 * do not count: `X-MCP-Tools` is a tool allowlist.
 *
 * @internal
 */
export function unknownToolNames(toolNames: ReadonlySet<string>, requested: Set<string>): string[] {
  return [...requested].filter((name) => !toolNames.has(name))
}

/** @internal */
export function unknownToolsResponse(unknownNames: string[]): Response {
  return badRequest(
    `Unknown MCP tool${unknownNames.length > 1 ? 's' : ''}: ${unknownNames.join(', ')}`,
  )
}
