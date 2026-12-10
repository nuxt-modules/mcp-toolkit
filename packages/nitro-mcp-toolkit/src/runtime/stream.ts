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
  if (type.includes('text/event-stream')) {
    const events = splitEvents()
    return onClose(response, done, (chunk) => {
      for (const block of events.push(chunk)) {
        const data = block
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map(eventData)
          .join('\n')
        if (data) message(parseJson(data))
      }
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
 * Cut an event stream into whole events, normalising line ends: `push` returns
 * the events a chunk completed, and `rest` what is left once the stream ends.
 *
 * @internal
 */
export function splitEvents() {
  const decoder = new TextDecoder()
  let buffer = ''
  return {
    push(chunk: Uint8Array): string[] {
      buffer = (buffer + decoder.decode(chunk, { stream: true })).replace(/\r\n/g, '\n')
      const events: string[] = []
      let end: number
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        events.push(buffer.slice(0, end))
        buffer = buffer.slice(end + 2)
      }
      return events
    },
    rest: () => buffer,
  }
}

/** The value of an event's `data:` line. @internal */
export function eventData(line: string): string {
  return line.slice(line[5] === ' ' ? 6 : 5)
}

/**
 * Pass a response's body through, handing `chunk` each piece and calling `done`
 * once when it ends, fails or is cancelled, or at once without a body.
 * `cancelled` is true when the reader gave up on it, which for a response body
 * means the client went away.
 *
 * @internal
 */
export function onClose(
  response: Response,
  done: (cancelled: boolean) => void,
  chunk?: (value: Uint8Array) => void,
): Response {
  if (!response.body) {
    done(false)
    return response
  }
  let closed = false
  const close = (cancelled: boolean) => {
    if (closed) return
    closed = true
    done(cancelled)
  }
  const reader = response.body.getReader()
  const body = new ReadableStream<Uint8Array>({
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
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
}
