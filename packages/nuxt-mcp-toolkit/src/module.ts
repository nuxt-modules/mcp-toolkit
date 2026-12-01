import { addServerHandler, addServerPlugin, addServerTemplate, createResolver, defineNuxtModule, getLayerDirectories, getNitroVersion, hasNuxtModule, logger, resolveAlias, resolveServerVariant } from '@nuxt/kit'
import mcp from 'nitro-mcp-toolkit/module/nitro2'
import mcp3 from 'nitro-mcp-toolkit/module'
import { resolve as resolvePath } from 'pathe'
import { setupAutoImports } from './setup/auto-imports'
import type { McpModuleOptions } from 'nitro-mcp-toolkit/module/nitro2'
import { name, version } from '../package.json'

export const { resolve } = createResolver(import.meta.url)
export type McpHeaderValue = string | string[] | null | undefined
export interface McpInspectorConfig { headers?: Record<string, McpHeaderValue> }

export interface ModuleOptions extends Omit<McpModuleOptions, 'include'> {
  enabled?: boolean
  autoImports?: boolean
  /** Named endpoints. Directories are relative to each Nuxt layer's server directory. */
  servers?: Record<string, Omit<McpModuleOptions, 'include'>>
  inspector?: McpInspectorConfig
  llms?: boolean
  /**
   * Serve `<route>/deeplink` and `<route>/badge.svg` for every server, so a
   * link or README badge can add it to Cursor or VS Code.
   *
   * @default false
   */
  install?: boolean
}

export default defineNuxtModule<ModuleOptions>({
  meta: { name, version, configKey: 'mcp', compatibility: { nuxt: '>=4.6.0' } },
  defaults: { enabled: true, autoImports: true, name: 'nuxt-mcp-server', route: '/mcp', llms: true },
  setup(options, nuxt) {
    if (!options.enabled) return
    if (nuxt.options.nitro.static || ('_generate' in nuxt.options && nuxt.options._generate === true)) {
      logger.warn('MCP endpoints require a server and cannot be generated as static files.')
      return
    }
    const nitroVersion = getNitroVersion(nuxt)
    if ((nitroVersion !== 2 && nitroVersion !== 3) || !resolveServerVariant({ nitro2: true, nitro3: true })) {
      throw new Error('@nuxtjs/mcp-toolkit requires a Nitro 2 or Nitro 3 server builder.')
    }

    const resolver = createResolver(import.meta.url)
    const { enabled: _enabled, autoImports, servers, inspector: _inspector, llms, install, ...defaults } = options
    const layers = getLayerDirectories()
    const baseRoute = defaults.route ?? '/mcp'
    const configured = new Map(Object.entries(servers ?? { default: {} }))
    const instances: (ReturnType<typeof mcp> | ReturnType<typeof mcp3>)[] = []
    const createModule = nitroVersion === 2 ? mcp : mcp3
    if (autoImports) setupAutoImports(resolver)

    const mounted: { key: string, route: string, handlerId: string }[] = []
    addServerTemplate({
      filename: '#nuxt-mcp-toolkit/config.mjs',
      getContents: () => {
        // Lazy, so reading metadata never loads an endpoint before a request needs it.
        const entries = mounted.map(({ key, route, handlerId }) =>
          `  { key: ${JSON.stringify(key)}, route: ${JSON.stringify(route)}, load: () => import(${JSON.stringify(handlerId)}).then(m => m.default.server) },`)
        return `export default [\n${entries.join('\n')}\n]\n`
      },
    })

    nuxt.hook('modules:done', () => {
      // evlog's own module writes the wide event; MCP fields join it unless `evlog: false`.
      const evlog = hasNuxtModule('evlog') ? true : undefined
      for (const [key, server] of configured) {
        const { dir = key === 'default' ? 'mcp' : `mcp-${key}`, ...config } = { ...defaults, ...server }
        const dirs = typeof dir === 'string' ? [dir] : dir
        // Nitro normalizes the same way, so links name the route it actually mounts.
        const trimmed = (server.route ?? (key === 'default' ? baseRoute : `${baseRoute}/${key}`)).trim().replace(/\/+$/, '')
        const route = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
        const instance = createModule({
          ...(evlog ? { evlog } : {}),
          ...config,
          ...(typeof config.auth === 'string' ? { auth: resolvePath(nuxt.options.rootDir, resolveAlias(config.auth, nuxt.options.alias)) } : {}),
          route,
          dir: [...new Set(dirs.flatMap(root => layers.map(layer => resolvePath(layer.server, root))))],
        })
        instances.push(instance)
        mounted.push({ key, route, handlerId: instance.handlerId })
        // Registered only when asked for, so an app without them bundles neither.
        if (install) {
          addServerHandler({ route: `${route}/deeplink`, handler: resolver.resolve('runtime/server/mcp/deeplink') })
          addServerHandler({ route: `${route}/badge.svg`, handler: resolver.resolve('runtime/server/mcp/badge-image') })
        }
      }
    })

    // Nuxt types this config for Nitro 2; with Nitro 3 the same array holds Nitro 3 modules.
    nuxt.hook('nitro:config', (config: { modules?: unknown[] }) => {
      config.modules ??= []
      config.modules.push(...instances)
    })
    const hooks = resolver.resolve('runtime/server/types/hooks.d.ts')
    const virtual = resolver.resolve('runtime/types/virtual-modules.d.ts')
    nuxt.hook('prepare:types', ({ references }) => {
      references.push({ path: hooks }, { path: virtual })
    })
    nuxt.hook('nitro:prepare:types', ({ references }) => {
      references.push({ path: hooks }, { path: virtual })
    })

    if (llms && hasNuxtModule('nuxt-llms')) addServerPlugin(resolver.resolve('runtime/server/plugins/llms'))
    if (nuxt.options.dev) {
      void import('./runtime/server/mcp/devtools').then(({ addDevToolsCustomTabs }) => addDevToolsCustomTabs(nuxt, options))
    }
  },
})
