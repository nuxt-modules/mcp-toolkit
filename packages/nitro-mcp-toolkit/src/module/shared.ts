import { configError } from '../runtime/errors.ts'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, join, resolve } from 'pathe'
import {
  discoverDefinitions,
  discoverExtensions,
  discoverServerConfig,
  skillFolders,
} from './discover.ts'
import { resolveModuleOptions } from './options.ts'
import { reportDefinitions } from './report.ts'
import { serverNameFromPackage } from './naming.ts'
import {
  discoverableRoutes,
  exportName,
  registerServer,
  servedHandlers,
  servedRoutes,
} from './servers.ts'
import { slugify } from '../runtime/route.ts'
import {
  authorizationServerMetadataUrl,
  protectedResourceMetadataUrl,
} from '../runtime/oauth-url.ts'
import {
  renderAiCatalog,
  renderAuthorizationServer,
  renderEventsRetryTask,
  renderHandler,
  renderRegistry,
  renderOAuthServer,
  renderRuntimeOAuthMetadata,
  renderServerCard,
  renderVercelTracing,
} from './template.ts'
import { loadSkills } from './skills.ts'
import { watchDefinitions } from './watch.ts'
import type { McpModuleOptions } from './options.ts'
import type { McpNitro, McpNitroHost } from './nitro.ts'

const AS_METADATA = '/.well-known/oauth-authorization-server'
const AS_METADATA_ID = '#mcp/oauth-authorization-server'
const VERCEL_TRACING = '#mcp/vercel-tracing'
const AI_CATALOG = '/.well-known/ai-catalog.json'
const AI_CATALOG_ID = '#mcp/ai-catalog'

const tracedOnVercel = new WeakSet<McpNitro>()

/** On Vercel, register `@vercel/otel` once for every endpoint that keeps its spans. */
function traceOnVercel(nitro: McpNitro): void {
  if (!nitro.options.preset.startsWith('vercel') || tracedOnVercel.has(nitro)) return
  tracedOnVercel.add(nitro)
  if (!vercelOTelInstalled()) {
    nitro.logger.warn(
      'Run `pnpm add @vercel/otel` (or `npm i @vercel/otel`) to send MCP spans to Vercel tracing and MCP observability.',
    )
    return
  }
  nitro.options.virtual[VERCEL_TRACING] = renderVercelTracing
  nitro.options.plugins.push(VERCEL_TRACING)
  nitro.logger.info(
    'MCP spans go to Vercel tracing. Add a sampling rule under Settings > Tracing to see them in MCP observability.',
  )
}

/** Retry the endpoint's failed webhook deliveries from a Nitro scheduled task. */
function retryEventsOnSchedule(
  nitro: McpNitro,
  taskId: string,
  handlerId: string,
  route: string,
  cron: string,
  nitro2: boolean | undefined,
) {
  const name = `mcp:events-retry:${route}`
  nitro.options.experimental.tasks = true
  nitro.options.virtual[taskId] = () => renderEventsRetryTask(handlerId, name, Boolean(nitro2))
  nitro.options.tasks[name] = {
    handler: taskId,
    description: `Retry failed MCP event webhook deliveries of ${route}`,
  }
  const scheduled = nitro.options.scheduledTasks[cron]
  nitro.options.scheduledTasks[cron] = [
    ...(scheduled === undefined ? [] : typeof scheduled === 'string' ? [scheduled] : scheduled),
    name,
  ]
}

/**
 * Mount the endpoint's Server Card, and the app's AI Catalog once. The catalog
 * renders at build time, after every `mcp()` has registered, and is left alone
 * when the app mounts its own.
 */
function publishForDiscovery(nitro: McpNitro, route: string, slug: string, handlerId: string) {
  const cardId = `#mcp/${slug}/server-card`
  nitro.options.virtual[cardId] = () => renderServerCard(handlerId, route)
  nitro.options.handlers.push({
    route: `${route}/server-card`,
    handler: cardId,
    lazy: true,
    middleware: false,
  })

  if (nitro.options.handlers.some((handler) => handler.route === AI_CATALOG)) return
  nitro.options.virtual[AI_CATALOG_ID] = () => renderAiCatalog(discoverableRoutes(nitro))
  nitro.options.handlers.push({
    route: AI_CATALOG,
    handler: AI_CATALOG_ID,
    lazy: true,
    middleware: false,
  })
}

/**
 * Whether the app serves this path from its own route file. Nitro releases
 * disagree on which of two handlers on one route wins, so the module steps
 * aside instead of relying on the order.
 */
function hasRouteFile(nitro: McpNitro, route: string): boolean {
  const name = basename(route)
  return nitro.options.scanDirs.some((scanDir) => {
    const dir = resolve(scanDir, nitro.options.routesDir || 'routes', route.slice(1, -name.length))
    if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return false
    // A directory serves the route only through its index; `route/<path>` files are other routes.
    return readdirSync(dir, { withFileTypes: true }).some((entry) =>
      entry.isDirectory()
        ? entry.name === name &&
          readdirSync(join(dir, name)).some((file) => file.startsWith('index.'))
        : entry.name.startsWith(`${name}.`),
    )
  })
}

/** One RFC 8414 route for the app, answered by whichever endpoint has an issuer to proxy. */
function mountAuthorizationServer(nitro: McpNitro): void {
  if (AS_METADATA_ID in nitro.options.virtual) return
  if (nitro.options.handlers.some((handler) => handler.route === AS_METADATA)) return
  if (hasRouteFile(nitro, AS_METADATA)) return
  nitro.options.virtual[AS_METADATA_ID] = () => renderAuthorizationServer(servedHandlers(nitro))
  nitro.options.handlers.push({
    route: AS_METADATA,
    handler: AS_METADATA_ID,
    lazy: true,
    middleware: false,
  })
}

/** Select a root module when the convention is unambiguous. */
function oneRootFile(route: string, name: string, paths: string[]): string | undefined {
  if (paths.length > 1) {
    throw configError(
      'mcp.DUPLICATE_SERVER_FILE',
      `${route} has more than one ${name} file ` +
        `(${paths.map((path) => basename(path)).join(', ')}). Keep one.`,
    )
  }

  return paths[0]
}

// Resolved from the toolkit, as the bundler resolves `nitro-mcp-toolkit/vercel`'s import.
function vercelOTelInstalled(): boolean {
  try {
    createRequire(import.meta.url).resolve('@vercel/otel')
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'MODULE_NOT_FOUND') return false
    throw error
  }
}

// Resolved from the toolkit, as the bundler resolves the observer's `evlog/toolkit` import.
function installedEvlogVersion(): string | undefined {
  try {
    const path = createRequire(import.meta.url).resolve('evlog/package.json')
    return JSON.parse(readFileSync(path, 'utf8')).version
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'MODULE_NOT_FOUND') return undefined
    throw error
  }
}

/** The evlog observer imports `evlog/toolkit` helpers that evlog added in 2.38.0. */
export function assertEvlogSupported(route: string, version: string | undefined): void {
  const [major = Number.NaN, minor = Number.NaN] = version?.split('.').map(Number) ?? []
  if (major > 2 || (major === 2 && minor >= 38)) return
  throw configError(
    'mcp.UNSUPPORTED_EVLOG',
    `${route} puts MCP fields on evlog's wide event, which needs evlog 2.38.0 or later, ` +
      (version ? `but evlog ${version} is installed.` : 'but evlog is not installed.'),
  )
}

function readPackage(rootDir: string): { name?: unknown; version?: unknown } {
  const path = join(rootDir, 'package.json')
  return statSync(path, { throwIfNoEntry: false })?.isFile()
    ? JSON.parse(readFileSync(path, 'utf8'))
    : {}
}

export function createModule(options: McpModuleOptions, nitro2 = false) {
  const resolved = resolveModuleOptions(options)
  const { route, dir, skills, auth, oauth, include, engine, evlog, feedback, discovery } = resolved
  const slug = slugify(route)
  // `retryCron` schedules the module's task; the handler never sees it.
  const webhook = resolved.server.eventsOptions?.webhook
  const { retryCron = webhook ? '* * * * *' : false, ...handlerWebhook } =
    typeof webhook === 'object' ? webhook : {}
  // Each endpoint keeps its own keys, so endpoints can share one storage mount.
  const served = webhook
    ? {
        ...resolved.server,
        eventsOptions: {
          ...resolved.server.eventsOptions,
          webhook: { prefix: slug, ...handlerWebhook },
        },
      }
    : resolved.server
  // Each endpoint reports under its own route, such as `admin/mcp`.
  const server =
    served.tracing === false
      ? served
      : { ...served, tracing: { route: route.slice(1), ...served.tracing } }

  const handlerId = `#mcp/${slug}/handler`
  const observedEvlog = (nitro: McpNitro) =>
    evlog === false ? undefined : (evlog ?? (nitro.options.runtimeConfig.evlog ? {} : undefined))

  return {
    name: `mcp:${slug}`,
    handlerId,
    exportName: exportName(slug),
    setup(nitro: McpNitro, host: McpNitroHost) {
      // Checked again at render: evlog's module may only run after this one.
      if (observedEvlog(nitro)) assertEvlogSupported(route, installedEvlogVersion())

      const registryId = `#mcp/${slug}/registry`
      const metadataId = `#mcp/${slug}/oauth-metadata`

      if (handlerId in nitro.options.virtual) {
        throw configError(
          'mcp.ROUTE_CONFLICT',
          `Two MCP servers are mounted on ${route}. ` + 'Give each `mcp()` its own `route`.',
        )
      }

      const authPath = auth ? resolve(nitro.options.rootDir, auth) : undefined
      if (authPath && !statSync(authPath, { throwIfNoEntry: false })?.isFile()) {
        throw configError('mcp.INVALID_AUTH_MODULE', `${route} auth module not found: ${authPath}`)
      }

      const definitionsDir = (typeof dir === 'string' ? [dir] : dir).map((root) =>
        resolve(nitro.options.rootDir, root),
      )

      const extraSkills = skills.map((folder) => resolve(nitro.options.rootDir, folder))
      const skillsFolders = skillFolders(definitionsDir, extraSkills)

      nitro.options.virtual[registryId] = async () =>
        renderRegistry(
          await discoverDefinitions(definitionsDir, include),
          await loadSkills(skillsFolders),
        )
      // Async like the registry: an extensions file written after setup is picked
      // up by the rebuild the watcher triggers, rather than needing a restart.
      nitro.options.virtual[handlerId] = async () => {
        const pluginsPath = oneRootFile(
          route,
          'extensions',
          await discoverExtensions(definitionsDir),
        )
        const configPath = oneRootFile(route, 'index', await discoverServerConfig(definitionsDir))
        // Read at render time, after every module has run: evlog's sets `runtimeConfig.evlog`.
        const observeEvlog = observedEvlog(nitro)
        if (observeEvlog) assertEvlogSupported(route, installedEvlogVersion())

        // Read at render time too, once every `mcp()` has registered its route.
        const pkg = readPackage(nitro.options.rootDir)
        const name =
          server.name ??
          serverNameFromPackage(
            typeof pkg.name === 'string' ? pkg.name : undefined,
            route,
            servedRoutes(nitro),
          )
        const version =
          server.version ?? (typeof pkg.version === 'string' ? pkg.version : undefined)

        return renderHandler(
          registryId,
          { ...server, ...(name ? { name } : {}), ...(version ? { version } : {}) },
          {
            ...(authPath ? { authPath } : {}),
            ...(configPath
              ? {
                  configPath,
                  route,
                  slug,
                  oauthMetadataPath: protectedResourceMetadataUrl(`http://localhost${route}`)
                    .pathname,
                }
              : {}),
            ...(include?.plugins?.length ? { extraPlugins: include.plugins } : {}),
            ...(nitro2 ? { nitro2: true } : {}),
            ...(oauth ? { oauth } : {}),
            ...(pluginsPath ? { pluginsPath } : {}),
            ...(engine ? { engine } : {}),
            ...(observeEvlog ? { evlog: observeEvlog } : {}),
            ...(feedback ? { feedback } : {}),
          },
        )
      }
      registerServer(nitro, { route, slug, handlerId, discovery }, host.onTypes)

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

      // Served by the handler's own resource server, whichever file configured it.
      const resourceUrl = new URL(oauth?.resource ?? route, 'http://localhost')
      nitro.options.virtual[metadataId] = () => renderRuntimeOAuthMetadata(handlerId)
      nitro.options.handlers.push({
        route: protectedResourceMetadataUrl(resourceUrl.href).pathname,
        handler: metadataId,
        lazy: true,
        middleware: false,
      })

      // Answered only when the endpoint issues its own tokens, as with `accounts()`.
      const issuerId = `#mcp/${slug}/oauth-server`
      const issuerMetadataId = `#mcp/${slug}/oauth-server-metadata`
      nitro.options.virtual[issuerId] = () => renderOAuthServer(handlerId, 'routes')
      nitro.options.virtual[issuerMetadataId] = () => renderOAuthServer(handlerId, 'metadata')
      nitro.options.handlers.push(
        {
          route: `${resourceUrl.pathname.replace(/\/+$/, '')}/oauth/**`,
          handler: issuerId,
          lazy: true,
          middleware: false,
        },
        {
          route: authorizationServerMetadataUrl(resourceUrl.href).pathname,
          handler: issuerMetadataId,
          lazy: true,
          middleware: false,
        },
      )

      mountAuthorizationServer(nitro)
      if (retryCron)
        retryEventsOnSchedule(
          nitro,
          `#mcp/${slug}/events-retry`,
          handlerId,
          route,
          retryCron,
          nitro2,
        )
      if (discovery) publishForDiscovery(nitro, route, slug, handlerId)
      if (server.tracing !== false) traceOnVercel(nitro)
      reportDefinitions(nitro, route, definitionsDir, include, discovery, skillsFolders)

      if (nitro.options.dev) {
        for (const root of definitionsDir) watchDefinitions(nitro, root, host.reload)
        for (const folder of extraSkills) watchDefinitions(nitro, folder, host.reload, 'skills')
      }
    },
  }
}
