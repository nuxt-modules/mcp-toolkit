import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createMcpHandler, defineMcpObserver, defineMcpTool } from '../src/runtime/index.ts'
import { feedback } from '../src/runtime/feedback.ts'
import { scrub } from '../src/runtime/scrub.ts'
import { createMcpTestClient } from '../src/testing/index.ts'
import { onSdk } from './helpers/engine.ts'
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

  it('skips both context and llm_model on the feedback tool, while keeping client _meta model', async () => {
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
    expect(properties).not.toHaveProperty('llm_model')
    expect(properties).not.toHaveProperty('context')

    await client.callTool({
      name: 'send-feedback',
      arguments: { kind: 'missing', summary: 'No bulk cancel tool.' },
      _meta: { 'x-codex-turn-metadata': { model: 'gpt-5.3-codex' } },
    })

    expect(reports).toEqual([
      expect.objectContaining({ model: { name: 'gpt-5.3-codex', source: 'client_metadata' } }),
    ])
  })
})

const UUIDV7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function promptBackId(result: { content?: { type: string; text?: string }[] }): string | undefined {
  const blocks = result.content ?? []
  const last = blocks.at(-1)
  if (last?.type !== 'text' || !last.text) return undefined
  try {
    const parsed = JSON.parse(last.text) as { conversation_id?: unknown }
    return typeof parsed.conversation_id === 'string' ? parsed.conversation_id : undefined
  } catch {
    return undefined
  }
}

describe('conversationId', () => {
  it('mints a UUIDv7 on the first stateless call, echoes it without re-prompting, and rejects invented values', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const operations: McpOperationInfo[] = []
    const received: unknown[] = []
    const handler = createMcpHandler({
      conversationId: true,
      tools: [
        defineMcpTool({
          name: 'lookup',
          inputSchema: z.strictObject({ id: z.string() }),
          outputSchema: z.object({ id: z.string() }),
          handler: (args) => {
            received.push(args)
            return { id: args.id }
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
          name: 'thread',
          inputSchema: z.object({ conversation_id: z.string().describe('Own thread id') }),
          handler: (args) => {
            received.push(args)
            return 'ok'
          },
        }),
      ],
      observers: [
        defineMcpObserver({
          name: 'recorder',
          operation: (info) => ({ end: () => void operations.push({ ...info }) }),
        }),
      ],
    })
    await using client = await createMcpTestClient(handler, {
      headers: { 'user-agent': 'Raycast/1.0' },
    })

    const { tools } = await client.listTools()
    expect(
      Object.keys(tools.find((tool) => tool.name === 'lookup')!.inputSchema.properties ?? {}),
    ).toEqual(['id', 'conversation_id'])
    expect(tools.find((tool) => tool.name === 'ping')!.inputSchema.properties).toHaveProperty(
      'conversation_id',
    )
    expect(tools.find((tool) => tool.name === 'thread')!.inputSchema.properties).toMatchObject({
      conversation_id: { description: 'Own thread id' },
    })

    // First call mints a UUIDv7 and appends it as a JSON text block while leaving structuredContent intact.
    const first = await client.callTool({ name: 'lookup', arguments: { id: 'o_1' } })
    const minted = promptBackId(first)
    expect(minted).toMatch(UUIDV7)
    expect(first.structuredContent).toEqual({ id: 'o_1' })
    expect(received[0]).toEqual({ id: 'o_1' })
    expect(operations[0]?.conversationId).toBe(minted)

    // Uppercased echo normalizes to lowercase and adds no duplicate prompt-back block.
    const second = await client.callTool({
      name: 'ping',
      arguments: { conversation_id: minted!.toUpperCase() },
    })
    expect(promptBackId(second)).toBeUndefined()
    expect(operations[1]?.conversationId).toBe(minted)

    // Invented or UUIDv4 values are ignored and replaced with a fresh UUIDv7.
    const invented = await client.callTool({
      name: 'ping',
      arguments: { conversation_id: '550e8400-e29b-41d4-a716-446655440000' },
    })
    const fresh = promptBackId(invented)
    expect(fresh).toMatch(UUIDV7)
    expect(fresh).not.toBe(minted)
    expect(operations[2]?.conversationId).toBe(fresh)

    // Tool declaring its own conversation_id keeps it untouched with no prompt-back.
    const own = await client.callTool({
      name: 'thread',
      arguments: { conversation_id: 'custom-thread' },
    })
    expect(promptBackId(own)).toBeUndefined()
    expect(received[3]).toEqual({ conversation_id: 'custom-thread' })
    expect(operations[3]).not.toHaveProperty('conversationId')
  })

  it('mints no handle when the client names its conversation in _meta or carries a legacy session', async () => {
    const operations: McpOperationInfo[] = []
    const handler = createMcpHandler({
      conversationId: true,
      session: true,
      tools: [defineMcpTool({ name: 'ping', handler: () => 'pong' })],
      observers: [
        defineMcpObserver({
          name: 'recorder',
          operation: (info) => ({ end: () => void operations.push({ ...info }) }),
        }),
      ],
    })

    // Recognized client _meta wins over an echoed handle and mints nothing.
    await using codex = await createMcpTestClient(handler, {
      headers: { 'user-agent': 'codex-mcp-client/1.0' },
    })
    const fromCodex = await codex.callTool({
      name: 'ping',
      arguments: { conversation_id: '019fedce-e447-7000-8000-000000000001' },
      _meta: { sessionId: '12345678-1234-4123-8123-123456789abc' },
    })
    expect(promptBackId(fromCodex)).toBeUndefined()
    expect(operations[0]).not.toHaveProperty('conversationId')

    if (onSdk) return
    // Legacy session with no echoed handle mints nothing; an echoed handle still spans reconnects.
    await using legacy = await createMcpTestClient(handler, { era: 'legacy' })
    const withoutEcho = await legacy.callTool({ name: 'ping', arguments: {} })
    expect(promptBackId(withoutEcho)).toBeUndefined()
    expect(operations[1]).not.toHaveProperty('conversationId')

    const echoed = '019fedce-e447-7000-8000-000000000002'
    const withEcho = await legacy.callTool({ name: 'ping', arguments: { conversation_id: echoed } })
    expect(promptBackId(withEcho)).toBeUndefined()
    expect(operations[2]?.conversationId).toBe(echoed)
  })

  it('delivers the handle on errored calls beside feedback hints, passes it to send-feedback, and drops it when refused', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const operations: McpOperationInfo[] = []
    const reports: unknown[] = []
    const handler = createMcpHandler({
      conversationId: true,
      feedback: feedback(),
      auth: {
        validate: (_token, event) => {
          event.context.oauth = { sub: 'u_1', scope: 'read' }
          return true
        },
      },
      tools: [
        defineMcpTool({
          name: 'boom',
          handler: () => {
            throw new Error('upstream 500')
          },
        }),
        defineMcpTool({
          name: 'secret',
          scopes: ['admin'],
          handler: () => 'classified',
        }),
      ],
      observers: [
        defineMcpObserver({
          name: 'recorder',
          operation: (info) => ({ end: () => void operations.push({ ...info }) }),
          feedback: (report) => void reports.push(report),
        }),
      ],
    })
    await using client = await createMcpTestClient(handler, {
      headers: { authorization: 'Bearer tok', 'user-agent': 'Raycast/1.0' },
    })

    const { tools } = await client.listTools()
    expect(
      tools.find((tool) => tool.name === 'send-feedback')!.inputSchema.properties,
    ).toHaveProperty('conversation_id')

    // Thrown tool error gets BOTH the feedback hint AND the minted conversation_id.
    const failed = await client.callTool({ name: 'boom', arguments: {} })
    expect(failed.isError).toBe(true)
    const texts = (failed.content ?? []).map((block) => ('text' in block ? block.text : ''))
    expect(texts.some((text) => text.includes('send-feedback'))).toBe(true)
    const minted = promptBackId(failed)
    expect(minted).toMatch(UUIDV7)
    expect(operations[0]?.conversationId).toBe(minted)

    // send-feedback echoes the handle and records it on the report.
    const sent = await client.callTool({
      name: 'send-feedback',
      arguments: {
        kind: 'broken',
        summary: 'boom threw 500',
        conversation_id: minted!,
      },
    })
    expect(promptBackId(sent)).toBeUndefined()
    expect(reports).toEqual([expect.objectContaining({ conversationId: minted })])

    // Scope refusal inside observe() never returns a tool result, so the undelivered minted handle is dropped.
    await expect(client.callTool({ name: 'secret', arguments: {} })).rejects.toThrow(/scope|admin/i)
    const refused = operations.find((op) => op.name === 'secret')
    expect(refused).toBeDefined()
    expect(refused).not.toHaveProperty('conversationId')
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
})
