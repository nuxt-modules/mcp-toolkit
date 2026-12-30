import { createMcpHandler } from '../runtime/handler.ts'
import { createFetchRpc } from './rpc.ts'
import type { CallToolResult, McpTool } from '../runtime/index.ts'

export { createMcpTestClient } from './client.ts'
export type { McpFetchHandler, McpTestClient, McpTestClientOptions } from './client.ts'
export { structuredOf, textOf } from './helpers.ts'
export { auditMcpHandler } from './audit.ts'
export type {
  AuditMcpHandlerOptions,
  McpAuditEventMetrics,
  McpAuditIssue,
  McpAuditReport,
  McpAuditRule,
  McpAuditSeverity,
  McpAuditToolMetrics,
} from './audit.ts'
export {
  createMockWebhookReceiver,
  listMcpEvents,
  pollMcpEvent,
  streamMcpEvent,
  subscribeMcpEvent,
  unsubscribeMcpEvent,
  verifyMcpWebhookSignature,
} from './events.ts'
export type {
  McpEventPollResult,
  McpEventStream,
  McpEventStreamActive,
  McpEventSubscribeResult,
  McpEventTestOptions,
  McpListedEvent,
  McpStreamEventOccurrence,
  McpWireEventOccurrence,
  MockWebhookDelivery,
  MockWebhookReceiver,
  MockWebhookReceiverOptions,
  MockWebhookTermination,
  PollMcpEventParams,
  StreamMcpEventParams,
  SubscribeMcpEventParams,
  UnsubscribeMcpEventParams,
  VerifyMcpWebhookSignatureInput,
} from './events.ts'
export { toAiSdkTools } from './ai-sdk.ts'
export type { McpAiSdkTool, McpAiSdkToolSet, ToAiSdkToolsOptions } from './ai-sdk.ts'

export interface InvokeMcpToolOptions {
  /** Protocol revision to run against. @default 'modern' */
  era?: 'modern' | 'legacy'
  /** Request URL. @default 'http://localhost/mcp' */
  url?: string
  /** Extra HTTP headers on the request, such as `Authorization`. */
  headers?: Record<string, string>
  /**
   * Per-request H3 event context, passed to `handler.fetch(request, context)`.
   * Useful for supplying `oauth` claims or middleware state in unit tests.
   */
  context?: Record<string, unknown>
}

/**
 * Invoke a single `defineMcpTool` definition directly in memory through the
 * real MCP pipeline (input validation, output validation, scopes, `enabled`,
 * and result coercion) without wiring a handler or client by hand.
 *
 * @example
 * ```ts
 * import greet from '../server/mcp/tools/greet'
 * import { invokeMcpTool, structuredOf } from '@nuxtjs/mcp-toolkit/testing'
 *
 * const result = await invokeMcpTool(greet, { name: 'Ada' })
 * expect(structuredOf<{ greeting: string }>(result)).toEqual({ greeting: 'Hello Ada!' })
 * ```
 */
export async function invokeMcpTool(
  tool: McpTool,
  args: Record<string, unknown> = {},
  options: InvokeMcpToolOptions = {},
): Promise<CallToolResult> {
  const { era = 'modern', url = 'http://localhost/mcp', headers, context } = options
  const name = tool.name ?? 'tool'
  // Discovered tools often omit `name` (derived from filename), and `public`
  // tools should remain unit-testable without configuring an OAuth server.
  const isolated: McpTool = {
    ...tool,
    name,
    ...(tool.public ? { public: undefined } : {}),
  }
  const handler = createMcpHandler({ tools: [isolated] })
  const rpc = createFetchRpc(handler, {
    era,
    url,
    headers,
    context: context ? () => ({ ...context }) : undefined,
  })
  try {
    return await rpc.call<CallToolResult>('tools/call', { name, arguments: args })
  } finally {
    await rpc.close()
  }
}
