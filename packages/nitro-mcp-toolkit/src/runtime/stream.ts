/**
 * Hand `message` each JSON-RPC message a response carries, whether it answers
 * with JSON or an event stream, then call `done` once. Returns the response to
 * send in its place. The callbacks must not throw.
 *
 * @internal
 */
export function readMessages(
  response: Response,
  message: (value: unknown) => void,
  done: (cancelled: boolean) => void,
): Response {
  const type = response.headers.get('content-type') ?? ''
  if (response.body && type.includes('text/event-stream')) {
    const decoder = new TextDecoder()
    let buffer = ''
    const read = (chunk: Uint8Array) => {
      buffer = (buffer + decoder.decode(chunk, { stream: true })).replace(/\r\n/g, '\n')
      let end: number
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const data = buffer
          .slice(0, end)
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(line[5] === ' ' ? 6 : 5))
          .join('\n')
        buffer = buffer.slice(end + 2)
        if (data) message(parseJson(data))
      }
    }
    return new Response(onClose(response.body, done, read), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
  }
  if (response.body && type.includes('json')) {
    void readJson(response).then((body) => {
      if (body !== undefined)
        for (const value of Array.isArray(body) ? body : [body]) message(value)
      done(false)
    })
    return response
  }
  done(false)
  return response
}

const parsed = new WeakMap<Response, Promise<unknown>>()

/**
 * A JSON response's body, parsed from one copy however many readers ask, so
 * tracing and `message` observers do not each parse a large result.
 *
 * @internal
 */
export function readJson(response: Response): Promise<unknown> {
  let body = parsed.get(response)
  if (!body)
    parsed.set(
      response,
      (body = response
        .clone()
        .json()
        .catch(() => undefined)),
    )
  return body
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    // An event that is not JSON-RPC, such as a keep-alive comment's payload.
    return undefined
  }
}

/**
 * Pass a stream through, handing `chunk` each piece and calling `done` once
 * when it ends, fails or is cancelled. `cancelled` is true when the reader
 * gave up on it, which for a response body means the client went away.
 *
 * @internal
 */
export function onClose(
  body: ReadableStream<Uint8Array>,
  done: (cancelled: boolean) => void,
  chunk?: (value: Uint8Array) => void,
): ReadableStream<Uint8Array> {
  let closed = false
  const close = (cancelled: boolean) => {
    if (closed) return
    closed = true
    done(cancelled)
  }
  const reader = body.getReader()
  return new ReadableStream({
    async pull(controller) {
      try {
        const { done: finished, value } = await reader.read()
        if (finished) {
          close(false)
          controller.close()
        } else {
          chunk?.(value)
          controller.enqueue(value)
        }
      } catch (error) {
        close(false)
        controller.error(error)
      }
    },
    cancel(reason) {
      close(true)
      return reader.cancel(reason)
    },
  })
}
