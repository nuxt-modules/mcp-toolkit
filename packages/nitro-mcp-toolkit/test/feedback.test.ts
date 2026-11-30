import { describe, expect, it } from 'vitest'
import { createMcpHandler, defineMcpFeedbackTool } from '../src/runtime/index.ts'
import { createMcpTestClient, textOf } from '../src/testing/index.ts'
import type { McpFeedback } from '../src/runtime/index.ts'

describe('defineMcpFeedbackTool', () => {
  it('advertises the report schema and hands the validated report to the handler', async () => {
    const received: { feedback: McpFeedback; client?: string }[] = []
    await using client = await createMcpTestClient(
      createMcpHandler({
        tools: [
          defineMcpFeedbackTool({
            name: 'send-feedback',
            handler: (feedback, event) => {
              received.push({ feedback, client: event.context.mcp.clientInfo?.name })
            },
          }),
        ],
      }),
    )

    const { tools } = await client.listTools()
    expect(tools[0]).toMatchObject({
      name: 'send-feedback',
      title: 'Send Feedback',
      inputSchema: { type: 'object', required: ['kind', 'summary'] },
    })
    expect(Object.keys(tools[0]!.inputSchema.properties!)).toEqual([
      'kind',
      'summary',
      'toolName',
      'impact',
      'details',
      'suggestion',
      'task',
    ])

    const result = await client.callTool({
      name: 'send-feedback',
      arguments: {
        kind: 'broken',
        summary: '  refund-order returns 500 for partial refunds ',
        toolName: 'refund-order',
        impact: 'worked_around',
        details:
          'Called refund-order {"amount": 5}; got "Internal error". Cancelled and re-created the order.',
        suggestion: '',
      },
    })
    expect(result.isError).toBeFalsy()
    expect(textOf(result)).toMatch(/continue the user's task/)
    expect(received).toEqual([
      {
        feedback: {
          kind: 'broken',
          summary: 'refund-order returns 500 for partial refunds',
          toolName: 'refund-order',
          impact: 'worked_around',
          details:
            'Called refund-order {"amount": 5}; got "Internal error". Cancelled and re-created the order.',
        },
        client: expect.any(String),
      },
    ])
  })

  it('accepts a missing capability or praise with only kind and summary', async () => {
    const received: McpFeedback[] = []
    await using client = await createMcpTestClient(
      createMcpHandler({
        tools: [defineMcpFeedbackTool({ name: 'feedback', handler: (f) => void received.push(f) })],
      }),
    )

    await client.callTool({
      name: 'feedback',
      arguments: { kind: 'missing', summary: 'No tool to cancel several orders in one call.' },
    })
    await client.callTool({
      name: 'feedback',
      arguments: { kind: 'praise', summary: 'search-orders filters were easy to use.' },
    })

    expect(received).toEqual([
      { kind: 'missing', summary: 'No tool to cancel several orders in one call.' },
      { kind: 'praise', summary: 'search-orders filters were easy to use.' },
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
      arguments: { kind: 'bug', summary: '   ', impact: 'severe' },
    })

    expect(result.isError).toBe(true)
    expect(textOf(result)).toMatch(/kind/)
    expect(textOf(result)).toMatch(/summary/)
    expect(textOf(result)).toMatch(/impact/)
    expect(calls).toBe(0)
  })

  it("returns the handler's own result and keeps overridden metadata", async () => {
    await using client = await createMcpTestClient(
      createMcpHandler({
        tools: [
          defineMcpFeedbackTool({
            name: 'feedback',
            description: 'Tell the Orders team what went wrong.',
            handler: async (feedback) => `Filed ORD-7: ${feedback.summary}`,
          }),
        ],
      }),
    )

    const { tools } = await client.listTools()
    expect(tools[0]?.description).toBe('Tell the Orders team what went wrong.')
    const result = await client.callTool({
      name: 'feedback',
      arguments: { kind: 'idea', summary: 'Add a dry-run flag to refund-order.' },
    })
    expect(textOf(result)).toBe('Filed ORD-7: Add a dry-run flag to refund-order.')
  })
})
