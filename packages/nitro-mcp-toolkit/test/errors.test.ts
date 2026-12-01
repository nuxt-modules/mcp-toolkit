import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { HTTPError } from 'h3'
import { createError } from 'evlog'
import {
  createMcpHandler,
  defineMcpObserver,
  defineMcpPrompt,
  defineMcpResource,
  defineMcpTool,
} from '../src/runtime/index.ts'
import { h3McpEngine } from '../src/runtime/engines/h3-mcp.ts'
import { sdkEngine } from '../src/runtime/engines/sdk.ts'
import { createMcpTestClient, textOf } from '../src/testing/index.ts'
import type { McpEngine, McpOperationEnd } from '../src/runtime/index.ts'
import type { McpTestClient } from '../src/testing/index.ts'

// Every error a client or an agent can see, served by both engines. An endpoint
// must answer the same way whichever engine serves it, so the default engine can
// change without changing what clients receive.

type Era = 'modern' | 'legacy'

const tools = [
  defineMcpTool({
    name: 'throws-error',
    handler: () => {
      throw new Error('Disk full')
    },
  }),
  defineMcpTool({
    name: 'throws-h3',
    handler: () => {
      throw new HTTPError({ status: 409, message: 'Already exists', data: { id: 1 } })
    },
  }),
  defineMcpTool({
    name: 'throws-evlog',
    handler: () => {
      throw createError({
        message: 'Payment failed',
        status: 402,
        why: 'The card was declined',
        fix: 'Ask the user for another card',
        link: 'https://example.com/errors/payment',
      })
    },
  }),
  defineMcpTool({
    name: 'throws-string',
    handler: () => {
      throw 'not an error'
    },
  }),
  defineMcpTool({
    name: 'typed',
    inputSchema: z.object({ count: z.number() }),
    handler: ({ count }) => count,
  }),
  defineMcpTool({
    name: 'wrong-output',
    outputSchema: z.object({ count: z.number() }),
    handler: () => ({ count: 'many' }) as unknown as { count: number },
  }),
  defineMcpTool({ name: 'scoped', scopes: ['admin'], handler: () => 'ok' }),
  defineMcpTool({
    name: 'needs-sampling',
    handler: (event) => {
      event.context.mcp.requireClientCapability?.('sampling')
      return 'ok'
    },
  }),
]

const resources = [
  defineMcpResource({
    name: 'broken',
    uri: 'file:///broken',
    handler: () => {
      throw new Error('Cannot read')
    },
  }),
]

const prompts = [
  defineMcpPrompt({
    name: 'broken',
    handler: () => {
      throw new Error('Cannot render')
    },
  }),
]

const cases: Record<string, (client: McpTestClient) => Promise<unknown>> = {
  'tool throws an Error': (client) => client.callTool({ name: 'throws-error', arguments: {} }),
  'tool throws an H3 error': (client) => client.callTool({ name: 'throws-h3', arguments: {} }),
  'tool throws an evlog error': (client) =>
    client.callTool({ name: 'throws-evlog', arguments: {} }),
  'tool throws a non-Error': (client) => client.callTool({ name: 'throws-string', arguments: {} }),
  'unknown tool': (client) => client.callTool({ name: 'missing', arguments: {} }),
  'invalid tool input': (client) => client.callTool({ name: 'typed', arguments: { count: 'one' } }),
  'tool result breaks its outputSchema': (client) =>
    client.callTool({ name: 'wrong-output', arguments: {} }),
  'missing scope': (client) => client.callTool({ name: 'scoped', arguments: {} }),
  'missing client capability': (client) =>
    client.callTool({ name: 'needs-sampling', arguments: {} }),
  'resource throws': (client) => client.readResource({ uri: 'file:///broken' }),
  'unknown resource': (client) => client.readResource({ uri: 'file:///missing' }),
  'prompt throws': (client) => client.getPrompt({ name: 'broken' }),
  'unknown prompt': (client) => client.getPrompt({ name: 'missing' }),
}

/**
 * Where the engines answer differently today, per protocol era. Each entry must
 * still differ: once an engine is fixed, the test fails until it is removed.
 */
const knownDivergences: Record<Era, string[]> = {
  modern: [
    // h3-mcp answers HTTP 400 and the SDK 200; the SDK names the tool in its message.
    'unknown tool',
    // -32602 with HTTP 400 on h3-mcp, -32603 with 200 on the SDK.
    'tool result breaks its outputSchema',
    // Only h3-mcp's modern context has `requireClientCapability`, so elsewhere the check is skipped.
    'missing client capability',
    // h3-mcp answers HTTP 500 and the SDK 200, with the same -32603 body.
    'resource throws',
    // HTTP 400 and `data.uri` on h3-mcp, 200 and the URI in the message on the SDK.
    'unknown resource',
    'prompt throws',
    'unknown prompt',
  ],
  legacy: [
    // -32004 on h3-mcp, -32602 on the SDK.
    'unknown tool',
    'tool result breaks its outputSchema',
    'unknown resource',
    'unknown prompt',
  ],
}

/** What reached the wire for one request, and what observers were told. */
interface Outcome {
  status: number
  error?: { code: number; message: string; data?: unknown }
  result?: { isError: boolean; text: string }
  observed?: Pick<McpOperationEnd, 'outcome' | 'code'>
}

async function readMessage(response: Response) {
  const body = await response.text()
  const json = response.headers.get('content-type')?.includes('text/event-stream')
    ? body
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => JSON.parse(line.slice(5)))
        .find((message) => 'result' in message || 'error' in message)
    : body && JSON.parse(body)
  return json as { result?: Record<string, unknown>; error?: Outcome['error'] } | undefined
}

async function serve(engine: McpEngine<never> | typeof h3McpEngine, era: Era) {
  const outcomes: Record<string, Outcome> = {}
  let last: Outcome | undefined
  let observed: Outcome['observed']

  const handler = createMcpHandler(
    {
      tools,
      resources,
      prompts,
      auth: {
        schemes: ['bearer'],
        validate: (credential, event) => {
          event.context.oauth = { sub: 'user_1', scope: credential.token }
          return true
        },
      },
      observers: [
        defineMcpObserver({
          name: 'recorder',
          operation: () => ({
            end: ({ outcome, code }) => {
              observed = { outcome, code }
            },
          }),
        }),
      ],
    },
    { engine },
  )

  await using client = await createMcpTestClient(
    {
      fetch: async (request) => {
        const response = await handler.fetch(request)
        const message = await readMessage(response.clone())
        last = {
          status: response.status,
          ...(message?.error ? { error: message.error } : {}),
          ...(message?.result
            ? {
                result: {
                  isError: message.result.isError === true,
                  text: textOf(message.result),
                },
              }
            : {}),
        }
        return response
      },
    },
    { era, headers: { authorization: 'Bearer user' } },
  )

  for (const [name, call] of Object.entries(cases)) {
    last = undefined
    observed = undefined
    await call(client).catch(() => {})
    outcomes[name] = { ...last!, ...(observed ? { observed } : {}) }
  }
  return outcomes
}

describe.for(['modern', 'legacy'] as const)('errors on the %s revision', (era) => {
  it('answer the same on h3-mcp and the SDK engine', async () => {
    const [h3Mcp, sdk] = await Promise.all([serve(h3McpEngine, era), serve(sdkEngine, era)])

    const diverging = Object.keys(cases).filter(
      (name) => JSON.stringify(h3Mcp[name]) !== JSON.stringify(sdk[name]),
    )
    const agreeing = Object.keys(cases).filter((name) => !diverging.includes(name))

    expect(Object.fromEntries(agreeing.map((name) => [name, sdk[name]]))).toEqual(
      Object.fromEntries(agreeing.map((name) => [name, h3Mcp[name]])),
    )
    expect(diverging).toEqual(knownDivergences[era])
  })
})

describe('agent-facing guidance', () => {
  it.fails("passes an evlog error's why, fix and link on to the agent", async () => {
    const handler = createMcpHandler({ tools })
    await using client = await createMcpTestClient(handler)

    const result = await client.callTool({ name: 'throws-evlog', arguments: {} })

    expect(result.isError).toBe(true)
    expect(textOf(result)).toContain('The card was declined')
    expect(textOf(result)).toContain('Ask the user for another card')
    expect(textOf(result)).toContain('https://example.com/errors/payment')
  })
})
