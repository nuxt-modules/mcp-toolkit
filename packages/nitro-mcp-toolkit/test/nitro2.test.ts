import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join, normalize } from 'pathe'
import { build, createNitro, writeTypes } from 'nitropack/core'
import type { Nitro } from 'nitropack/types'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import mcp from '../src/module/nitro2.ts'
import { MODERN_PROTOCOL_VERSION } from '../src/runtime/index.ts'
import { createMcpTestClient, textOf } from '../src/testing/index.ts'
import { composedOptions, composedVirtual } from './helpers/composed-server.ts'

describe('a built Nitro 2 app', () => {
  let root: string
  let nitro: Nitro
  let http: Server | undefined
  let origin: string
  let bundledModules: string[]
  const handler = { fetch: (request: Request) => fetch(request) }
  const readSignals = async () =>
    z
      .object({ started: z.number(), aborted: z.number() })
      .parse(await fetch(`${origin}/signals`).then((result) => result.json()))

  beforeAll(async () => {
    root = normalize(await realpath(await mkdtemp(join(tmpdir(), 'mcp-nitro2-'))))
    const toolkit = normalize(fileURLToPath(new URL('../src/runtime/index.ts', import.meta.url)))
    const files = {
      'server/state.ts':
        'export const signals = { started: 0, aborted: 0 }; export const calls = []',
      'server/mcp/tools/who.ts': `
import { defineMcpTool } from ${JSON.stringify(toolkit)}
export default defineMcpTool({ handler: event => event.context.user })
`,
      'server/mcp/tools/slow.ts': `
import { defineMcpTool } from ${JSON.stringify(toolkit)}
import { signals } from '../../state.ts'
export default defineMcpTool({ handler: event => new Promise(resolve => {
  signals.started++
  event.context.mcp.progress(0, 1, 'started')
  event.context.mcp.signal.addEventListener('abort', () => {
    signals.aborted++
    resolve('cancelled')
  }, { once: true })
}) })
`,
      'server/mcp/resources/readme.ts': `
import { defineMcpResource } from ${JSON.stringify(toolkit)}
export default defineMcpResource({ uri: 'docs://readme', handler: () => 'Nitro 2 resource' })
`,
      'server/mcp/prompts/review.ts': `
import { defineMcpPrompt } from ${JSON.stringify(toolkit)}
export default defineMcpPrompt({ handler: () => 'Review this app.' })
`,
      'server/mcp/extensions.ts': `
import { defineMcpExtensions } from ${JSON.stringify(toolkit)}
export default defineMcpExtensions([{ id: 'fixture/nitro2', settings: () => ({ enabled: true }) }])
`,
      'server/mcp-admin/tools/purge.ts': `
import { defineMcpTool } from ${JSON.stringify(toolkit)}
export default defineMcpTool({ handler: () => 'purged' })
`,
      'server/mcp-admin/index.ts': `
import { defineMcpServer } from ${JSON.stringify(toolkit)}
import { useRuntimeConfig } from 'nitropack/runtime'
export default defineMcpServer({
  name: 'indexed-nitro2',
  instructions: 'Nitro 2 index instructions',
  auth: { schemes: ['bearer'], validate: ({ token }) => token === useRuntimeConfig().mcpAdminToken },
})
`,
      'middleware.ts': `
import { defineEventHandler, readBody, setResponseHeader } from 'h3'
export default defineEventHandler(async event => {
  event.context.user = 'demo-user'
  if (event.method === 'POST') await readBody(event)
  setResponseHeader(event, 'x-middleware', 'preserved')
})
`,
      'signals.ts': `
import { defineEventHandler } from 'h3'
import { signals } from './server/state.ts'
export default defineEventHandler(() => signals)
`,
      'catalog.ts': `
import { defineEventHandler } from 'h3'
import { mcp } from 'nitro-mcp-toolkit/servers'
export default defineEventHandler(() => mcp.definitions)
`,
      'notify.ts': `
import { defineEventHandler } from 'h3'
import { mcp } from 'nitro-mcp-toolkit/servers'
export default defineEventHandler(() => { mcp.notify.toolsChanged(); return 'notified' })
`,
      'hand.ts': `
import { createMcpHandler, defineMcpTool } from ${JSON.stringify(toolkit)}
export default createMcpHandler({
  name: 'hand-written',
  tools: [defineMcpTool({ name: 'who', handler: event => event.context.user })],
})
`,
      'barrel.ts': `
import { mcp } from 'nitro-mcp-toolkit/servers'
export default mcp
`,
      'calls.ts': `
import { defineEventHandler } from 'h3'
import { calls } from './server/state.ts'
export default defineEventHandler(() => calls)
`,
      'plugin.ts': `
import { defineNitroPlugin } from 'nitropack/runtime'
import { calls } from './server/state.ts'
export default defineNitroPlugin(app => {
  app.hooks.hook('mcp:tool:called', call => calls.push({ name: call.name, path: call.event.url.pathname }))
})
`,
    }
    for (const [file, contents] of Object.entries(files)) {
      const path = join(root, file)
      await mkdir(join(path, '..'), { recursive: true })
      await writeFile(path, contents)
    }
    nitro = await createNitro({
      rootDir: root,
      srcDir: 'server',
      dev: false,
      preset: 'node-listener',
      nodeModulesDirs: [
        normalize(fileURLToPath(new URL('../../../node_modules', import.meta.url))),
      ],
      alias: { 'nitro-mcp-toolkit': toolkit },
      virtual: composedVirtual,
      runtimeConfig: { mcpAdminToken: 'demo-token' },
      rollupConfig: {
        plugins: [
          {
            name: 'fixture:bundled-modules',
            generateBundle(
              _options: unknown,
              bundle: Record<
                string,
                | { type: 'chunk'; modules: Record<string, { renderedLength: number }> }
                | { type: 'asset' }
              >,
            ) {
              bundledModules = Object.values(bundle).flatMap((entry) =>
                entry.type === 'chunk'
                  ? Object.entries(entry.modules)
                      .filter(([, module]) => module.renderedLength > 0)
                      .map(([id]) => normalize(id))
                  : [],
              )
            },
          },
        ],
      },
      handlers: [
        { handler: join(root, 'middleware.ts'), middleware: true },
        ...['signals', 'catalog', 'notify', 'calls', 'hand', 'barrel'].map((name) => ({
          route: `/${name}`,
          handler: join(root, `${name}.ts`),
        })),
      ],
      plugins: [join(root, 'plugin.ts')],
      modules: [
        mcp(),
        mcp(composedOptions),
        mcp({ route: '/admin/mcp', dir: 'server/mcp-admin' }),
        mcp({
          route: '/oauth/mcp',
          oauth: {
            resource: 'http://localhost/oauth/mcp',
            issuer: ['https://issuer.example.com'],
            jwt: { jwks: 'https://issuer.example.com/jwks' },
          },
        }),
      ],
    })
    await build(nitro)
    const entry: { listener: (request: IncomingMessage, response: ServerResponse) => void } =
      await import(`${nitro.options.output.serverDir}/index.mjs`)
    const server = createServer(entry.listener)
    http = server
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Expected a TCP test server.')
    origin = `http://127.0.0.1:${address.port}`
  }, 60_000)

  afterAll(async () => {
    const server = http
    if (server) {
      server.closeAllConnections()
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      )
    }
    await nitro?.close()
    if (root) await rm(root, { recursive: true, force: true })
  })

  it.for(['modern', 'legacy'] as const)(
    'serves %s clients from a handler mounted as a hand-written route',
    async (era) => {
      for (const [route, server] of [
        ['hand', 'hand-written'],
        ['barrel', 'nitro-mcp-server'],
      ]) {
        await using client = await createMcpTestClient(handler, { era, url: `${origin}/${route}` })
        expect(client.getServerVersion()?.name).toBe(server)
        expect(textOf(await client.callTool({ name: 'who' }))).toBe('demo-user')
      }
    },
  )

  it.for(['modern', 'legacy'] as const)(
    'serves tools, resources, and prompts to %s clients',
    async (era) => {
      await using client = await createMcpTestClient(handler, { era, url: `${origin}/mcp` })
      expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['slow', 'who'])
      expect(textOf(await client.callTool({ name: 'who' }))).toBe('demo-user')
      expect(textOf(await client.readResource({ uri: 'docs://readme' }))).toBe('Nitro 2 resource')
      expect(textOf(await client.getPrompt({ name: 'review' }))).toBe('Review this app.')
      expect(client.getServerCapabilities()?.extensions).toEqual(
        era === 'modern' ? { 'fixture/nitro2': { enabled: true } } : undefined,
      )
    },
  )

  it('bundles the MCP engine so unused exports can be removed', () => {
    expect(bundledModules.some((id) => id.includes('/h3-mcp/'))).toBe(true)
  })

  it.each(['modern', 'legacy'] as const)(
    'serves overlays and generated imports to %s clients',
    async (era) => {
      await using composed = await createMcpTestClient(handler, {
        era,
        url: `${origin}/composed/mcp`,
      })
      const { tools } = await composed.listTools()
      expect(tools.map((tool) => tool.name)).toEqual(['inherited', 'message', 'generated'])
      expect(tools.find((tool) => tool.name === 'message')?._meta).toEqual({
        'fixture/custom': true,
      })
      expect(textOf(await composed.callTool({ name: 'message' }))).toBe('app')
      expect(textOf(await composed.callTool({ name: 'inherited' }))).toBe('inherited')
      expect(textOf(await composed.callTool({ name: 'generated' }))).toBe('generated')
      expect(textOf(await composed.readResource({ uri: 'docs://included' }))).toBe(
        'Included resource',
      )
      expect(textOf(await composed.getPrompt({ name: 'included-prompt' }))).toBe('Included prompt')
      expect(composed.getServerCapabilities()?.logging).toEqual({})
      expect(composed.getServerCapabilities()?.extensions).toEqual(
        era === 'modern'
          ? {
              'fixture/app': { enabled: true },
              'fixture/generated': { enabled: true },
            }
          : undefined,
      )
    },
  )

  it('enforces the configured request body limit', async () => {
    const response = await fetch(`${origin}/composed/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'mcp-protocol-version': MODERN_PROTOCOL_VERSION,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'message', arguments: { padding: 'x'.repeat(9000) } },
      }),
    })
    expect(response.status).toBe(413)
  })

  it.for(['2025-03-26', '2025-06-18', '2025-11-25'])(
    'negotiates protocol revision %s',
    async (protocolVersion) => {
      const response = await fetch(`${origin}/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': protocolVersion,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion,
            capabilities: {},
            clientInfo: { name: 'legacy-fixture', version: '1.0.0' },
          },
        }),
      })
      expect(response.status).toBe(200)
      const result = z
        .object({ result: z.object({ protocolVersion: z.string() }) })
        .parse(await response.json())
      expect(result.result.protocolVersion).toBe(protocolVersion)
    },
  )

  it('keeps the protected endpoint on its own definitions', async () => {
    await expect(createMcpTestClient(handler, { url: `${origin}/admin/mcp` })).rejects.toThrow(
      /401/,
    )
    await using client = await createMcpTestClient(handler, {
      url: `${origin}/admin/mcp`,
      headers: { authorization: 'Bearer demo-token' },
    })
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['purge'])
    expect(textOf(await client.callTool({ name: 'purge' }))).toBe('purged')
  })

  it('preserves middleware headers and client tool selection', async () => {
    const response = await fetch(`${origin}/mcp`)
    expect(response.headers.get('x-middleware')).toBe('preserved')
    await response.body?.cancel()
    await using client = await createMcpTestClient(handler, {
      url: `${origin}/mcp`,
      headers: { 'x-mcp-tools': 'who' },
    })
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['who'])
    const catalog = z
      .array(z.object({ kind: z.string(), name: z.string() }))
      .parse(await fetch(`${origin}/catalog`).then((result) => result.json()))
    expect(
      catalog
        .filter((definition) => definition.kind === 'tool')
        .map((definition) => definition.name),
    ).toEqual(['slow', 'who'])
  })

  it('mounts OAuth discovery through the Nitro 2 adapter', async () => {
    const response = await fetch(`${origin}/.well-known/oauth-protected-resource/oauth/mcp`)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      resource: 'http://localhost/oauth/mcp',
      authorization_servers: ['https://issuer.example.com'],
    })
  })

  it('relays tool-call hooks to the Nitro 2 app', async () => {
    await using client = await createMcpTestClient(handler, { url: `${origin}/mcp` })
    await client.callTool({ name: 'who' })
    const calls = z
      .array(z.object({ name: z.string(), path: z.string() }))
      .parse(await fetch(`${origin}/calls`).then((result) => result.json()))
    expect(calls.at(-1)).toMatchObject({ name: 'who', path: '/mcp' })
  })

  it('delivers catalog notifications over a persistent stream', async () => {
    await using client = await createMcpTestClient(handler, { url: `${origin}/mcp` })
    const changed = vi.fn()
    client.setNotificationHandler('notifications/tools/list_changed', changed)
    const subscription = await client.listen({ toolsListChanged: true })
    await fetch(`${origin}/notify`)
    await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce())
    await subscription.close()
  })

  it.for(['modern', 'legacy'] as const)(
    'cancels a %s invocation when its HTTP stream disconnects',
    async (era) => {
      const before = await readSignals()
      const controller = new AbortController()
      const meta =
        era === 'modern'
          ? {
              'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION,
              'io.modelcontextprotocol/clientCapabilities': {},
            }
          : {}
      const response = await fetch(`${origin}/mcp`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': era === 'modern' ? MODERN_PROTOCOL_VERSION : '2025-11-25',
          'mcp-method': 'tools/call',
          'mcp-name': 'slow',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'slow', _meta: { ...meta, progressToken: 'cancel-test' } },
        }),
      })
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toContain('text/event-stream')
      controller.abort()
      await vi.waitFor(async () => {
        const signals = await readSignals()
        expect(signals).toEqual({ started: before.started + 1, aborted: before.aborted + 1 })
      })
    },
  )
})

// Nuxt under pnpm: the app depends on the toolkit only through another package.
// The published module, so the generated imports resolve to the package it ships in.
describe('a Nitro 2 app without the toolkit in its node_modules', () => {
  it('resolves the toolkit imports of generated modules', async () => {
    const { default: published } = await import('nitro-mcp-toolkit/module/nitro2')
    const root = await realpath(await mkdtemp(join(tmpdir(), 'nitro2-mcp-indirect-')))
    await mkdir(join(root, 'server/mcp/tools'), { recursive: true })
    await writeFile(
      join(root, 'server/mcp/tools/ping.ts'),
      `import { defineMcpTool } from 'nitro-mcp-toolkit'
export default defineMcpTool({ handler: () => 'pong' })
`,
    )
    const app = await createNitro({
      rootDir: root,
      srcDir: 'server',
      dev: false,
      preset: 'node-listener',
      modules: [published()],
    })

    try {
      await build(app)
      const entry: { listener: (request: IncomingMessage, response: ServerResponse) => void } =
        await import(`${app.options.output.serverDir}/index.mjs`)
      const server = createServer(entry.listener)
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Expected a TCP test server.')
      try {
        await using client = await createMcpTestClient(
          { fetch: (request: Request) => fetch(request) },
          { url: `http://127.0.0.1:${address.port}/mcp` },
        )
        expect(textOf(await client.callTool({ name: 'ping' }))).toBe('pong')
      } finally {
        server.closeAllConnections()
        await new Promise<void>((resolve) => server.close(() => resolve()))
      }
    } finally {
      await app.close()
      await rm(root, { recursive: true, force: true })
    }
  }, 60_000)
})

// Nitro 3 release candidates generate no types, so only Nitro 2 hosts type the extra names.
describe('Nitro 2 generated types', () => {
  it("declares each extra export name next to Nitro's own types", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'nitro2-mcp-types-')))
    const typed = await createNitro({
      rootDir: root,
      dev: false,
      preset: 'node-listener',
      modules: [mcp(), mcp({ route: '/admin/mcp', dir: 'server/mcp-admin' })],
    })

    try {
      await writeTypes(typed)
      const dir = join(typed.options.buildDir, 'types')

      await vi.waitFor(async () => {
        expect(await readFile(join(dir, 'mcp-servers.d.ts'), 'utf8')).toContain(
          'export const adminMcp: McpHandler',
        )
        expect(await readFile(join(dir, 'nitro.d.ts'), 'utf8')).toContain(
          '/// <reference path="./mcp-servers.d.ts" />',
        )
      })
    } finally {
      await typed.close()
      await rm(root, { recursive: true, force: true })
    }
  })
})
