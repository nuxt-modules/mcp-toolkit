import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server'
import { ENGINE_MAX_SESSIONS } from '../cancellation.ts'
import { isRecord } from '../errors.ts'
import { onClose } from '../stream.ts'
import { jsonError } from './gate.ts'
import type { H3Event } from 'h3'
import type { Server, ServerContext } from '@modelcontextprotocol/server'
import type { McpSessionOptions } from '../handler.ts'

type RequestId = string | number

interface Session {
  transport: WebStandardStreamableHTTPServerTransport
  /** The event serving each in-flight request, by JSON-RPC id. */
  events: Map<RequestId, H3Event>
}

function requestIds(body: unknown): RequestId[] {
  return (Array.isArray(body) ? body : [body]).flatMap((message) =>
    isRecord(message) &&
    'method' in message &&
    (typeof message.id === 'string' || typeof message.id === 'number')
      ? [message.id]
      : [],
  )
}

function initializeId(body: unknown): RequestId | undefined {
  if (!isRecord(body) || body.method !== 'initialize') return undefined
  return requestIds(body)[0]
}

/**
 * Legacy sessions on the SDK engine, answering as h3-mcp does: each session
 * keeps one SDK server and transport, while every request brings its own H3
 * event, found by the JSON-RPC id it serves.
 *
 * @internal
 */
export function createSdkSessions(
  options: true | McpSessionOptions,
  build: (eventOf: (ctx: ServerContext) => H3Event) => Server,
) {
  const { generateId, maxSessions = ENGINE_MAX_SESSIONS } = options === true ? {} : options
  const sessions = new Map<string, Session>()

  async function dispatch(session: Session, event: H3Event, body: unknown): Promise<Response> {
    const ids = requestIds(body)
    for (const id of ids) session.events.set(id, event)
    const release = () => {
      for (const id of ids) session.events.delete(id)
    }
    let response: Response
    try {
      response = await session.transport.handleRequest(
        event.req,
        body === undefined ? undefined : { parsedBody: body },
      )
    } catch (error) {
      release()
      throw error
    }
    if (ids.length) return onClose(response, release)
    release()
    return response
  }

  async function open(event: H3Event, body: unknown, requestId: RequestId): Promise<Response> {
    if (sessions.size >= maxSessions)
      return Response.json({
        jsonrpc: '2.0',
        id: requestId,
        error: { code: -32603, message: 'Too many active sessions' },
      })
    const id = generateId ? await generateId(event) : crypto.randomUUID()
    const events = new Map<RequestId, H3Event>()
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: () => id,
      onsessionclosed: (closed) => {
        sessions.delete(closed)
      },
    })
    // Held while it initializes, so concurrent handshakes count against the cap.
    sessions.set(id, { transport, events })
    await build((ctx) => events.get(ctx.mcpReq.id)!).connect(transport)
    const response = await dispatch({ transport, events }, event, body)
    if (transport.sessionId === undefined) sessions.delete(id)
    return response
  }

  return {
    /** Serve one 2025-era request: a handshake, a session's message, or its end. */
    serve(event: H3Event, body: unknown): Promise<Response> | Response {
      const id = event.req.headers.get('mcp-session-id')
      if (event.req.method === 'GET')
        return id
          ? jsonError(405, 'Method not allowed')
          : jsonError(400, 'Missing MCP-Session-Id header')
      if (!id) {
        const requestId = event.req.method === 'POST' ? initializeId(body) : undefined
        return requestId === undefined
          ? jsonError(400, 'Missing MCP-Session-Id header')
          : open(event, body, requestId)
      }
      const session = sessions.get(id)
      if (!session) return jsonError(404, 'Unknown MCP session ID')
      return dispatch(session, event, body)
    },
  }
}
