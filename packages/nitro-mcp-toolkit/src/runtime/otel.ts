import { SpanKind, SpanStatusCode, context, propagation, trace } from '@opentelemetry/api'
import type { Attributes, Tracer } from '@opentelemetry/api'
import type { McpObserver, McpOperationEnd, McpOperationInfo } from './observe.ts'

type Capture = boolean | ((value: unknown, operation: McpOperationInfo) => unknown)

export interface McpOtelOptions {
  /** @default trace.getTracer('nitro-mcp-toolkit') */
  tracer?: Tracer
  /**
   * Record arguments as `gen_ai.tool.call.arguments` (or `gen_ai.prompt.variables`).
   * Arguments are user data: pass a function to redact them first.
   *
   * @default false
   */
  captureArguments?: Capture
  /** Record a tool's result as `gen_ai.tool.call.result`. @default false */
  captureResult?: Capture
}

const FAILED = new Set<McpOperationEnd['outcome']>(['error', 'tool_error', 'refused'])

function captured(capture: Capture | undefined, value: unknown, operation: McpOperationInfo) {
  if (!capture || value === undefined) return undefined
  const kept = capture === true ? value : capture(value, operation)
  return kept === undefined ? undefined : JSON.stringify(kept)
}

/** Low-cardinality target, per the semantic conventions: never a resource URI. */
function spanName(operation: McpOperationInfo): string {
  return operation.kind === 'resource' ? operation.method : `${operation.method} ${operation.name}`
}

function attributes(operation: McpOperationInfo, options: McpOtelOptions): Attributes {
  const { kind, method, name, uri, requestId, sessionId, protocolVersion } = operation
  const args = captured(options.captureArguments, operation.arguments, operation)
  return {
    'mcp.method.name': method,
    ...(kind === 'tool'
      ? { 'gen_ai.tool.name': name, 'gen_ai.operation.name': 'execute_tool' }
      : kind === 'prompt'
        ? { 'gen_ai.prompt.name': name }
        : { ...(uri ? { 'mcp.resource.uri': uri } : {}) }),
    ...(requestId !== undefined ? { 'jsonrpc.request.id': String(requestId) } : {}),
    ...(sessionId ? { 'mcp.session.id': sessionId } : {}),
    ...(protocolVersion ? { 'mcp.protocol.version': protocolVersion } : {}),
    ...(args !== undefined
      ? { [kind === 'prompt' ? 'gen_ai.prompt.variables' : 'gen_ai.tool.call.arguments']: args }
      : {}),
  }
}

function errorType(end: McpOperationEnd): string | undefined {
  if (end.code !== undefined) return String(end.code)
  if (end.outcome === 'tool_error') return 'tool_error'
  if (end.outcome !== 'error') return undefined
  return end.error instanceof Error ? end.error.name : '_OTHER'
}

/**
 * Trace every tool, resource, prompt and completion call as an OpenTelemetry
 * server span named after the MCP semantic conventions, such as
 * `tools/call get-user`. Continues a client's `traceparent` from `_meta`, and
 * makes the span active while the handler runs so its own spans nest under it.
 *
 * @example
 * ```ts
 * import { otel } from 'nitro-mcp-toolkit/otel'
 *
 * createMcpHandler({ tools, observers: [otel()] })
 * ```
 */
export function otel(options: McpOtelOptions = {}): McpObserver {
  const tracer = options.tracer ?? trace.getTracer('nitro-mcp-toolkit')

  return {
    name: 'otel',
    operation(operation) {
      const parent = operation.trace?.traceparent
        ? propagation.extract(context.active(), operation.trace)
        : context.active()
      const span = tracer.startSpan(
        spanName(operation),
        { kind: SpanKind.SERVER, attributes: attributes(operation, options) },
        parent,
      )
      const active = trace.setSpan(parent, span)

      return {
        run: (next) => context.with(active, next),
        end(end) {
          if (end.code !== undefined) span.setAttribute('rpc.status_code', String(end.code))
          const type = errorType(end)
          if (type) span.setAttribute('error.type', type)
          const result =
            operation.method === 'tools/call' && end.outcome === 'success'
              ? captured(options.captureResult, end.result, operation)
              : undefined
          if (result !== undefined) span.setAttribute('gen_ai.tool.call.result', result)
          if (end.error instanceof Error) span.recordException(end.error)
          if (FAILED.has(end.outcome)) span.setStatus({ code: SpanStatusCode.ERROR })
          span.end()
        },
      }
    },
    auth(decision) {
      if (decision.outcome !== 'denied') return
      trace.getActiveSpan()?.addEvent('mcp.auth.denied', {
        'mcp.auth.stage': decision.stage,
        ...(decision.missing ? { 'mcp.auth.scopes.missing': decision.missing } : {}),
      })
    },
  }
}
