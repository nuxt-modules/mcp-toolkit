import { beforeEach, describe, expect, it, vi } from 'vitest'

let currentBaseURL = '/'
let currentServers: { key: string, route: string, llms: boolean, load: () => Promise<{ name: string }> }[] = []

vi.mock('nuxt/server', () => ({
  defineEventHandler: (handler: unknown) => handler,
  getQuery: (event: { url: URL }) => Object.fromEntries(event.url.searchParams.entries()),
  getRequestURL: (event: { url: URL, req: { headers: Headers } }, options?: { xForwardedProto?: boolean }) => {
    const url = new URL(event.url)
    if (options?.xForwardedProto) {
      const forwarded = event.req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
      if (forwarded === 'https' || forwarded === 'http') url.protocol = `${forwarded}:`
    }
    return url
  },
  useRuntimeConfig: () => ({ app: { baseURL: currentBaseURL } }),
}))

vi.mock('#nuxt-mcp-toolkit/config.mjs', () => ({
  get default() {
    return currentServers
  },
}))

const { default: handler } = await import('../src/runtime/server/mcp/deeplink')

interface TestEvent {
  url: URL
  req: { headers: Headers }
  res: { headers: Headers }
}

function makeEvent(url: string, headers?: HeadersInit): TestEvent {
  return { url: new URL(url), req: { headers: new Headers(headers) }, res: { headers: new Headers() } }
}

function parseVscodeConfig(html: string): { name: string, type: string, url: string } {
  const match = html.match(/href="vscode:mcp\/install\?([^"]+)"/)
  expect(match).not.toBeNull()
  return JSON.parse(decodeURIComponent(match![1]!))
}

describe('deeplink handler app.baseURL handling', () => {
  beforeEach(() => {
    currentBaseURL = '/'
    currentServers = [
      { key: 'default', route: '/mcp', llms: true, load: async () => ({ name: 'Docs MCP' }) },
      { key: 'docs', route: '/docs/mcp', llms: true, load: async () => ({ name: 'Nested Docs MCP' }) },
    ]
  })

  it('uses the root route when app.baseURL is /', async () => {
    const html = await handler(makeEvent('https://example.com/mcp/deeplink?ide=vscode') as never)
    expect(parseVscodeConfig(String(html))).toEqual({
      name: 'Docs MCP',
      type: 'http',
      url: 'https://example.com/mcp',
    })
  })

  it('prepends app.baseURL when Nitro 2 strips it from event.url.pathname', async () => {
    currentBaseURL = '/docs/'
    const html = await handler(makeEvent('https://example.com/mcp/deeplink?ide=vscode') as never)
    expect(parseVscodeConfig(String(html))).toEqual({
      name: 'Docs MCP',
      type: 'http',
      url: 'https://example.com/docs/mcp',
    })
  })

  it('strips app.baseURL before server lookup when Nitro 3 keeps it on event.url.pathname', async () => {
    currentBaseURL = '/docs/'
    const html = await handler(makeEvent('https://example.com/docs/mcp/deeplink?ide=vscode') as never)
    expect(parseVscodeConfig(String(html))).toEqual({
      name: 'Docs MCP',
      type: 'http',
      url: 'https://example.com/docs/mcp',
    })
  })

  it('matches a server route that shares a prefix with app.baseURL on both Nitro 2 and Nitro 3', async () => {
    currentBaseURL = '/docs'

    const nitro2 = await handler(makeEvent('https://example.com/docs/mcp/deeplink?ide=vscode') as never)
    expect(parseVscodeConfig(String(nitro2))).toEqual({
      name: 'Docs MCP',
      type: 'http',
      url: 'https://example.com/docs/mcp',
    })

    // When only `/docs/mcp` is mounted (not `/mcp`), a stripped Nitro 2 pathname
    // still resolves to `/docs/mcp` instead of failing lookup.
    currentServers = [
      { key: 'docs', route: '/docs/mcp', llms: true, load: async () => ({ name: 'Nested Docs MCP' }) },
    ]
    const nitro2Nested = await handler(makeEvent('https://example.com/docs/mcp/deeplink?ide=vscode') as never)
    expect(parseVscodeConfig(String(nitro2Nested))).toEqual({
      name: 'Nested Docs MCP',
      type: 'http',
      url: 'https://example.com/docs/docs/mcp',
    })

    const nitro3Nested = await handler(makeEvent('https://example.com/docs/docs/mcp/deeplink?ide=vscode') as never)
    expect(parseVscodeConfig(String(nitro3Nested))).toEqual({
      name: 'Nested Docs MCP',
      type: 'http',
      url: 'https://example.com/docs/docs/mcp',
    })
  })

  it('treats relative ./ baseURL as root', async () => {
    currentBaseURL = './'
    const html = await handler(makeEvent('https://example.com/mcp/deeplink?ide=vscode') as never)
    expect(parseVscodeConfig(String(html))).toEqual({
      name: 'Docs MCP',
      type: 'http',
      url: 'https://example.com/mcp',
    })
  })

  it('redirects unknown ide values under app.baseURL', async () => {
    currentBaseURL = '/docs/'
    const response = await handler(makeEvent('https://example.com/docs/mcp/deeplink?ide=unknown') as never)
    expect(response).toBeInstanceOf(Response)
    expect((response as Response).status).toBe(302)
    expect((response as Response).headers.get('location')).toBe('/docs/')
  })

  it('uses x-forwarded-proto when building the install URL behind a proxy', async () => {
    const html = await handler(makeEvent('http://example.com/mcp/deeplink?ide=vscode', {
      'x-forwarded-proto': 'https, http',
    }) as never)
    expect(parseVscodeConfig(String(html))).toEqual({
      name: 'Docs MCP',
      type: 'http',
      url: 'https://example.com/mcp',
    })
  })
})
