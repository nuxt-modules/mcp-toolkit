import type { McpEngineSupport } from '../engine.ts'

/** What the SDK engine refuses: the SDK has no extension API or legacy sessions yet. */
export const sdkSupport: McpEngineSupport = { plugins: false, sessions: false, legacyOnly: false }
