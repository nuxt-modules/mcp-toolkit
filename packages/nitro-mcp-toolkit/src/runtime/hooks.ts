import type { CallToolResult, InputRequiredResult } from './spec.ts'
import type { H3Event } from 'h3'
import type {
  McpAuthDecision,
  McpFeedbackReport,
  McpObserver,
  McpOperationEnd,
  McpOperationInfo,
  McpRequestEnd,
  McpRequestInfo,
} from './observe.ts'
import type { McpToolCall } from './tool.ts'
import type { McpEventDelivery } from './webhook.ts'

/** The flat hooks `mcpHooksObserver` calls, as Nitro declares them. */
export interface McpHooks {
  'mcp:request': (request: McpRequestInfo) => void | Promise<void>
  'mcp:request:end': (payload: {
    request: McpRequestInfo
    end: McpRequestEnd
  }) => void | Promise<void>
  'mcp:operation': (operation: McpOperationInfo) => void | Promise<void>
  'mcp:operation:end': (payload: {
    operation: McpOperationInfo
    end: McpOperationEnd
  }) => void | Promise<void>
  'mcp:auth': (decision: McpAuthDecision) => void | Promise<void>
  'mcp:tool:called': (call: McpToolCall) => void | Promise<void>
  'mcp:feedback': (report: McpFeedbackReport, event: H3Event) => void | Promise<void>
  'mcp:event:delivery': (delivery: McpEventDelivery) => void | Promise<void>
}

interface HookCaller {
  callHook: <Name extends keyof McpHooks>(
    name: Name,
    ...args: Parameters<McpHooks[Name]>
  ) => unknown
}

/**
 * An observer that forwards every event to `mcp:*` hooks, such as Nitro's
 * runtime hooks. The module installs it on every endpoint it serves.
 *
 * @example
 * ```ts
 * import { createHooks } from 'hookable'
 *
 * const hooks = createHooks<McpHooks>()
 * createMcpHandler({ tools, observers: [mcpHooksObserver(hooks)] })
 * ```
 */
export function mcpHooksObserver(hooks: HookCaller): McpObserver {
  return {
    name: 'hooks',
    request(request) {
      void hooks.callHook('mcp:request', request)
      return { end: (end) => void hooks.callHook('mcp:request:end', { request, end }) }
    },
    operation(operation) {
      void hooks.callHook('mcp:operation', operation)
      return {
        end(end) {
          void hooks.callHook('mcp:operation:end', { operation, end })
          if (operation.method === 'tools/call' && end.result !== undefined)
            void hooks.callHook('mcp:tool:called', {
              name: operation.name,
              result: end.result as CallToolResult | InputRequiredResult,
              durationMs: end.durationMs,
              responseBytes: end.responseBytes,
              estimatedResponseTokens: end.estimatedResponseTokens,
              event: operation.event,
            })
        },
      }
    },
    auth: (decision) => void hooks.callHook('mcp:auth', decision),
    feedback: async (report, event) => {
      await hooks.callHook('mcp:feedback', report, event)
    },
    delivery: (delivery) => void hooks.callHook('mcp:event:delivery', delivery),
  }
}
