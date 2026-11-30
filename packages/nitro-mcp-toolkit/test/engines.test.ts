import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  createMcpHandler,
  defineMcpEngine,
  defineMcpTool,
  defineRequestState,
  getElicitedContent,
  inputRequired,
  mcpElicit,
} from '../src/runtime/index.ts'
import { sdkEngine } from '../src/runtime/engines/sdk.ts'
import type { McpEngineSpec } from '../src/runtime/index.ts'

const tools = [
  defineMcpTool({ name: 'first', handler: () => 'one' }),
  defineMcpTool({
    name: 'second',
    scopes: ['write'],
    inputSchema: z.object({ value: z.number() }),
    handler: ({ value }) => value + 1,
  }),
]

describe('a custom engine', () => {
  it('receives the built catalog and the per-request tool selection', async () => {
    let spec: McpEngineSpec | undefined
    const engine = defineMcpEngine<{ marker: string }>({
      name: 'probe',
      create(received, plugins) {
        spec = received
        return {
          notify: {
            toolsChanged() {},
            promptsChanged() {},
            resourcesChanged() {},
            resourceUpdated() {},
          },
          gate: async () => new Response(null, { status: 202 }),
          handle: async (event) =>
            Response.json({
              plugins,
              selected: received.selectTools(event).map((tool) => tool.name),
            }),
        }
      },
    })

    const handler = createMcpHandler(
      { name: 'probe', tools },
      { engine, plugins: { marker: 'engine-specific' } },
    )

    expect(spec?.server).toMatchObject({ name: 'probe', version: '0.0.0' })
    expect(spec?.catalog.tools.map((tool) => tool.name)).toEqual(['first', 'second'])
    expect(spec?.catalog.tools[1]?._meta).toEqual({ scopes: ['write'] })

    const response = await handler.fetch(
      new Request('http://localhost/mcp', { method: 'POST', headers: { 'x-mcp-tools': 'second' } }),
    )
    expect(await response.json()).toEqual({
      plugins: { marker: 'engine-specific' },
      selected: ['second'],
    })
  })
})

describe('the SDK engine', () => {
  it('refuses what it cannot serve when the handler is created', () => {
    expect(() => createMcpHandler({ session: true }, { engine: sdkEngine })).toThrow(
      /does not support legacy sessions/,
    )
    expect(() => createMcpHandler({ era: 'legacy' }, { engine: sdkEngine })).toThrow(
      /cannot serve `era: 'legacy'` alone/,
    )
  })
})

describe('multi-round-trip input', () => {
  const state = defineRequestState<{ step: number }>({ key: 'k'.repeat(32) })
  const confirm = mcpElicit({
    message: 'Delete it?',
    requestedSchema: { type: 'object', properties: { ok: { type: 'boolean' } } },
  })
  const remove = defineMcpTool({
    name: 'remove',
    handler: async (event) => {
      const answer = getElicitedContent(event, 'confirm')
      if (!answer)
        return inputRequired(event, {
          inputRequests: { confirm },
          requestState: await state.seal({ step: 1 }),
        })
      return { answer, state: await state.open(event) }
    },
  })

  it.for([
    ['h3-mcp', undefined],
    ['sdk', { engine: sdkEngine }],
  ] as const)('reads responses and sealed state back on the %s engine', async ([, setup]) => {
    const handler = createMcpHandler({ tools: [remove] }, setup)
    const call = async (params: Record<string, unknown> = {}) => {
      const response = await handler.fetch(
        new Request('http://localhost/mcp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'mcp-protocol-version': '2026-07-28',
            'mcp-method': 'tools/call',
            'mcp-name': 'remove',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name: 'remove',
              arguments: {},
              ...params,
              _meta: {
                'io.modelcontextprotocol/protocolVersion': '2026-07-28',
                'io.modelcontextprotocol/clientCapabilities': { elicitation: {} },
              },
            },
          }),
        }),
      )
      return z
        .object({
          result: z.looseObject({
            requestState: z.string().optional(),
            content: z.array(z.object({ text: z.string() })).optional(),
          }),
        })
        .parse(await response.json()).result
    }

    const first = await call()
    expect(first).toMatchObject({ resultType: 'input_required', inputRequests: { confirm } })

    const retry = await call({
      inputResponses: { confirm: { action: 'accept', content: { ok: true } } },
      requestState: first.requestState,
    })
    expect(JSON.parse(retry.content?.[0]?.text ?? '')).toEqual({
      answer: { ok: true },
      state: { step: 1 },
    })
  })
})
