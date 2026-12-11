import { envValue } from './oauth/env.ts'
import type { H3Event, H3EventContext } from 'h3/generic'

type RawBody = Promise<Uint8Array | string | undefined> | Uint8Array | string | object | undefined

/**
 * The parts of an H3 v1 event — what Nitro 2 routes receive — that the handler
 * reads. Typed structurally so the toolkit never imports H3 v1 or `node:http`.
 */
export interface McpNodeEvent {
  node: {
    req: AsyncIterable<Uint8Array> & {
      url?: string
      socket?: { encrypted?: boolean }
      rawBody?: RawBody
      body?: RawBody
      [key: symbol]: RawBody
    }
    res: { once: (event: 'close', listener: () => void) => unknown }
  }
  method: string
  headers: Headers
  context: H3EventContext
  web?: { request?: Request }
  _requestBody?: ReadableStream<Uint8Array>
  waitUntil?: (promise: Promise<unknown>) => void
}

const PAYLOAD_METHODS = new Set(['PATCH', 'POST', 'PUT', 'DELETE'])
// H3 v1 stores a body middleware already read under this global symbol.
const RAW_BODY = Symbol.for('h3RawBody')

export function isNodeEvent(event: object): event is McpNodeEvent {
  const node = 'node' in event ? event.node : undefined
  // Nuxt on Nitro 3 gives every event an `event.node`; on a web entry, such as Vercel's, its `res` is a stand-in without `once`.
  const res = typeof node === 'object' && node !== null && 'res' in node ? node.res : undefined
  return typeof res === 'object' && res !== null && 'once' in res && typeof res.once === 'function'
}

const encoder = new TextEncoder()

function bytesOf(chunk: Uint8Array | string): Uint8Array {
  return typeof chunk === 'string' ? encoder.encode(chunk) : chunk
}

/** Every shape H3 v1's `readRawBody` accepts: bytes, a web stream, a Node stream, or a parsed value. */
async function* chunksOf(read: RawBody): AsyncGenerator<Uint8Array> {
  const value = await read
  if (value === undefined) return
  if (value instanceof Uint8Array || typeof value === 'string') {
    yield bytesOf(value)
  } else if (value instanceof ReadableStream) {
    const reader = value.getReader()
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      yield bytesOf(next.value)
    }
  } else if (Symbol.asyncIterator in value) {
    for await (const chunk of value as AsyncIterable<Uint8Array | string>) yield bytesOf(chunk)
  } else {
    yield encoder.encode(JSON.stringify(value))
  }
}

function streamOf(source: AsyncIterable<Uint8Array>): ReadableStream<Uint8Array> {
  const chunks = source[Symbol.asyncIterator]()
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await chunks.next()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    async cancel() {
      await chunks.return?.()
    },
  })
}

function bodyOf(event: McpNodeEvent): ReadableStream<Uint8Array> | undefined {
  if (!PAYLOAD_METHODS.has(event.method)) return undefined
  if (event._requestBody) return event._requestBody
  const { req } = event.node
  const read = req[RAW_BODY] ?? req.rawBody ?? req.body
  if (read !== undefined) return streamOf(chunksOf(read))
  // unenv's request (Nitro 2 `localFetch`) has no socket to read: no attached body means none.
  return '__unenv__' in req ? undefined : streamOf(req)
}

export function urlOf(event: McpNodeEvent): URL {
  const { headers, node } = event
  const secure = node.req.socket?.encrypted === true || headers.get('x-forwarded-proto') === 'https'
  return new URL(
    node.req.url ?? '/',
    `${secure ? 'https' : 'http'}://${headers.get('host') ?? 'localhost'}`,
  )
}

function requestOf(event: McpNodeEvent, signal: AbortSignal): Request {
  const { headers } = event
  const url = urlOf(event)
  // Undici refuses a streamed body without `duplex`, which `RequestInit` does not list yet.
  const init: RequestInit & { duplex: 'half' } = {
    method: event.method,
    headers,
    body: bodyOf(event),
    signal,
    duplex: 'half',
  }
  const source = event.web?.request
  const request = source ? new Request(source, { signal }) : new Request(url, init)
  return Object.assign(request, {
    waitUntil: event.waitUntil?.bind(event),
    runtime: { node: event.node, cloudflare: event.context.cloudflare },
  })
}

let warnedMissingNode = false

/**
 * H3 v1 helpers, which Nuxt's `nuxt/server` wraps on Nitro 2, read `event.node`: on an MCP event
 * served without a Node.js request (`handler.fetch`, the test client, edge runtimes) they fail
 * on `undefined`. Outside production, the first such read says what to use instead.
 */
export function explainMissingNode<Event extends H3Event>(event: Event): Event {
  if (event.runtime?.node || envValue(['NODE_ENV']) === 'production') return event
  Object.defineProperty(event, 'node', {
    configurable: true,
    get() {
      if (!warnedMissingNode) {
        warnedMissingNode = true
        console.warn(
          '[nitro-mcp-toolkit] `event.node` was read on an MCP event that no Node.js request serves (`handler.fetch`, `createMcpTestClient`, or a non-Node runtime), so it is `undefined`. H3 v1 helpers such as `getRequestURL(event)` and `getHeader(event, name)`, including the event helpers of `nuxt/server` on Nitro 2, need it. Read `event.url` and `event.req.headers` instead. See https://mcp-toolkit.nuxt.dev/1.x/advanced/runtime/request-context#h3-v1-and-v2',
        )
      }
      return undefined
    },
  })
  return event
}

/**
 * Serve an H3 v1 event with a handler written for H3 v2: build the web
 * `Request` it reads, abort it when the client disconnects, and stop reading
 * an event stream nobody listens to any more.
 */
export async function serveNodeEvent(
  event: McpNodeEvent,
  serve: (request: Request, context: H3EventContext) => Promise<Response>,
): Promise<Response> {
  const disconnected = new AbortController()
  event.node.res.once('close', () => disconnected.abort())
  const request = requestOf(event, disconnected.signal)
  const response = await serve(request, event.context)
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream'))
    return response

  const reader = response.body.getReader()
  const abort = () => {
    void reader.cancel()
  }
  if (request.signal.aborted) abort()
  else request.signal.addEventListener('abort', abort, { once: true })
  return new Response(
    new ReadableStream({
      async pull(controller) {
        const { done, value } = await reader.read()
        if (done) {
          request.signal.removeEventListener('abort', abort)
          controller.close()
        } else controller.enqueue(value)
      },
      cancel(reason) {
        request.signal.removeEventListener('abort', abort)
        return reader.cancel(reason)
      },
    }),
    response,
  )
}
