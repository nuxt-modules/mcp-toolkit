import { MODERN_PROTOCOL_VERSION } from '../runtime/protocol.ts'
import {
  listMcpEvents,
  pollMcpEvent,
  streamMcpEvent,
  subscribeMcpEvent,
  unsubscribeMcpEvent,
} from './events.ts'
import type { Client, ClientCapabilities } from '@modelcontextprotocol/client'
import type {
  McpEventPollResult,
  McpEventStream,
  McpEventSubscribeResult,
  McpListedEvent,
  PollMcpEventParams,
  StreamMcpEventParams,
  SubscribeMcpEventParams,
  UnsubscribeMcpEventParams,
} from './events.ts'

const CLIENT_PACKAGE = '@modelcontextprotocol/client'

/**
 * Anything fetch-shaped: the handler from `createMcpHandler`, or a built
 * Nitro app's entry.
 */
export interface McpFetchHandler {
  fetch: (request: Request) => Promise<Response>
}

/**
 * An SDK client that closes itself when it leaves scope, with first-class
 * helpers for SEP-3415 MCP Events (`listEvents`, `pollEvent`, `subscribeEvent`,
 * `unsubscribeEvent`).
 *
 * @example
 * ```ts
 * await using client = await createMcpTestClient(handler)
 * // no close needed, even if an assertion throws
 * ```
 */
export type McpTestClient = Client &
  AsyncDisposable & {
    listEvents: () => Promise<McpListedEvent[]>
    pollEvent: <Data = unknown>(params: PollMcpEventParams) => Promise<McpEventPollResult<Data>>
    streamEvent: <Data = unknown>(params: StreamMcpEventParams) => Promise<McpEventStream<Data>>
    subscribeEvent: (params: SubscribeMcpEventParams) => Promise<McpEventSubscribeResult>
    unsubscribeEvent: (params: UnsubscribeMcpEventParams) => Promise<void>
  }

export interface McpTestClientOptions {
  /**
   * Which protocol revision the client negotiates. `modern` pins the latest
   * revision so a silent fallback cannot make the test pass against the wrong
   * era; `legacy` connects exactly like a 2025-era client.
   *
   * @default 'modern'
   */
  era?: 'modern' | 'legacy'
  /** Only the origin matters; the handler never sees the path. */
  url?: string
  capabilities?: ClientCapabilities
  /**
   * Extra headers on every request the client makes — a Bearer token, an
   * `X-MCP-Tools` allowlist, anything the handler reads off the request.
   */
  headers?: Record<string, string>
}

function isMissingModule(error: unknown, name: string): boolean {
  if (!(error instanceof Error)) return false
  const code = 'code' in error ? error.code : undefined
  if (
    (code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND') &&
    error.message.includes(name)
  ) {
    return true
  }
  return (
    error.message.includes(`Cannot find package '${name}'`) ||
    error.message.includes(`Cannot find module '${name}'`) ||
    error.message.includes(`Failed to resolve import "${name}"`)
  )
}

/** @internal */
export async function loadMcpClient(
  importer: () => Promise<typeof import('@modelcontextprotocol/client')> = () =>
    import('@modelcontextprotocol/client'),
): Promise<typeof import('@modelcontextprotocol/client')> {
  try {
    return await importer()
  } catch (error) {
    if (isMissingModule(error, CLIENT_PACKAGE)) {
      throw new Error(
        `[nitro-mcp-toolkit] \`createMcpTestClient\` requires the optional peer dependency "${CLIENT_PACKAGE}".\n` +
          `Fix: Install it as a dev dependency (for example: \`pnpm add -D ${CLIENT_PACKAGE}@^2\`).`,
        { cause: error },
      )
    }
    throw error
  }
}

/**
 * Connect an MCP client to a handler in memory: no HTTP server, no port, no
 * build. The returned client is a real SDK `Client`, so every method behaves as
 * it would against a deployed server.
 *
 * @example
 * ```ts
 * await using client = await createMcpTestClient(handler)
 * const result = await client.callTool({ name: 'greet', arguments: { name: 'Ada' } })
 * ```
 */
export async function createMcpTestClient(
  handler: McpFetchHandler,
  options: McpTestClientOptions = {},
): Promise<McpTestClient> {
  const { Client, StreamableHTTPClientTransport } = await loadMcpClient()
  const { era = 'modern', url = 'http://localhost/mcp', capabilities, headers } = options
  const extra = headers === undefined ? undefined : new Headers(headers)

  const client = new Client(
    { name: 'nitro-mcp-toolkit-test-client', version: '0.0.0' },
    {
      capabilities,
      versionNegotiation: {
        mode: era === 'modern' ? { pin: MODERN_PROTOCOL_VERSION } : 'legacy',
      },
    },
  )

  const transport = new StreamableHTTPClientTransport(new URL(url), {
    fetch: (input, init) => {
      const request = new Request(input, init)
      if (!extra) return handler.fetch(request)
      const merged = new Headers(request.headers)
      extra.forEach((value, key) => merged.set(key, value))
      return handler.fetch(new Request(request, { headers: merged }))
    },
  })

  await client.connect(transport)

  const eventOpts = { era, url, ...(headers ? { headers } : {}) }

  // `await using` then covers the close, which a failing assertion would
  // otherwise skip and leak.
  return Object.assign(client, {
    [Symbol.asyncDispose]: () => client.close(),
    listEvents: () => listMcpEvents(handler, eventOpts),
    pollEvent: <Data = unknown>(params: PollMcpEventParams) =>
      pollMcpEvent<Data>(handler, params, eventOpts),
    streamEvent: <Data = unknown>(params: StreamMcpEventParams) =>
      streamMcpEvent<Data>(handler, params, eventOpts),
    subscribeEvent: (params: SubscribeMcpEventParams) =>
      subscribeMcpEvent(handler, params, eventOpts),
    unsubscribeEvent: (params: UnsubscribeMcpEventParams) =>
      unsubscribeMcpEvent(handler, params, eventOpts),
  })
}
