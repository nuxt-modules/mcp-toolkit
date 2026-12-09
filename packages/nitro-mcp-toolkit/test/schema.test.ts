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
})
