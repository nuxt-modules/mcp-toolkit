import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  createMcpEventLog,
  createMcpHandler,
  defineMcpEvent,
  defineMcpPrompt,
  defineMcpResource,
  defineMcpTool,
  imageResult,
} from '../src/runtime/index.ts'
import { loadMcpClient } from '../src/testing/client.ts'
import {
  auditMcpHandler,
  createMcpTestClient,
  createMockWebhookReceiver,
  invokeMcpTool,
  listMcpEvents,
  pollMcpEvent,
  structuredOf,
  subscribeMcpEvent,
  textOf,
  toAiSdkTools,
  unsubscribeMcpEvent,
  verifyMcpWebhookSignature,
} from '../src/testing/index.ts'
import type { McpFetchHandler } from '../src/testing/index.ts'

const handler = createMcpHandler({
  name: 'testing-helpers',
  tools: [
    defineMcpTool({ name: 'greet', handler: () => 'Hello Ada' }),
    defineMcpTool({ name: 'pixel', handler: () => imageResult('AAA=', 'image/png') }),
  ],
  resources: [defineMcpResource({ name: 'readme', uri: 'docs://readme', handler: () => 'Readme' })],
  prompts: [
    defineMcpPrompt({
      name: 'review',
      handler: () => ({
        messages: [
          { role: 'assistant' as const, content: { type: 'text' as const, text: 'Sure.' } },
          { role: 'user' as const, content: { type: 'text' as const, text: 'Review this.' } },
        ],
      }),
    }),
  ],
})

const rpcBody = z.object({
  id: z.number(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).default({}),
})

/** A raw endpoint that answers every JSON-RPC request with the result `respond` returns. */
function fakeMcp(respond: (method: string, params: Record<string, unknown>) => unknown) {
  return {
    async fetch(request: Request) {
      const { id, method, params } = rpcBody.parse(await request.json())
      return Response.json({ jsonrpc: '2.0', id, result: respond(method, params) })
    },
  }
}

describe('textOf', () => {
  it('reads the text out of a tool call, a resource read and a prompt alike', async () => {
    await using client = await createMcpTestClient(handler)

    expect(textOf(await client.callTool({ name: 'greet' }))).toBe('Hello Ada')
    expect(textOf(await client.readResource({ uri: 'docs://readme' }))).toBe('Readme')
    expect(textOf(await client.getPrompt({ name: 'review' }))).toBe('Sure.\nReview this.')
  })

  it('skips blocks that carry no text', async () => {
    await using client = await createMcpTestClient(handler)

    expect(textOf(await client.callTool({ name: 'pixel' }))).toBe('')
  })
})

describe('structuredOf', () => {
  it('extracts structuredContent including falsy values', () => {
    expect(structuredOf<{ ok: boolean }>({ structuredContent: { ok: true } })).toEqual({ ok: true })
    expect(structuredOf<number>({ structuredContent: 0 })).toBe(0)
    expect(structuredOf<boolean>({ structuredContent: false })).toBe(false)
    expect(structuredOf<string>({ structuredContent: '' })).toBe('')
    expect(structuredOf<null>({ structuredContent: null })).toBeNull()
  })

  it('throws a clear error when structuredContent is missing', () => {
    expect(() => structuredOf({ content: [{ type: 'text', text: 'plain' }] })).toThrow(
      'Tool result does not carry structuredContent.',
    )
    expect(() =>
      structuredOf({ isError: true, content: [{ type: 'text', text: 'boom' }] }),
    ).toThrow('Tool returned an error without structuredContent: boom')
    expect(() => structuredOf({ isError: true, content: [] })).toThrow(
      'Tool returned an error without structuredContent.',
    )
  })
})

describe('createMcpTestClient', () => {
  it('closes the client when it leaves scope', async () => {
    const close = vi.fn<() => Promise<void>>()

    {
      await using client = await createMcpTestClient(handler)
      client.close = close
    }

    expect(close).toHaveBeenCalledOnce()
  })

  it('gives an actionable install hint when @modelcontextprotocol/client is missing', async () => {
    const missing = Object.assign(
      new Error("Cannot find package '@modelcontextprotocol/client' imported from test.ts"),
      { code: 'ERR_MODULE_NOT_FOUND' },
    )
    await expect(loadMcpClient(() => Promise.reject(missing))).rejects.toThrow(
      /optional peer dependency "@modelcontextprotocol\/client"[\s\S]*pnpm add -D @modelcontextprotocol\/client@\^2/,
    )

    const resolvedMissing = new Error(
      'Failed to resolve import "@modelcontextprotocol/client" from "test.ts"',
    )
    await expect(loadMcpClient(() => Promise.reject(resolvedMissing))).rejects.toThrow(
      /pnpm add -D @modelcontextprotocol\/client@\^2/,
    )

    const unrelated = new Error('Unexpected syntax error')
    await expect(loadMcpClient(() => Promise.reject(unrelated))).rejects.toBe(unrelated)
  })
})

describe('invokeMcpTool', () => {
  it.each(['modern', 'legacy'] as const)(
    'invokes a standalone tool on %s without wiring a handler',
    async (era) => {
      const greet = defineMcpTool({
        inputSchema: z.object({ name: z.string() }),
        outputSchema: z.object({ greeting: z.string() }),
        handler: ({ name }, event) => ({
          greeting: `Hello ${name} from ${event.req.headers.get('x-app') ?? 'none'}`,
        }),
      })

      const result = await invokeMcpTool(
        greet,
        { name: 'Ada' },
        { era, headers: { 'x-app': 'docs' } },
      )
      expect(textOf(result)).toBe('{"greeting":"Hello Ada from docs"}')
      expect(structuredOf(result)).toEqual({ greeting: 'Hello Ada from docs' })
    },
  )

  it('passes per-request context for scopes and enabled checks, and strips public', async () => {
    const scoped = defineMcpTool({
      name: 'secret',
      scopes: ['admin:read'],
      enabled: (event) => event.context.oauth?.sub === 'ada',
      handler: (event) => `allowed:${event.context.oauth?.sub}`,
    })

    const allowed = await invokeMcpTool(
      scoped,
      {},
      { context: { oauth: { sub: 'ada', scope: 'admin:read' } } },
    )
    expect(textOf(allowed)).toBe('allowed:ada')

    await expect(
      invokeMcpTool(scoped, {}, { context: { oauth: { sub: 'ada', scope: 'other' } } }),
    ).rejects.toMatchObject({ code: -32003 })

    const pub = defineMcpTool({
      name: 'pub',
      public: true,
      handler: () => 'open',
    })
    expect(textOf(await invokeMcpTool(pub))).toBe('open')
  })
})

describe('auditMcpHandler', () => {
  function cleanHandler() {
    return createMcpHandler({
      name: 'clean',
      tools: [
        defineMcpTool({
          name: 'calculate-bmi',
          description: 'Calculate Body Mass Index from weight in kg and height in meters.',
          annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
          inputSchema: z
            .object({
              weightKg: z.number().describe('Weight in kilograms'),
              heightM: z.number().describe('Height in meters'),
            })
            .meta({ examples: [{ weightKg: 70, heightM: 1.75 }] }),
          outputSchema: z.object({ bmi: z.number() }),
          handler: ({ weightKg, heightM }) => ({
            bmi: Math.round((weightKg / (heightM * heightM)) * 100) / 100,
          }),
        }),
      ],
      prompts: [
        defineMcpPrompt({
          name: 'health-check',
          description: 'Compute BMI using the `calculate-bmi` tool.',
          handler: () => 'Call `calculate-bmi` with the user weight and height.',
        }),
      ],
    })
  }

  it.each(['modern', 'legacy'] as const)(
    'passes a well-formed catalog on %s and reports accurate metrics',
    async (era) => {
      const report = await auditMcpHandler(cleanHandler(), {
        era,
        maxCatalogBytes: 4096,
        maxCatalogTokens: 1024,
        executeExamples: true,
        strict: true,
      })

      expect(report.ok).toBe(true)
      expect(report.issues).toEqual([])
      expect(report.catalog.toolCount).toBe(1)
      expect(report.catalog.promptCount).toBe(1)
      expect(report.catalog.toolsListBytes).toBeGreaterThan(0)
      expect(report.catalog.estimatedTokens).toBe(Math.ceil(report.catalog.toolsListBytes / 4))
      expect(report.catalog.tools).toEqual([
        expect.objectContaining({
          name: 'calculate-bmi',
          bytes: expect.any(Number),
          estimatedTokens: expect.any(Number),
        }),
      ])
      expect(report.examples).toEqual({ found: 1, executed: 1, passed: 1, failed: 0 })
    },
  )

  it('handles handlers with no prompts or tools cleanly', async () => {
    const empty = createMcpHandler({ name: 'empty' })
    const report = await auditMcpHandler(empty, { strict: true })
    expect(report.ok).toBe(true)
    expect(report.catalog.toolCount).toBe(0)
    expect(report.catalog.promptCount).toBe(0)
  })

  it('fails when tools/list exceeds byte or token budgets', async () => {
    const report = await auditMcpHandler(cleanHandler(), {
      maxCatalogBytes: 10,
      maxCatalogTokens: 2,
    })

    expect(report.ok).toBe(false)
    expect(report.issues.map((issue) => issue.rule)).toEqual([
      'catalog-bytes-exceeded',
      'catalog-tokens-exceeded',
    ])
    expect(report.issues.every((issue) => issue.severity === 'error')).toBe(true)
  })

  it('flags missing/long descriptions, missing annotations, and undocumented parameters', async () => {
    const messy = createMcpHandler({
      tools: [
        defineMcpTool({
          name: 'undocumented',
          inputSchema: z.object({
            query: z.string(),
            filter: z.object({ limit: z.number() }).describe('Filter criteria'),
            items: z.array(z.object({ id: z.string() })).describe('Items to process'),
          }),
          handler: () => 'ok',
        }),
        defineMcpTool({
          name: 'verbose',
          description: 'a'.repeat(301),
          annotations: { title: 'Only a title, no behavioral hints' },
          handler: () => 'ok',
        }),
      ],
    })

    const report = await auditMcpHandler(messy)
    // Warnings alone do not flip `ok` unless `strict: true`.
    expect(report.ok).toBe(true)
    expect(report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          rule: 'missing-description',
          severity: 'warning',
          target: 'undocumented',
        }),
        expect.objectContaining({
          rule: 'missing-annotations',
          severity: 'warning',
          target: 'undocumented',
        }),
        expect.objectContaining({
          rule: 'undocumented-parameter',
          target: 'undocumented',
          message: expect.stringContaining('"query"'),
        }),
        expect.objectContaining({
          rule: 'undocumented-parameter',
          target: 'undocumented',
          message: expect.stringContaining('"filter.limit"'),
        }),
        expect.objectContaining({
          rule: 'undocumented-parameter',
          target: 'undocumented',
          message: expect.stringContaining('"items[].id"'),
        }),
        expect.objectContaining({
          rule: 'description-too-long',
          severity: 'warning',
          target: 'verbose',
        }),
        expect.objectContaining({
          rule: 'missing-annotations',
          severity: 'warning',
          target: 'verbose',
        }),
      ]),
    )

    const strictReport = await auditMcpHandler(messy, { strict: true })
    expect(strictReport.ok).toBe(false)
  })

  it('detects invalid root inputSchema, unreferenced $defs, and accepts transitive/cyclic $defs', async () => {
    const mock = fakeMcp((method) =>
      method === 'tools/list'
        ? {
            tools: [
              {
                name: 'non-object-root',
                description: 'Has wrong root type',
                annotations: { readOnlyHint: true },
                inputSchema: { type: 'string' },
              },
              {
                name: 'unused-defs',
                description: 'Has unused definitions',
                annotations: { readOnlyHint: true },
                inputSchema: {
                  type: 'object',
                  properties: {
                    node: { $ref: '#/$defs/Node' },
                  },
                  $defs: {
                    Node: {
                      type: 'object',
                      description: 'Recursive tree node',
                      properties: {
                        child: { $ref: '#/$defs/Node' },
                        leaf: { $ref: '#/$defs/Leaf' },
                      },
                    },
                    Leaf: { type: 'string' },
                    Orphan: { type: 'number' },
                  },
                },
                outputSchema: {
                  type: 'object',
                  properties: {},
                  definitions: {
                    UnusedOut: { type: 'boolean' },
                  },
                },
              },
            ],
          }
        : { prompts: [] },
    )

    const report = await auditMcpHandler(mock)
    expect(report.ok).toBe(false)
    expect(report.issues).toEqual([
      expect.objectContaining({
        rule: 'invalid-input-schema-root',
        severity: 'error',
        target: 'non-object-root',
      }),
      expect.objectContaining({
        rule: 'unreferenced-defs',
        severity: 'warning',
        target: 'unused-defs',
        message: expect.stringContaining('Orphan'),
      }),
      expect.objectContaining({
        rule: 'unreferenced-defs',
        severity: 'warning',
        target: 'unused-defs',
        message: expect.stringContaining('UnusedOut'),
      }),
    ])
    // `node` gets its description via `$ref` to `#/$defs/Node`, so it is documented.
    expect(report.issues.some((issue) => issue.rule === 'undocumented-parameter')).toBe(false)
  })

  it('validates and optionally executes inputExamples from both schema and _meta', async () => {
    const writes: string[] = []
    const withExamples = createMcpHandler({
      tools: [
        defineMcpTool({
          name: 'read-item',
          description: 'Read an item',
          annotations: { readOnlyHint: true },
          inputSchema: z.object({ id: z.string().describe('Item id') }),
          _meta: { inputExamples: [{ id: 'ok' }, { id: 'missing' }] },
          handler: ({ id }) => {
            if (id === 'missing') {
              return { isError: true, content: [{ type: 'text', text: 'Not found' }] }
            }
            return `item:${id}`
          },
        }),
        defineMcpTool({
          name: 'delete-item',
          description: 'Delete an item',
          annotations: { destructiveHint: true },
          inputSchema: z
            .object({ id: z.string().describe('Item id') })
            .meta({ examples: [{ id: 'item-1' }] }),
          handler: ({ id }) => {
            writes.push(id)
            return `deleted:${id}`
          },
        }),
        defineMcpTool({
          name: 'bad-example',
          description: 'Has non-object example',
          annotations: { readOnlyHint: true },
          _meta: { inputExamples: ['not-an-object'] },
          handler: () => 'ok',
        }),
      ],
    })

    const staticReport = await auditMcpHandler(withExamples)
    expect(writes).toEqual([])
    expect(staticReport.examples).toEqual({ found: 4, executed: 0, passed: 0, failed: 0 })
    expect(staticReport.issues).toEqual([
      expect.objectContaining({
        rule: 'invalid-input-example',
        severity: 'error',
        target: 'bad-example',
      }),
    ])

    const readOnlyReport = await auditMcpHandler(withExamples, { executeExamples: 'read-only' })
    expect(writes).toEqual([])
    expect(readOnlyReport.ok).toBe(false)
    expect(readOnlyReport.examples).toEqual({ found: 4, executed: 2, passed: 1, failed: 2 })
    expect(readOnlyReport.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          rule: 'input-example-failed',
          target: 'read-item',
          message: expect.stringContaining('Not found'),
        }),
        expect.objectContaining({
          rule: 'invalid-input-example',
          target: 'bad-example',
        }),
      ]),
    )

    const fullReport = await auditMcpHandler(withExamples, { executeExamples: true })
    expect(writes).toEqual(['item-1'])
    expect(fullReport.examples).toEqual({ found: 4, executed: 3, passed: 2, failed: 2 })
  })

  it('validates prompt tool references and handles prompt arguments cleanly', async () => {
    const withPrompts = createMcpHandler({
      tools: [
        defineMcpTool({
          name: 'list-pages',
          description: 'List documentation pages',
          annotations: { readOnlyHint: true },
          handler: () => ['intro'],
        }),
      ],
      prompts: [
        defineMcpPrompt({
          name: 'valid-prompt',
          description: 'Uses `list-pages` tool and mentions `defineMcpTool` in prose.',
          handler: () => 'Call `list-pages`, then check `defineMcpTool` examples.',
        }),
        defineMcpPrompt({
          name: 'stale-prompt',
          description: 'Calls tool `get-old-page`.',
          _meta: { tools: ['missing-meta-tool'] },
          inputSchema: z.object({ topic: z.string() }),
          handler: ({ topic }) =>
            `First invoke \`search-legacy\` for ${topic}, then use the \`list-pages\` tool.`,
        }),
        defineMcpPrompt({
          name: 'strict-enum-prompt',
          inputSchema: z.object({ env: z.enum(['prod', 'staging']) }),
          handler: ({ env }) => `Deploy to ${env} using the \`deploy-missing\` tool.`,
        }),
      ],
    })

    // Without promptArguments, `strict-enum-prompt` fails synthetic validation (-32602)
    // and is skipped without a false `prompt-render-failed` error.
    const defaultReport = await auditMcpHandler(withPrompts)
    expect(defaultReport.ok).toBe(false)
    expect(defaultReport.issues).toEqual([
      expect.objectContaining({
        rule: 'unknown-prompt-tool-ref',
        target: 'stale-prompt',
        message: expect.stringContaining('"missing-meta-tool"'),
      }),
      expect.objectContaining({
        rule: 'unknown-prompt-tool-ref',
        target: 'stale-prompt',
        message: expect.stringContaining('"get-old-page"'),
      }),
      expect.objectContaining({
        rule: 'unknown-prompt-tool-ref',
        target: 'stale-prompt',
        message: expect.stringContaining('"search-legacy"'),
      }),
    ])

    // Supplying `promptArguments` renders `strict-enum-prompt` and catches `deploy-missing`.
    const suppliedReport = await auditMcpHandler(withPrompts, {
      promptArguments: { 'strict-enum-prompt': { env: 'prod' } },
    })
    expect(suppliedReport.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          rule: 'unknown-prompt-tool-ref',
          target: 'strict-enum-prompt',
          message: expect.stringContaining('"deploy-missing"'),
        }),
      ]),
    )
  })

  it('forwards headers such as Authorization and X-MCP-Tools during audit', async () => {
    const authed = createMcpHandler({
      auth: { tokens: ['secret'] },
      tools: [
        defineMcpTool({
          name: 'alpha',
          description: 'Alpha tool',
          annotations: { readOnlyHint: true },
          handler: () => 'a',
        }),
        defineMcpTool({
          name: 'beta',
          description: 'Beta tool',
          annotations: { readOnlyHint: true },
          handler: () => 'b',
        }),
      ],
    })

    await expect(auditMcpHandler(authed)).rejects.toThrow(/Unauthorized|401/)

    const report = await auditMcpHandler(authed, {
      headers: { Authorization: 'Bearer secret', 'X-MCP-Tools': 'alpha' },
      strict: true,
    })
    expect(report.ok).toBe(true)
    expect(report.catalog.toolCount).toBe(1)
    expect(report.catalog.tools.map((tool) => tool.name)).toEqual(['alpha'])
  })

  it('closes legacy sessions, follows pagination cursors, and reports render/protocol failures', async () => {
    const stateful = createMcpHandler({
      session: true,
      tools: [
        defineMcpTool({
          name: 'broken-output',
          description: 'Fails output schema validation on example execution',
          annotations: { readOnlyHint: true },
          outputSchema: z.object({ n: z.number() }),
          _meta: { inputExamples: [{}] },
          handler: () => ({ n: Number.NaN }),
        }),
      ],
      prompts: [
        defineMcpPrompt({
          name: 'broken-prompt',
          handler: () => {
            throw new Error('render boom')
          },
        }),
      ],
    })

    const legacyReport = await auditMcpHandler(stateful, { era: 'legacy', executeExamples: true })
    expect(legacyReport.ok).toBe(false)
    expect(legacyReport.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          rule: 'input-example-failed',
          target: 'broken-output',
        }),
        expect.objectContaining({
          rule: 'prompt-render-failed',
          target: 'broken-prompt',
        }),
      ]),
    )

    const paginated = fakeMcp((method, { cursor }) => {
      if (method !== 'tools/list') return { prompts: [] }
      const name = cursor ? 'second' : 'first'
      return {
        tools: [
          {
            name,
            description: `${name} tool`,
            annotations: { readOnlyHint: true },
            inputSchema: { type: 'object', properties: {} },
          },
        ],
        ...(cursor ? {} : { nextCursor: 'page-2' }),
      }
    })

    const pagedReport = await auditMcpHandler(paginated, { strict: true })
    expect(pagedReport.ok).toBe(true)
    expect(pagedReport.catalog.tools.map((tool) => tool.name)).toEqual(['first', 'second'])

    const looping = fakeMcp(() => ({ tools: [], nextCursor: 'same' }))
    await expect(auditMcpHandler(looping)).rejects.toThrow(/repeated pagination cursor/)

    const badJson: McpFetchHandler = {
      fetch: async () => new Response('not json', { status: 500 }),
    }
    await expect(auditMcpHandler(badJson)).rejects.toThrow(/HTTP 500/)

    const stringError: McpFetchHandler = {
      fetch: async () =>
        new Response(JSON.stringify({ error: 'Bad request' }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        }),
    }
    await expect(auditMcpHandler(stringError)).rejects.toThrow(/HTTP 400: Bad request/)
  })
})

describe('toAiSdkTools', () => {
  it.each(['modern', 'legacy'] as const)(
    'bridges an in-memory handler into AI SDK dynamic tools on %s',
    async (era) => {
      const server = createMcpHandler({
        session: era === 'legacy',
        tools: [
          defineMcpTool({
            name: 'greet',
            title: 'Greet user',
            description: 'Greet someone by name',
            inputSchema: z.object({ name: z.string().describe('Person name') }),
            outputSchema: z.object({ greeting: z.string() }),
            _meta: { category: 'demo' },
            handler: ({ name }) => ({ greeting: `Hello ${name}!` }),
          }),
        ],
      })

      const tools = await toAiSdkTools(server, { era })
      expect(Object.keys(tools)).toEqual(['greet'])

      const greet = tools.greet!
      expect(greet.type).toBe('dynamic')
      expect(greet.title).toBe('Greet user')
      expect(greet.description).toBe('Greet someone by name')
      expect(greet._meta).toMatchObject({ category: 'demo' })

      const schema = greet.inputSchema['~standard'].jsonSchema.input({ target: 'draft-07' })
      expect(schema).toMatchObject({
        type: 'object',
        properties: { name: { type: 'string', description: 'Person name' } },
        required: ['name'],
      })
      expect(greet.inputSchema['~standard'].jsonSchema.output({ target: 'draft-07' })).toEqual(
        schema,
      )
      expect(greet.inputSchema['~standard'].validate({ name: 'Ada' })).toEqual({
        value: { name: 'Ada' },
      })
      expect(greet.inputSchema['~standard'].validate(undefined)).toEqual({ value: {} })
      expect(greet.inputSchema['~standard'].validate('nope')).toEqual({
        issues: [{ message: 'Tool arguments must be a JSON object.' }],
      })

      const result = await greet.execute({ name: 'Ada' })
      expect(structuredOf<{ greeting: string }>(result)).toEqual({ greeting: 'Hello Ada!' })
      expect(textOf(result)).toBe('{"greeting":"Hello Ada!"}')
    },
  )

  it('respects abortSignal and custom headers', async () => {
    const calls: string[] = []
    const authed = createMcpHandler({
      auth: { tokens: ['tok'] },
      tools: [
        defineMcpTool({
          name: 'ping',
          handler: (event) => {
            calls.push(event.req.headers.get('x-trace') ?? '')
            return 'pong'
          },
        }),
      ],
    })

    const tools = await toAiSdkTools(authed, {
      headers: { Authorization: 'Bearer tok', 'x-trace': 't1' },
    })

    const controller = new AbortController()
    controller.abort(new Error('cancelled'))
    await expect(tools.ping!.execute({}, { abortSignal: controller.signal })).rejects.toThrow(
      'cancelled',
    )
    expect(calls).toEqual([])

    expect(textOf(await tools.ping!.execute({}))).toBe('pong')
    expect(calls).toEqual(['t1'])
  })
})

describe('MCP Events testing helpers and audit rules', () => {
  it('supports list, poll, subscribe, unsubscribe, retries, and client helpers end to end', async () => {
    const log = createMcpEventLog<{ version: string; kind: 'major' | 'minor' }>()
    const receiver = createMockWebhookReceiver<{ version: string; kind: 'major' | 'minor' }>()
    const releasePublished = defineMcpEvent({
      name: 'release.published',
      description: 'Fires when a new release is published.',
      inputSchema: z
        .object({
          kind: z.enum(['major', 'minor']).optional().describe('Release semver kind'),
        })
        .strict(),
      payloadSchema: z.object({
        version: z.string(),
        kind: z.enum(['major', 'minor']),
      }),
      check: (args, position) =>
        log.poll(position, (occ) => !args.kind || occ.data.kind === args.kind),
      match: (args, occ) => !args.kind || occ.data.kind === args.kind,
    })

    const eventsHandler = createMcpHandler({
      name: 'events-testing',
      events: [releasePublished],
      eventsOptions: {
        webhook: {
          fetch: receiver.fetch,
          principal: () => 'tester',
        },
      },
    })

    const listed = await listMcpEvents(eventsHandler)
    expect(listed).toHaveLength(1)
    expect(listed[0]?.name).toBe('release.published')
    expect(listed[0]?.delivery).toEqual(['poll', 'webhook'])

    const initial = await pollMcpEvent<{ version: string; kind: 'major' | 'minor' }>(
      eventsHandler,
      { name: 'release.published', arguments: { kind: 'major' }, cursor: null },
    )
    expect(initial.events).toEqual([])
    expect(initial.cursor).toBe('0')

    const sub = await subscribeMcpEvent(eventsHandler, {
      name: 'release.published',
      arguments: { kind: 'major' },
      delivery: { url: receiver.url, secret: receiver.secret },
    })
    expect(sub.id).toMatch(/^sub_/)
    expect(receiver.challenges).toHaveLength(1)

    const minor = await log.append({
      eventId: 'rel-4.8',
      data: { version: '4.8.0', kind: 'minor' },
    })
    await releasePublished.emit(minor)
    expect(receiver.deliveries).toHaveLength(0)

    receiver.failNext(1, 503)
    const major = await log.append({
      eventId: 'rel-5.0',
      data: { version: '5.0.0', kind: 'major' },
    })
    await releasePublished.emit(major)
    expect(receiver.deliveries).toHaveLength(0)

    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.now() + 61_000)
      await eventsHandler.retryEvents()
    } finally {
      vi.useRealTimers()
    }
    expect(receiver.deliveries).toHaveLength(1)
    expect(receiver.deliveries[0]?.data).toEqual({ version: '5.0.0', kind: 'major' })

    const polled = await pollMcpEvent<{ version: string; kind: 'major' | 'minor' }>(eventsHandler, {
      name: 'release.published',
      arguments: { kind: 'major' },
      cursor: initial.cursor,
    })
    expect(polled.events.map((e) => e.eventId)).toEqual(['rel-5.0'])

    // Verify helper on createMcpTestClient as well
    await using client = await createMcpTestClient(eventsHandler)
    expect((await client.listEvents()).map((e) => e.name)).toEqual(['release.published'])
    const clientPoll = await client.pollEvent<{ version: string; kind: 'major' | 'minor' }>({
      name: 'release.published',
      cursor: '0',
    })
    expect(clientPoll.events).toHaveLength(2)

    await unsubscribeMcpEvent(eventsHandler, {
      name: 'release.published',
      arguments: { kind: 'major' },
      delivery: { url: receiver.url },
    })
    const another = await log.append({
      eventId: 'rel-6.0',
      data: { version: '6.0.0', kind: 'major' },
    })
    await releasePublished.emit(another)
    expect(receiver.deliveries).toHaveLength(1)

    expect(
      await verifyMcpWebhookSignature({
        secret: receiver.secret,
        webhookId: 'bad',
        webhookTimestamp: '0',
        webhookSignature: 'v1,invalid',
        rawBody: '{}',
      }),
    ).toBe(false)
  })

  it('audits event descriptions, strict input schemas, and undocumented parameters in auditMcpHandler()', async () => {
    const clean = defineMcpEvent({
      name: 'clean.event',
      description: 'Clean well-documented event.',
      inputSchema: z.object({ repo: z.string().describe('Repository slug') }).strict(),
      payloadSchema: z.object({ ok: z.boolean() }),
      check: () => ({ events: [], cursor: '0' }),
    })
    const messy = defineMcpEvent({
      name: 'messy.event',
      inputSchema: z.object({ repo: z.string() }),
      payloadSchema: z.object({ ok: z.boolean() }),
      check: () => ({ events: [], cursor: '0' }),
    })

    const cleanReport = await auditMcpHandler(createMcpHandler({ events: [clean] }), {
      strict: true,
    })
    expect(cleanReport.ok).toBe(true)
    expect(cleanReport.catalog.eventCount).toBe(1)
    expect(cleanReport.catalog.events).toEqual([{ name: 'clean.event', delivery: ['poll'] }])

    const messyReport = await auditMcpHandler(createMcpHandler({ events: [messy] }))
    expect(messyReport.catalog.eventCount).toBe(1)
    expect(messyReport.issues.map((i) => i.rule)).toEqual(
      expect.arrayContaining([
        'missing-description',
        'undocumented-parameter',
        'loose-event-input-schema',
      ]),
    )
  })
})
