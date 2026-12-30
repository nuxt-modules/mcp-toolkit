import type { McpSpan, McpSpanContext, McpTracer } from './tracing.ts'

// Vercel exposes each request's telemetry sink here; `@vercel/otel` exports through it too.
const REQUEST_CONTEXT = Symbol.for('@vercel/request-context')
const HAS_IS_REMOTE = 0x100
const IS_REMOTE = 0x200

interface VercelTelemetry {
  rootSpanContext?: McpSpanContext
  reportSpans(data: unknown): void
}

type Value = { stringValue: string } | { intValue: number } | { doubleValue: number }

function value(value: string | number): Value {
  if (typeof value === 'string') return { stringValue: value }
  return Number.isInteger(value) ? { intValue: value } : { doubleValue: value }
}

function attributes(record: Record<string, string | number>) {
  return Object.entries(record).map(([key, entry]) => ({ key, value: value(entry) }))
}

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

function nanos(milliseconds: number): string {
  return `${Math.round(milliseconds)}000000`
}

function flags(context: McpSpanContext): number {
  return HAS_IS_REMOTE | (context.isRemote ? IS_REMOTE : 0) | (context.traceFlags & 0xff)
}

function serviceName(): string {
  const env: Record<string, string | undefined> | undefined = Reflect.get(
    globalThis,
    'process',
  )?.env
  return env?.OTEL_SERVICE_NAME || env?.VERCEL_GIT_REPO_SLUG || 'nitro-mcp-toolkit'
}

/**
 * When Vercel ends the current invocation, from its configured `maxDuration`,
 * as `@vercel/functions`' `getDeadline()` reads it. `undefined` elsewhere.
 *
 * @internal
 */
export function vercelDeadline(): number | undefined {
  const requestContext: { get?(): { deadline?: unknown } | undefined } | undefined = Reflect.get(
    globalThis,
    REQUEST_CONTEXT,
  )
  const deadline = requestContext?.get?.()?.deadline
  if (typeof deadline !== 'number' && typeof deadline !== 'string') return undefined
  const time = new Date(deadline).getTime()
  return Number.isNaN(time) ? undefined : time
}

/**
 * A tracer that hands MCP spans straight to Vercel's request telemetry, as
 * OTLP JSON, when the app registered no tracer provider. Spans join Vercel's
 * root span, or else the request's `traceparent`, as `@vercel/otel`'s
 * propagators do. `undefined` outside a Vercel function or with Vercel tracing off.
 *
 * @internal
 */
export function vercelTracer(inbound: McpSpanContext | undefined): McpTracer | undefined {
  const requestContext: { get?(): { telemetry?: VercelTelemetry } | undefined } | undefined =
    Reflect.get(globalThis, REQUEST_CONTEXT)
  const telemetry = requestContext?.get?.()?.telemetry
  if (!telemetry) return undefined
  const root = telemetry.rootSpanContext ?? inbound
  const resource = { attributes: attributes({ 'service.name': serviceName() }) }
  const traceId = root?.traceId ?? randomHex(16)

  return {
    startSpan(name, { kind, startTime, links }) {
      const recorded: Record<string, string | number> = {}
      const events: { name: string; timeUnixNano: string; attributes: unknown[] }[] = []
      let status = 0
      const spanId = randomHex(8)

      const span: McpSpan = {
        spanContext: () => ({ traceId, spanId, traceFlags: 1 }),
        setAttribute(key, entry) {
          recorded[key] = entry
        },
        setStatus({ code }) {
          status = code
        },
        updateName(next) {
          name = next
        },
        recordException(exception) {
          events.push({
            name: 'exception',
            timeUnixNano: nanos(Date.now()),
            attributes: attributes({
              'exception.type': exception.name,
              'exception.message': exception.message,
              ...(exception.stack ? { 'exception.stacktrace': exception.stack } : {}),
            }),
          })
        },
        end() {
          telemetry.reportSpans({
            resourceSpans: [
              {
                resource,
                scopeSpans: [
                  {
                    scope: { name: 'nitro-mcp-toolkit' },
                    spans: [
                      {
                        traceId,
                        spanId,
                        ...(root ? { parentSpanId: root.spanId } : {}),
                        name,
                        // OTLP numbers span kinds from 1, the API from 0.
                        kind: kind + 1,
                        startTimeUnixNano: nanos(startTime),
                        endTimeUnixNano: nanos(Date.now()),
                        attributes: attributes(recorded),
                        events,
                        status: { code: status },
                        links: links.map(({ context }) => ({
                          traceId: context.traceId,
                          spanId: context.spanId,
                          attributes: [],
                          flags: flags(context),
                        })),
                        // Sampled, as `@vercel/otel` samples every span under Vercel's root.
                        flags: HAS_IS_REMOTE | (root ? IS_REMOTE : 0) | 1,
                      },
                    ],
                  },
                ],
              },
            ],
          })
        },
      }
      return span
    },
  }
}
