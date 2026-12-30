import { H3Event } from 'h3'
import { describe, expect, it } from 'vitest'
import {
  mcpAiCatalogHandler,
  mcpInstallBadge,
  mcpInstallLink,
  mcpServerCardHandler,
} from '../src/runtime/install.ts'

const url = 'https://example.com/admin/mcp'

describe('mcpInstallLink', () => {
  it('hands Cursor the name and a base64 config pointing at the endpoint', () => {
    const link = new URL(mcpInstallLink({ client: 'cursor', name: 'Démo ✓', url }))
    expect(`${link.protocol}//${link.host}${link.pathname}`).toBe(
      'cursor://anysphere.cursor-deeplink/mcp/install',
    )
    expect(link.searchParams.get('name')).toBe('Démo ✓')
    const config = Uint8Array.from(atob(link.searchParams.get('config')!), (c) => c.charCodeAt(0))
    expect(JSON.parse(new TextDecoder().decode(config))).toEqual({ type: 'http', url })
  })

  it('hands VS Code the name and endpoint as one JSON payload', () => {
    const link = mcpInstallLink({ client: 'vscode', name: 'Démo ✓', url })
    expect(link.startsWith('vscode:mcp/install?')).toBe(true)
    expect(JSON.parse(decodeURIComponent(link.slice('vscode:mcp/install?'.length)))).toEqual({
      name: 'Démo ✓',
      type: 'http',
      url,
    })
  })
})

describe('mcpInstallBadge', () => {
  it('labels the badge for its client unless told otherwise', () => {
    expect(mcpInstallBadge()).toContain('>Install MCP in Cursor</text>')
    expect(mcpInstallBadge({ client: 'vscode' })).toContain('>Install MCP in VS Code</text>')
    expect(mcpInstallBadge({ label: 'Add it' })).toContain('>Add it</text>')
  })

  it('keeps hex colors and drops anything that could leave the attribute', () => {
    expect(mcpInstallBadge({ color: '17171780' })).toContain('fill="#17171780"')
    const svg = mcpInstallBadge({ color: 'fff"/><script>', textColor: '#fff', borderColor: 'red' })
    expect(svg).not.toContain('<script>')
    expect(svg).toContain('fill="#171717"')
    expect(svg).toContain('fill="#ffffff"')
    expect(svg).toContain('stroke="#404040"')
  })

  it('escapes the label', () => {
    expect(mcpInstallBadge({ label: '<b>"x"</b>' })).toContain(
      '>&lt;b&gt;&quot;x&quot;&lt;/b&gt;</text>',
    )
  })

  it('leaves the icon out when asked', () => {
    expect(mcpInstallBadge({ icon: false })).not.toContain('<path')
    expect(mcpInstallBadge()).toContain('<path')
  })
})

describe('mcpServerCardHandler', () => {
  const server = {
    name: 'docs',
    version: '2.1.0',
    title: 'Docs',
    description: 'x'.repeat(120),
    websiteUrl: 'https://example.com/docs',
  }
  const serve = mcpServerCardHandler({ server }, '/admin/mcp')

  it('builds a schema-valid card from the endpoint identity and the request host', async () => {
    const response = await serve(
      new H3Event(new Request('https://mcp.example.com/admin/mcp/server-card')),
    )
    expect(response.headers.get('content-type')).toBe('application/mcp-server-card+json')
    expect(response.headers.get('access-control-allow-origin')).toBe('*')
    expect(response.headers.get('cache-control')).toBe('public, max-age=3600')
    expect(await response.json()).toEqual({
      $schema: 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
      name: 'com.example.mcp/admin-mcp',
      version: '2.1.0',
      description: `${'x'.repeat(99)}…`,
      title: 'Docs',
      websiteUrl: 'https://example.com/docs',
      remotes: [{ type: 'streamable-http', url: 'https://mcp.example.com/admin/mcp' }],
    })
  })

  it('answers a matching If-None-Match with 304 and no body', async () => {
    const url = 'https://mcp.example.com/admin/mcp/server-card'
    const etag = (await serve(new H3Event(new Request(url)))).headers.get('etag')!
    const cached = await serve(
      new H3Event(new Request(url, { headers: { 'if-none-match': `"stale", ${etag}` } })),
    )
    expect(cached.status).toBe(304)
    expect(cached.headers.get('etag')).toBe(etag)
    expect(await cached.text()).toBe('')

    // Another host yields another card, so it must not validate against this tag.
    const other = await serve(
      new H3Event(
        new Request('https://other.example.org/admin/mcp/server-card', {
          headers: { 'if-none-match': etag },
        }),
      ),
    )
    expect(other.status).toBe(200)
  })

  it('reads the origin from a Nitro 2 event', async () => {
    const response = await serve({
      node: {
        req: { url: '/admin/mcp/server-card', [Symbol.asyncIterator]: async function* () {} },
        res: { once: () => {} },
      },
      method: 'GET',
      headers: new Headers({ host: 'localhost:3000' }),
      context: {},
    })
    expect(await response.json()).toMatchObject({
      name: 'localhost/admin-mcp',
      remotes: [{ url: 'http://localhost:3000/admin/mcp' }],
    })
  })
})

describe('mcpAiCatalogHandler', () => {
  it('lists the card of each route on the request origin', async () => {
    const response = await mcpAiCatalogHandler(['/mcp', '/team/mcp'])(
      new H3Event(new Request('https://example.com/.well-known/ai-catalog.json')),
    )
    expect(response.headers.get('content-type')).toBe('application/ai-catalog+json')
    expect(await response.json()).toEqual({
      specVersion: '1.0',
      entries: [
        {
          identifier: 'urn:air:example.com:mcp:mcp',
          type: 'application/mcp-server-card+json',
          url: 'https://example.com/mcp/server-card',
        },
        {
          identifier: 'urn:air:example.com:mcp:team-mcp',
          type: 'application/mcp-server-card+json',
          url: 'https://example.com/team/mcp/server-card',
        },
      ],
    })
  })
})
