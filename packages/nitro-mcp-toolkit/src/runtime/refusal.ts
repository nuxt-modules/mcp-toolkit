import type { H3Event } from 'h3/generic'
import type { McpAuthFailure } from './oauth.ts'

const MCP_REFUSAL = Symbol.for('nitro-mcp-toolkit.McpRefusal')

/** What a client reads from a refused request, in the JSON-RPC error's `message` and `data`. */
export interface McpRefusalBody {
  /** Stable identifier the client can branch on, sent as `data.code`. */
  code: string
  message: string
  why?: string
  /** What the caller, or the model acting for it, should do next. */
  fix?: string
  link?: string
  /** Seconds before trying again, sent as `data.retryAfter` and the `Retry-After` header. */
  retryAfter?: number
  /** Extra details merged into `data`. */
  data?: Record<string, unknown>
}

export interface McpRefusalOptions extends McpRefusalBody {
  /** A 4xx HTTP status, such as `401` for a revoked key or `429` for a rate limit. */
  status: number
}

/** A refusal `onRefused` receives: the body the toolkit would send, and why it refused. */
export interface McpRefusal extends Required<
  Pick<McpRefusalOptions, 'status' | 'code' | 'message'>
> {
  why?: string
  fix?: string
  link?: string
  retryAfter?: number
  data?: Record<string, unknown>
  /** `authenticate` for a missing or refused credential, `authorize` for a refused user. */
  stage: 'authenticate' | 'authorize'
  /** Why OAuth refused the credential, when it can tell. */
  reason?: McpAuthFailure
  /** The verified `sub`, once authentication identified one. */
  subject?: string
}

/** What `onRefused` may return: fields that replace the refusal's body. The status stays. */
export type McpRefusalOverride = Partial<McpRefusalBody>

/** Rewrites the body of a refusal before it is sent, such as to localize it. */
export type McpRefusalHook = (
  refusal: McpRefusal,
  event: H3Event,
) => McpRefusalOverride | void | Promise<McpRefusalOverride | void>

/**
 * An error to throw from `apiKeys.verify`, `verify` or `authorize` to refuse
 * the request with this status and body, such as a rate limit.
 *
 * @example
 * ```ts
 * throw mcpRefusal({ status: 429, code: 'rate_limited', message: 'Too many requests.', retryAfter: 30 })
 * ```
 */
export function mcpRefusal(options: McpRefusalOptions): Error {
  if (!Number.isInteger(options.status) || options.status < 400 || options.status > 499)
    throw new TypeError(`mcpRefusal() needs a 4xx status, got ${options.status}.`)
  return new RefusalError(options)
}

class RefusalError extends Error {
  readonly options: McpRefusalOptions

  constructor(options: McpRefusalOptions) {
    super(options.message)
    this.name = 'McpRefusal'
    this.options = options
  }
}

// Registry-shared brand, so a copy of the class inlined into another bundle still matches.
Object.defineProperty(RefusalError.prototype, MCP_REFUSAL, { value: true })

function isRefusal(value: unknown): value is RefusalError {
  return typeof value === 'object' && value !== null && MCP_REFUSAL in value
}

/** @internal */
export function refusalOptions(error: unknown): McpRefusalOptions | undefined {
  return isRefusal(error) ? error.options : undefined
}

// JSON-RPC codes the toolkit already reports for these refusals; others use the generic server error.
// MCP 2026-07-28 marks -32000 to -32019 as legacy but defines no forbidden or rate-limit code,
// so these stay for clients and observers that already match on them.
const JSONRPC_CODES: Record<number, number> = { 403: -32003, 429: -32013 }

/** @internal */
export async function refusalResponse(
  refusal: McpRefusal,
  event: H3Event,
  onRefused: McpRefusalHook | undefined,
  headers: Headers | Record<string, string> = {},
): Promise<Response> {
  const override: McpRefusalOverride = (await onRefused?.(refusal, event)) ?? {}
  const { code, message, why, fix, link, retryAfter, data } = { ...refusal, ...override }
  const response = new Headers(headers)
  response.set('content-type', 'application/json')
  response.delete('content-length')
  if (retryAfter !== undefined) response.set('retry-after', String(Math.ceil(retryAfter)))
  const body = {
    jsonrpc: '2.0',
    id: null,
    error: {
      code: JSONRPC_CODES[refusal.status] ?? -32000,
      message,
      data: {
        ...data,
        code,
        ...(why !== undefined ? { why } : {}),
        ...(fix !== undefined ? { fix } : {}),
        ...(link !== undefined ? { link } : {}),
        ...(retryAfter !== undefined ? { retryAfter } : {}),
      },
    },
  }
  return new Response(JSON.stringify(body), { status: refusal.status, headers: response })
}
