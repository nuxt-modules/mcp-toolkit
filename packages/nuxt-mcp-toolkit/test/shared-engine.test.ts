import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'pathe'
import { describe, expect, it, vi } from 'vitest'
import { setup, url, getServerLogs, useTestContext } from '@nuxt/test-utils/e2e'
import { createMcpTestClient, textOf } from 'nitro-mcp-toolkit/testing'
import { MODERN_PROTOCOL_VERSION } from 'nitro-mcp-toolkit'

describe('Nuxt with the shared Nitro engine', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/shared-engine', import.meta.url)),
  })

  const handler = { fetch: (request: Request) => fetch(request) }

  function runtimeRequest(protocolVersion: string, token?: string, user?: string) {
    return fetch(url('/runtime/mcp'), {
      method: 'POST',
      headers: {
        'content-type': 'application/json', 'accept': 'application/json, text/event-stream',
        'mcp-protocol-version': protocolVersion,
        ...(protocolVersion === MODERN_PROTOCOL_VERSION ? { 'mcp-method': 'tools/call', 'mcp-name': 'who' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(user ? { 'x-test-user': user } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
          name: 'who', arguments: {},
          ...(protocolVersion === MODERN_PROTOCOL_VERSION
            ? { _meta: {
                'io.modelcontextprotocol/protocolVersion': protocolVersion,
                'io.modelcontextprotocol/clientCapabilities': {},
              } }
            : {}),
        },
      }),
    })
  }

  it('types every endpoint on @nuxtjs/mcp-toolkit/servers for server code', async () => {
    const types = join(useTestContext().nuxt!.options.buildDir, 'types')
    expect(await readFile(join(types, 'nitro-nuxt.d.ts'), 'utf8')).toContain('<reference path="mcp-toolkit-servers.d.ts" />')
    expect(await readFile(join(types, 'mcp-toolkit-servers.d.ts'), 'utf8')).toBe(`declare module '@nuxtjs/mcp-toolkit/servers' {
  import type { McpHandler } from '@nuxtjs/mcp-toolkit/server'
  export const mcp: McpHandler
  export const adminMcp: McpHandler
  export const runtimeMcp: McpHandler
}
`)
  })

  it('publishes every server for discovery except one that opts out', async () => {
    const catalog = await fetch(url('/.well-known/ai-catalog.json'))
    expect(catalog.headers.get('content-type')).toBe('application/ai-catalog+json')
    const { entries } = await catalog.json() as { entries: { url: string }[] }
    expect(entries.map(entry => new URL(entry.url).pathname)).toEqual(['/mcp/server-card', '/runtime/mcp/server-card'])

    const card = await (await fetch(url('/mcp/server-card'))).json()
    expect(card).toMatchObject({ version: '0.0.0', description: 'shared-engine-fixture MCP server' })
    expect(card.remotes).toEqual([{ type: 'streamable-http', url: url('/mcp') }])
    expect(card).not.toHaveProperty('tools')
    // Nuxt's page renderer answers unknown paths, so check that no card came back.
    const admin = await fetch(url('/admin/mcp/server-card'))
    expect(admin.headers.get('content-type')).not.toBe('application/mcp-server-card+json')
  })

  it('automatically mounts public resource metadata for OAuth declared in a runtime index', async () => {
    const response = await fetch(url('/.well-known/oauth-protected-resource/runtime/mcp'))
    expect(response.status).toBe(200)
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
    expect(await response.json()).toEqual({
      resource: 'https://nuxt.example.com/runtime/mcp',
      authorization_servers: ['https://auth.example.com'],
      bearer_methods_supported: ['header'],
      scopes_supported: ['read'],
    })
    const preflight = await fetch(url('/.well-known/oauth-protected-resource/runtime/mcp'), { method: 'OPTIONS' })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-methods')).toContain('GET')
  })

  it.each(['2025-11-25', MODERN_PROTOCOL_VERSION])('enforces runtime index OAuth and authorize on %s', async (protocolVersion) => {
    for (const token of [undefined, 'invalid-token']) {
      const response = await runtimeRequest(protocolVersion, token)
      expect(response.status).toBe(401)
      expect(response.headers.get('www-authenticate')).toContain('resource_metadata="https://nuxt.example.com/.well-known/oauth-protected-resource/runtime/mcp"')
      expect(response.headers.get('x-middleware')).toBe('preserved')
      await response.body?.cancel()
    }
    const denied = await runtimeRequest(protocolVersion, 'outsider-token')
    expect(denied.status).toBe(403)
    expect(denied.headers.has('www-authenticate')).toBe(false)
    await denied.body?.cancel()

    const accepted = await runtimeRequest(protocolVersion, 'member-token')
    const body = await accepted.text()
    expect(accepted.status, body).toBe(200)
    expect(body).toContain('member')

    const changedContext = await runtimeRequest(protocolVersion, 'member-token', 'another-user')
    expect(changedContext.status).toBe(403)
    await changedContext.body?.cancel()
  })

  it.each(['modern', 'legacy'] as const)('passes verified claims and Nuxt middleware context to %s tool calls', async (era) => {
    await using client = await createMcpTestClient(handler, {
      era, url: url('/runtime/mcp'), headers: { authorization: 'Bearer member-token' },
    })
    expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['who'])
    expect(JSON.parse(textOf(await client.callTool({ name: 'who' })))).toEqual({
      subject: 'member', scope: 'read', user: 'demo-user', era,
    })
  })

  it.each(['modern', 'legacy'] as const)('serves %s clients with request context and typed output', async (era) => {
    await using client = await createMcpTestClient(handler, { era, url: url('/mcp') })
    expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['greet', 'inherited', 'slow'])
    const result = await client.callTool({ name: 'greet', arguments: { name: 'Ada' } })
    expect(result.structuredContent).toEqual({ greeting: 'Hello Ada from demo-user', era })
    expect(textOf(await client.callTool({ name: 'inherited' }))).toBe('from the layer')
    expect(textOf(await client.readResource({ uri: 'docs://readme' }))).toBe('shared engine resource')
    expect(textOf(await client.getPrompt({ name: 'review' }))).toBe('Review this change.')
  })

  it.each(['modern', 'legacy'] as const)('keeps the protected server on its own definitions for %s clients', async (era) => {
    expect((await fetch(url('/admin/mcp'))).status).toBe(401)
    await expect(createMcpTestClient(handler, { era, url: url('/admin/mcp') })).rejects.toThrow(era === 'modern' ? /HTTP 401/ : /Unauthorized/)
    await using client = await createMcpTestClient(handler, {
      era, url: url('/admin/mcp'),
      headers: { authorization: 'Bearer demo-token' },
    })
    expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['purge'])
    expect(textOf(await client.callTool({ name: 'purge' }))).toBe('purged')
  })

  it.each(['modern', 'legacy'] as const)('supports a composed Nuxt route for %s clients', async (era) => {
    await using client = await createMcpTestClient(handler, { era, url: url('/composed') })
    expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(['manual', 'slow'])
    expect(JSON.parse(textOf(await client.callTool({ name: 'manual' })))).toEqual({ user: 'demo-user', era, sameContext: true })
  })

  it('redirects a browser opening an endpoint, as the module or its index file says', async () => {
    const accept = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    for (const [route, location] of [
      ['/mcp', '/docs/mcp'],
      ['/admin/mcp', '/docs/mcp'],
      ['/runtime/mcp', 'https://docs.example.com/runtime-mcp'],
    ] as const) {
      const response = await fetch(url(route), { headers: { accept }, redirect: 'manual' })
      expect(response.status, route).toBe(302)
      expect(response.headers.get('location'), route).toBe(location)
      expect(response.headers.get('vary'), route).toContain('Accept')
    }
    // Routes beside the endpoint answer the browser themselves.
    for (const route of [
      '/mcp/server-card',
      '/admin/mcp/deeplink',
      '/admin/mcp/badge.svg',
      '/.well-known/oauth-protected-resource/runtime/mcp',
    ]) {
      const response = await fetch(url(route), { headers: { accept }, redirect: 'manual' })
      await response.body?.cancel()
      expect(response.status, route).toBe(200)
    }
  })

  it('serves installation badges for each server', async () => {
    const response = await fetch(url('/admin/mcp/badge.svg?label=Demo&color=<x>'))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('image/svg+xml')
    const svg = await response.text()
    expect(svg).toContain('Demo')
    expect(svg).toContain('fill="#171717"')
  })

  it('links each server under its own name and route', async () => {
    const html = await (await fetch(url('/admin/mcp/deeplink?ide=vscode'))).text()
    const config = JSON.parse(decodeURIComponent(html.match(/href="vscode:mcp\/install\?([^"]+)"/)![1]!))
    expect(config).toEqual({ name: 'indexed-nuxt-admin', type: 'http', url: url('/admin/mcp') })
  })

  it('uses https in installation links when x-forwarded-proto is https', async () => {
    const html = await (await fetch(url('/admin/mcp/deeplink?ide=vscode'), {
      headers: { 'x-forwarded-proto': 'https' },
    })).text()
    const config = JSON.parse(decodeURIComponent(html.match(/href="vscode:mcp\/install\?([^"]+)"/)![1]!))
    expect(config).toEqual({
      name: 'indexed-nuxt-admin',
      type: 'http',
      url: url('/admin/mcp').replace(/^http:/, 'https:'),
    })
  })

  it('keeps Unicode server names in installation links', async () => {
    const html = await (await fetch(url(`/mcp/deeplink?name=${encodeURIComponent('Démo ✓')}`))).text()
    expect(html).toContain('cursor://anysphere.cursor-deeplink/mcp/install')
    expect(html).toContain(encodeURIComponent('Démo ✓'))
  })

  it('keeps the host request context on a composed route', async () => {
    await using client = await createMcpTestClient(handler, {
      url: url('/composed'), headers: { 'x-test-user': 'Ada' },
    })
    expect(JSON.parse(textOf(await client.callTool({ name: 'manual' })))).toEqual({ user: 'Ada', era: 'modern', sameContext: true })
  })

  it('negotiates a legacy revision', async () => {
    const protocolVersion = '2025-11-25'
    const response = await fetch(url('/mcp'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream', 'mcp-protocol-version': protocolVersion },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion, capabilities: {}, clientInfo: { name: 'legacy-nuxt-fixture', version: '1.0.0' } },
      }),
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ result: { protocolVersion } })
  })

  it('checks authorization on each request after a client has connected', async () => {
    await using client = await createMcpTestClient(handler, {
      url: url('/admin/mcp'), headers: { authorization: 'Bearer demo-token' },
    })
    expect(textOf(await client.callTool({ name: 'purge' }))).toBe('purged')
    const response = await fetch(url('/admin/mcp'), {
      method: 'POST',
      headers: {
        'content-type': 'application/json', 'accept': 'application/json, text/event-stream',
        'authorization': 'Bearer revoked-token',
        'mcp-protocol-version': MODERN_PROTOCOL_VERSION, 'mcp-method': 'tools/call', 'mcp-name': 'purge',
      },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 43, method: 'tools/call', params: { name: 'purge', _meta: {
          'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION,
          'io.modelcontextprotocol/clientCapabilities': {},
        } },
      }),
    })
    expect(response.status).toBe(401)
    await response.body?.cancel()
  })

  it('exposes the generated catalog through the shared public server import', async () => {
    expect(await fetch(url('/api/catalog')).then(response => response.json())).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'tool', name: 'greet', file: 'tools/greet.ts' }),
      expect.objectContaining({ kind: 'resource', name: 'readme', uri: 'docs://readme' }),
    ]))
  })

  it('preserves middleware headers', async () => {
    const response = await fetch(url('/mcp'))
    expect(response.headers.get('x-middleware')).toBe('preserved')
    await response.body?.cancel()
  })

  it('delivers list-change notifications over a persistent stream', async () => {
    await using client = await createMcpTestClient(handler, { url: url('/mcp') })
    const changed = vi.fn()
    client.setNotificationHandler('notifications/tools/list_changed', changed)
    const subscription = await client.listen({ toolsListChanged: true })
    await fetch(url('/api/notify'), { method: 'POST' })
    await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce())
    await subscription.close()
  })

  it.each(['/mcp', '/composed'])('cancels a running invocation when its HTTP stream disconnects at %s', async (endpoint) => {
    const before = await fetch(url('/api/signals')).then(result => result.json())
    const controller = new AbortController()
    const response = await fetch(url(endpoint), {
      method: 'POST', signal: controller.signal,
      headers: {
        'content-type': 'application/json', 'accept': 'application/json, text/event-stream',
        'mcp-protocol-version': MODERN_PROTOCOL_VERSION, 'mcp-method': 'tools/call', 'mcp-name': 'slow',
      },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'slow', _meta: {
          'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION,
          'io.modelcontextprotocol/clientCapabilities': {}, 'progressToken': 'cancel-test',
        } },
      }),
    })
    expect(response.status, JSON.stringify(getServerLogs())).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    controller.abort()
    await vi.waitFor(async () => {
      const signals = await fetch(url('/api/signals')).then(result => result.json())
      expect(signals).toEqual({ started: before.started + 1, aborted: before.aborted + 1 })
    })
  })
})
