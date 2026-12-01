import type { Tracer } from '@opentelemetry/api'
import type { McpTracingOptions } from './tracing.ts'

export interface McpOtelOptions extends Omit<McpTracingOptions, 'tracer'> {
  /** @default the registered provider's `nitro-mcp-toolkit` tracer */
  tracer?: Tracer
}

/**
 * Tracing options typed against `@opentelemetry/api`. Spans are on by default;
 * use this to pick a tracer or to record arguments and results.
 *
 * @example
 * ```ts
 * import { otel } from 'nitro-mcp-toolkit/otel'
 *
 * createMcpHandler({ tools, tracing: otel({ tracer, captureArguments: true }) })
 * ```
 */
export function otel(options: McpOtelOptions = {}): McpTracingOptions {
  return options
}
