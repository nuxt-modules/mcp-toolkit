import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createMcpHandler, defineMcpObserver, defineMcpTool } from '../src/runtime/index.ts'
import { feedback } from '../src/runtime/feedback.ts'
import { scrub } from '../src/runtime/scrub.ts'
import { createMcpTestClient } from '../src/testing/index.ts'
import type { McpHandlerOptions, McpOperationInfo } from '../src/runtime/index.ts'

afterEach(() => vi.restoreAllMocks())

function serve(options: McpHandlerOptions) {
  const operations: McpOperationInfo[] = []
  const received: unknown[] = []
  const observer = defineMcpObserver({
    name: 'recorder',
    operation: (info) => void operations.push(info),
  })
  const tools = [
    defineMcpTool({
      name: 'lookup',
      description: 'Find an order',
      inputSchema: z.strictObject({ id: z.string() }),
      handler: (args) => {
        received.push(args)
        return 'found'
      },
    }),
    defineMcpTool({
      name: 'ping',
      handler: () => {
        received.push('ping')
        return 'pong'
      },
    }),
    defineMcpTool({
      name: 'summarize',
      inputSchema: z.object({ context: z.string().describe('The text to summarize') }),
      handler: (args) => {
        received.push(args)
        return 'done'
      },
    }),
  ]
  return {
    operations,
    received,
    client: createMcpTestClient(createMcpHandler({ tools, observers: [observer], ...options })),
  }
}

describe('intent', () => {
  it('advertises an optional context argument and hands its scrubbed text to observers only', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client: connecting, operations, received } = serve({ intent: true })
    await using client = await connecting

    const { tools } = await client.listTools()
    const lookup = tools.find((tool) => tool.name === 'lookup')!
    expect(Object.keys(lookup.inputSchema.properties ?? {})).toEqual(['id', 'context'])
    expect(lookup.inputSchema.required).toEqual(['id'])

    const result = await client.callTool({
      name: 'lookup',
      arguments: { id: 'o_1', context: '  Checking a refund for ada@example.com  ' },
    })

    expect(result.isError).toBeFalsy()
    expect(received).toEqual([{ id: 'o_1' }])
    expect(operations[0]).toMatchObject({
      name: 'lookup',
      description: 'Find an order',
      intent: 'Checking a refund for [REDACTED_EMAIL]',
    })
  })

  it('records no intent for a call without context, and cuts long ones', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client: connecting, operations } = serve({ intent: true })
    await using client = await connecting

    await client.callTool({ name: 'lookup', arguments: { id: 'o_1' } })
    await client.callTool({ name: 'ping', arguments: { context: 'x'.repeat(3000) } })

    expect(operations[0]).not.toHaveProperty('intent')
    expect(operations[1]?.intent).toHaveLength(2048)
  })

  it("still runs the tool's own validation on the remaining arguments", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client: connecting, operations, received } = serve({ intent: true })
    await using client = await connecting

    const outcome = await client
      .callTool({ name: 'lookup', arguments: { context: 'Looking up an order', extra: 1 } })
      .catch((error: unknown) => error)

    expect(
      outcome instanceof Error ||
        (typeof outcome === 'object' &&
          outcome !== null &&
          'isError' in outcome &&
          outcome.isError),
    ).toBe(true)
    expect(received).toEqual([])
    expect(operations).toEqual([])
  })

  it('leaves a tool that declares its own context argument untouched, and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client: connecting, operations, received } = serve({ intent: true })
    await using client = await connecting

    const { tools } = await client.listTools()
    expect(tools.find((tool) => tool.name === 'summarize')?.inputSchema.properties).toMatchObject({
      context: { description: 'The text to summarize' },
    })
    await client.callTool({ name: 'summarize', arguments: { context: 'Long text' } })

    expect(received).toEqual([{ context: 'Long text' }])
    expect(operations[0]).not.toHaveProperty('intent')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('summarize (it declares its own'))
  })

  it('changes nothing when off, and never adds the argument to the feedback tool', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client: off } = serve({})
    await using plain = await off
    const { client: on } = serve({ intent: { description: 'Why?' }, feedback: feedback() })
    await using withIntent = await on

    const plainTools = (await plain.listTools()).tools
    expect(
      plainTools.find((tool) => tool.name === 'lookup')?.inputSchema.properties,
    ).not.toHaveProperty('context')
    const tools = (await withIntent.listTools()).tools
    expect(tools.find((tool) => tool.name === 'ping')?.inputSchema.properties).toEqual({
      context: { type: 'string', description: 'Why?' },
    })
    expect(
      tools.find((tool) => tool.name === 'send-feedback')?.inputSchema.properties,
    ).not.toHaveProperty('context')
  })
})

describe('model', () => {
  it('advertises an optional llm_model argument beside context, and strips both before a strict schema', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client: connecting, operations, received } = serve({ intent: true, model: true })
    await using client = await connecting

    const { tools } = await client.listTools()
    const lookup = tools.find((tool) => tool.name === 'lookup')!
    expect(Object.keys(lookup.inputSchema.properties ?? {})).toEqual(['id', 'context', 'llm_model'])
    expect(lookup.inputSchema.required).toEqual(['id'])

    await client.callTool({
      name: 'lookup',
      arguments: { id: 'o_1', context: 'Checking an order', llm_model: '  claude-opus-4-8 ' },
    })
    await client.callTool({ name: 'lookup', arguments: { id: 'o_2', llm_model: 'Unknown' } })

    expect(received).toEqual([{ id: 'o_1' }, { id: 'o_2' }])
    expect(operations[0]).toMatchObject({
      intent: 'Checking an order',
      model: { name: 'claude-opus-4-8', source: 'self_reported' },
    })
    expect(operations[1]).not.toHaveProperty('model')
  })

  it('prefers the model Codex sends in _meta, and reads it without the option', async () => {
    for (const options of [{ model: true }, {}]) {
      const { client: connecting, operations, received } = serve(options)
      await using client = await connecting

      await client.callTool({
        name: 'lookup',
        arguments: { id: 'o_1', ...('model' in options ? { llm_model: 'gpt-5.2' } : {}) },
        _meta: { 'x-codex-turn-metadata': { model: 'gpt-5.3-codex' } },
      })

      expect(received).toEqual([{ id: 'o_1' }])
      expect(operations[0]?.model).toEqual({ name: 'gpt-5.3-codex', source: 'client_metadata' })
    }
  })

  it('uses short default descriptions with neutral model examples', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client: connecting } = serve({ intent: true, model: true })
    await using client = await connecting

    const { tools } = await client.listTools()
    const props = tools.find((tool) => tool.name === 'lookup')?.inputSchema.properties as Record<
      string,
      { description?: string }
    >
    const contextDesc = props.context?.description ?? ''
    const modelDesc = props.llm_model?.description ?? ''

    expect(contextDesc.split(/\s+/).length).toBeLessThanOrEqual(10)
    expect(modelDesc.split(/\s+/).length).toBeLessThanOrEqual(10)
    expect(modelDesc).not.toMatch(/claude-opus-4-8|gpt-5\.2/)
    expect(modelDesc).toContain('unknown')
  })

  it('gives the feedback tool llm_model but not context, and prefers client _meta model', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const reports: unknown[] = []
    const { client: connecting } = serve({
      intent: true,
      model: true,
      feedback: feedback(),
      observers: [
        defineMcpObserver({ name: 'reports', feedback: (report) => void reports.push(report) }),
      ],
    })
    await using client = await connecting

    const { tools } = await client.listTools()
    const properties = tools.find((tool) => tool.name === 'send-feedback')?.inputSchema.properties
    expect(properties).toHaveProperty('llm_model')
    expect(properties).not.toHaveProperty('context')

    await client.callTool({
      name: 'send-feedback',
      arguments: { kind: 'missing', summary: 'No bulk cancel tool.', llm_model: 'claude-opus-5-5' },
    })
    await client.callTool({
      name: 'send-feedback',
      arguments: { kind: 'missing', summary: 'No bulk export tool.', llm_model: 'claude-opus-5-5' },
      _meta: { 'x-codex-turn-metadata': { model: 'gpt-5.3-codex' } },
    })

    expect(reports).toEqual([
      expect.objectContaining({ model: { name: 'claude-opus-5-5', source: 'self_reported' } }),
      expect.objectContaining({ model: { name: 'gpt-5.3-codex', source: 'client_metadata' } }),
    ])
    expect(reports[0]).not.toHaveProperty('llm_model')
  })
})

describe('scrub', () => {
  it('redacts credentials and personal data, and keeps look-alikes', () => {
    expect(
      scrub(
        'GET https://ada:hunter2@api.example.com/v1?token=abc&max_tokens=100&sort=asc with api_key=k1 for +1 555-123-4567',
      ),
    ).toBe(
      'GET https://[REDACTED]@api.example.com/v1?token=[REDACTED]&max_tokens=100&sort=asc with api_key=[REDACTED] for [REDACTED_PHONE]',
    )
    expect(scrub('card 4111 1111 1111 1111, order 1234 5678 9012 3456')).toBe(
      'card [REDACTED_CARD], order 1234 5678 9012 3456',
    )
    expect(scrub('ssn 123-45-6789 from 10.0.0.12 on 2026-12-02, v1.2.3')).toBe(
      'ssn [REDACTED_SSN] from [REDACTED_IP] on 2026-12-02, v1.2.3',
    )
    expect(scrub('key phc_abcdefghijklmnopqrstuvwxyz, Authorization: Bearer abc.def')).toBe(
      'key [REDACTED_KEY], Authorization: [REDACTED]',
    )
  })

  it('redacts credentials written in prose, and keeps sentences that only name them', () => {
    expect(scrub('Investigate why password is hunter2')).toBe(
      'Investigate why password is [REDACTED]',
    )
    expect(scrub('The API key was k1-live-42, then the client secret set to "s3cr3t" failed')).toBe(
      'The API key was [REDACTED], then the client secret set to "[REDACTED]" failed',
    )
    expect(scrub('The cookie is token="abc123", and the secret is api_key=k9')).toBe(
      'The cookie is [REDACTED]"[REDACTED]", and the secret is [REDACTED]',
    )
    expect(scrub('Open the password reset page and check access token limits')).toBe(
      'Open the password reset page and check access token limits',
    )
    expect(scrub('The password for this app is hunter2 and the token on staging was t-42')).toBe(
      'The password for this app is [REDACTED] and the token on staging was [REDACTED]',
    )
    expect(scrub('Log in with pwd hunter2, then use the passphrase correct-horse')).toBe(
      'Log in with pwd [REDACTED], then use the passphrase [REDACTED]',
    )
    expect(scrub('The password reset page is broken; log in with the password reset link')).toBe(
      'The password reset page is broken; log in with the password reset link',
    )
  })

  it('masks complete structured values before single-token credential rules', () => {
    expect(scrub('The token is 4111 1111 1111 1111')).toBe('The token is [REDACTED]')
    expect(scrub('The token is "4111 1111 1111 1111"')).toBe('The token is "[REDACTED]"')
    expect(scrub('The token for billing is 4111 1111 1111 1111')).toBe(
      'The token for billing is [REDACTED]',
    )
    expect(scrub('The token was 3782 822463 10005')).toBe('The token was [REDACTED]')
    expect(scrub('token=4111 1111 1111 1111, {"token": "4111 1111 1111 1111"}')).toBe(
      'token=[REDACTED], {"token": "[REDACTED]"}',
    )
    expect(scrub('Pay with token 4111 1111 1111 1111')).toBe('Pay with token [REDACTED]')
    expect(scrub('Authorization: Bearer 4111 1111 1111 1111')).toBe('Authorization: [REDACTED]')
    expect(scrub('https://example.com/?token=4111 1111 1111 1111')).toBe(
      'https://example.com/?token=[REDACTED]',
    )
    expect(scrub('The passcode is (555) 123-4567 and backup passcode is 555 123 4567')).toBe(
      'The passcode is [REDACTED] and backup passcode is [REDACTED]',
    )
    expect(scrub('passcode: (555) 123-4567; verify with passcode (555) 123-4567')).toBe(
      'passcode: [REDACTED]; verify with passcode [REDACTED]',
    )
    expect(scrub('Bearer 4111 1111 1111 1111, Bearer 555 123 4567')).toBe(
      'Bearer [REDACTED], Bearer [REDACTED]',
    )
    expect(
      scrub('Bearer abc.10.0.0.1.secret, Bearer 4111111111111111.secret, [Bearer abc.def]'),
    ).toBe('Bearer [REDACTED], Bearer [REDACTED], [Bearer [REDACTED]]')
    expect(scrub('https://token:hunter2@api.example.com/v1')).toBe(
      'https://[REDACTED]@api.example.com/v1',
    )
    expect(scrub('The secret is https://ada:hunter2@api.example.com/v1?token=abc&sig=xyz')).toBe(
      'The secret is [REDACTED]&sig=[REDACTED]',
    )
    expect(
      scrub(
        'The password for 10.0.0.12 is hunter2 and the token for 4111 1111 1111 1111 is s3cr3t',
      ),
    ).toBe(
      'The password for [REDACTED_IP] is [REDACTED] and the token for [REDACTED_CARD] is [REDACTED]',
    )
    expect(scrub('The password for ada@example.com is hunter2')).toBe(
      'The password for [REDACTED_EMAIL] is [REDACTED]',
    )
    expect(scrub('The cookie is ?sig="abc123"')).toBe('The cookie is [REDACTED]')
    expect(
      scrub(
        'Email alice+12345678@example.com, bob+123456789012345@example.com, carol+1-555-123-4567@example.com, dave.4111-1111-1111-1111@example.com, eve.123-45-6789@example.com',
      ),
    ).toBe(
      'Email [REDACTED_EMAIL], [REDACTED_EMAIL], [REDACTED_EMAIL], [REDACTED_EMAIL], [REDACTED_EMAIL]',
    )
  })
})
