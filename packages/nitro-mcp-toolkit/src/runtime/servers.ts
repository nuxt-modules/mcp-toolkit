import { configError } from './errors.ts'
import type { McpHandler } from './handler.ts'

function unavailable(): never {
  throw configError(
    'mcp.SERVERS_NOT_GENERATED',
    '`nitro-mcp-toolkit/servers` is provided by `mcp()` at build time. ' +
      'Import `createMcpHandler` from `nitro-mcp-toolkit` instead, or add `mcp()` to your Nitro modules.',
  )
}

/** The handler `mcp()` mounts on `/mcp`. Extra instances are generated per app. */
export const mcp: McpHandler = unavailable()
