import { defineMcpExtension, defineMcpPlugins, mcpTasks } from 'nitro-mcp-toolkit'

/**
 * Exercises the `plugins.ts` convention: the tasks extension, and a settings
 * object the inspector shows under `capabilities.extensions`.
 */
export default defineMcpPlugins([
  mcpTasks(),
  defineMcpExtension({
    id: 'playground/stamp',
    settings: { servedBy: 'nitro-mcp-playground' },
  }),
])
