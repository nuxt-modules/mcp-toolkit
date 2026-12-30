import { renderServers } from './template.ts'
import type { Nitro } from 'nitro/types'

export const SERVERS_SPECIFIER = 'nitro-mcp-toolkit/servers'

export interface McpServerInstance {
  route: string
  slug: string
  exportName: string
  handlerId: string
}

const instances = new WeakMap<Nitro, McpServerInstance[]>()

/** `/admin/mcp` becomes `admin-mcp`, so two instances get distinct module ids. */
export function slugify(route: string): string {
  return (
    route
      .replace(/^\//, '')
      .replace(/[^a-z0-9]+/gi, '-')
      .toLowerCase() || 'root'
  )
}

/** `admin-mcp` becomes `adminMcp`, the name a route imports from `/servers`. */
export function exportName(slug: string): string {
  const camel = slug.replace(/-([a-z0-9])/gi, (_, character: string) => character.toUpperCase())
  return /^[A-Za-z_$]/.test(camel) ? camel : `_${camel}`
}

/**
 * Record this instance on the barrel `nitro-mcp-toolkit/servers`. That id is a
 * virtual, not an alias of `#mcp/servers`: Rolldown's `resolve.alias` does not
 * call other plugins' `resolveId`, so an alias to a virtual never loads.
 * Two routes that camelCase to the same name throw, the same way two servers
 * on one route do.
 */
export function registerServer(
  nitro: Nitro,
  instance: Omit<McpServerInstance, 'exportName'>,
): McpServerInstance {
  const name = exportName(instance.slug)
  const list = instances.get(nitro) ?? []
  const collision = list.find((entry) => entry.exportName === name)

  if (collision) {
    throw new Error(
      `[nitro-mcp-toolkit] ${instance.route} and ${collision.route} both export as \`${name}\`. ` +
        'Give one of them a different `route`.',
    )
  }

  const registered = { ...instance, exportName: name }
  list.push(registered)
  instances.set(nitro, list)

  nitro.options.virtual[SERVERS_SPECIFIER] = () => renderServers(list)

  return registered
}
