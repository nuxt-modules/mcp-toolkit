import { H3Event } from 'h3'
import { describe, expect, it } from 'vitest'
import * as engine from 'h3-mcp'
import {
  defineRequestState,
  getElicitedContent,
  getInputResponses,
  getMissingInputs,
  inputRequired,
  mcpElicit,
  mcpElicitUrl,
} from '../src/runtime/index.ts'
import { asProtocolError } from '../src/runtime/errors.ts'
import type { RequestContext } from 'h3-mcp'

function event(mcp: RequestContext = {}): H3Event {
  const next = new H3Event(new Request('http://localhost/mcp'))
  next.context.mcp = mcp
  return next
}

const confirm = mcpElicit({
  message: 'Delete this?',
  requestedSchema: {
    type: 'object',
    properties: { confirm: { type: 'boolean' } },
    required: ['confirm'],
  },
})

// The JSON-RPC error the engines send for what a call throws.
function protocolErrorOf(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return asProtocolError(error)
  }
  throw new Error('expected the call to throw')
}

const modern = (): H3Event => event({ era: 'modern', clientCapabilities: { elicitation: {} } })

describe('defineRequestState', () => {
  const key = 'k'.repeat(32)
  const withState = (requestState: string) => event({ era: 'modern', requestState })

  // Sealed state outlives a deploy, so the format must stay the one h3-mcp 0.2.0 wrote.
  it('opens state sealed by h3-mcp 0.2.0, and the reverse', async () => {
    const owned = defineRequestState<{ step: number }>({ key })
    const legacy = engine.defineRequestState<{ step: number }>({ key })

    await expect(owned.open(withState(await legacy.seal({ step: 1 })))).resolves.toEqual({
      step: 1,
    })
    await expect(legacy.open(withState(await owned.seal({ step: 2 })))).resolves.toEqual({
      step: 2,
    })
  })

  it('refuses altered, foreign-key and other-caller state as INVALID_REQUEST_STATE', async () => {
    const sealed = await defineRequestState({ key }).seal({ step: 1 })
    const bound = defineRequestState({ key, bind: (ev) => ev.req.headers.get('x-user') ?? '' })
    const alice = event({ era: 'modern' })
    alice.req.headers.set('x-user', 'alice')
    const forAlice = await bound.seal({ step: 1 }, alice)

    // Opened one at a time: an eager rejection awaited later counts as unhandled.
    for (const attempt of [
      () => defineRequestState({ key }).open(withState(`${sealed.slice(0, -2)}xx`)),
      () => defineRequestState({ key: 'o'.repeat(32) }).open(withState(sealed)),
      () => bound.open(withState(forAlice)),
    ]) {
      const error = await attempt().then(
        () => undefined,
        (reason: unknown) => reason,
      )
      expect(asProtocolError(error)).toMatchObject({
        id: 'mcp.INVALID_REQUEST_STATE',
        code: -32602,
        status: 400,
      })
    }
  })
})

describe('mcpElicit', () => {
  it('builds a form elicitation request', () => {
    expect(confirm).toEqual({
      method: 'elicitation/create',
      params: {
        message: 'Delete this?',
        mode: 'form',
        requestedSchema: {
          type: 'object',
          properties: { confirm: { type: 'boolean' } },
          required: ['confirm'],
        },
      },
    })
  })

  it('builds a URL elicitation request', () => {
    expect(mcpElicitUrl({ message: 'Sign in', url: 'https://example.com/login' })).toEqual({
      method: 'elicitation/create',
      params: { message: 'Sign in', url: 'https://example.com/login', mode: 'url' },
    })
  })
})

describe('inputRequired', () => {
  it('returns the interim result on a modern request that declared elicitation', () => {
    expect(inputRequired(modern(), { inputRequests: { confirm } })).toEqual({
      resultType: 'input_required',
      inputRequests: { confirm },
    })
  })

  it('accepts requestState without inputRequests', () => {
    expect(inputRequired(event({ era: 'modern' }), { requestState: 'opaque' })).toEqual({
      resultType: 'input_required',
      requestState: 'opaque',
    })
  })

  it('refuses a legacy request', () => {
    expect(
      protocolErrorOf(() =>
        inputRequired(event({ era: 'legacy' }), { inputRequests: { confirm } }),
      ),
    ).toMatchObject({ id: 'mcp.INPUT_UNAVAILABLE', code: -32603 })
  })

  // A bare `elicitation: {}` means form support only, so a URL request is missing `url`.
  it('names the capabilities a URL elicitation needs from a form-only client', () => {
    const signIn = mcpElicitUrl({ message: 'Sign in', url: 'https://example.com/login' })
    expect(
      protocolErrorOf(() => inputRequired(modern(), { inputRequests: { confirm, signIn } })),
    ).toMatchObject({
      id: 'mcp.MISSING_CLIENT_CAPABILITY',
      code: -32021,
      data: { requiredCapabilities: { elicitation: { url: {} } } },
    })
  })

  it('refuses a spec with neither field', () => {
    expect(() => inputRequired(modern(), {})).toThrow(/needs inputRequests or requestState/)
  })
})

describe('getElicitedContent', () => {
  const requests = { confirm }

  it('reads an accepted form', () => {
    const ev = event({
      inputResponses: { confirm: { action: 'accept', content: { confirm: true } } },
    })

    expect(getElicitedContent(ev, requests, 'confirm')).toEqual({ confirm: true })
    expect(getElicitedContent<{ confirm: boolean }>(ev, 'confirm')).toEqual({ confirm: true })
  })

  it('returns undefined when the answer is missing, declined, or not an object', () => {
    expect(getElicitedContent(event(), requests, 'confirm')).toBeUndefined()
    expect(
      getElicitedContent(event({ inputResponses: { confirm: { action: 'decline' } } }), 'confirm'),
    ).toBeUndefined()
    expect(
      getElicitedContent(event({ inputResponses: { confirm: 'nope' } }), 'confirm'),
    ).toBeUndefined()
  })
})

describe('getInputResponses', () => {
  const requests = { confirm }

  it('distinguishes a missing answer from a declined one', () => {
    expect(getInputResponses(event(), requests).confirm).toBeUndefined()
    expect(
      getInputResponses(event({ inputResponses: { confirm: { action: 'decline' } } }), requests)
        .confirm,
    ).toEqual({ action: 'decline' })
  })
})

describe('getMissingInputs', () => {
  const requests = { confirm }

  it('treats a declined answer as present, so it is not re-asked', () => {
    expect(getMissingInputs(event(), requests)).toEqual(requests)
    expect(
      getMissingInputs(event({ inputResponses: { confirm: { action: 'decline' } } }), requests),
    ).toEqual({})
  })
})
