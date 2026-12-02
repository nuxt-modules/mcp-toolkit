import { defineMcpExtension, defineMcpExtensions, mcpTasks } from 'nitro-mcp-toolkit'

/**
 * Exercises the `extensions.ts` convention: the tasks extension, and a settings
 * object the inspector shows under `capabilities.extensions`.
 */
export default defineMcpExtensions([
  mcpTasks(),
  defineMcpExtension({
    id: 'playground/stamp',
    settings: { servedBy: 'nitro-mcp-playground' },
  }),
])
