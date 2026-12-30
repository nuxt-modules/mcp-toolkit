import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createNitro } from 'nitro/builder'
import { basename } from 'pathe'
import { describe, expect, it } from 'vitest'
import { discoverExtensions, isExtensionsFile } from '../src/module/discover.ts'
import mcp from '../src/module/index.ts'
import { renderHandler } from '../src/module/template.ts'
import { resolveModuleOptions } from '../src/module/options.ts'
import { defineMcpExtensions, defineMcpPlugins } from '../src/runtime/plugins.ts'

async function appWith(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'nitro-mcp-plugins-'))

  await mkdir(join(root, 'server/mcp/tools'), { recursive: true })

  for (const [file, contents] of Object.entries(files)) {
    await writeFile(join(root, file), contents)
  }

  return root
}

const A_PLUGIN = `export default [{ id: 'fixture/one' }]\n`

describe('defineMcpExtensions', () => {
  // The generated handler passes this very array to the engine, and a plugin
  // instance belongs to one handler, so the helper must not copy it.
  it('hands back the array it was given, under either name', () => {
    const extensions = [{ id: 'fixture/one' }]

    expect(defineMcpExtensions(extensions)).toBe(extensions)
    expect(defineMcpPlugins(extensions)).toBe(extensions)
  })
})

describe('discovering the extensions file', () => {
  it('finds it under any extension the convention allows, and under its former name', async () => {
    for (const file of [
      'extensions.ts',
      'extensions.js',
      'extensions.mts',
      'extensions.mjs',
      'plugins.ts',
    ]) {
      const root = await appWith({ [`server/mcp/${file}`]: A_PLUGIN })

      const found = await discoverExtensions(join(root, 'server/mcp'))

      expect(found.map((path) => basename(path))).toEqual([file])

      await rm(root, { recursive: true, force: true })
    }
  })

  it('finds nothing when the app declared none', async () => {
    const root = await appWith({})

    await expect(discoverExtensions(join(root, 'server/mcp'))).resolves.toEqual([])

    await rm(root, { recursive: true, force: true })
  })

  // A definition directory holds definitions; the extensions file sits beside them.
  it('ignores an extensions file inside one of the three directories', async () => {
    const root = await appWith({ 'server/mcp/tools/extensions.ts': A_PLUGIN })

    await expect(discoverExtensions(join(root, 'server/mcp'))).resolves.toEqual([])

    await rm(root, { recursive: true, force: true })
  })

  it('reports every match, so the caller can refuse an ambiguous pair', async () => {
    const root = await appWith({
      'server/mcp/extensions.ts': A_PLUGIN,
      'server/mcp/plugins.ts': A_PLUGIN,
    })

    const found = await discoverExtensions(join(root, 'server/mcp'))

    expect(found.map((path) => basename(path))).toEqual(['extensions.ts', 'plugins.ts'])

    await rm(root, { recursive: true, force: true })
  })

  it('recognizes the file only at the root of the scanned directory', () => {
    expect(isExtensionsFile('/app/server/mcp', '/app/server/mcp/extensions.ts')).toBe(true)
    expect(isExtensionsFile('/app/server/mcp', '/app/server/mcp/extensions.mjs')).toBe(true)
    expect(isExtensionsFile('/app/server/mcp', '/app/server/mcp/plugins.ts')).toBe(true)
    expect(isExtensionsFile('/app/server/mcp', '/app/server/mcp/extensions.json')).toBe(false)
    expect(isExtensionsFile('/app/server/mcp', '/app/server/mcp/tools/extensions.ts')).toBe(false)
    expect(isExtensionsFile('/app/server/mcp', '/app/server/mcp/setup.ts')).toBe(false)
  })
})

describe('the generated handler', () => {
  it('serves feedback from serializable options, before an index file can override it', () => {
    const code = renderHandler(
      '#mcp/mcp/registry',
      {},
      {
        configPath: '/app/server/mcp/index.ts',
        feedback: { webhook: { url: { env: 'FEEDBACK_WEBHOOK_URL' } } },
      },
    )
    expect(code).toContain(`import { feedback } from 'nitro-mcp-toolkit/feedback'`)
    expect(
      code.indexOf('feedback: feedback({"webhook":{"url":{"env":"FEEDBACK_WEBHOOK_URL"}}}),'),
    ).toBeLessThan(code.indexOf('...server,'))
  })

  it('resolves `feedback: true` to the default feature', () => {
    expect(resolveModuleOptions({ feedback: true }).feedback).toEqual({})
  })

  it('combines generated plugin arrays without a discovered extensions file', () => {
    const code = renderHandler(
      '#mcp/mcp/registry',
      {},
      {
        extraPlugins: ['#framework/first.ts', '#framework/second.ts'],
      },
    )
    expect(code).toContain('import extraPlugins0 from "#framework/first.ts"')
    expect(code).toContain('import extraPlugins1 from "#framework/second.ts"')
    expect(code).toContain('extensionPlugins: [...extraPlugins0, ...extraPlugins1]')
  })

  it('installs the extensions file as extensionPlugins', () => {
    const code = renderHandler(
      '#mcp/mcp/registry',
      { name: 'app' },
      {
        pluginsPath: '/app/server/mcp/extensions.ts',
      },
    )

    expect(code).toMatchInlineSnapshot(`
      "// Generated by nitro-mcp-toolkit. Edit the files it lists instead.
      import { useNitroHooks } from 'nitro/app'
      import { createMcpHandler, mcpHooksObserver } from 'nitro-mcp-toolkit'
      import plugins from "/app/server/mcp/extensions.ts"
      import { events, prompts, resources, skills as folderSkills, tools } from "#mcp/mcp/registry"

      const handler = createMcpHandler({
        name: "app",
        ...(folderSkills.length ? { skills: folderSkills } : {}),
        observers: [mcpHooksObserver({ callHook: (name, ...args) => useNitroHooks().callHook(name, ...args) })],
        tools,
        resources,
        prompts,
        events,
      }, { extensionPlugins: plugins })

      export default handler
      "
    `)
  })

  it('serves with the SDK entry, so h3-mcp stays out of the bundle', () => {
    const code = renderHandler('#mcp/mcp/registry', {}, { engine: 'sdk' })

    expect(code).toContain(`import { createMcpHandler } from 'nitro-mcp-toolkit/engines/sdk'`)
    expect(code).not.toContain(`import { createMcpHandler } from 'nitro-mcp-toolkit'`)
  })

  it('installs an extensions file on the SDK engine as extensions', () => {
    const code = renderHandler(
      '#mcp/mcp/registry',
      {},
      { engine: 'sdk', pluginsPath: '/app/server/mcp/extensions.ts' },
    )

    expect(code).toContain('  extensions: plugins,')
    expect(code).not.toContain('extensionPlugins')
  })

  it('takes no second argument when the app declared no plugins', () => {
    const code = renderHandler('#mcp/mcp/registry', { name: 'app' })

    expect(code).not.toContain('extensionPlugins')
    expect(code).toContain('})\n')
  })

  it('installs them alongside oauth', () => {
    const code = renderHandler(
      '#mcp/mcp/registry',
      {},
      {
        oauth: { resource: 'https://example.com/mcp', issuer: 'https://auth.example.com' },
        pluginsPath: '/app/server/mcp/extensions.ts',
      },
    )

    expect(code).toContain(
      '  oauth: {"resource":"https://example.com/mcp","issuer":"https://auth.example.com"},',
    )
    expect(code).toContain('}, { extensionPlugins: plugins })')
  })
})

describe('the mcp() module with an extensions file', () => {
  it('picks it up from the scanned directory', async () => {
    const root = await appWith({ 'server/mcp/extensions.ts': A_PLUGIN })
    const nitro = await createNitro({
      rootDir: root,
      dev: false,
      preset: 'standard',
      modules: [mcp()],
    })

    const template = nitro.options.virtual['#mcp/mcp/handler']
    const code = typeof template === 'function' ? await template() : ''

    expect(code).toContain('/server/mcp/extensions.ts"')
    expect(code).toContain('}, { extensionPlugins: plugins })')

    await nitro.close()
    await rm(root, { recursive: true, force: true })
  })

  // Generated lazily, so a file written after `setup` is seen on the rebuild
  // the watcher asks for rather than needing a restart.
  it('sees an extensions file written after setup ran', async () => {
    const root = await appWith({})
    const nitro = await createNitro({
      rootDir: root,
      dev: false,
      preset: 'standard',
      modules: [mcp()],
    })

    const template = nitro.options.virtual['#mcp/mcp/handler']
    const render = async (): Promise<string> =>
      typeof template === 'function' ? await template() : ''

    expect(await render()).not.toContain('extensionPlugins')

    await writeFile(join(root, 'server/mcp/extensions.ts'), A_PLUGIN)

    expect(await render()).toContain('}, { extensionPlugins: plugins })')

    await nitro.close()
    await rm(root, { recursive: true, force: true })
  })

  // `plugins.ts` is the file's former name, so keeping both is the likely mistake.
  it('refuses an extensions file next to a plugins file', async () => {
    const root = await appWith({
      'server/mcp/extensions.ts': A_PLUGIN,
      'server/mcp/plugins.ts': A_PLUGIN,
    })
    const nitro = await createNitro({
      rootDir: root,
      dev: false,
      preset: 'standard',
      modules: [mcp()],
    })

    const template = nitro.options.virtual['#mcp/mcp/handler']

    await expect(typeof template === 'function' ? template() : undefined).rejects.toThrow(
      /\/mcp has more than one extensions file \(extensions\.ts, plugins\.ts\)/,
    )

    await nitro.close()
    await rm(root, { recursive: true, force: true })
  })
})
