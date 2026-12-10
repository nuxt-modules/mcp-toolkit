import { MODERN_PROTOCOL_VERSION } from '../../src/runtime/protocol.ts'

export interface McpRequestOptions {
  url?: string
  id?: number | string
  /** Defaults to the modern revision, which adds the routing headers and the `_meta` envelope. */
  version?: string
  headers?: Record<string, string>
  /** Extra `_meta` keys, such as a progress token. */
  meta?: Record<string, unknown>
  capabilities?: Record<string, unknown>
}

/** One JSON-RPC POST as a client on `version` sends it, for tests that read the raw status, headers or stream. */
export function mcpRequest(
  method: string,
  params: Record<string, unknown> = {},
  options: McpRequestOptions = {},
): Request {
  const {
    url = 'http://localhost/mcp',
    id = 1,
    version = MODERN_PROTOCOL_VERSION,
    headers,
    meta,
    capabilities = {},
  } = options
  const modern = version === MODERN_PROTOCOL_VERSION
  const name = typeof params.name === 'string' ? params.name : undefined
  return new Request(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': version,
      ...(modern ? { 'mcp-method': method, ...(name ? { 'mcp-name': name } : {}) } : {}),
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id,
      method,
      params: modern
        ? {
            ...params,
            _meta: {
              'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION,
              'io.modelcontextprotocol/clientCapabilities': capabilities,
              ...meta,
            },
          }
        : { ...params, ...(meta ? { _meta: meta } : {}) },
    }),
  })
}
