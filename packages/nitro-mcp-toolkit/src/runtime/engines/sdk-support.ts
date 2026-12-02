import type { McpEngineSupport } from '../engine.ts'

/** What the SDK engine refuses: extension plugins are h3-mcp's contract. */
export const sdkSupport: McpEngineSupport = { plugins: false }
