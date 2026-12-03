import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'pathe'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { coreTypeNames } from '../src/setup/auto-imports'

type Manifest = {
  exports: Record<string, string | { import: string }>
  peerDependencies: Record<string, string>
  peerDependenciesMeta: Record<string, { optional?: boolean }>
}

const read = async (path: string): Promise<Manifest> =>
  JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'))

// Build-time entries: Nuxt installs the modules itself, and `servers` is a Nitro virtual.
const NITRO_ONLY = ['./package.json', './module', './module/nitro2', './servers']
// Subpaths whose Nuxt mirror sets a Nuxt default; they still re-export the Nitro subpath.
const WRAPPED = ['./oauth/accounts']

describe('@nuxtjs/mcp-toolkit import surface', async () => {
  const nuxt = await read('../package.json')
  const nitro = await read('../../nitro-mcp-toolkit/package.json')
  const mirrored = Object.keys(nitro.exports).filter(key => !NITRO_ONLY.includes(key))
  const nuxtKey = (key: string) => (key === '.' ? './server' : key)

  it('exposes every nitro-mcp-toolkit runtime subpath, and nothing else', () => {
    expect(Object.keys(nuxt.exports).filter(key => key !== '.').sort())
      .toEqual(mirrored.map(nuxtKey).sort())
  })

  it.each(mirrored)('mirrors the %s subpath with one export *', async (key) => {
    const entry = nuxt.exports[nuxtKey(key)]
    const built = typeof entry === 'string' ? entry : entry!.import
    const source = built.replace('./dist/runtime/', '../src/runtime/').replace(/\.js$/, '.ts')
    const specifier = `nitro-mcp-toolkit${key.slice(1)}`
    const text = await readFile(new URL(source, import.meta.url), 'utf8')
    if (WRAPPED.includes(key)) expect(text).toContain(`from '${specifier}'`)
    else expect(text).toBe(`export * from '${specifier}'\n`)
  })

  it('lists the optional peers its subpaths need', () => {
    const needed = Object.keys(nitro.peerDependencies).filter(name => name !== 'nitro' && name !== 'nitropack')
    for (const name of needed) {
      expect(nuxt.peerDependencies[name], name).toBe(nitro.peerDependencies[name])
      expect(nuxt.peerDependenciesMeta[name]?.optional, name).toBe(true)
    }
  })
})

describe('type auto-imports', () => {
  const built = new URL('../../nitro-mcp-toolkit/dist/runtime/index.d.mts', import.meta.url)
  const source = new URL('../../nitro-mcp-toolkit/src/runtime/index.ts', import.meta.url)

  it('are the toolkit types, without runtime values or spec types', () => {
    const names = coreTypeNames(built)
    expect(names).toEqual(expect.arrayContaining(['McpEvent', 'McpTool', 'McpObserver', 'McpOperationEnd', 'McpToolDefinition', 'McpOAuthClaims']))
    expect(names).not.toContain('defineMcpTool')
    expect(names).not.toContain('MODERN_PROTOCOL_VERSION')
    expect(names).not.toContain('Icon')
    expect(names).not.toContain('CallToolResult')
  })

  it('reads the same names from a stubbed build that re-exports the source', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mcp-stub-'))
    try {
      const stub = join(dir, 'index.d.mts')
      await writeFile(stub, `export * from ${JSON.stringify(source.href)};\n`)
      expect(coreTypeNames(pathToFileURL(stub)).sort()).toEqual(coreTypeNames(built).sort())
    }
    finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('fails loudly when the declarations hold no types', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mcp-empty-'))
    try {
      const empty = join(dir, 'index.d.mts')
      await writeFile(empty, 'export {}\n')
      expect(() => coreTypeNames(pathToFileURL(empty))).toThrow('could not read the toolkit\'s types')
    }
    finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
