import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join, normalize } from 'pathe'
import { build as build3, createNitro as nitro3 } from 'nitro/builder'
import { build as build2, createNitro as nitro2 } from 'nitropack/core'
import mcp3 from '../src/module/index.ts'
import mcp2 from '../src/module/nitro2.ts'
import { afterEach, expect, it, vi } from 'vitest'

const toolkit = normalize(fileURLToPath(new URL('../src/runtime/index.ts', import.meta.url)))
const resource = 'http://localhost/runtime/mcp'
const accountsModule = normalize(
  fileURLToPath(new URL('../src/runtime/oauth/accounts.ts', import.meta.url)),
)

afterEach(() => {
  vi.unstubAllEnvs()
})

it.each([
  [2, 'inline'],
  [3, 'inline'],
  [2, 'prepared'],
  [3, 'prepared'],
] as const)(
  'serves runtime OAuth discovery and authorization in built Nitro %s, %s in the index',
  async (version, style) => {
    // Read when the built handler starts; the resource defaults to the route on this origin.
    vi.stubEnv('NITRO_PUBLIC_SITE_URL', 'http://localhost')
    const issuer = createServer((request, response) => {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ issuer: 'http://127.0.0.1', path: request.url }))
    })
    issuer.listen(0, '127.0.0.1')
    await once(issuer, 'listening')
    const issuerAddress = issuer.address()
    if (!issuerAddress || typeof issuerAddress === 'string') throw new Error('Missing issuer port')
    const issuerUrl = `http://127.0.0.1:${issuerAddress.port}`
    const root = normalize(await realpath(await mkdtemp(join(tmpdir(), 'mcp-oauth-build-'))))
    await mkdir(join(root, 'server/mcp/tools'), { recursive: true })
    await writeFile(
      join(root, 'server/mcp/index.ts'),
      `
import { defineMcpServer, createMcpOAuth } from ${JSON.stringify(toolkit)}
const options = {
  ${style === 'prepared' ? `resource: ${JSON.stringify(resource)}, ` : ''}issuer: ${JSON.stringify(issuerUrl)},
  verify(token, event) {
    if (!['member', 'outsider'].includes(token)) return false
    event.context.oauth = { sub: token, scope: 'read' }
    return true
  },
}
export default defineMcpServer({
  oauth: ${style === 'prepared' ? 'createMcpOAuth(options)' : 'options'},
  authorize: identity => identity.sub === 'member',
})
`,
    )
    await writeFile(
      join(root, 'server/mcp/tools/who.ts'),
      `
import { defineMcpTool } from ${JSON.stringify(toolkit)}
export default defineMcpTool({ scopes: ['read'], handler: event => event.context.oauth.sub })
`,
    )
    const config = { rootDir: root, dev: false, alias: { 'nitro-mcp-toolkit': toolkit } }
    const moduleOptions = { route: '/runtime/mcp' }
    async function start() {
      if (version === 3) {
        const nitro = await nitro3({
          ...config,
          preset: 'standard',
          modules: [mcp3(moduleOptions)],
        })
        await build3(nitro)
        const entry: { default: { fetch: (request: Request) => Promise<Response> } } = await import(
          `${nitro.options.output.serverDir}/index.mjs`
        )
        return { fetch: entry.default.fetch, close: () => nitro.close() }
      }
      const nitro = await nitro2({
        ...config,
        preset: 'node-listener',
        modules: [mcp2(moduleOptions)],
      })
      await build2(nitro)
      const entry: { listener: Parameters<typeof createServer>[0] } = await import(
        `${nitro.options.output.serverDir}/index.mjs`
      )
      const server = createServer(entry.listener)
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Missing fixture port')
      return {
        fetch: (request: Request) =>
          fetch(
            new Request(
              `http://127.0.0.1:${address.port}${new URL(request.url).pathname}`,
              request,
            ),
          ),
        async close() {
          server.closeAllConnections()
          await new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve())),
          )
          await nitro.close()
        },
      }
    }
    const server = await start()
    try {
      const metadata = await server.fetch(
        new Request('http://localhost/.well-known/oauth-protected-resource/runtime/mcp', {
          headers: { host: 'attacker.example', 'x-forwarded-host': 'attacker.example' },
        }),
      )
      expect(await metadata.json()).toMatchObject({
        resource,
        authorization_servers: [issuerUrl],
      })
      // Configured in the server index, which used to leave this route unmounted.
      const authorizationServer = await server.fetch(
        new Request('http://localhost/.well-known/oauth-authorization-server'),
      )
      expect(authorizationServer.status).toBe(200)
      expect(await authorizationServer.json()).toEqual({
        issuer: 'http://127.0.0.1',
        path: '/.well-known/oauth-authorization-server',
      })
      for (const revision of ['2025-11-25', '2026-07-28']) {
        for (const [token, status] of [
          ['', 401],
          ['invalid', 401],
          ['outsider', 403],
          ['member', 200],
        ] as const) {
          const response = await server.fetch(
            new Request(resource, {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                accept: 'application/json, text/event-stream',
                'mcp-protocol-version': revision,
                ...(token ? { authorization: `Bearer ${token}` } : {}),
              },
              body: JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: { name: 'who', arguments: {} },
              }),
            }),
          )
          expect(response.status).toBe(status)
          if (status === 401)
            expect(response.headers.get('www-authenticate')).toContain('resource_metadata=')
          if (status === 200) expect(await response.text()).toContain('member')
          else await response.body?.cancel()
        }
      }
    } finally {
      await server.close()
      issuer.close()
      await rm(root, { recursive: true, force: true })
    }
  },
  60_000,
)

it.each([2, 3] as const)(
  "signs the app's own users in with accounts() from the index in built Nitro %s",
  async (version) => {
    vi.stubEnv('NITRO_PUBLIC_SITE_URL', 'http://localhost')
    vi.stubEnv('NITRO_MCP_OAUTH_SECRET', 's'.repeat(32))
    const root = normalize(await realpath(await mkdtemp(join(tmpdir(), 'mcp-accounts-build-'))))
    await mkdir(join(root, 'server/mcp/tools'), { recursive: true })
    await writeFile(
      join(root, 'server/mcp/index.ts'),
      `
import { defineMcpServer } from ${JSON.stringify(toolkit)}
import { accounts } from ${JSON.stringify(accountsModule)}
export default defineMcpServer({
  oauth: accounts({
    login: '/login',
    user: (event) => {
      const sub = event.req.headers.get('cookie')?.match(/app-session=(\\w+)/)?.[1]
      return sub ? { sub } : undefined
    },
  }),
})
`,
    )
    await writeFile(
      join(root, 'server/mcp/tools/who.ts'),
      `
import { defineMcpTool } from ${JSON.stringify(toolkit)}
export default defineMcpTool({ scopes: ['read'], handler: event => event.context.oauth.sub })
`,
    )
    const config = { rootDir: root, dev: false, alias: { 'nitro-mcp-toolkit': toolkit } }
    const moduleOptions = { route: '/runtime/mcp' }
    let fetchApp: (request: Request) => Promise<Response>
    let close: () => Promise<void>
    if (version === 3) {
      const nitro = await nitro3({ ...config, preset: 'standard', modules: [mcp3(moduleOptions)] })
      await build3(nitro)
      const entry: { default: { fetch: (request: Request) => Promise<Response> } } = await import(
        `${nitro.options.output.serverDir}/index.mjs`
      )
      fetchApp = entry.default.fetch
      close = () => nitro.close()
    } else {
      const nitro = await nitro2({
        ...config,
        preset: 'node-listener',
        modules: [mcp2(moduleOptions)],
      })
      await build2(nitro)
      const entry: { listener: Parameters<typeof createServer>[0] } = await import(
        `${nitro.options.output.serverDir}/index.mjs`
      )
      const server = createServer(entry.listener)
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('Missing fixture port')
      fetchApp = (request) => {
        const url = new URL(request.url)
        return fetch(
          new Request(`http://127.0.0.1:${address.port}${url.pathname}${url.search}`, request),
          { redirect: 'manual' },
        )
      }
      close = async () => {
        server.closeAllConnections()
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        )
        await nitro.close()
      }
    }

    const jar = new Map([['app-session', 'alice']])
    async function browse(request: Request): Promise<Response> {
      request.headers.set('cookie', [...jar].map(([name, value]) => `${name}=${value}`).join('; '))
      const response = await fetchApp(request)
      for (const cookie of response.headers.getSetCookie()) {
        const [pair = ''] = cookie.split('; ')
        jar.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1))
      }
      return response
    }

    try {
      const metadata = await fetchApp(
        new Request('http://localhost/.well-known/oauth-authorization-server/runtime/mcp'),
      )
      expect(await metadata.json()).toMatchObject({
        issuer: resource,
        authorization_endpoint: `${resource}/oauth/authorize`,
        scopes_supported: ['read'],
      })
      const protectedResource = await fetchApp(
        new Request('http://localhost/.well-known/oauth-protected-resource/runtime/mcp'),
      )
      expect(await protectedResource.json()).toMatchObject({ authorization_servers: [resource] })

      const redirect = 'https://client.example/callback'
      const registered = await fetchApp(
        new Request(`${resource}/oauth/register`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ client_name: 'Test', redirect_uris: [redirect] }),
        }),
      )
      expect(registered.status).toBe(201)
      const { client_id: clientId } = (await registered.json()) as { client_id: string }

      const verifier = 'v'.repeat(43)
      const digest = new Uint8Array(
        await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
      )
      const challenge = Buffer.from(digest).toString('base64url')
      const authorize = new URL(`${resource}/oauth/authorize`)
      authorize.search = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirect,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: 'xyz',
      }).toString()
      const page = await browse(new Request(authorize))
      expect(page.status).toBe(200)
      const html = await page.text()
      const field = (name: string) => html.match(new RegExp(`name="${name}" value="([^"]+)"`))![1]!
      expect(html).toContain('action="/runtime/mcp/oauth/authorize"')

      const approved = await browse(
        new Request(`${resource}/oauth/authorize`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            request: field('request'),
            csrf: field('csrf'),
            action: 'approve',
          }),
        }),
      )
      expect(approved.status).toBe(302)
      const code = new URL(approved.headers.get('location')!).searchParams.get('code')!

      const tokens = await fetchApp(
        new Request(`${resource}/oauth/token`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirect,
            code_verifier: verifier,
            client_id: clientId,
          }),
        }),
      )
      const { access_token: accessToken } = (await tokens.json()) as { access_token: string }

      for (const revision of ['2025-11-25', '2026-07-28']) {
        const response = await fetchApp(
          new Request(resource, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
              'mcp-protocol-version': revision,
              authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: { name: 'who', arguments: {} },
            }),
          }),
        )
        expect(response.status).toBe(200)
        expect(await response.text()).toContain('alice')
      }
    } finally {
      await close()
      await rm(root, { recursive: true, force: true })
    }
  },
  60_000,
)
