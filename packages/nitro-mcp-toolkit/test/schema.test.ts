import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createMcpHandler, defineMcpPrompt, defineMcpTool } from '../src/runtime/index.ts'
import { createMcpTestClient } from '../src/testing/index.ts'

describe('prompt arguments reach the engine', () => {
  it('serves completions declared on an argument', async () => {
    const handler = createMcpHandler({
      name: 'completions',
      prompts: [
        defineMcpPrompt({
          name: 'pick',
          arguments: [
            {
              name: 'fruit',
              complete: (ctx) => ({
                values: ['apple', 'apricot', 'banana'].filter((fruit) =>
                  fruit.startsWith(ctx.argument.value),
                ),
              }),
            },
          ],
          handler: ({ fruit }) => `You picked ${fruit}`,
        }),
      ],
    })

    await using client = await createMcpTestClient(handler)

    const completion = await client.complete({
      ref: { type: 'ref/prompt', name: 'pick' },
      argument: { name: 'fruit', value: 'ap' },
    })

    expect(completion.completion.values).toEqual(['apple', 'apricot'])

    const result = await client.getPrompt({ name: 'pick', arguments: { fruit: 'apple' } })
    expect(result.messages).toEqual([
      { role: 'user', content: { type: 'text', text: 'You picked apple' } },
    ])
  })

  it('advertises a stable schema, call after call', async () => {
    const handler = createMcpHandler({
      name: 'stable',
      prompts: [
        defineMcpPrompt({
          name: 'greet',
          inputSchema: z.object({ name: z.string() }),
          handler: ({ name }) => name,
        }),
      ],
    })

    await using client = await createMcpTestClient(handler)

    const first = (await client.listPrompts()).prompts[0]
    for (let i = 0; i < 5; i++) {
      await client.listPrompts()
    }

    expect((await client.listPrompts()).prompts[0]).toEqual(first)
  })
})

describe('tool input schemas', () => {
  it('converts each schema to JSON Schema once, however often tools are listed', async () => {
    let conversions = 0
    const value = z.object({ id: z.string() })
    const counted = {
      '~standard': {
        ...value['~standard'],
        jsonSchema: {
          input: (options: { target: string }) => {
            conversions++
            return value['~standard'].jsonSchema.input(options)
          },
          output: (options: { target: string }) => value['~standard'].jsonSchema.output(options),
        },
      },
    }
    const handler = createMcpHandler({
      tools: [defineMcpTool({ name: 'lookup', inputSchema: counted, handler: ({ id }) => id })],
    })

    await using client = await createMcpTestClient(handler)
    for (let i = 0; i < 5; i++) await client.listTools()
    const refused = await client.callTool({ name: 'lookup', arguments: { id: 1 } })
    const accepted = await client.callTool({ name: 'lookup', arguments: { id: 'a' } })

    expect(conversions).toBe(1)
    expect(refused.isError).toBe(true)
    expect(accepted.content).toEqual([{ type: 'text', text: 'a' }])
  })

  it('strips $schema and trivial propertyNames while keeping constrained keys and user fields', async () => {
    const handler = createMcpHandler({
      tools: [
        defineMcpTool({
          name: 'records',
          inputSchema: z
            .object({
              labels: z.record(z.string(), z.string()),
              nested: z.union([z.boolean(), z.record(z.string(), z.unknown())]),
              scoped: z.record(z.string().regex(/^[a-z]+$/), z.number()),
              $schema: z.string().optional(),
              propertyNames: z.object({ type: z.string() }).optional(),
            })
            .meta({
              examples: [
                {
                  labels: { env: 'prod' },
                  nested: true,
                  scoped: { ok: 1 },
                  $schema: 'https://example.com/custom',
                  propertyNames: { type: 'string' },
                },
              ],
            }),
          outputSchema: z.object({
            releases: z.record(z.string(), z.string()),
            tags: z.record(z.enum(['v2', 'v3']), z.string()),
          }),
          handler: () => ({ releases: { v2: '2.0.0' }, tags: { v2: 'a', v3: 'b' } }),
        }),
      ],
    })

    await using client = await createMcpTestClient(handler)
    const { tools } = await client.listTools()
    const tool = tools.find((entry) => entry.name === 'records')

    // Redundant $schema and trivial propertyNames: { type: 'string' } are stripped.
    expect(tool?.inputSchema).not.toHaveProperty('$schema')
    expect(tool?.outputSchema).not.toHaveProperty('$schema')
    expect(tool?.inputSchema.properties?.labels).not.toHaveProperty('propertyNames')
    expect(tool?.inputSchema.properties?.nested).toMatchObject({
      anyOf: [{ type: 'boolean' }, { type: 'object', additionalProperties: {} }],
    })
    expect(
      (tool?.inputSchema.properties?.nested as { anyOf?: Record<string, unknown>[] })?.anyOf?.[1],
    ).not.toHaveProperty('propertyNames')
    expect(
      (tool?.outputSchema?.properties as Record<string, unknown> | undefined)?.releases,
    ).not.toHaveProperty('propertyNames')

    // Non-trivial propertyNames constraints stay intact.
    expect(tool?.inputSchema.properties?.scoped).toMatchObject({
      propertyNames: { type: 'string', pattern: '^[a-z]+$' },
    })
    expect(
      (tool?.outputSchema?.properties as Record<string, unknown> | undefined)?.tags,
    ).toMatchObject({
      propertyNames: { type: 'string', enum: ['v2', 'v3'] },
    })

    // User properties and example data named $schema / propertyNames stay intact.
    expect(tool?.inputSchema.properties).toHaveProperty('$schema')
    expect(tool?.inputSchema.properties).toHaveProperty('propertyNames')
    expect(tool?.inputSchema).toMatchObject({
      examples: [
        {
          labels: { env: 'prod' },
          nested: true,
          scoped: { ok: 1 },
          $schema: 'https://example.com/custom',
          propertyNames: { type: 'string' },
        },
      ],
    })

    // Runtime validation still enforces constrained record keys.
    const invalid = await client.callTool({
      name: 'records',
      arguments: { labels: { a: 'b' }, nested: false, scoped: { BAD_KEY: 1 } },
    })
    expect(invalid.isError).toBe(true)

    const valid = await client.callTool({
      name: 'records',
      arguments: { labels: { a: 'b' }, nested: { k: 1 }, scoped: { ok: 1 } },
    })
    expect(valid.isError).toBeFalsy()
  })
})
