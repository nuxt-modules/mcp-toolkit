import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHooks } from 'hookable'
import {
  createMcpHandler,
  defineMcpObserver,
  defineMcpServer,
  defineMcpTool,
  mcpHooksObserver,
} from '../src/runtime/index.ts'
import * as Sentry from '@sentry/core'
import { ServerRuntimeClient } from '@sentry/core/server'
import { feedback, sentry } from '../src/runtime/feedback.ts'
import { auditMcpHandler, createMcpTestClient, textOf } from '../src/testing/index.ts'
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
    expect(tool?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    })
    expect(tool?.outputSchema).toMatchObject({
      type: 'object',
      properties: { message: { type: 'string' } },
      required: ['message'],
      additionalProperties: false,
    })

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

    expect(result.structuredContent).toEqual({
      message: expect.stringMatching(/^Feedback recorded/),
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
  })

  it('reads tool_name when toolName is omitted', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const { reports, client: connecting } = serve()
    await using client = await connecting
    for (const args of [
      { tool_name: 'refund-order' },
      { toolName: 'ping', tool_name: 'refund-order' },
    ])
      await client.callTool({
        name: 'send-feedback',
        arguments: { kind: 'confusing', summary: 'The description is unclear.', ...args },
      })
    expect(reports.map((report) => report.toolName)).toEqual(['refund-order', 'ping'])
    expect(reports[0]).toMatchObject({ tool: { exists: true } })
    expect(reports[0]).not.toHaveProperty('tool_name')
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

    expect(textOf(failed)).toMatch(/failed on the server\.[\s\S]*report it with `send-feedback`/)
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

  it('drops reports past the loop guard for the rest of the window, whoever sends them', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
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
    expect(console.warn).toHaveBeenCalledTimes(1)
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
    const payload = JSON.parse(String(delivered?.[1]?.body))
    expect(payload).toMatchObject({
      kind: 'praise',
      summary: 'ping is fast.',
      server: { name: 'orders' },
    })
    expect(payload).not.toHaveProperty('subject')
    expect(payload).not.toHaveProperty('sessionId')
    vi.unstubAllEnvs()
  })

  it('skips the webhook with a warning when its URL variable is not set', async () => {
    vi.stubEnv('FEEDBACK_WEBHOOK_URL', '')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetch = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal('fetch', fetch)
    const { reports, client: connecting } = serve({
      webhook: { url: { env: 'FEEDBACK_WEBHOOK_URL' } },
    })
    await using client = await connecting
    const result = await client.callTool({
      name: 'send-feedback',
      arguments: { kind: 'idea', summary: 'Add dry runs.' },
    })
    expect(result.isError).toBeFalsy()
    expect(reports).toHaveLength(1)
    expect(fetch).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/FEEDBACK_WEBHOOK_URL/))
    vi.unstubAllEnvs()
  })

  it('sends reports to Sentry User Feedback through the app SDK', async () => {
    const sent: unknown[] = []
    const sentryClient = new ServerRuntimeClient({
      dsn: 'https://key@o1.ingest.sentry.io/1',
      integrations: [],
      stackParser: Sentry.createStackParser(),
      transport: () => ({
        send: async (envelope) => {
          Sentry.forEachEnvelopeItem(envelope, ([, payload], type) => {
            if (type === 'feedback') sent.push(payload)
          })
          return {}
        },
        flush: async () => true,
      }),
    })
    Sentry.setCurrentClient(sentryClient)
    sentryClient.init()

    const { client: connecting } = serve({ send: sentry(Sentry) })
    await using client = await connecting
    await client.callTool({
      name: 'send-feedback',
      arguments: {
        kind: 'broken',
        impact: 'blocked',
        toolName: 'refund-order',
        summary: 'refund-order fails for every order.',
        details: 'It answered "database unavailable" three times.',
      },
    })
    await sentryClient.flush()
    Sentry.getCurrentScope().setClient(undefined)

    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      contexts: {
        feedback: {
          message:
            '[broken, blocked] refund-order fails for every order.\n\nIt answered "database unavailable" three times.',
          source: 'mcp',
        },
      },
      tags: {
        'mcp.feedback.kind': 'broken',
        'mcp.feedback.impact': 'blocked',
        'mcp.tool.name': 'refund-order',
        'mcp.server.name': 'orders',
      },
    })
    expect(sent[0]).not.toHaveProperty('user')
  })

  it('logs a Sentry destination with no initialised client and still records the report', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { reports, client: connecting } = serve({ send: sentry(Sentry) })
    await using client = await connecting
    const result = await client.callTool({
      name: 'send-feedback',
      arguments: { kind: 'idea', summary: 'Add dry runs.' },
    })
    expect(result.isError).toBeFalsy()
    expect(reports).toHaveLength(1)
    expect(error).toHaveBeenCalledWith(
      expect.stringMatching(/destination failed/),
      expect.objectContaining({ message: 'Sentry is not initialised.' }),
    )
  })

  it('accepts feedback: true and feedback: false on createMcpHandler and defineMcpServer', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const reports: McpFeedbackReport[] = []
    const enabled = createMcpHandler({
      ...defineMcpServer({ name: 'orders', feedback: true }),
      tools,
      observers: [
        defineMcpObserver({ name: 'test', feedback: (report) => void reports.push(report) }),
      ],
    })
    await using client = await createMcpTestClient(enabled)

    const { tools: listed } = await client.listTools()
    expect(listed.some((entry) => entry.name === 'send-feedback')).toBe(true)

    const result = await client.callTool({
      name: 'send-feedback',
      arguments: { kind: 'idea', summary: 'Add batch refunds.' },
    })
    expect(result.isError).toBeFalsy()
    expect(reports).toHaveLength(1)
    expect(reports[0]).toMatchObject({ kind: 'idea', summary: 'Add batch refunds.' })

    expect(textOf(await client.callTool({ name: 'refund-order' }))).toMatch(
      /report it with `send-feedback`/,
    )

    // `feedback: false` in defineMcpServer overrides an earlier feature (e.g. a module default).
    const disabled = createMcpHandler({
      feedback: feedback(),
      ...defineMcpServer({ feedback: false }),
      tools,
    })
    await using offClient = await createMcpTestClient(disabled)

    const { tools: offListed } = await offClient.listTools()
    expect(offListed.some((entry) => entry.name === 'send-feedback')).toBe(false)
    expect(textOf(await offClient.callTool({ name: 'refund-order' }))).not.toMatch(/send-feedback/)
  })

  it('refuses a literal credential from untyped config', () => {
    const options: McpFeedbackOptions = JSON.parse(
      '{"webhook":{"url":{"value":"https://hooks.example.com"}}}',
    )
    expect(() => feedback(options)).toThrow(/never written into the build/)
  })

  it.each(['modern', 'legacy'] as const)(
    'passes auditMcpHandler in strict mode with a compact schema on %s',
    async (era) => {
      const handler = createMcpHandler({ name: 'orders', feedback: true })
      const report = await auditMcpHandler(handler, { era, strict: true })
      expect(report.ok).toBe(true)
      expect(report.issues).toEqual([])

      await using client = await createMcpTestClient(handler, { era })
      const { tools: listed } = await client.listTools()
      const tool = listed.find((entry) => entry.name === 'send-feedback')
      expect(tool?.description?.length).toBeLessThanOrEqual(220)
      expect(
        new TextEncoder().encode(JSON.stringify(tool?.inputSchema)).byteLength,
      ).toBeLessThanOrEqual(800)
    },
  )
})
