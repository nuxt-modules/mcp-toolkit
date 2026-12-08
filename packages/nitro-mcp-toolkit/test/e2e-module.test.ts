import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'pathe'
import { build, createNitro } from 'nitro/builder'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SkillsClient } from '@modelcontextprotocol/client/ext/skills'
import { createMcpTestClient, textOf } from '../src/testing/index.ts'
import { fixtureDir, modules } from './helpers/discovery-fixture.ts'
import { composedOptions, composedVirtual } from './helpers/composed-server.ts'
import mcp from '../src/module/index.ts'
import {
  EVENTS_EXTENSION,
  MODERN_PROTOCOL_VERSION,
  SKILLS_EXTENSION,
} from '../src/runtime/index.ts'
import type { Nitro } from 'nitro/types'
import type { Client } from '@modelcontextprotocol/client'

interface StandardServerEntry {
  fetch: (request: Request) => Response | Promise<Response>
}

// The module is only worth anything if a file dropped in a directory is really
// served, so this goes through a full build rather than the module's own output.
describe('a built Nitro app using the module', () => {
  let nitro: Nitro
  let server: StandardServerEntry
  let client: Client
  let adminClient: Client

  beforeAll(async () => {
    nitro = await createNitro({
      rootDir: fixtureDir,
      dev: false,
      preset: 'standard',
      modules: [
        ...modules,
        mcp({ ...composedOptions, discovery: true }),
        mcp({ route: '/indexed/mcp', dir: 'server/mcp-runtime', discovery: true }),
        mcp({ route: '/conflicting/mcp', dir: 'server/mcp-runtime', auth: { tokens: ['other'] } }),
        mcp({ route: '/runtime-auth/mcp', dir: 'server/mcp-admin', auth: './server/auth.ts' }),
      ],
      virtual: composedVirtual,
    })
    await build(nitro)

    const entry = (await import(
      /* @vite-ignore */ `${nitro.options.output.serverDir}/index.mjs`
    )) as { default: StandardServerEntry }
    server = entry.default

    const handler = { fetch: (request: Request) => Promise.resolve(server.fetch(request)) }

    client = await createMcpTestClient(handler)
    adminClient = await createMcpTestClient(handler, { url: 'http://localhost/admin/mcp' })
  })

  afterAll(async () => {
    await Promise.all([client.close(), adminClient.close()])
    await nitro.close()
    await rm(new URL('./fixtures/discovery/.output', import.meta.url), {
      recursive: true,
      force: true,
    })
  })

  it.each(['modern', 'legacy'] as const)(
    'loads server metadata and authentication from index for %s clients',
    async (era) => {
      const handler = { fetch: (request: Request) => Promise.resolve(server.fetch(request)) }
      const options = { era, url: 'http://localhost/indexed/mcp' }
      await expect(createMcpTestClient(handler, options)).rejects.toThrow(/401|Unauthorized/)
      await expect(
        createMcpTestClient(handler, {
          ...options,
          headers: { authorization: 'Bearer wrong-token' },
        }),
      ).rejects.toThrow(/401|Unauthorized/)
      await using indexed = await createMcpTestClient(handler, {
        ...options,
        headers: { authorization: 'Bearer index-token' },
      })
      expect(indexed.getServerVersion()?.name).toBe('indexed-server')
      expect(indexed.getInstructions()).toBe('Index instructions')
      expect((await indexed.listTools()).tools.map((tool) => tool.name)).toEqual(['identity'])
      expect(textOf(await indexed.callTool({ name: 'identity' }))).toBe('indexed')
      await expect(
        createMcpTestClient(handler, {
          era,
          url: 'http://localhost/conflicting/mcp',
          headers: { authorization: 'Bearer other' },
        }),
      ).rejects.toThrow(/500|Internal Server Error/)
    },
  )

  it('registers every discovered definition, named after its file', async () => {
    const { tools } = await client.listTools()

    expect(tools.map(({ name, title }) => ({ name, title }))).toEqual([
      { name: 'greet-visitor', title: 'Greet Visitor' },
      // The file names itself, so neither the name nor the title is derived.
      { name: 'explicitly-named', title: 'Explicitly Named' },
      { name: 'deep', title: 'Deep' },
    ])
  })

  it('serves a discovered event type under the name it declares', async () => {
    const rpc = async (method: string, params: Record<string, unknown> = {}) => {
      const response = await server.fetch(
        new Request('http://localhost/mcp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'mcp-protocol-version': MODERN_PROTOCOL_VERSION,
            'mcp-method': method,
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method,
            params: {
              ...params,
              _meta: {
                'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION,
                'io.modelcontextprotocol/clientCapabilities': {},
              },
            },
          }),
        }),
      )
      return ((await response.json()) as { result: Record<string, unknown> }).result
    }

    const { events } = await rpc('events/list')
    // Event types are never named after their file.
    expect(events).toEqual([
      expect.objectContaining({ name: 'deploy.finished', delivery: ['poll'] }),
    ])
    expect(events).not.toEqual([expect.objectContaining({ title: 'Deploy Finished' })])
    await expect(
      rpc('events/poll', { name: 'deploy.finished', arguments: { project: 'web' }, cursor: '0' }),
    ).resolves.toMatchObject({
      events: [
        { eventId: 'd1', name: 'deploy.finished', data: { project: 'web', status: 'ready' } },
      ],
      cursor: '1',
    })
  })

  it.each(['modern', 'legacy'] as const)(
    'loads runtime authentication for %s clients',
    async (era) => {
      const handler = { fetch: (request: Request) => Promise.resolve(server.fetch(request)) }
      const options = { era, url: 'http://localhost/runtime-auth/mcp' }
      expect((await handler.fetch(new Request(options.url))).status).toBe(401)
      await expect(createMcpTestClient(handler, options)).rejects.toThrow(
        era === 'modern' ? /HTTP 401/ : /Unauthorized/,
      )
      await using authenticated = await createMcpTestClient(handler, {
        ...options,
        headers: { authorization: 'Bearer runtime-token' },
      })
      expect((await authenticated.listTools()).tools.map((tool) => tool.name)).toEqual(['purge'])
      expect(textOf(await authenticated.callTool({ name: 'purge' }))).toBe('purged')
    },
  )

  it.each(['modern', 'legacy'] as const)(
    'serves overlays and generated imports to %s clients',
    async (era) => {
      await using composed = await createMcpTestClient(
        { fetch: (request) => Promise.resolve(server.fetch(request)) },
        { era, url: 'http://localhost/composed/mcp' },
      )
      // Unnamed, beside other servers: the fixture's package name plus the route.
      expect(composed.getServerVersion()).toMatchObject({
        name: 'discovery-app-composed',
        version: '2.3.4',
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
    const response = await server.fetch(
      new Request('http://localhost/composed/mcp', {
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
      }),
    )
    expect(response.status).toBe(413)
  })

  it('calls a discovered tool, with the Nitro event in scope', async () => {
    const result = await client.callTool({
      name: 'greet-visitor',
      arguments: { name: 'Ada' },
    })

    expect(textOf(result)).toBe('Hello Ada from /mcp')
  })

  it('registers definitions from a subdirectory too, grouped by it', async () => {
    await expect(client.callTool({ name: 'deep' })).resolves.toMatchObject({
      content: [{ type: 'text', text: 'from a subdirectory' }],
    })

    const { tools } = await client.listTools()

    expect(tools.find(({ name }) => name === 'deep')?._meta).toEqual({
      group: 'nested',
      tags: ['nested-tag'],
    })
  })

  it('serves the discovered resource and prompt', async () => {
    await expect(client.readResource({ uri: 'docs://readme' })).resolves.toMatchObject({
      contents: [{ uri: 'docs://readme', text: 'Fixture readme' }],
    })
    await expect(client.getPrompt({ name: 'review' })).resolves.toMatchObject({
      messages: [{ role: 'user', content: { type: 'text', text: 'Review this fixture.' } }],
    })
  })

  it('serves the skills folder, verified by the official skills client', async () => {
    const skills = new SkillsClient(client)
    const { skills: entries } = await skills.list()
    expect(entries.map((skill) => skill.uri)).toEqual([
      'skill://acme/billing/refunds/SKILL.md',
      'skill://code-review/SKILL.md',
    ])
    const [refunds, review] = entries
    // The nested skill owns its files; the YAML date stays the string the file has.
    expect(refunds!.resources).toHaveLength(2)
    expect(review!.frontmatter).toMatchObject({ name: 'code-review', created: '2026-01-01' })
    expect(await skills.read(review!, 'references/checklist.md')).toMatchObject({
      verified: true,
      text: '- Tests\n- Names\n',
    })
    const logo = await skills.read(refunds!, 'templates/logo.png')
    expect([...logo.bytes]).toEqual([0x89, 0x50, 0x4e, 0x47, 0, 255])
    expect((await adminClient.listResources()).resources).toEqual([])
  })

  it('serves folder skills before the index skills of the current request', async () => {
    const handler = { fetch: (request: Request) => Promise.resolve(server.fetch(request)) }
    await using indexed = await createMcpTestClient(handler, {
      url: 'http://localhost/indexed/mcp',
      headers: { authorization: 'Bearer index-token', 'x-org': 'acme' },
    })
    const { skills } = await new SkillsClient(indexed).list()
    expect(skills.map((skill) => skill.uri)).toEqual([
      'skill://runtime-guide/SKILL.md',
      'skill://acme/policy/SKILL.md',
    ])
  })

  it('keeps the second server on its own definitions', async () => {
    const { tools } = await adminClient.listTools()

    expect(tools.map(({ name }) => name)).toEqual(['purge'])
    expect(adminClient.getServerVersion()?.name).toBe('admin-fixture')
    await expect(adminClient.callTool({ name: 'greet-visitor' })).rejects.toThrow(/Tool not found/)
  })

  // The admin directory holds an extensions.ts; the endpoint advertising its
  // extension is what proves the built app installed it, not merely imported it.
  it('installs the extensions file of the directory it scanned', () => {
    expect(adminClient.getServerCapabilities()?.extensions).toEqual({
      'fixture/stamp': { stamped: true },
    })
  })

  it('fires mcp:tool:called for tool calls on every endpoint', async () => {
    await client.callTool({ name: 'deep' })
    await adminClient.callTool({ name: 'purge' })

    const response = await server.fetch(new Request('http://localhost/tool-calls'))
    const calls = (await response.json()) as { name: string; path: string }[]

    expect(calls.slice(-2)).toEqual([
      { name: 'deep', path: '/mcp' },
      { name: 'purge', path: '/admin/mcp' },
    ])
  })

  it('leaves a server without an extensions file advertising only what it serves itself', () => {
    expect(client.getServerCapabilities()?.extensions).toEqual({
      [EVENTS_EXTENSION]: {},
      [SKILLS_EXTENSION]: { directoryRead: true },
    })
  })

  it('publishes a Server Card and catalog entry only for endpoints that opted in', async () => {
    const fetchJson = async (path: string) => {
      const response = await server.fetch(new Request(`https://mcp.example.com${path}`))
      return { type: response.headers.get('content-type'), body: await response.json() }
    }

    expect(await fetchJson('/.well-known/ai-catalog.json')).toEqual({
      type: 'application/ai-catalog+json',
      body: {
        specVersion: '1.0',
        entries: ['composed', 'indexed'].map((name) => ({
          identifier: `urn:air:mcp.example.com:mcp:${name}-mcp`,
          type: 'application/mcp-server-card+json',
          url: `https://mcp.example.com/${name}/mcp/server-card`,
        })),
      },
    })
    // The card reads the identity the index file gives the endpoint at runtime.
    expect(await fetchJson('/indexed/mcp/server-card')).toMatchObject({
      type: 'application/mcp-server-card+json',
      body: {
        name: 'com.example.mcp/indexed-mcp',
        // The index names the endpoint but not its version, which the fixture's package.json supplies.
        version: '2.3.4',
        description: 'indexed-server MCP server',
        remotes: [{ type: 'streamable-http', url: 'https://mcp.example.com/indexed/mcp' }],
      },
    })
    for (const path of ['/mcp/server-card', '/admin/mcp/server-card']) {
      expect((await server.fetch(new Request(`https://mcp.example.com${path}`))).status).toBe(404)
    }
  })
})

// Nuxt under pnpm: the app depends on the toolkit only through another package.
// The published module, so the generated imports resolve to the package it ships in.
describe('a Nitro app without the toolkit in its node_modules', () => {
  it('resolves the toolkit imports of generated modules', async () => {
    const { default: published } = await import('nitro-mcp-toolkit/module')
    const root = await realpath(await mkdtemp(join(tmpdir(), 'nitro-mcp-indirect-')))
    await mkdir(join(root, 'server/mcp/tools'), { recursive: true })
    await writeFile(
      join(root, 'server/mcp/tools/ping.ts'),
      `import { defineMcpTool } from 'nitro-mcp-toolkit'
export default defineMcpTool({ handler: () => 'pong' })
`,
    )
    const app = await createNitro({
      rootDir: root,
      dev: false,
      preset: 'standard',
      modules: [published()],
    })

    try {
      await build(app)
      const entry = (await import(
        /* @vite-ignore */ `${app.options.output.serverDir}/index.mjs`
      )) as { default: StandardServerEntry }
      await using client = await createMcpTestClient({
        fetch: (request: Request) => Promise.resolve(entry.default.fetch(request)),
      })
      expect(textOf(await client.callTool({ name: 'ping' }))).toBe('pong')
    } finally {
      await app.close()
      await rm(root, { recursive: true, force: true })
    }
  }, 60_000)
})
