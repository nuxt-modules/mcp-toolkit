import { z } from 'zod'
import { HTTPError } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  audioResult,
  createMcpHandler,
  defineMcpTool,
  imageResult,
  toolResult,
} from '../src/runtime/index.ts'
import { toCallToolResult } from '../src/runtime/results.ts'
import { createMcpTestClient } from '../src/testing/index.ts'
import type { McpToolReturn } from '../src/runtime/index.ts'

async function callReturning(value: McpToolReturn<undefined>) {
  const handler = createMcpHandler({
    tools: [defineMcpTool({ name: 'value', handler: () => value })],
  })
  await using client = await createMcpTestClient(handler)
  const result = await client.callTool({ name: 'value' })
  return result
}

describe('result coercion', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each(['modern', 'legacy'] as const)(
    'keeps results that are not JSON objects out of structuredContent on %s',
    async (era) => {
      const handler = createMcpHandler({
        tools: [
          defineMcpTool({ name: 'list', handler: () => [{ id: 1 }] }),
          defineMcpTool({ name: 'date', handler: () => new Date(0) as never }),
        ],
      })
      await using client = await createMcpTestClient(handler, { era })
      const list = await client.callTool({ name: 'list' })
      expect(list.content).toEqual([{ type: 'text', text: '[{"id":1}]' }])
      expect(list.structuredContent).toBeUndefined()
      const date = await client.callTool({ name: 'date' })
      expect(date.content).toEqual([{ type: 'text', text: '"1970-01-01T00:00:00.000Z"' }])
      expect(date.structuredContent).toBeUndefined()
    },
  )

  it('answers with no content for null', async () => {
    await expect(callReturning(null)).resolves.toMatchObject({ content: [] })
  })

  it('stringifies a non-object primitive the handler type does not name', () => {
    expect(toCallToolResult(1n, false)).toEqual({
      content: [{ type: 'text', text: '1' }],
    })
  })

  it('keeps image and audio content blocks as built', async () => {
    await expect(callReturning(imageResult('AAA=', 'image/png'))).resolves.toMatchObject({
      content: [{ type: 'image', data: 'AAA=', mimeType: 'image/png' }],
    })
    await expect(callReturning(audioResult('BBB=', 'audio/mp3'))).resolves.toMatchObject({
      content: [{ type: 'audio', data: 'BBB=', mimeType: 'audio/mp3' }],
    })
  })

  it('derives text from structuredContent when a result carries none', async () => {
    await expect(callReturning({ structuredContent: { ok: true } })).resolves.toMatchObject({
      content: [{ type: 'text', text: '{"ok":true}' }],
      structuredContent: { ok: true },
    })
  })

  it('explains an error result that carries no content', async () => {
    await expect(callReturning({ isError: true })).resolves.toMatchObject({
      isError: true,
      content: [{ type: 'text', text: 'Tool execution failed' }],
    })
  })

  it.each([
    [0, '0'],
    [false, 'false'],
    ['', '""'],
    [null, 'null'],
  ] as const)(
    'derives error text from falsy structuredContent (%j) when a result carries no content',
    (structuredContent, text) => {
      expect(toCallToolResult({ isError: true, content: [], structuredContent }, false)).toEqual({
        isError: true,
        content: [{ type: 'text', text }],
        structuredContent,
      })
    },
  )

  it('leaves empty content alone when structuredContent is undefined', () => {
    expect(toCallToolResult({ content: [], structuredContent: undefined }, false)).toEqual({
      content: [],
      structuredContent: undefined,
    })
  })

  it('reports an HTTP error with its status and data', async () => {
    const handler = createMcpHandler({
      tools: [
        defineMcpTool({
          name: 'boom',
          handler: () => {
            throw new HTTPError({ status: 404, message: 'Not found', data: { id: 'x' } })
          },
        }),
      ],
    })
    await using client = await createMcpTestClient(handler)

    const result = await client.callTool({ name: 'boom' })
    expect(result.isError).toBe(true)
    expect(result.content).toMatchObject([
      { type: 'text', text: expect.stringContaining('[404] Not found') },
    ])
    expect(result.content).toMatchObject([
      { type: 'text', text: expect.stringContaining('{"id":"x"}') },
    ])
  })

  it('keeps the message of an HTTP error at any status', async () => {
    const handler = createMcpHandler({
      tools: [
        defineMcpTool({
          name: 'billing',
          handler: () => {
            throw new HTTPError({ status: 503, message: 'Billing is down. Retry in a minute.' })
          },
        }),
      ],
    })
    await using client = await createMcpTestClient(handler)
    expect(await client.callTool({ name: 'billing' })).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: '[503] Billing is down. Retry in a minute.' }],
    })
  })

  it('keeps a thrown non-error value on the server', async () => {
    const handler = createMcpHandler({
      tools: [
        defineMcpTool({
          name: 'boom',
          handler: () => {
            throw 'plain string'
          },
        }),
      ],
    })
    await using client = await createMcpTestClient(handler)

    await expect(client.callTool({ name: 'boom' })).resolves.toMatchObject({
      isError: true,
      content: [
        { type: 'text', text: expect.stringContaining('The tool "boom" failed on the server.') },
      ],
    })
  })

  it('preserves details of H3 v1 errors, such as Nuxt createError', async () => {
    class H3Error extends Error {
      static __h3_error__ = true
      statusCode = 404
      data = { id: 'demo' }
    }
    const handler = createMcpHandler({
      tools: [
        defineMcpTool({
          name: 'missing',
          handler: () => {
            throw new H3Error('Not found')
          },
        }),
      ],
    })
    await using client = await createMcpTestClient(handler)
    expect(await client.callTool({ name: 'missing' })).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: '[404] Not found\n{"id":"demo"}' }],
    })
  })

  it('keeps upstream errors, body and message, from the client', async () => {
    // The shape of ofetch's FetchError when an upstream API refuses a `$fetch` call.
    class FetchError extends Error {
      status = 401
      statusCode = 401
      data = { internal_user_id: 42 }
    }
    const handler = createMcpHandler({
      tools: [
        defineMcpTool({
          name: 'upstream',
          handler: () => {
            throw new FetchError('[GET] "https://api.example.com": 401 Unauthorized')
          },
        }),
      ],
    })
    await using client = await createMcpTestClient(handler)
    expect(await client.callTool({ name: 'upstream' })).toMatchObject({
      isError: true,
      content: [
        {
          type: 'text',
          text: expect.stringMatching(/^\[500\] mcp\.TOOL_FAILED: The tool "upstream"/),
        },
      ],
    })
  })
})

it.each([
  ['modern', [1, 2], 3, 'array'],
  ['legacy', { result: [1, 2] }, { result: 3 }, 'object'],
] as const)('serves non-object output schemas on %s', async (era, list, count, listedType) => {
  const handler = createMcpHandler({
    tools: [
      defineMcpTool({ name: 'list', outputSchema: z.array(z.number()), handler: () => [1, 2] }),
      defineMcpTool({ name: 'count', outputSchema: z.number(), handler: () => 3 }),
      defineMcpTool({
        name: 'object',
        outputSchema: z.object({ n: z.number() }),
        handler: () => ({ n: 1 }),
      }),
    ],
  })
  await using client = await createMcpTestClient(handler, { era })
  const { tools } = await client.listTools()
  expect(tools.map((tool) => [tool.name, tool.outputSchema?.type])).toEqual([
    ['list', listedType],
    ['count', era === 'legacy' ? 'object' : 'number'],
    ['object', 'object'],
  ])
  expect(await client.callTool({ name: 'list' })).toMatchObject({
    content: [{ type: 'text', text: '[1,2]' }],
    structuredContent: list,
  })
  expect((await client.callTool({ name: 'count' })).structuredContent).toEqual(count)
  expect((await client.callTool({ name: 'object' })).structuredContent).toEqual({ n: 1 })
})

it.each(['modern', 'legacy'] as const)(
  'preserves an explicit protocol result with an output schema on %s',
  async (era) => {
    const handler = createMcpHandler({
      tools: [
        defineMcpTool({
          name: 'value',
          outputSchema: z.object({ n: z.number() }),
          handler: () =>
            toolResult({ content: [{ type: 'text', text: 'One' }], structuredContent: { n: 1 } }),
        }),
      ],
    })
    await using client = await createMcpTestClient(handler, { era })
    expect(await client.callTool({ name: 'value' })).toMatchObject({
      content: [{ type: 'text', text: 'One' }],
      structuredContent: { n: 1 },
    })
  },
)

it.each(['modern', 'legacy'] as const)(
  'validates explicit structured content on %s',
  async (era) => {
    const handler = createMcpHandler({
      tools: [
        defineMcpTool({
          name: 'invalid',
          outputSchema: z.object({ n: z.number() }),
          // `NaN` is a `number` to TypeScript but not to Zod, exercising runtime validation.
          handler: () => toolResult({ content: [], structuredContent: { n: Number.NaN } }),
        }),
      ],
    })
    await using client = await createMcpTestClient(handler, { era })
    await expect(client.callTool({ name: 'invalid' })).rejects.toThrow(
      /does not match its outputSchema/,
    )
  },
)

it.each(['modern', 'legacy'] as const)(
  'derives text for falsy structuredContent in explicit results on %s',
  async (era) => {
    const handler = createMcpHandler({
      tools: [
        defineMcpTool({
          name: 'zero',
          outputSchema: z.number(),
          handler: () => toolResult({ content: [], structuredContent: 0 }),
        }),
        defineMcpTool({
          name: 'flag',
          outputSchema: z.boolean(),
          handler: () => toolResult({ content: [], structuredContent: false }),
        }),
        defineMcpTool({
          name: 'empty',
          outputSchema: z.string(),
          handler: () => toolResult({ content: [], structuredContent: '' }),
        }),
        defineMcpTool({
          name: 'nothing',
          outputSchema: z.null(),
          handler: () => toolResult({ content: [], structuredContent: null }),
        }),
        defineMcpTool({
          name: 'err-zero',
          outputSchema: z.number(),
          handler: () => toolResult({ content: [], isError: true, structuredContent: 0 }),
        }),
      ],
    })
    await using client = await createMcpTestClient(handler, { era })
    const wrap = (value: unknown) => (era === 'legacy' ? { result: value } : value)

    expect(await client.callTool({ name: 'zero' })).toMatchObject({
      content: [{ type: 'text', text: '0' }],
      structuredContent: wrap(0),
    })
    expect(await client.callTool({ name: 'flag' })).toMatchObject({
      content: [{ type: 'text', text: 'false' }],
      structuredContent: wrap(false),
    })
    expect(await client.callTool({ name: 'empty' })).toMatchObject({
      content: [{ type: 'text', text: '""' }],
      structuredContent: wrap(''),
    })
    expect(await client.callTool({ name: 'nothing' })).toMatchObject({
      content: [{ type: 'text', text: 'null' }],
      structuredContent: wrap(null),
    })
    expect(await client.callTool({ name: 'err-zero' })).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: '0' }],
      structuredContent: wrap(0),
    })
  },
)

it.each(['modern', 'legacy'] as const)('preserves explicit error results on %s', async (era) => {
  const handler = createMcpHandler({
    tools: [
      defineMcpTool({
        name: 'denied',
        outputSchema: z.object({ n: z.number() }),
        handler: () =>
          toolResult({ content: [{ type: 'text', text: 'Unavailable' }], isError: true }),
      }),
    ],
  })
  await using client = await createMcpTestClient(handler, { era })
  expect(await client.callTool({ name: 'denied' })).toMatchObject({
    isError: true,
    content: [{ type: 'text', text: 'Unavailable' }],
  })
})
