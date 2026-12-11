import { existsSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { addServerHandler, addServerPlugin, addServerTemplate, addTypeTemplate, createResolver, defineNuxtModule, getLayerDirectories, getNitroVersion, getNuxtModuleVersion, hasNuxtModule, hasNuxtModuleCompatibility, resolveAlias, resolveServerVariant } from '@nuxt/kit'
import mcp from 'nitro-mcp-toolkit/module/nitro2'
import mcp3 from 'nitro-mcp-toolkit/module'
import { resolve as resolvePath } from 'pathe'
import { setupAutoImports } from './setup/auto-imports'
import type { Nuxt } from '@nuxt/schema'
import type { McpModuleOptions } from 'nitro-mcp-toolkit/module/nitro2'
import { name, version } from '../package.json'

interface AgentDiscoveryLink {
  href: string
  rel: string
  type?: string
  title?: string
  anchor?: string
  header?: boolean
}

function isAgentDiscoveryRegistry(value: unknown): value is { links: AgentDiscoveryLink[] } {
  return typeof value === 'object' && value !== null && 'links' in value && Array.isArray(value.links)
}

function isStaticBuild(nuxt: Nuxt): boolean {
  return Boolean(
    nuxt.options.nitro?.static
    || nuxt.options.nitro?.preset === 'static'
    || ('_generate' in nuxt.options && nuxt.options._generate),
  )
}

const LIST_MCP_DEFINITIONS = /\b(?:import|export)\s*\{[^}]*\blistMcpDefinitions\b[^}]*\}\s*from\s*['"]@nuxtjs\/mcp-toolkit\/server['"]/

async function importsListMcpDefinitions(alias: string | undefined): Promise<boolean | undefined> {
  if (!alias) return undefined
  const file = [alias, `${alias}.mjs`, `${alias}.js`, `${alias}.ts`, `${alias}.mts`]
    .find(path => existsSync(path) && statSync(path).isFile())
  if (!file) return undefined
  return LIST_MCP_DEFINITIONS.test(await readFile(file, 'utf8'))
}

export type McpHeaderValue = string | string[] | null | undefined
export interface McpInspectorConfig { headers?: Record<string, McpHeaderValue> }

/** OAuth is configured in each server's `index.ts`, where adapters and runtime callbacks work. */
export interface McpServerModuleOptions extends Omit<McpModuleOptions, 'oauth'> {
  /**
   * List this server in the `MCP Server` section of `/llms.txt`.
   *
   * @default the top-level `llms`, or `false` when `discovery` is `false`
   */
  llms?: boolean
  /**
   * Serve `<route>/deeplink` and `<route>/badge.svg`, so a link or README
   * badge can add this server to Cursor or VS Code.
   *
   * @default the top-level `install`, or `false` when `discovery` is `false`
   */
  install?: boolean
}

export interface ModuleOptions extends McpServerModuleOptions {
  enabled?: boolean
  autoImports?: boolean
  /** Named endpoints. Directories are relative to each Nuxt layer's server directory. */
  servers?: Record<string, McpServerModuleOptions>
  inspector?: McpInspectorConfig
}

export default defineNuxtModule<ModuleOptions>({
  meta: { name, version, configKey: 'mcp', compatibility: { nuxt: '>=4.6.0' } },
  defaults: { enabled: true, autoImports: true, route: '/mcp', llms: true },
  setup(options, nuxt) {
    if (!options.enabled) return
    const nitroVersion = getNitroVersion(nuxt)
    if ((nitroVersion !== 2 && nitroVersion !== 3) || !resolveServerVariant({ nitro2: true, nitro3: true })) {
      throw new Error('@nuxtjs/mcp-toolkit requires a Nitro 2 or Nitro 3 server builder.')
    }

    const resolver = createResolver(import.meta.url)
    const deeplink = resolver.resolve('runtime/server/mcp/deeplink')
    const badge = resolver.resolve('runtime/server/mcp/badge-image')
    const llmsPlugin = resolver.resolve('runtime/server/plugins/llms')
    const advertised = [deeplink, badge, llmsPlugin]
    const { enabled: _enabled, autoImports, servers, inspector: _inspector, ...defaults } = options
    const layers = getLayerDirectories()
    const baseRoute = defaults.route ?? '/mcp'
    // Without `servers`, top-level `install` is set on the single default server itself, not inherited.
    const configured = new Map(Object.entries(servers ?? { default: { install: defaults.install } }))
    const instances: (ReturnType<typeof mcp> | ReturnType<typeof mcp3>)[] = []
    const createModule = nitroVersion === 2 ? mcp : mcp3
    if (autoImports) setupAutoImports(resolver)

    const mounted: { key: string, route: string, handlerId: string, llms: boolean }[] = []
    addServerTemplate({
      filename: '#nuxt-mcp-toolkit/config.mjs',
      getContents: () => {
        // Lazy, so reading metadata never loads an endpoint before a request needs it.
        const entries = mounted.map(({ key, route, handlerId, llms }) =>
          `  { key: ${JSON.stringify(key)}, route: ${JSON.stringify(route)}, llms: ${llms}, load: () => import(${JSON.stringify(handlerId)}).then(m => m.default.server) },`)
        return `export default [\n${entries.join('\n')}\n]\n`
      },
    })

    const resolved = [...configured].map(([key, server]) => {
      const { dir = key === 'default' ? 'mcp' : `mcp-${key}`, llms: _llms, install: _install, ...config } = { ...defaults, ...server }
      // An explicit `discovery: false` keeps the route out of every advertisement, not only the AI Catalog.
      const advertise = config.discovery !== false
      const llms = server.llms ?? (advertise && defaults.llms !== false)
      const install = server.install ?? (advertise && defaults.install === true)
      // Nitro normalizes the same way, so links name the route it actually mounts.
      const trimmed = (server.route ?? (key === 'default' ? baseRoute : `${baseRoute}/${key}`)).trim().replace(/\/+$/, '')
      const route = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
      return { key, dir, config, llms, install, route }
    })

    const discoverable = resolved.filter(entry => entry.config.discovery === true)
    if (discoverable.length > 0) {
      // Registered in `setup()`, since `@nuxtjs/robots` can fire `agent-discovery:extend` before `modules:done`.
      const registerHook = nuxt.hook as (name: string, callback: (registry: unknown) => void) => void
      registerHook('agent-discovery:extend', (registry) => {
        if (isStaticBuild(nuxt) || !isAgentDiscoveryRegistry(registry)) return
        registry.links.push({
          href: '/.well-known/ai-catalog.json',
          rel: 'index',
          type: 'application/ai-catalog+json',
          title: 'AI catalog: MCP servers published by this site',
        })
        for (const { route, config } of discoverable) {
          registry.links.push(
            {
              href: `${route}/server-card`,
              rel: 'service-desc',
              type: 'application/mcp-server-card+json',
              title: `MCP server card: MCP endpoint at ${route}`,
              anchor: route,
            },
            {
              href: route,
              rel: 'service',
              title: 'MCP endpoint (streamable HTTP)',
              header: false,
            },
          )
          if (config.websiteUrl) {
            registry.links.push({
              href: config.websiteUrl,
              rel: 'service-doc',
              type: 'text/html',
              anchor: route,
              header: false,
            })
          }
        }
      })
    }

    nuxt.hook('modules:done', () => {
      for (const { key, dir, config, llms, install, route } of resolved) {
        if ('oauth' in config) {
          throw new Error(`[@nuxtjs/mcp-toolkit] \`oauth\` is no longer a module option (server \`${key}\`). Move it to that server's \`index.ts\`: \`export default defineMcpServer({ oauth })\`. See https://mcp-toolkit.nuxt.dev/1.x/authentication/oauth`)
        }
        const dirs = typeof dir === 'string' ? [dir] : dir
        const instance = createModule({
          ...config,
          ...(typeof config.auth === 'string' ? { auth: resolvePath(nuxt.options.rootDir, resolveAlias(config.auth, nuxt.options.alias)) } : {}),
          ...(config.skills ? { skills: (typeof config.skills === 'string' ? [config.skills] : config.skills).map(folder => resolvePath(nuxt.options.rootDir, resolveAlias(folder, nuxt.options.alias))) } : {}),
          route,
          dir: [...new Set(dirs.flatMap(root => layers.map(layer => resolvePath(layer.server, root))))],
        })
        instances.push(instance)
        mounted.push({ key, route, handlerId: instance.handlerId, llms })
        // Registered only when asked for, so an app without them bundles neither.
        if (install) {
          addServerHandler({ route: `${route}/deeplink`, handler: deeplink })
          addServerHandler({ route: `${route}/badge.svg`, handler: badge })
        }
      }
      if (mounted.some(server => server.llms) && hasNuxtModule('nuxt-llms')) addServerPlugin(llmsPlugin)
    })

    // `runtimeConfig.agentDiscoveryMcp` is set when nuxt-agent-discovery's `mcpServerCard` is on.
    // Releases before 1.x support re-export `listMcpDefinitions` through `#agent-discovery/mcp`,
    // which 1.x removed, and the bundle fails.
    nuxt.hook('nitro:init', async (nitro) => {
      if (!nuxt.options.runtimeConfig.agentDiscoveryMcp || nitro.options.static) return
      const alias = nitro.options.alias?.['#agent-discovery/mcp'] ?? nuxt.options.alias?.['#agent-discovery/mcp']
      const incompatible = await importsListMcpDefinitions(alias)
        ?? await hasNuxtModuleCompatibility('nuxt-agent-discovery', '<0.10.0-0')
      if (!incompatible) return
      const agentDiscoveryVersion = await getNuxtModuleVersion('nuxt-agent-discovery')
      const label = agentDiscoveryVersion ? `nuxt-agent-discovery ${agentDiscoveryVersion}` : 'nuxt-agent-discovery'
      throw new Error(`[@nuxtjs/mcp-toolkit] ${label} builds its MCP Server Card from \`listMcpDefinitions\`, which @nuxtjs/mcp-toolkit 1.x removed. Set \`agentDiscovery: { discovery: { mcpServerCard: false } }\`, and set \`mcp: { discovery: true }\` to publish the toolkit's own Server Card at \`<route>/server-card\`, or upgrade nuxt-agent-discovery to a release that supports @nuxtjs/mcp-toolkit 1.x. See https://mcp-toolkit.nuxt.dev/1.x/servers/catalogs#let-agents-discover-your-servers`)
    })

    // Typed on this package's own specifiers, which the app resolves under strict pnpm. Both
    // programs need them: typed `$fetch` routes pull server route files into the app's.
    addTypeTemplate({
      filename: 'types/mcp-toolkit-servers.d.ts',
      getContents: () => `declare module '@nuxtjs/mcp-toolkit/servers' {
  import type { McpHandler } from '@nuxtjs/mcp-toolkit/server'
${instances.map(instance => `  export const ${instance.exportName}: McpHandler`).join('\n')}
}
`,
    }, { nitro: true, nuxt: true })

    // Nuxt types this config for Nitro 2; with Nitro 3 the same array holds Nitro 3 modules.
    nuxt.hook('nitro:config', (config: { modules?: unknown[] }) => {
      config.modules ??= []
      config.modules.push(...instances)
    })
    const hooks = resolver.resolve(`runtime/server/types/hooks-nitro${nitroVersion}.d.ts`)
    const virtual = resolver.resolve('runtime/types/virtual-modules.d.ts')
    nuxt.hook('prepare:types', ({ references }) => {
      references.push({ path: hooks }, { path: virtual })
    })
    nuxt.hook('nitro:prepare:types', ({ references }) => {
      references.push({ path: hooks }, { path: virtual })
    })

    // Static presets and `nuxt generate` resolve this in Nitro. The Nitro module then
    // skips the endpoints, so nothing may advertise them.
    nuxt.hook('nitro:init', (nitro) => {
      if (!nitro.options.static) return
      // Prerendering creates another Nitro from `_config`, so filter both.
      const { options } = nitro
      const kept = (path: string | undefined) => path === undefined || !advertised.includes(path)
      options.handlers = options.handlers.filter(entry => kept(entry.handler))
      options.plugins = options.plugins.filter(kept)
      options._config.handlers = options._config.handlers?.filter(entry => kept(entry?.handler))
      options._config.plugins = options._config.plugins?.filter(kept)
    })
    if (nuxt.options.dev) {
      void import('./runtime/server/mcp/devtools').then(({ addDevToolsCustomTabs }) => addDevToolsCustomTabs(nuxt, options))
    }
  },
})
