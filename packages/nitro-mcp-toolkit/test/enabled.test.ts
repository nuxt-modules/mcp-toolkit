import { describe, expect, it } from 'vitest'
import {
  MODERN_PROTOCOL_VERSION,
  createMcpHandler,
  createMcpOAuth,
  defineMcpObserver,
  defineMcpTool,
} from '../src/runtime/index.ts'
import { createMcpTestClient } from '../src/testing/index.ts'
import type { McpAuthDecision, McpHandlerOptions } from '../src/runtime/index.ts'

const roles: Record<string, string> = { ada: 'admin', bob: 'member', eve: 'contractor' }

const purge = defineMcpTool({
  name: 'purge',
  enabled: (event) => event.context.oauth?.role === 'admin',
  handler: () => 'purged',
})
const payroll = defineMcpTool({ name: 'payroll', tags: ['internal'], handler: () => 'paid' })
const ping = defineMcpTool({ name: 'ping', handler: () => 'pong' })

/** The bearer token is the user id; `eve` is not an employee. */
function serve(options: Partial<McpHandlerOptions> = {}) {
  return createMcpHandler({
    name: 'test',
    version: '1.0.0',
    auth: {
      schemes: ['bearer'],
      validate: (credential, event) => {
        event.context.oauth = { sub: credential.token, role: roles[credential.token] }
        return credential.token in roles
      },
    },
    toolEnabled: (tool, event) =>
      !tool.tags?.includes('internal') || event.context.oauth?.role !== 'contractor',
    tools: [purge, payroll, ping],
    ...options,
  })
}

function as(
  handler: ReturnType<typeof createMcpHandler>,
  user: string,
  options: { era?: 'modern' | 'legacy'; headers?: Record<string, string> } = {},
) {
  return createMcpTestClient(handler, {
    era: options.era,
    headers: { authorization: `Bearer ${user}`, ...options.headers },
  })
}

const names = async (client: Awaited<ReturnType<typeof as>>) =>
  (await client.listTools()).tools.map((tool) => tool.name)

describe.each(['modern', 'legacy'] as const)(
  'enabled and toolEnabled on the %s revision',
  (era) => {
    const handler = serve()

    it('lists a tool only when both the tool and the server enable it', async () => {
      await using ada = await as(handler, 'ada', { era })
      await using bob = await as(handler, 'bob', { era })
      await using eve = await as(handler, 'eve', { era })

      expect(await names(ada)).toEqual(['purge', 'payroll', 'ping'])
      expect(await names(bob)).toEqual(['payroll', 'ping'])
      expect(await names(eve)).toEqual(['ping'])
    })

    it('answers a hidden tool like one that does not exist', async () => {
      await using eve = await as(handler, 'eve', { era })

      await expect(eve.callTool({ name: 'purge', arguments: {} })).rejects.toThrow(/Tool not found/)
      await expect(eve.callTool({ name: 'payroll', arguments: {} })).rejects.toThrow(
        /Tool not found/,
      )
      await expect(eve.callTool({ name: 'nope', arguments: {} })).rejects.toThrow(/Tool not found/)
    })

    it('still serves the tools a caller has', async () => {
      await using ada = await as(handler, 'ada', { era })

      expect(await ada.callTool({ name: 'purge', arguments: {} })).toMatchObject({
        content: [{ type: 'text', text: 'purged' }],
      })
    })
  },
)

describe('enabled and X-MCP-Tools', () => {
  const handler = serve()
  const send = (user: string | undefined) =>
    handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          ...(user ? { authorization: `Bearer ${user}` } : {}),
          'x-mcp-tools': 'ping,purge',
        },
        body: '{}',
      }),
    )

  it('treats a hidden tool in the header as unknown', async () => {
    const refused = await send('bob')
    expect(refused.status).toBe(400)
    expect(await refused.text()).toContain('Unknown MCP tool: purge')
    expect(await (await send('ada')).text()).not.toContain('Unknown MCP tool')
  })

  it('narrows the enabled tools further', async () => {
    await using ada = await as(handler, 'ada', { headers: { 'x-mcp-tools': 'purge' } })

    expect(await names(ada)).toEqual(['purge'])
  })

  it('authenticates before it answers about a name', async () => {
    expect((await send(undefined)).status).toBe(401)
  })
})

describe('enabled on an endpoint with scopes', () => {
  const handler = createMcpHandler({
    name: 'test',
    version: '1.0.0',
    oauth: createMcpOAuth({
      resource: 'https://example.com/mcp',
      issuer: ['https://auth.example.com'],
      verify: (token, event) => {
        event.context.oauth = { sub: token, scope: 'openid' }
        return true
      },
    }),
    tools: [
      defineMcpTool({
        name: 'purge',
        scopes: ['admin'],
        enabled: (event) => event.context.oauth?.sub === 'ada',
        handler: () => 'purged',
      }),
    ],
  })
  const call = (user: string) =>
    handler.fetch(
      new Request('https://example.com/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': MODERN_PROTOCOL_VERSION,
          'mcp-method': 'tools/call',
          'mcp-name': 'purge',
          authorization: `Bearer ${user}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'purge',
            arguments: {},
            _meta: {
              'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION,
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
      }),
    )

  it('refuses an enabled tool for its scope', async () => {
    const response = await call('ada')
    expect(response.status).toBe(403)
    expect(response.headers.get('www-authenticate')).toContain('insufficient_scope')
  })

  it('never reveals a hidden tool through a scope challenge', async () => {
    const response = await call('bob')
    expect(response.headers.get('www-authenticate')).toBeNull()
    expect(await response.text()).toMatch(/Tool not found/)
  })
})

describe('enabled', () => {
  it('leaves definitions as the full catalog', () => {
    expect(serve().definitions.map((definition) => definition.name)).toEqual([
      'purge',
      'payroll',
      'ping',
    ])
  })

  it('runs only for requests that list or call tools', async () => {
    let runs = 0
    const handler = serve({
      toolEnabled: () => {
        runs++
        return true
      },
    })
    await using ada = await as(handler, 'ada')
    expect(runs).toBe(0)
    await ada.listTools()
    expect(runs).toBe(3)
  })

  it('checks only the called tool for a call', async () => {
    const checked: string[] = []
    const handler = serve({
      toolEnabled: (tool) => {
        checked.push(tool.name)
        return true
      },
    })
    await using ada = await as(handler, 'ada')
    await ada.callTool({ name: 'ping', arguments: {} })
    expect(checked).toEqual(['ping'])
  })

  it('reports a call to a hidden tool to observers', async () => {
    const decisions: McpAuthDecision[] = []
    const handler = serve({
      observers: [
        defineMcpObserver({ name: 'audit', auth: (decision) => void decisions.push(decision) }),
      ],
    })
    await using eve = await as(handler, 'eve')
    await expect(eve.callTool({ name: 'payroll', arguments: {} })).rejects.toThrow()

    expect(decisions.filter((decision) => decision.stage === 'enabled')).toEqual([
      expect.objectContaining({ outcome: 'denied', subject: 'eve', kind: 'tool', name: 'payroll' }),
    ])
  })
})
