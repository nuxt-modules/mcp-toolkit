import type { ExtensionPlugin } from 'h3-mcp'
import type { McpExtension } from './extension.ts'

/**
 * An h3-mcp extension plugin, such as `mcpUi()` from `h3-mcp/ui`. It runs on
 * the default engine only; extensions built with `defineMcpExtension` run on
 * every engine.
 *
 * @experimental This is the protocol engine's plugin contract and may change in any release.
 */
export type McpExtensionPlugin = ExtensionPlugin

/**
 * Define the extensions an endpoint installs, as the default export of
 * `<dir>/plugins.ts`: toolkit extensions such as `mcpTasks()`, which run on
 * every engine, and h3-mcp plugins, which run on the default engine only.
 *
 * @experimental Extensions follow a contract that may change in any release.
 *
 * Only the generated handler imports that file, and generated code is not
 * typechecked with the app, so this call is what checks it.
 *
 * @example
 * ```ts
 * // server/mcp/plugins.ts
 * import { defineMcpPlugins, mcpTasks } from 'nitro-mcp-toolkit'
 *
 * export default defineMcpPlugins([mcpTasks({ max: 100 })])
 * ```
 */
export function defineMcpPlugins(
  plugins: readonly (McpExtension | McpExtensionPlugin)[],
): readonly (McpExtension | McpExtensionPlugin)[] {
  return plugins
}
