import { registerOTel } from '@vercel/otel'
import type { Span, SpanProcessor } from '@opentelemetry/sdk-trace-base'

const API_KEY = Symbol.for('opentelemetry.js.api.1')
const REDACTED = ['http.user_agent', 'http.referer', 'user_agent.original']

/** Keeps raw request headers out of every span, including Vercel's own request span. */
const redactHeaders: SpanProcessor = {
  onStart(span: Span) {
    for (const key of REDACTED) Reflect.deleteProperty(span.attributes, key)
  },
  onEnd() {},
  forceFlush: () => Promise.resolve(),
  shutdown: () => Promise.resolve(),
}

/**
 * Register `@vercel/otel`, so MCP spans reach Vercel's tracing and MCP
 * observability, unless the app already registered a tracer provider of its
 * own. The module calls this on the `vercel` preset.
 *
 * @example
 * ```ts
 * // server/plugins/otel.ts, for an app that wires tracing by hand
 * import { registerVercelOTel } from 'nitro-mcp-toolkit/vercel'
 *
 * export default () => registerVercelOTel()
 * ```
 */
export function registerVercelOTel(): void {
  const api: { trace?: unknown } | undefined = Reflect.get(globalThis, API_KEY)
  if (api?.trace) return
  registerOTel({
    serviceName: process.env.VERCEL_PROJECT_NAME,
    spanProcessors: [redactHeaders, 'auto'],
  })
}
