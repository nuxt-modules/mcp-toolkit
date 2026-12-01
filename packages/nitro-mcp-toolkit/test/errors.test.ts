import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { HTTPError } from 'h3'
import { createError, defineErrorCatalog } from 'evlog'
import {
  createMcpHandler,
  defineMcpObserver,
  defineMcpPrompt,
  defineMcpResource,
  defineMcpTool,
  defineRequestState,
} from '../src/runtime/index.ts'
import { mcpConfigErrorCatalog, mcpErrors } from '../src/runtime/errors.ts'
import { h3McpEngine } from '../src/runtime/engines/h3-mcp.ts'
import { sdkEngine } from '../src/runtime/engines/sdk.ts'
import { createMcpTestClient, textOf } from '../src/testing/index.ts'
import type { McpEngine, McpOperationEnd } from '../src/runtime/index.ts'
import type { McpTestClient } from '../src/testing/index.ts'

const billingErrors = defineErrorCatalog('billing', {
  PAYMENT_DECLINED: {
    message: 'Payment failed',
    status: 402,
    why: 'The card was declined',
    fix: 'Ask the user for another card',
    link: 'https://example.com/errors/payment',
  },
})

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
      throw billingErrors.PAYMENT_DECLINED()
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
    name: 'missing-document',
    uri: 'file:///missing-document',
    handler: () => {
      throw new HTTPError({ status: 404, message: 'Document not found' })
    },
  }),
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
    name: 'needs-plan',
    handler: () => {
      throw createError({
        message: 'No plan selected',
        status: 400,
        fix: 'Pick a plan with list-plans first',
      })
    },
  }),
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
  'resource throws a 404': (client) => client.readResource({ uri: 'file:///missing-document' }),
  'unknown resource': (client) => client.readResource({ uri: 'file:///missing' }),
  'prompt throws': (client) => client.getPrompt({ name: 'broken' }),
  'prompt throws a 4xx evlog error': (client) => client.getPrompt({ name: 'needs-plan' }),
  'unknown prompt': (client) => client.getPrompt({ name: 'missing' }),
}

/**
 * Where the engines answer differently today, per protocol era. Each entry must
 * still differ: once an engine is fixed, the test fails until it is removed.
 */
const knownDivergences: Record<Era, string[]> = {
  modern: [
    // Only h3-mcp's modern context has `requireClientCapability`, so elsewhere the check is skipped.
    'missing client capability',
  ],
  legacy: [
    // h3-mcp throws a 404 HTTPError, which H3 maps to -32004; the spec asks for -32602.
    'unknown tool',
    // 2025-era revisions call a missing resource -32002, which h3-mcp sends and the
    // SDK rewrites to -32602 on every revision.
    'resource throws a 404',
    'unknown resource',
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
  it("passes an evlog error's status, code, why, fix and link on to the agent", async () => {
    const handler = createMcpHandler({ tools })
    await using client = await createMcpTestClient(handler)

    const result = await client.callTool({ name: 'throws-evlog', arguments: {} })

    expect(result.isError).toBe(true)
    expect(textOf(result)).toBe(
      [
        '[402] billing.PAYMENT_DECLINED: Payment failed',
        'Why: The card was declined',
        'Fix: Ask the user for another card',
        'More info: https://example.com/errors/payment',
      ].join('\n'),
    )
  })

  it.for(['modern', 'legacy'] as const)(
    "answers a resource 404 with the revision's not-found code and its URI (%s)",
    async (era) => {
      const handler = createMcpHandler({ resources })
      let sent: Outcome['error']
      // Read off the wire: the SDK client reports a received -32002 as -32602.
      await using client = await createMcpTestClient(
        {
          fetch: async (request) => {
            const response = await handler.fetch(request)
            sent = (await readMessage(response.clone()))?.error ?? sent
            return response
          },
        },
        { era },
      )

      await client.readResource({ uri: 'file:///missing-document' }).catch(() => {})
      expect(sent).toEqual({
        code: era === 'modern' ? -32602 : -32002,
        message: 'Document not found',
        data: { uri: 'file:///missing-document' },
      })
    },
  )

  it.for(['modern', 'legacy'] as const)(
    "sends a prompt's 4xx evlog error as -32602 with its fix (%s)",
    async (era) => {
      const handler = createMcpHandler({ prompts })
      await using client = await createMcpTestClient(handler, { era })

      await expect(client.getPrompt({ name: 'needs-plan' })).rejects.toMatchObject({
        code: -32602,
        message: expect.stringContaining('No plan selected'),
        data: { fix: 'Pick a plan with list-plans first' },
      })
    },
  )

  it('keeps a 5xx or plain error from a resource on the server', async () => {
    const handler = createMcpHandler({ resources })
    await using client = await createMcpTestClient(handler, { era: 'legacy' })

    const error = await client.readResource({ uri: 'file:///broken' }).catch((error) => error)
    expect(error).toMatchObject({ code: -32603 })
    expect(String(error.message)).not.toContain('Cannot read')
  })

  it.for([h3McpEngine, sdkEngine])(
    'refuses a result that breaks its outputSchema as a server error on $name',
    async (engine) => {
      const handler = createMcpHandler({ tools }, { engine })
      await using client = await createMcpTestClient(handler, { era: 'legacy' })

      await expect(client.callTool({ name: 'wrong-output', arguments: {} })).rejects.toMatchObject({
        code: -32603,
        message: expect.stringContaining('does not match its outputSchema: count:'),
        data: { id: 'mcp.OUTPUT_SCHEMA_MISMATCH', fix: expect.any(String) },
      })
    },
  )

  it('refuses a missing scope with its catalog entry', async () => {
    const handler = createMcpHandler({
      tools,
      auth: {
        schemes: ['bearer'],
        validate: (_credential, event) => {
          event.context.oauth = { sub: 'user_1', scope: 'read' }
          return true
        },
      },
    })
    // The modern revision answers HTTP 403, which the SDK client reports without the body.
    await using client = await createMcpTestClient(handler, {
      era: 'legacy',
      headers: { authorization: 'Bearer token' },
    })

    await expect(client.callTool({ name: 'scoped', arguments: {} })).rejects.toMatchObject({
      code: -32003,
      data: {
        id: 'mcp.INSUFFICIENT_SCOPE',
        requiredScopes: ['admin'],
        missingScopes: ['admin'],
        why: expect.any(String),
        fix: expect.any(String),
        link: 'https://mcp-toolkit.nuxt.dev/1.x/reference/errors#mcpinsufficient_scope',
      },
    })
  })
})

describe('error catalog', () => {
  it('documents every id under its own heading', async () => {
    const page = await readFile(
      new URL('../../../apps/docs/content/7.reference/4.errors.md', import.meta.url),
      'utf8',
    )
    const headings = [...page.matchAll(/^## (\S+)$/gm)].map((match) => match[1])

    expect(headings).toEqual([...mcpErrors._codes, ...Object.keys(mcpConfigErrorCatalog)])
  })

  it('tells the developer how to fix a misconfiguration', () => {
    expect(() => defineRequestState({ key: 'short' })).toThrow(
      expect.objectContaining({
        id: 'mcp.INVALID_REQUEST_STATE_OPTIONS',
        message: expect.stringContaining(
          'Fix: Pass `defineRequestState` a key of at least 32 bytes',
        ),
        link: 'https://mcp-toolkit.nuxt.dev/1.x/reference/errors#mcpinvalid_request_state_options',
      }),
    )
  })
})
