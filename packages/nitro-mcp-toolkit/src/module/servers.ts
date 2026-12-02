import { configError } from '../runtime/errors.ts'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'pathe'
import { renderServers, renderServerTypes } from './template.ts'
import type { McpNitro as Nitro, McpNitroHost } from './nitro.ts'

export const SERVERS_SPECIFIER = 'nitro-mcp-toolkit/servers'

export interface McpServerInstance {
  route: string
  slug: string
  exportName: string
  handlerId: string
  /** Listed in the app's AI Catalog, with a Server Card of its own. */
  discovery: boolean
}

const instances = new WeakMap<Nitro, McpServerInstance[]>()
const watching = new WeakSet<Nitro>()
const pendingPatch = new WeakMap<Nitro, ReturnType<typeof setTimeout>>()

/** Routes of the endpoints that publish a Server Card, in mounting order. */
export function discoverableRoutes(nitro: Nitro): string[] {
  return (instances.get(nitro) ?? []).filter((entry) => entry.discovery).map((entry) => entry.route)
}

/** Every route an `mcp()` instance has registered on this Nitro. */
export function servedRoutes(nitro: Nitro): string[] {
  return instances.get(nitro)?.map((instance) => instance.route) ?? []
}

/** Handler ids of every `mcp()` instance on this Nitro, in mounting order. */
export function servedHandlers(nitro: Nitro): string[] {
  return instances.get(nitro)?.map((instance) => instance.handlerId) ?? []
}

/** `admin-mcp` becomes `adminMcp`, the name a route imports from `/servers`. */
export function exportName(slug: string): string {
  const camel = slug.replace(/-([a-z0-9])/gi, (_, character: string) => character.toUpperCase())
  return /^[A-Za-z_$]/.test(camel) ? camel : `_${camel}`
}

function typesDir(nitro: Nitro): string {
  const { typescript } = nitro.options
  return 'generatedTypesDir' in typescript && typeof typescript.generatedTypesDir === 'string'
    ? join(nitro.options.rootDir, typescript.generatedTypesDir)
    : join(nitro.options.buildDir, 'types')
}

async function writeServerTypes(nitro: Nitro): Promise<void> {
  const list = instances.get(nitro)
  if (!list?.length) return

  const dir = typesDir(nitro)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'mcp-servers.d.ts'), renderServerTypes(list))
}

async function patchNitroDts(nitro: Nitro): Promise<boolean> {
  const dts = join(typesDir(nitro), 'nitro.d.ts')
  const reference = '/// <reference path="./mcp-servers.d.ts" />'

  try {
    const current = await readFile(dts, 'utf8')
    if (!current.includes(reference)) {
      await writeFile(dts, `${reference}\n${current}`)
    }
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT'
  }
}

function schedulePatch(nitro: Nitro, attempt = 0): void {
  const previous = pendingPatch.get(nitro)
  if (previous !== undefined) clearTimeout(previous)

  pendingPatch.set(
    nitro,
    setTimeout(
      () => {
        pendingPatch.delete(nitro)
        void patchNitroDts(nitro).then((done) => {
          if (!done && attempt < 5) schedulePatch(nitro, attempt + 1)
        })
      },
      attempt === 0 ? 0 : 20,
    ),
  )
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
  onTypes: McpNitroHost['onTypes'],
): McpServerInstance {
  const name = exportName(instance.slug)
  const list = instances.get(nitro) ?? []
  const collision = list.find((entry) => entry.exportName === name)

  if (collision) {
    throw configError(
      'mcp.ROUTE_CONFLICT',
      `${instance.route} and ${collision.route} both export as \`${name}\`. ` +
        'Give one of them a different `route`.',
    )
  }

  const registered = { ...instance, exportName: name }
  list.push(registered)
  instances.set(nitro, list)

  nitro.options.virtual[SERVERS_SPECIFIER] = () => renderServers(list)

  if (!watching.has(nitro)) {
    watching.add(nitro)
    nitro.hooks.hook('close', () => {
      const timer = pendingPatch.get(nitro)
      if (timer !== undefined) clearTimeout(timer)
    })
    onTypes?.(async () => {
      await writeServerTypes(nitro)
      schedulePatch(nitro)
    })
  }

  return registered
}
