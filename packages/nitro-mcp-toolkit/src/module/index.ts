import { fileURLToPath } from 'node:url'
import { createModule } from './shared.ts'
import type { McpModuleOptions } from './options.ts'
import type { McpEndpoint } from './nitro.ts'
import type { McpHooks } from '../runtime/hooks.ts'
import type { NitroModule } from 'nitro/types'

export type {
  McpModuleOAuthOptions,
  McpModuleOptions,
  McpServerOptions,
  ResolvedMcpModuleOptions,
} from './options.ts'

declare module 'nitro/types' {
  interface NitroRuntimeHooks extends McpHooks {}
}

export type McpNitroModule = NitroModule & McpEndpoint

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
    ...module,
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
