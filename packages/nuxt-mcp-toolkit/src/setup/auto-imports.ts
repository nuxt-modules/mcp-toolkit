import { readFileSync } from 'node:fs'
import { addComponent, addServerImports } from '@nuxt/kit'
import type { Resolver } from '@nuxt/kit'
import * as core from 'nitro-mcp-toolkit'

/** Names a declaration file exports, following `export *` into the files it names. */
function declaredExports(url: URL): string[] {
  const source = readFileSync(url, 'utf8')
  const starred = [...source.matchAll(/export \* from ["']([^"']+)["']/g)]
    .flatMap(([, specifier]) => declaredExports(new URL(specifier!, url)))
  const named = [...source.matchAll(/export (?:type )?\{([^}]*)\}/g)]
    .flatMap(([, list]) => list!.split(','))
    .map(entry => entry.trim().split(/\s+/).at(-1)!)
    .filter(Boolean)
  return [...starred, ...named]
}

/**
 * The toolkit's own `Mcp*` types, read from its declarations because types
 * leave nothing at runtime. Spec types such as `Icon` stay explicit imports.
 */
export function coreTypeNames(declarations: URL): string[] {
  const values = new Set(Object.keys(core))
  const types = [...new Set(declaredExports(declarations))].filter(name => name.startsWith('Mcp') && !values.has(name))
  if (!types.includes('McpEvent')) {
    throw new Error(`@nuxtjs/mcp-toolkit could not read the toolkit's types from ${declarations.pathname}.`)
  }
  return types
}

/** Register module auto-imports — every core export but spec types, and the `<InstallButton>` component. */
export function setupAutoImports(resolver: Resolver): void {
  const definitionsPath = resolver.resolve('runtime/server')
  const manifest = new URL(import.meta.resolve('nitro-mcp-toolkit/package.json'))
  const { exports } = JSON.parse(readFileSync(manifest, 'utf8')) as { exports: { '.': { types: string } } }

  addComponent({
    name: 'InstallButton',
    filePath: resolver.resolve('runtime/components/InstallButton.vue'),
  })

  addServerImports(Object.keys(core).map(name => ({ name, from: definitionsPath })))
  addServerImports(coreTypeNames(new URL(exports['.'].types, manifest)).map(name => ({ name, from: definitionsPath, type: true })))
}
