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
