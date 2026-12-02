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
})
