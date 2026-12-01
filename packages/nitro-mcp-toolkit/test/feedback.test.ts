import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHooks } from 'hookable'
import {
  createMcpHandler,
  defineMcpObserver,
  defineMcpTool,
  mcpHooksObserver,
} from '../src/runtime/index.ts'
import { feedback } from '../src/runtime/feedback.ts'
import { createMcpTestClient, textOf } from '../src/testing/index.ts'
import type { McpFeedbackReport, McpHooks } from '../src/runtime/index.ts'
import type { McpFeedbackOptions } from '../src/runtime/feedback.ts'

const tools = [
  defineMcpTool({ name: 'ping', handler: () => 'pong' }),
  defineMcpTool({
    name: 'refund-order',
    handler: () => {
      throw new Error('database unavailable')
    },
  }),
  defineMcpTool({
    name: 'get-order',
    handler: () => {
      throw Object.assign(new Error('Not found'), { status: 404 })
    },
  }),
]

function serve(options: McpFeedbackOptions = {}, headers?: Record<string, string>) {
  const reports: McpFeedbackReport[] = []
  const outcomes: { name: string; result: unknown }[] = []
  const handler = createMcpHandler({
    name: 'orders',
    tools,
    feedback: feedback({ limit: false, ...options }),
    observers: [
      defineMcpObserver({
        name: 'test',
        operation: (op) => ({ end: ({ result }) => void outcomes.push({ name: op.name, result }) }),
        feedback: (report) => void reports.push(report),
      }),
    ],
  })
  return { reports, outcomes, client: createMcpTestClient(handler, headers ? { headers } : {}) }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('feedback', () => {
  it('serves send-feedback and hands observers the report with server context', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { reports, client: connecting } = serve()
    await using client = await connecting

    const { tools: listed } = await client.listTools()
    const tool = listed.find((entry) => entry.name === 'send-feedback')
    expect(tool?.inputSchema.required).toEqual(['kind', 'summary'])

    const result = await client.callTool({
      name: 'send-feedback',
      arguments: {
        kind: 'broken',
        summary: ' refund-order fails for partial refunds ',
        toolName: 'refund-order',
        details: 'Got "database unavailable" with Bearer abc.def-123 for ada@example.com',
        suggestion: '',
      },
    })

    expect(textOf(result)).toMatch(/continue the user's task/)
    expect(reports).toHaveLength(1)
    const [report] = reports
    expect(report).toMatchObject({
      kind: 'broken',
      summary: 'refund-order fails for partial refunds',
      toolName: 'refund-order',
      details: 'Got "database unavailable" with Bearer [REDACTED] for [REDACTED_EMAIL]',
      server: { name: 'orders' },
      client: { name: expect.any(String) },
      tool: { exists: true },
    })
    expect(report).not.toHaveProperty('suggestion')
    expect(report!.fingerprint).toMatch(/^[\da-f]{8}$/)
  })

  it('gives the same fingerprint to the same problem and flags unknown tools', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { reports, client: connecting } = serve()
    await using client = await connecting
    const send = (summary: string, toolName?: string) =>
      client.callTool({
        name: 'send-feedback',
        arguments: { kind: 'missing', summary, ...(toolName ? { toolName } : {}) },
      })

    await send('No tool to cancel orders.')
    await send('no tool to cancel ORDERS')
    await send('No tool to cancel orders.', 'cancel-orders')

    expect(reports[0]!.fingerprint).toBe(reports[1]!.fingerprint)
    expect(reports[2]!.fingerprint).not.toBe(reports[0]!.fingerprint)
    expect(reports[2]!.tool).toEqual({ exists: false })
  })

  it('calls the mcp:feedback hook', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const hooks = createHooks<McpHooks>()
    const seen: string[] = []
    hooks.hook('mcp:feedback', (report) => void seen.push(report.summary))
    await using client = await createMcpTestClient(
      createMcpHandler({ tools, feedback: feedback(), observers: [mcpHooksObserver(hooks)] }),
    )
    await client.callTool({
      name: 'send-feedback',
      arguments: { kind: 'idea', summary: 'Add dry runs.' },
    })
    expect(seen).toEqual(['Add dry runs.'])
  })

  it('rejects an invalid report before anything is delivered', async () => {
    const { reports, client: connecting } = serve()
    await using client = await connecting
    const result = await client.callTool({
      name: 'send-feedback',
      arguments: { kind: 'bug', summary: '  ' },
    })
    expect(result.isError).toBe(true)
    expect(textOf(result)).toMatch(/kind/)
    expect(textOf(result)).toMatch(/summary/)
    expect(reports).toEqual([])
  })

  it('points unexpected failures at the tool, leaving 4xx and observers alone', async () => {
    const { outcomes, client: connecting } = serve()
    await using client = await connecting

    const failed = await client.callTool({ name: 'refund-order' })
    const missing = await client.callTool({ name: 'get-order' })
    const fine = await client.callTool({ name: 'ping' })

    expect(textOf(failed)).toMatch(/database unavailable[\s\S]*report it with `send-feedback`/)
    expect(textOf(missing)).not.toMatch(/send-feedback/)
    expect(textOf(fine)).toBe('pong')
    const observed = outcomes.find((outcome) => outcome.name === 'refund-order')
    expect(JSON.stringify(observed?.result)).not.toMatch(/send-feedback/)
  })

  it('drops the hint when X-MCP-Tools hides the feedback tool, or hints are off', async () => {
    const hidden = serve({}, { 'x-mcp-tools': 'refund-order' })
    await using hiddenClient = await hidden.client
    expect(textOf(await hiddenClient.callTool({ name: 'refund-order' }))).not.toMatch(
      /send-feedback/,
    )

    const off = serve({ hints: false })
    await using offClient = await off.client
    expect(textOf(await offClient.callTool({ name: 'refund-order' }))).not.toMatch(/send-feedback/)
  })

  it('acknowledges reports over the limit without delivering them', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { reports, client: connecting } = serve({ limit: { max: 2, windowMs: 60_000 } })
    await using client = await connecting
    for (let index = 0; index < 3; index++) {
      const result = await client.callTool({
        name: 'send-feedback',
        arguments: { kind: 'idea', summary: `Idea ${index}` },
      })
      expect(result.isError).toBeFalsy()
    }
    expect(reports.map((report) => report.summary)).toEqual(['Idea 0', 'Idea 1'])
  })

  it('POSTs to a webhook with headers read from the environment', async () => {
    vi.stubEnv('FEEDBACK_HOOK_SECRET', 's3cret')
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    const { client: connecting } = serve({
      webhook: {
        url: 'https://hooks.example.com/feedback',
        headers: { 'x-secret': { env: 'FEEDBACK_HOOK_SECRET' } },
      },
    })
    await using client = await connecting
    await client.callTool({
      name: 'send-feedback',
      arguments: { kind: 'praise', summary: 'ping is fast.' },
    })

    const delivered = fetch.mock.calls.find(([url]) => url === 'https://hooks.example.com/feedback')
    expect(delivered?.[1]?.headers).toMatchObject({ 'x-secret': 's3cret' })
    expect(JSON.parse(String(delivered?.[1]?.body))).toMatchObject({
      kind: 'praise',
      summary: 'ping is fast.',
    })
    vi.unstubAllEnvs()
  })

  it('opens a GitHub issue, then comments on it for a repeat', async () => {
    vi.stubEnv('GITHUB_TOKEN', 'ghp_test')
    const calls: { url: string; method: string; body?: Record<string, unknown> }[] = []
    let open: number | undefined
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof globalThis.fetch>(async (input, init) => {
        const url = String(input)
        const method = init?.method ?? 'GET'
        calls.push({ url, method, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) })
        if (url.includes('/search/issues'))
          return Response.json({ items: open ? [{ number: open }] : [] })
        if (url.endsWith('/issues')) open = 7
        return Response.json({})
      }),
    )
    const { client: connecting } = serve({ github: { repo: 'acme/orders', labels: ['mcp'] } })
    await using client = await connecting
    const send = () =>
      client.callTool({
        name: 'send-feedback',
        arguments: { kind: 'broken', summary: 'refund-order fails', toolName: 'refund-order' },
      })
    await send()
    await send()

    const writes = calls.filter((call) => call.method === 'POST')
    expect(writes.map((call) => call.url)).toEqual([
      'https://api.github.com/repos/acme/orders/issues',
      'https://api.github.com/repos/acme/orders/issues/7/comments',
    ])
    expect(writes[0]!.body).toMatchObject({
      title: 'refund-order fails',
      labels: ['agent-feedback', 'broken', 'mcp'],
    })
    vi.unstubAllEnvs()
  })

  it('skips GitHub with a warning when no token is set', async () => {
    vi.stubEnv('GITHUB_TOKEN', '')
    vi.stubEnv('GH_TOKEN', '')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetch = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal('fetch', fetch)
    const { reports, client: connecting } = serve({ github: { repo: 'acme/orders' } })
    await using client = await connecting
    const result = await client.callTool({
      name: 'send-feedback',
      arguments: { kind: 'idea', summary: 'Add dry runs.' },
    })
    expect(result.isError).toBeFalsy()
    expect(reports).toHaveLength(1)
    expect(fetch).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/GITHUB_TOKEN or GH_TOKEN/))
    vi.unstubAllEnvs()
  })

  it('refuses a literal credential from untyped config', () => {
    const options: McpFeedbackOptions = JSON.parse(
      '{"github":{"repo":"acme/orders","token":"ghp_literal"}}',
    )
    expect(() => feedback(options)).toThrow(/never written into the build/)
  })
})
