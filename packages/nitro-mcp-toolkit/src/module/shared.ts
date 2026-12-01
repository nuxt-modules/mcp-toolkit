import { statSync } from 'node:fs'
import { basename, resolve } from 'pathe'
import { discoverDefinitions, discoverPlugins, discoverServerConfig } from './discover.ts'
import { resolveModuleOptions } from './options.ts'
import { reportDefinitions } from './report.ts'
import { registerServer, slugify } from './servers.ts'
import { protectedResourceMetadataUrl } from '../runtime/oauth-url.ts'
import {
  renderAuthorizationServer,
  renderHandler,
  renderOAuth,
  renderOAuthMetadata,
  renderRegistry,
  renderRuntimeOAuthMetadata,
  renderVercelTracing,
} from './template.ts'
import { watchDefinitions } from './watch.ts'
import type { McpModuleOptions } from './options.ts'
import type { McpNitro, McpNitroHost } from './nitro.ts'

const AS_METADATA = '/.well-known/oauth-authorization-server'
const VERCEL_TRACING = '#mcp/vercel-tracing'

/** On Vercel, register `@vercel/otel` once for every endpoint that keeps its spans. */
function traceOnVercel(nitro: McpNitro): void {
  if (!nitro.options.preset.startsWith('vercel') || VERCEL_TRACING in nitro.options.virtual) return
  nitro.options.virtual[VERCEL_TRACING] = renderVercelTracing
  nitro.options.plugins.push(VERCEL_TRACING)
  nitro.logger.info(
    'MCP spans go to Vercel tracing. Add a sampling rule under Settings > Tracing to see them in MCP observability.',
  )
}

/** Select a root module when the convention is unambiguous. */
function oneRootFile(route: string, name: string, paths: string[]): string | undefined {
  if (paths.length > 1) {
    throw new Error(
      `[nitro-mcp-toolkit] ${route} has more than one ${name} file ` +
        `(${paths.map((path) => basename(path)).join(', ')}). Keep one.`,
    )
  }

  return paths[0]
}

export function createModule(options: McpModuleOptions, nitro2 = false) {
  const resolved = resolveModuleOptions(options)
  const { route, dir, auth, oauth, include, engine, evlog, feedback } = resolved
  // Each endpoint reports under its own route, such as `admin/mcp`.
  const server =
    resolved.server.tracing === false
      ? resolved.server
      : { ...resolved.server, tracing: { route: route.slice(1), ...resolved.server.tracing } }
  const slug = slugify(route)

  const handlerId = `#mcp/${slug}/handler`

  return {
    name: `mcp:${slug}`,
    handlerId,
    setup(nitro: McpNitro, host: McpNitroHost) {
      const registryId = `#mcp/${slug}/registry`
      const oauthId = `#mcp/${slug}/oauth`
      const metadataId = `#mcp/${slug}/oauth-metadata`
      const asId = `#mcp/${slug}/oauth-authorization-server`

      if (handlerId in nitro.options.virtual) {
        throw new Error(
          `[nitro-mcp-toolkit] Two MCP servers are mounted on ${route}. ` +
            'Give each `mcp()` its own `route`.',
        )
      }

      const authPath = auth ? resolve(nitro.options.rootDir, auth) : undefined
      if (authPath && !statSync(authPath, { throwIfNoEntry: false })?.isFile()) {
        throw new Error(`[nitro-mcp-toolkit] ${route} auth module not found: ${authPath}`)
      }

      const definitionsDir = (typeof dir === 'string' ? [dir] : dir).map((root) =>
        resolve(nitro.options.rootDir, root),
      )

      nitro.options.virtual[registryId] = async () =>
        renderRegistry(await discoverDefinitions(definitionsDir, include))
      // Async like the registry: a plugins file written after setup is picked
      // up by the rebuild the watcher triggers, rather than needing a restart.
      nitro.options.virtual[handlerId] = async () => {
        const pluginsPath = oneRootFile(route, 'plugins', await discoverPlugins(definitionsDir))
        const configPath = oneRootFile(route, 'index', await discoverServerConfig(definitionsDir))
        // Read at render time, after every module has run: evlog's sets `runtimeConfig.evlog`.
        const observeEvlog =
          evlog === false
            ? undefined
            : (evlog ?? (nitro.options.runtimeConfig.evlog ? {} : undefined))

        return renderHandler(registryId, server, {
          ...(authPath ? { authPath } : {}),
          ...(configPath
            ? {
                configPath,
                oauthMetadataPath: protectedResourceMetadataUrl(`http://localhost${route}`)
                  .pathname,
              }
            : {}),
          ...(include?.plugins?.length ? { extraPlugins: include.plugins } : {}),
          ...(nitro2 ? { nitro2: true } : {}),
          ...(oauth ? { oauthId } : {}),
          ...(pluginsPath ? { pluginsPath } : {}),
          ...(engine ? { engine } : {}),
          ...(observeEvlog ? { evlog: observeEvlog } : {}),
          ...(feedback ? { feedback } : {}),
        })
      }
      registerServer(nitro, { route, slug, handlerId }, host.onTypes)

      // Static presets and `nuxt generate` set this. The virtuals stay so imports still resolve.
      if (nitro.options.static) {
        nitro.logger.warn(
          `[nitro-mcp-toolkit] ${route} is not served: a static build has no server. Use a server preset to serve MCP.`,
        )
        return
      }

      nitro.options.handlers.push({
        route,
        handler: handlerId,
        // Matches Nitro's own file-based routes: the handler is only loaded
        // once a request actually asks for it.
        lazy: true,
        middleware: false,
      })

      if (oauth) {
        const metadataPath = protectedResourceMetadataUrl(oauth.resource).pathname

        nitro.options.virtual[oauthId] = () => renderOAuth(oauth)
        nitro.options.virtual[metadataId] = () => renderOAuthMetadata(oauthId)
        nitro.options.handlers.push({
          route: metadataPath,
          handler: metadataId,
          lazy: true,
          middleware: false,
        })

        if (
          oauth.authorizationServer &&
          !nitro.options.handlers.some((handler) => handler.route === AS_METADATA)
        ) {
          nitro.options.virtual[asId] = () => renderAuthorizationServer(oauthId)
          nitro.options.handlers.push({
            route: AS_METADATA,
            handler: asId,
            lazy: true,
            middleware: false,
          })
        }
      }

      if (!oauth) {
        const metadataPath = protectedResourceMetadataUrl(`http://localhost${route}`).pathname
        nitro.options.virtual[metadataId] = () => renderRuntimeOAuthMetadata(handlerId)
        nitro.options.handlers.push({
          route: metadataPath,
          handler: metadataId,
          lazy: true,
          middleware: false,
        })
      }

      if (server.tracing !== false) traceOnVercel(nitro)
      reportDefinitions(nitro, route, definitionsDir, include)

      if (nitro.options.dev) {
        for (const root of definitionsDir) watchDefinitions(nitro, root, host.reload)
      }
    },
  }
}
