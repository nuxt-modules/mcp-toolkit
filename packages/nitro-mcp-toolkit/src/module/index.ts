import { fileURLToPath } from 'node:url'
import { createModule } from './shared.ts'
import type { McpModuleOptions } from './options.ts'
import type { McpHooks } from '../runtime/hooks.ts'
import type { NitroModule } from 'nitro/types'

export type {
  McpModuleOAuthOptions,
  McpModuleOptions,
  McpServerOptions,
  ResolvedMcpModuleOptions,
} from './options.ts'

declare module 'nitro/types' {
  interface NitroRuntimeHooks {
    /**
     * Fires once per tool call that settles into a result, on every endpoint the
     * module serves. An error a listener throws is logged and never reaches the client.
     *
     * @example
     * ```ts
     * // server/plugins/mcp-metrics.ts
     * export default definePlugin((nitroApp) => {
     *   nitroApp.hooks.hook('mcp:tool:called', ({ name, result, durationMs }) => {
     *     metric('mcp.tool.duration_ms', durationMs, { toolName: name, outcome: result.isError ? 'error' : 'success' })
     *   })
     * })
     * ```
     */
    'mcp:tool:called': McpHooks['mcp:tool:called']
    /** An MCP HTTP request reached an endpoint. Pair with `mcp:request:end`. */
    'mcp:request': McpHooks['mcp:request']
    /** The response was returned, or its event stream closed. */
    'mcp:request:end': McpHooks['mcp:request:end']
    /** A tool, resource, prompt or completion handler is about to run. */
    'mcp:operation': McpHooks['mcp:operation']
    /** That handler finished, with its outcome, duration and any thrown error. */
    'mcp:operation:end': McpHooks['mcp:operation:end']
    /** An authentication, authorization or scope decision. Never carries the credential. */
    'mcp:auth': McpHooks['mcp:auth']
    /** An agent sent feedback through the endpoint's feedback tool. */
    'mcp:feedback': McpHooks['mcp:feedback']
    /** A webhook delivery of an emitted MCP event succeeded or exhausted its retries. */
    'mcp:event:delivery': McpHooks['mcp:event:delivery']
  }
}

/**
 * A Nitro module serving one MCP endpoint. `handlerId` is the generated module
 * a route or a plugin imports to reach that endpoint's handler.
 */
export type McpNitroModule = NitroModule & {
  handlerId: string
  /** The name this endpoint's handler has on `nitro-mcp-toolkit/servers`. */
  exportName: string
}

/**
 * Serve an MCP endpoint from the files under `dir`: every definition in
 * `tools/`, `resources/` and `prompts/` is registered, with no further wiring.
 *
 * Install it more than once for more than one server — Nitro only dedupes
 * modules given as a path, so each call is its own instance.
 *
 * @example
 * ```ts
 * // nitro.config.ts
 * import mcp from 'nitro-mcp-toolkit/module'
 *
 * export default defineConfig({
 *   modules: [
 *     mcp({ name: 'my-app', version: '1.0.0' }),
 *     mcp({ route: '/admin/mcp', dir: 'server/mcp-admin' }),
 *   ],
 * })
 * ```
 */
export default function mcp(options: McpModuleOptions = {}): McpNitroModule {
  const module = createModule(options)

  return {
    name: module.name,
    handlerId: module.handlerId,
    exportName: module.exportName,
    setup(nitro) {
      // Generated modules import `nitro-mcp-toolkit` by name, which a host that only
      // depends on it through another package, such as Nuxt under pnpm, cannot resolve.
      nitro.hooks.hook('rollup:before', (_nitro, config) => {
        config.plugins = [
          {
            name: 'nitro-mcp-toolkit:self',
            async resolveId(
              this: {
                resolve: (
                  source: string,
                  importer?: string,
                  options?: object,
                ) => Promise<{ id: string } | null>
              },
              source: string,
              importer?: string,
              options?: object,
            ) {
              if (!/^nitro-mcp-toolkit(\/|$)/.test(source)) return
              const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
              return resolved ?? fileURLToPath(import.meta.resolve(source))
            },
          },
          config.plugins,
        ]
      })
      module.setup(nitro, {
        // The release candidates renamed the hook, and redirect only listeners
        // from the old name, so a call has to name both.
        async reload() {
          await nitro.hooks.callHook('build:reload')
          await nitro.hooks.callHook('rollup:reload')
        },
      })
    },
  }
}
