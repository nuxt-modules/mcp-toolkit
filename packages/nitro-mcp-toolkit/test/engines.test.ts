import { readFile } from 'node:fs/promises'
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
  mcpTasks,
} from '../src/runtime/index.ts'
import { h3McpEngine } from '../src/runtime/engines/h3-mcp.ts'
import { sdkEngine } from '../src/runtime/engines/sdk.ts'
import type { McpEngineSpec, McpEngineSupport } from '../src/runtime/index.ts'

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

describe('engine support', () => {
  it('refuses every option the engine does not support, before creating it', () => {
    let created = false
    const narrow = defineMcpEngine({
      name: 'narrow',
      supports: { sessions: false, legacyOnly: false },
      create: (spec) => {
        created = true
        return h3McpEngine.create(spec)
      },
    })

    expect(() => createMcpHandler({ session: true, era: 'legacy' }, { engine: narrow })).toThrow(
      expect.objectContaining({
        id: 'mcp.UNSUPPORTED_BY_ENGINE',
        message: expect.stringContaining(
          "The narrow engine does not support legacy sessions, `era: 'legacy'` alone.",
        ),
      }),
    )
    expect(() =>
      createMcpHandler({ session: { enabled: false } }, { engine: narrow }),
    ).not.toThrow()
    expect(created).toBe(true)
  })

  it('serves an option the engine leaves out of supports', () => {
    const permissive = defineMcpEngine({
      name: 'permissive',
      create: (spec) => h3McpEngine.create(spec),
    })

    expect(() => createMcpHandler({ era: 'legacy' }, { engine: permissive })).not.toThrow()
  })

  it('refuses an h3-mcp plugin passed as an extension on the SDK engine', () => {
    // As generated code passes a plugins file: untyped.
    const options = {}
    Reflect.set(options, 'extensions', [mcpTasks(), { id: 'acme/stamp', settings: () => ({}) }])
    expect(() => createMcpHandler(options, { engine: sdkEngine })).toThrow(
      /The sdk engine does not support extension plugins\./,
    )
    expect(() =>
      createMcpHandler({ extensions: [mcpTasks()] }, { engine: sdkEngine }),
    ).not.toThrow()
  })

  it('serves toolkit extensions from extensionPlugins on the default engine', async () => {
    const handler = createMcpHandler({}, { extensionPlugins: [mcpTasks()] })
    const response = await handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'server/discover',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'server/discover',
          params: {
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
      }),
    )
    expect(await response.text()).toContain('"io.modelcontextprotocol/tasks":{}')
  })

  it('matches the table on the engines page', async () => {
    const page = await readFile(
      new URL('../../../apps/docs/content/6.advanced/2.protocol/2.engines.md', import.meta.url),
      'utf8',
    )
    const rows = Object.fromEntries(
      [
        ...page.matchAll(
          /^\| (extension plugins|legacy sessions|`era: 'legacy'` alone) \| (Yes|No) \| (Yes|No) \|$/gm,
        ),
      ].map(([, option, h3, sdk]) => [option, [h3 === 'Yes', sdk === 'Yes']]),
    )
    const yes = (engine: { supports?: McpEngineSupport }, feature: keyof McpEngineSupport) =>
      engine.supports?.[feature] !== false

    expect(rows).toEqual({
      'extension plugins': [yes(h3McpEngine, 'plugins'), yes(sdkEngine, 'plugins')],
      'legacy sessions': [yes(h3McpEngine, 'sessions'), yes(sdkEngine, 'sessions')],
      "`era: 'legacy'` alone": [yes(h3McpEngine, 'legacyOnly'), yes(sdkEngine, 'legacyOnly')],
    })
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
