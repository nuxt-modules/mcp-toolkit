import { mcpErrors } from './errors.ts'
import type { H3Event } from 'h3'

const EXTENSION = Symbol.for('nitro-mcp-toolkit.extension')

/** A value that survives JSON serialization. */
export type McpJsonValue =
  | string
  | number
  | boolean
  | null
  | McpJsonValue[]
  | { [key: string]: McpJsonValue }

/** A JSON-RPC method an extension serves. `params` is the request's raw, unvalidated params. */
export type McpExtensionMethod = (
  params: Record<string, unknown> | undefined,
  event: H3Event,
) => Record<string, unknown> | Promise<Record<string, unknown>>

/**
 * A protocol extension (SEP-2133) every engine serves the same way.
 *
 * @experimental The extension contract may change in any release.
 */
export interface McpExtensionSpec {
  /** Namespaced identifier, such as `io.modelcontextprotocol/tasks`, advertised under `capabilities.extensions`. */
  id: string
  /** The settings advertised for `id`. Defaults to `{}`. */
  settings?: { [key: string]: McpJsonValue }
  /** Runs once, when an endpoint installs the extension. */
  setup?: () => void
  /** JSON-RPC methods served to 2026-07-28 clients. */
  methods?: Record<string, McpExtensionMethod>
  /**
   * `resultType` values a tool may return, each with the check its result must
   * pass. A tool returning an unclaimed `resultType` fails.
   */
  results?: Record<string, (result: Record<string, unknown>) => void>
}

/** @experimental The extension contract may change in any release. */
export interface McpExtension extends McpExtensionSpec {
  readonly [EXTENSION]: true
}

/**
 * Define a protocol extension that runs on every engine. Install it from
 * `<dir>/extensions.ts` or with `createMcpHandler({ extensions })`.
 *
 * @experimental The extension contract may change in any release.
 */
export function defineMcpExtension(spec: McpExtensionSpec): McpExtension {
  return { ...spec, [EXTENSION]: true }
}

/** Whether `value` was built with `defineMcpExtension`, rather than being an h3-mcp plugin. */
export function isMcpExtension(value: unknown): value is McpExtension {
  return typeof value === 'object' && value !== null && EXTENSION in value
}

/** A tool result another `resultType` than `complete` or `input_required` names, claimed by an extension. */
export interface McpExtensionResult {
  readonly resultType: string
  readonly [field: string]: unknown
}

/** @internal */
export function isExtensionResult(value: unknown): value is McpExtensionResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'resultType' in value &&
    typeof value.resultType === 'string' &&
    value.resultType !== 'complete' &&
    value.resultType !== 'input_required'
  )
}

/**
 * The extensions installed on the endpoint serving each request.
 *
 * @internal
 */
export const servedExtensions = new WeakMap<H3Event, readonly McpExtension[]>()

/** Whether this request's client declared extension `id`: a 2026-07-28 request that lists it. */
export function hasClientExtension(event: H3Event, id: string): boolean {
  const context = event.context.mcp
  return (
    context?.era === 'modern' && Object.hasOwn(context.clientCapabilities?.extensions ?? {}, id)
  )
}

/** Throw `-32021` naming extension `id` when this request's client did not declare it. */
export function requireClientExtension(event: H3Event, id: string): void {
  if (!hasClientExtension(event, id))
    throw mcpErrors.MISSING_CLIENT_CAPABILITY({
      data: { requiredCapabilities: { extensions: { [id]: {} } } },
    })
}
