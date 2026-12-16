import { MODERN_PROTOCOL_VERSION } from '../runtime/protocol.ts'

const LEGACY_PROTOCOL_VERSION = '2025-11-25'
const ENVELOPE = 'io.modelcontextprotocol/'
const METHOD_NOT_FOUND = -32601

export interface FetchTarget {
  fetch: (request: Request, context?: Record<string, unknown>) => Promise<Response>
}

export interface FetchRpcOptions {
  era?: 'modern' | 'legacy'
  url?: string
  headers?: Record<string, string>
  capabilities?: Record<string, unknown>
  context?: () => Record<string, unknown> | undefined
}

export class McpRpcError extends Error {
  readonly code: number
  readonly data?: unknown

  constructor(message: string, code: number, data?: unknown) {
    super(message)
    this.name = 'McpRpcError'
    this.code = code
    if (data !== undefined) this.data = data
  }
}

interface RpcEnvelope {
  id?: number | string | null
  result?: unknown
  error?: string | { code?: number; message?: string; data?: unknown }
  message?: string
}

function decodeResponse(text: string, id: number): RpcEnvelope {
  const trimmed = text.trimStart()
  if (trimmed.startsWith('{')) return JSON.parse(trimmed) as RpcEnvelope
  for (const chunk of text.split(/\r?\n\r?\n/)) {
    const data = chunk
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n')
    if (!data) continue
    const payload = JSON.parse(data) as RpcEnvelope
    if (payload.id === id) return payload
  }
  throw new Error('The MCP response stream closed without a matching JSON-RPC message.')
}

export interface FetchRpcClient {
  call<T>(method: string, params?: Record<string, unknown>, signal?: AbortSignal): Promise<T>
  listAll<T>(method: string, key: string, signal?: AbortSignal): Promise<T[]>
  close(): Promise<void>
}

export function createFetchRpc(
  handler: FetchTarget,
  options: FetchRpcOptions = {},
): FetchRpcClient {
  const {
    era = 'modern',
    url = 'http://localhost/mcp',
    headers,
    capabilities = {},
    context,
  } = options
  const modern = era === 'modern'
  const extra = headers === undefined ? undefined : new Headers(headers)
  let nextId = 0
  let initialized = modern
  let sessionId: string | undefined

  function fetchWithContext(request: Request): Promise<Response> {
    const ctx = context?.()
    return ctx === undefined ? handler.fetch(request) : handler.fetch(request, ctx)
  }

  function buildHeaders(
    method: string,
    params?: Record<string, unknown>,
    includeProtocol = true,
  ): Headers {
    const requestHeaders = new Headers(extra)
    requestHeaders.set('content-type', 'application/json')
    requestHeaders.set('accept', 'application/json, text/event-stream')
    if (includeProtocol) {
      requestHeaders.set(
        'mcp-protocol-version',
        modern ? MODERN_PROTOCOL_VERSION : LEGACY_PROTOCOL_VERSION,
      )
    }
    if (sessionId) requestHeaders.set('mcp-session-id', sessionId)
    if (modern) {
      requestHeaders.set('mcp-method', method)
      if (typeof params?.name === 'string') requestHeaders.set('mcp-name', params.name)
    }
    return requestHeaders
  }

  async function send(
    method: string,
    params?: Record<string, unknown>,
    signal?: AbortSignal,
    isNotification = false,
  ): Promise<{ response: Response; id: number }> {
    signal?.throwIfAborted()
    const id = ++nextId
    const bodyParams = modern
      ? {
          ...params,
          _meta: {
            [`${ENVELOPE}protocolVersion`]: MODERN_PROTOCOL_VERSION,
            [`${ENVELOPE}clientCapabilities`]: capabilities,
          },
        }
      : params

    const payload = isNotification
      ? { jsonrpc: '2.0', method, ...(bodyParams !== undefined ? { params: bodyParams } : {}) }
      : { jsonrpc: '2.0', id, method, ...(bodyParams !== undefined ? { params: bodyParams } : {}) }

    const request = new Request(url, {
      method: 'POST',
      headers: buildHeaders(method, params, method !== 'initialize'),
      body: JSON.stringify(payload),
      ...(signal ? { signal } : {}),
    })
    return { response: await fetchWithContext(request), id }
  }

  function unwrap(response: Response, raw: string, id: number): unknown {
    let envelope: RpcEnvelope
    try {
      envelope = decodeResponse(raw, id)
    } catch {
      throw new Error(`HTTP ${response.status}: the endpoint did not return an MCP response.`)
    }
    if (envelope.error) {
      if (typeof envelope.error === 'string') {
        throw new Error(`HTTP ${response.status}: ${envelope.error}`)
      }
      throw new McpRpcError(
        envelope.error.message ?? `MCP error ${envelope.error.code ?? response.status}`,
        envelope.error.code ?? -32603,
        envelope.error.data,
      )
    }
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${envelope.message ?? response.statusText}`)
    }
    return envelope.result
  }

  async function ensureInitialized(signal?: AbortSignal): Promise<void> {
    if (initialized) return
    initialized = true
    const { response, id } = await send(
      'initialize',
      {
        protocolVersion: LEGACY_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'nitro-mcp-toolkit-testing', version: '0.0.0' },
      },
      signal,
    )
    const receivedSession = response.headers.get('mcp-session-id')
    unwrap(response, await response.text(), id)
    if (receivedSession) {
      sessionId = receivedSession
      const ack = await send('notifications/initialized', undefined, signal, true)
      await ack.response.body?.cancel()
    }
  }

  async function call<T>(
    method: string,
    params?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    await ensureInitialized(signal)
    const { response, id } = await send(method, params, signal)
    return unwrap(response, await response.text(), id) as T
  }

  async function listAll<T>(method: string, key: string, signal?: AbortSignal): Promise<T[]> {
    const entries: T[] = []
    const seenCursors = new Set<string>()
    let cursor: string | undefined

    do {
      let page: Record<string, unknown>
      try {
        page = await call<Record<string, unknown>>(method, cursor ? { cursor } : undefined, signal)
      } catch (error) {
        if (error instanceof McpRpcError && error.code === METHOD_NOT_FOUND) return []
        throw error
      }
      const items = page[key]
      if (Array.isArray(items)) entries.push(...(items as T[]))
      cursor =
        typeof page.nextCursor === 'string' && page.nextCursor !== '' ? page.nextCursor : undefined
      if (cursor) {
        if (seenCursors.has(cursor)) {
          throw new Error(`${method} returned a repeated pagination cursor: ${cursor}`)
        }
        seenCursors.add(cursor)
      }
    } while (cursor)

    return entries
  }

  async function close(): Promise<void> {
    if (!sessionId) return
    const id = sessionId
    sessionId = undefined
    const requestHeaders = new Headers(extra)
    requestHeaders.set('mcp-session-id', id)
    const response = await fetchWithContext(
      new Request(url, { method: 'DELETE', headers: requestHeaders }),
    )
    await response.body?.cancel()
  }

  return { call, listAll, close }
}
