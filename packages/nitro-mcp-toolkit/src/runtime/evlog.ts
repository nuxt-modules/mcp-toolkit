import { getLogger } from 'evlog'
import {
  createMiddlewareLogger,
  getRedactConfig,
  pickBaseEvlogOptions,
  redactEvent,
  resolveRedactConfig,
} from 'evlog/toolkit'
import { callerOf } from './caller.ts'
import { isRecord } from './errors.ts'
import { MODERN_PROTOCOL_VERSION } from './protocol.ts'
import type { RequestLogger } from 'evlog'
import type { H3Event } from 'h3'
import type { BaseEvlogOptions } from 'evlog/toolkit'
import type {
  McpAuthDecision,
  McpMessage,
  McpObserver,
  McpOperationEnd,
  McpOperationInfo,
} from './observe.ts'

/** How a captured value is shortened, after the app's redaction rules ran on it. */
export interface McpEvlogCapture {
  /** Characters kept of the JSON-serialized value; longer values end in `…`. */
  maxLength?: number
  /** Reshape or redact the value further. Runs before `maxLength`. */
  transform?: (value: unknown, operation: McpOperationInfo) => unknown
}

export interface McpEvlogOptions extends BaseEvlogOptions {
  /**
   * Record arguments on the wide event: `gen_ai.tool.call.arguments` for
   * tools, `gen_ai.prompt.variables` for prompts. Opt-in, because arguments
   * are user data. `redact` rules apply first.
   *
   * @default false
   */
  arguments?: boolean | McpEvlogCapture
  /** Record a tool's result as `gen_ai.tool.call.result`. @default false */
  result?: boolean | McpEvlogCapture
}

type Fields = Record<string, unknown>

/** Place a value at its wide-event path, so `redact` path rules such as `**.password` match. */
function nest(path: readonly [string, ...string[]], value: unknown): Fields {
  let fields: Fields = { [path[path.length - 1]!]: value }
  for (let index = path.length - 2; index >= 0; index--) fields = { [path[index]!]: fields }
  return fields
}

function unnest(fields: Fields, path: readonly string[]): unknown {
  let current: unknown = fields
  for (const key of path) current = isRecord(current) ? current[key] : undefined
  return current
}

function serialize(value: unknown, capture: McpEvlogCapture, operation: McpOperationInfo) {
  const kept = capture.transform ? capture.transform(value, operation) : value
  if (kept === undefined) return undefined
  const text = typeof kept === 'string' ? kept : JSON.stringify(kept)
  const { maxLength } = capture
  return maxLength !== undefined && text.length > maxLength ? `${text.slice(0, maxLength)}…` : text
}

/**
 * A tool result's text blocks, each passed through `map`. The toolkit renders
 * an object result as JSON text, which redaction rules cannot see into, so the
 * capture parses that text before redaction and serializes it again after.
 */
function mapTextBlocks(result: unknown, map: (text: unknown) => unknown): unknown {
  if (!isRecord(result) || !Array.isArray(result.content)) return result
  return {
    ...result,
    content: result.content.map((block: unknown) =>
      isRecord(block) && block.type === 'text' ? { ...block, text: map(block.text) } : block,
    ),
  }
}

function parseJsonText(text: unknown): unknown {
  if (typeof text !== 'string' || !/^\s*[[{]/.test(text)) return text
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function stringifyText(text: unknown): unknown {
  return typeof text === 'string' ? text : JSON.stringify(text)
}

function argumentPath(operation: McpOperationInfo): readonly [string, ...string[]] {
  if (operation.kind === 'tool') return ['gen_ai', 'tool', 'call', 'arguments']
  if (operation.kind === 'prompt') return ['gen_ai', 'prompt', 'variables']
  if (operation.kind === 'event') return ['mcp', 'event', 'arguments']
  return ['mcp', 'resource', 'variables']
}

function definitionFields(operation: McpOperationInfo): Fields {
  const { kind, name, uri } = operation
  if (kind === 'tool') return { gen_ai: { operation: { name: 'execute_tool' }, tool: { name } } }
  if (kind === 'prompt') return { gen_ai: { prompt: { name } } }
  if (kind === 'event') return { mcp: { event: { name } } }
  return { mcp: { resource: { name, ...(uri ? { uri } : {}) } } }
}

const PROTOCOL_VERSION_META = 'io.modelcontextprotocol/protocolVersion'
const CLIENT_INFO_META = 'io.modelcontextprotocol/clientInfo'

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function readClientInfo(value: unknown): { name: string; version?: string } | undefined {
  if (!isRecord(value)) return undefined
  const name = nonEmptyString(value.name)
  if (!name) return undefined
  const version = nonEmptyString(value.version)
  return { name, ...(version ? { version } : {}) }
}

function messageFields(message: McpMessage): Fields {
  const { event, params, result } = message
  const meta = isRecord(params?._meta) ? params._meta : undefined
  const headerProtocol = nonEmptyString(event.req.headers.get('mcp-protocol-version'))
  const metaProtocol = nonEmptyString(meta?.[PROTOCOL_VERSION_META])
  const initProtocol =
    message.method === 'initialize'
      ? (nonEmptyString(isRecord(result) ? result.protocolVersion : undefined) ??
        nonEmptyString(params?.protocolVersion))
      : undefined
  const protocolVersion = metaProtocol ?? headerProtocol ?? initProtocol
  const era: 'modern' | 'legacy' =
    event.req.headers.has('mcp-method') || protocolVersion === MODERN_PROTOCOL_VERSION
      ? 'modern'
      : 'legacy'
  const client =
    readClientInfo(meta?.[CLIENT_INFO_META]) ??
    (message.method === 'initialize' ? readClientInfo(params?.clientInfo) : undefined)

  return merge(callerFields(event), {
    mcp: {
      method: { name: message.method },
      era,
      ...(protocolVersion ? { protocol: { version: protocolVersion } } : {}),
      ...(message.sessionId ? { session: { id: message.sessionId } } : {}),
      ...(client ? { client } : {}),
    },
    ...(message.id !== undefined ? { jsonrpc: { request: { id: String(message.id) } } } : {}),
    ...(message.error ? { rpc: { status_code: String(message.error.code) } } : {}),
  })
}

/** Only a thrown error or a refusal: a returned `isError` keeps the event's level. */
function errorType(end: McpOperationEnd): string {
  if (end.code !== undefined) return String(end.code)
  return end.error instanceof Error ? end.error.name : '_OTHER'
}

function merge(target: Fields, source: Fields): Fields {
  for (const [key, value] of Object.entries(source)) {
    const existing = target[key]
    target[key] = isRecord(existing) && isRecord(value) ? merge({ ...existing }, value) : value
  }
  return target
}

/**
 * A user as `userId`, the field `evlog/better-auth` and evlog's PostHog drain
 * read, and a service under `mcp.caller`. No other claim is recorded.
 */
function callerFields(event: H3Event): Fields {
  const caller = callerOf(event)
  if (!caller) return {}
  return caller.type === 'user'
    ? { userId: caller.id }
    : { mcp: { caller: { type: caller.type, id: caller.id } } }
}

// The token's `sub` is left out: it can be an email address. `callerFields` records the safe ones.
function authFields(decision: McpAuthDecision): Fields {
  const { stage, outcome, scheme, required, missing, reason } = decision
  return merge(callerFields(decision.event), {
    mcp: {
      auth: {
        [stage]: outcome,
        ...(reason ? { reason } : {}),
        ...(scheme ? { scheme } : {}),
        ...(required || missing
          ? { scopes: { ...(required ? { required } : {}), ...(missing ? { missing } : {}) } }
          : {}),
      },
    },
  })
}

/**
 * Put every MCP request on evlog's wide event. With evlog's Nitro or Nuxt
 * module installed it adds to the event that module already writes, so
 * `useLogger(event)` in a tool sees the same event. Without one, as in Deno,
 * Bun or Workers, it creates and emits the request logger itself.
 *
 * Field names follow the OpenTelemetry MCP semantic conventions, so the OTLP
 * drain exports them under the standard attribute names.
 *
 * @example
 * ```ts
 * import { evlog } from 'nitro-mcp-toolkit/evlog'
 *
 * createMcpHandler({ tools, observers: [evlog({ arguments: { maxLength: 500 } })] })
 * ```
 */
export function evlog(options: McpEvlogOptions = {}): McpObserver {
  const { arguments: captureArguments, result: captureResult } = options
  const middleware = pickBaseEvlogOptions(options)
  const capturing = captureArguments || captureResult
  const redaction = () => getRedactConfig() ?? resolveRedactConfig(options.redact)

  function captured(
    setting: boolean | McpEvlogCapture | undefined,
    path: readonly [string, ...string[]],
    value: unknown,
    operation: McpOperationInfo,
    toolResult = false,
  ): Fields | undefined {
    if (!setting || value === undefined) return undefined
    const config = redaction()
    let safe: unknown = value
    if (config) {
      const redact = (input: unknown) => unnest(redactEvent(nest(path, input), config), path)
      safe = toolResult
        ? mapTextBlocks(redact(mapTextBlocks(value, parseJsonText)), stringifyText)
        : redact(value)
    }
    const text = serialize(safe, setting === true ? {} : setting, operation)
    return text === undefined ? undefined : nest(path, text)
  }

  return {
    name: 'evlog',
    request(info) {
      const { event } = info
      const existing = getLogger(event)
      const fields: Fields = { mcp: { server: { name: info.server } } }
      if (info.method) merge(fields, { mcp: { method: { name: info.method } } })

      if (existing) {
        existing.set(fields)
        return
      }

      const { logger, finish } = createMiddlewareLogger({
        ...middleware,
        method: event.req.method,
        path: event.url.pathname,
      })
      Object.assign(event.context, { log: logger })
      logger.set(fields)
      return {
        end: async ({ status, error }) => {
          await finish({ status, ...(error instanceof Error ? { error } : {}) })
        },
      }
    },
    message(message) {
      const log: RequestLogger | undefined = getLogger(message.event)
      if (!log) return
      log.set(messageFields(message))
    },
    operation(operation) {
      return {
        end(end) {
          const log: RequestLogger | undefined = getLogger(operation.event)
          if (!log) return

          const fields = merge(merge(definitionFields(operation), callerFields(operation.event)), {
            mcp: {
              method: { name: operation.method },
              ...(operation.sessionId ? { session: { id: operation.sessionId } } : {}),
              ...(operation.protocolVersion
                ? { protocol: { version: operation.protocolVersion } }
                : {}),
              ...(operation.era ? { era: operation.era } : {}),
              ...(operation.client || operation.model
                ? {
                    client: {
                      ...(operation.client
                        ? { name: operation.client.name, version: operation.client.version }
                        : {}),
                      ...(operation.model ? { model: operation.model.name } : {}),
                    },
                  }
                : {}),
              operation: {
                kind: operation.kind,
                outcome: end.outcome,
                duration_ms: Math.round(end.durationMs * 100) / 100,
                ...(operation.group ? { group: operation.group } : {}),
                ...(operation.tags?.length ? { tags: operation.tags } : {}),
              },
              ...(operation.intent ? { tool: { intent: operation.intent } } : {}),
              ...(end.responseBytes !== undefined
                ? {
                    response: {
                      bytes: end.responseBytes,
                      estimated_tokens: end.estimatedResponseTokens,
                    },
                  }
                : {}),
            },
            ...(operation.requestId !== undefined
              ? { jsonrpc: { request: { id: String(operation.requestId) } } }
              : {}),
            ...(operation.traceId ? { traceId: operation.traceId } : {}),
            ...(end.code !== undefined ? { rpc: { status_code: String(end.code) } } : {}),
          })
          if (capturing) {
            const args = captured(
              captureArguments,
              argumentPath(operation),
              operation.arguments,
              operation,
            )
            if (args) merge(fields, args)
            if (operation.method === 'tools/call' && end.outcome === 'success') {
              const result = captured(
                captureResult,
                ['gen_ai', 'tool', 'call', 'result'],
                end.result,
                operation,
                true,
              )
              if (result) merge(fields, result)
            }
          }

          if (end.outcome === 'error') {
            log.error(end.error instanceof Error ? end.error : String(end.error), fields)
            log.set({ error: { type: errorType(end) } })
          } else if (end.outcome === 'refused') {
            log.warn(`MCP ${operation.kind} ${operation.name} refused: missing scope`, fields)
            log.set({ error: { type: errorType(end) } })
          } else log.set(fields)
        },
      }
    },
    auth(decision) {
      const log: RequestLogger | undefined = getLogger(decision.event)
      if (!log) return
      const fields = authFields(decision)
      if (decision.outcome === 'denied' && decision.stage === 'authorize')
        log.warn('MCP authorization denied', fields)
      else if (decision.outcome === 'denied' && decision.stage === 'enabled')
        log.warn(`MCP call to hidden tool ${decision.name}`, fields)
      else log.set(fields)
    },
    async delivery(delivery) {
      const { logger, finish } = createMiddlewareLogger({
        ...middleware,
        method: 'WEBHOOK',
        path: `/mcp/events/${delivery.name}`,
      })
      const fields: Fields = {
        mcp: {
          event: {
            kind: delivery.kind,
            name: delivery.name,
            ...(delivery.eventId !== undefined ? { id: delivery.eventId } : {}),
            subscriptionId: delivery.subscriptionId,
            outcome: delivery.outcome,
            attempts: delivery.attempts,
            duration_ms: Math.round(delivery.durationMs * 100) / 100,
            ...(delivery.status !== undefined ? { status: delivery.status } : {}),
            ...(delivery.reason ? { reason: delivery.reason } : {}),
          },
        },
      }
      if (delivery.outcome === 'failed') {
        logger.error(
          new Error(
            `MCP webhook delivery failed for ${delivery.name} (${delivery.reason ?? 'unknown'})`,
          ),
          fields,
        )
      } else if (delivery.outcome === 'retrying') {
        // evlog >= 2.41 elevates 5xx wide events to `error` unless the level is set explicitly.
        logger.setLevel('warn')
        logger.warn(
          `MCP webhook delivery retrying for ${delivery.name} (attempt ${delivery.attempts})`,
          fields,
        )
      } else {
        logger.set(fields)
      }
      await finish({ status: delivery.status ?? (delivery.outcome === 'failed' ? 500 : 200) })
    },
  }
}
