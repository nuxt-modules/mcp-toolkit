import { describe, expect, it } from 'vitest'
import { createMcpHandler, defineMcpTool } from '../src/runtime/index.ts'
import { createMcpTestClient, textOf } from '../src/testing/index.ts'
import type { McpHandler, McpHandlerOptions } from '../src/runtime/index.ts'

const tools = [defineMcpTool({ name: 'ping', handler: () => 'pong' })]
// What Chrome sends when the URL is typed in the address bar.
const PAGE_LOAD = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'

function serve(options: McpHandlerOptions) {
  return createMcpHandler({ tools, ...options })
}

function visit(handler: McpHandler, init: RequestInit = { headers: { accept: PAGE_LOAD } }) {
  return handler.fetch(new Request('http://localhost/mcp', init))
}

describe('a browser opening the endpoint', () => {
  it('is redirected to `browserRedirect`, before authentication', async () => {
    const handler = serve({ browserRedirect: '/docs/mcp', auth: { tokens: ['secret'] } })

    for (const method of ['GET', 'HEAD']) {
      const response = await visit(handler, { method, headers: { accept: PAGE_LOAD } })
      expect(response.status).toBe(302)
      expect(response.headers.get('location')).toBe('/docs/mcp')
      expect(response.headers.get('vary')).toBe('Accept')
    }
  })

  it('is redirected to `websiteUrl` unless `browserRedirect` says otherwise', async () => {
    const websiteUrl = 'https://docs.example.com/mcp'
    const location = async (options: McpHandlerOptions) => {
      // Without a redirect the engine refuses the page load: `406` on h3-mcp, `405` on the SDK.
      const response = await visit(serve(options))
      await response.body?.cancel()
      return response.headers.get('location')
    }

    expect(await location({ websiteUrl })).toBe(websiteUrl)
    expect(await location({ websiteUrl, browserRedirect: '/start' })).toBe('/start')
    expect(await location({ websiteUrl, browserRedirect: false })).toBeNull()
    // `websiteUrl` is metadata first: one that is no redirect target only skips the redirect.
    expect(await location({ websiteUrl: 'mailto:team@example.com' })).toBeNull()
    expect(await location({})).toBeNull()
  })

  it.each([
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    'javascript:alert(1)',
    'evil.example',
    'ftp://files.example.com',
    '/docs/café',
    '',
  ])('refuses %j, which browsers would not read as a page here', (browserRedirect) => {
    expect(() => serve({ browserRedirect })).toThrow(
      expect.objectContaining({ id: 'mcp.INVALID_BROWSER_REDIRECT' }),
    )
  })

  it.each(['/', '/docs?from=mcp#setup', '/docs/caf%C3%A9', 'http://localhost:3000/docs'])(
    'accepts %j',
    (browserRedirect) => {
      expect(() => serve({ browserRedirect })).not.toThrow()
    },
  )
})

describe('MCP traffic on an endpoint with a browser redirect', () => {
  const handler = serve({ browserRedirect: '/docs/mcp' })

  it.each(['modern', 'legacy'] as const)('reaches %s clients unchanged', async (era) => {
    await using client = await createMcpTestClient(handler, { era })
    expect(textOf(await client.callTool({ name: 'ping' }))).toBe('pong')
  })

  it.each([
    ['GET', 'text/event-stream'],
    ['GET', 'text/html, text/event-stream'],
    ['GET', '*/*'],
    ['GET', 'application/json'],
    ['GET', undefined],
    ['POST', PAGE_LOAD],
    ['DELETE', PAGE_LOAD],
    ['OPTIONS', PAGE_LOAD],
  ])('serves %s with Accept %s itself', async (method, accept) => {
    const response = await visit(handler, { method, headers: accept ? { accept } : {} })
    await response.body?.cancel()
    expect(response.status).not.toBe(302)
    expect(response.headers.has('location')).toBe(false)
  })
})
