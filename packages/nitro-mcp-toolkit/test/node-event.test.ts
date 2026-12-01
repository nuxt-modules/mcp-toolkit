import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { serveNodeEvent } from '../src/runtime/node-event.ts'
import type { McpNodeEvent } from '../src/runtime/node-event.ts'

const payload = '{"jsonrpc":"2.0","id":1,"method":"ping"}'

type NodeRequest = McpNodeEvent['node']['req']

async function* socket(...chunks: Uint8Array[]): AsyncGenerator<Uint8Array> {
  yield* chunks
}

// The shapes an H3 v1 request body takes: streamed from the socket, or already
// attached by Nitro 2's `localFetch` (unenv) or by middleware that read it.
function eventWith(
  req: Omit<NodeRequest, typeof Symbol.asyncIterator>,
  ...pending: Uint8Array[]
): McpNodeEvent {
  return {
    node: {
      req: Object.assign(socket(...pending), { url: '/mcp' }, req),
      res: { once: () => {} },
    },
    method: 'POST',
    headers: new Headers({ host: 'example.com', 'content-type': 'application/json' }),
    context: {},
  }
}

async function bodySeen(event: McpNodeEvent) {
  let seen: { url: string; body: string } | undefined
  await serveNodeEvent(event, async (request) => {
    seen = { url: request.url, body: await request.text() }
    return new Response(null, { status: 202 })
  })
  return seen
}

describe('serving an H3 v1 event', () => {
  it.for<[string, () => NodeRequest['body']]>([
    ['a web stream', () => new Blob([payload]).stream()],
    ['a Node stream', () => Readable.from([Buffer.from(payload)])],
    ['a promised buffer', () => Promise.resolve(new TextEncoder().encode(payload))],
    ['a string', () => payload],
  ])('reads a body attached as %s', async ([, body]) => {
    expect(await bodySeen(eventWith({ body: body() }))).toEqual({
      url: 'http://example.com/mcp',
      body: payload,
    })
  })

  it('reads a body still on the socket', async () => {
    expect((await bodySeen(eventWith({}, new TextEncoder().encode(payload))))?.body).toBe(payload)
  })
})
