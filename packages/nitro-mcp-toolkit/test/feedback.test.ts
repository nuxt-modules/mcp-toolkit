import { describe, expect, it } from 'vitest'
import { createMcpHandler, defineMcpFeedbackTool } from '../src/runtime/index.ts'
import { createMcpTestClient, textOf } from '../src/testing/index.ts'
import type { McpFeedback } from '../src/runtime/index.ts'

const report = {
  task: '  Refund order 42  ',
  kind: 'broken',
  impact: 'blocked',
  description: 'refund-order returned 500 twice.',
}

describe('defineMcpFeedbackTool', () => {
  it('advertises the report schema and hands the validated report to the handler', async () => {
    const received: { feedback: McpFeedback; client?: string }[] = []
    await using client = await createMcpTestClient(
      createMcpHandler({
        tools: [
          defineMcpFeedbackTool({
            name: 'submit-feedback',
            handler: (feedback, event) => {
              received.push({ feedback, client: event.context.mcp.clientInfo?.name })
            },
          }),
        ],
      }),
    )

    const { tools } = await client.listTools()
    expect(tools[0]).toMatchObject({
      name: 'submit-feedback',
      title: 'Submit Feedback',
      inputSchema: {
        type: 'object',
        required: ['task', 'kind', 'impact', 'description'],
      },
    })
    expect(Object.keys(tools[0]!.inputSchema.properties!)).toEqual([
      'task',
      'kind',
      'impact',
      'description',
      'toolName',
    ])

    const result = await client.callTool({ name: 'submit-feedback', arguments: report })
    expect(result.isError).toBeFalsy()
    expect(textOf(result)).toBe('Feedback received. Thank you.')
    expect(received).toEqual([
      {
        feedback: {
          task: 'Refund order 42',
          kind: 'broken',
          impact: 'blocked',
          description: 'refund-order returned 500 twice.',
        },
        client: expect.any(String),
      },
    ])
  })

  it('rejects an invalid report before the handler runs', async () => {
    let calls = 0
    await using client = await createMcpTestClient(
      createMcpHandler({
        tools: [defineMcpFeedbackTool({ name: 'feedback', handler: () => void calls++ })],
      }),
    )

    const result = await client.callTool({
      name: 'feedback',
      arguments: { ...report, kind: 'bug', description: '   ' },
    })

    expect(result.isError).toBe(true)
    expect(textOf(result)).toMatch(/kind/)
    expect(textOf(result)).toMatch(/description/)
    expect(calls).toBe(0)
  })

  it("returns the handler's own result and keeps overridden metadata", async () => {
    await using client = await createMcpTestClient(
      createMcpHandler({
        tools: [
          defineMcpFeedbackTool({
            name: 'feedback',
            description: 'Tell the Orders team what went wrong.',
            handler: async (feedback) => `Filed ORD-7 for ${feedback.toolName}`,
          }),
        ],
      }),
    )

    const { tools } = await client.listTools()
    expect(tools[0]?.description).toBe('Tell the Orders team what went wrong.')
    const result = await client.callTool({
      name: 'feedback',
      arguments: { ...report, toolName: 'refund-order' },
    })
    expect(textOf(result)).toBe('Filed ORD-7 for refund-order')
  })
})
