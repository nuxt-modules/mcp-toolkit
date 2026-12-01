import { catalogError } from './errors.ts'
import type { H3Event } from 'h3/generic'
import type {
  ClientCapabilities,
  ElicitContent,
  ElicitContentOf,
  ElicitedContentFor,
  ElicitFormParamsFor,
  ElicitRequestedSchema,
  ElicitResult,
  ElicitUrlParams,
  InputRequest,
  InputRequestFor,
  InputRequestMap,
  InputRequiredResult,
  InputRequiredSpec,
  InputResponsesFor,
} from './spec.ts'

/** The longest `requestState` a client is expected to echo back. */
const MAX_REQUEST_STATE_LENGTH = 65_536

type Requirement = [capability: string, mode?: string]

function requiredCapabilities(request: InputRequest): Requirement[] | undefined {
  const params: Record<string, unknown> | undefined = request.params
  switch (request.method) {
    case 'elicitation/create': {
      const mode = params?.mode
      if (mode === 'url') return [['elicitation', 'url']]
      if (mode !== undefined && mode !== 'form') return undefined
      return [['elicitation', 'form']]
    }
    case 'sampling/createMessage': {
      const required: Requirement[] = [['sampling']]
      if (params?.includeContext === 'thisServer' || params?.includeContext === 'allServers')
        required.push(['sampling', 'context'])
      if (params?.tools !== undefined || params?.toolChoice !== undefined)
        required.push(['sampling', 'tools'])
      return required
    }
    case 'roots/list':
      return [['roots']]
    default:
      return undefined
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function ownObject(value: unknown, key: string): Record<string, unknown> | undefined {
  if (!isRecord(value) || !Object.hasOwn(value, key)) return undefined
  const child = value[key]
  return isRecord(child) ? child : undefined
}

// A bare `elicitation: {}` predates modes and means form support.
function declares(capabilities: unknown, name: string, mode: string | undefined): boolean {
  const declared = ownObject(capabilities, name)
  if (declared === undefined) return false
  if (mode === undefined || ownObject(declared, mode) !== undefined) return true
  return mode === 'form' && !Object.hasOwn(declared, 'form') && !Object.hasOwn(declared, 'url')
}

function missingCapabilities(
  capabilities: ClientCapabilities | undefined,
  requests: InputRequestMap,
): Record<string, Record<string, object>> | undefined {
  let missing: Record<string, Record<string, object>> | undefined
  for (const request of Object.values(requests)) {
    const required = isRecord(request) ? requiredCapabilities(request) : undefined
    if (required === undefined) {
      throw catalogError(
        'mcp.INVALID_INPUT_REQUEST',
        request?.method === 'elicitation/create'
          ? 'Unsupported elicitation mode'
          : 'Unsupported input request method',
      )
    }
    for (const [capability, mode] of required) {
      if (declares(capabilities, capability, mode)) continue
      const entry = ((missing ??= {})[capability] ??= {})
      if (mode !== undefined) entry[mode] = {}
    }
  }
  return missing
}

/** Ask the client to fill in a form, as an entry of `inputRequired`'s `inputRequests`. */
export function mcpElicit<const TSchema extends ElicitRequestedSchema>(
  params: ElicitFormParamsFor<TSchema>,
): InputRequestFor<ElicitResult<ElicitContentOf<TSchema>>> {
  return { method: 'elicitation/create', params: { ...params, mode: 'form' } }
}

/** Send the user to a URL, as an entry of `inputRequired`'s `inputRequests`. */
export function mcpElicitUrl(params: ElicitUrlParams): InputRequestFor<ElicitResult> {
  return { method: 'elicitation/create', params: { ...params, mode: 'url' } }
}

/** Whether this request's client can answer `request`: a modern client that declared its capability. */
export function canRequestInput(event: H3Event, request: InputRequest): boolean {
  const context = event.context.mcp
  if (context?.era !== 'modern') return false
  return missingCapabilities(context.clientCapabilities, { request }) === undefined
}

/** The subset of `requests` this request's client can answer. */
export function getSupportedInputs<TRequests extends InputRequestMap>(
  event: H3Event,
  requests: TRequests,
): Partial<TRequests> {
  const supported: Partial<TRequests> = {}
  for (const key in requests) {
    const request = requests[key]
    if (request !== undefined && canRequestInput(event, request)) supported[key] = request
  }
  return supported
}

/**
 * The interim result that asks the client for input and retries the call with
 * the answers. Modern (2026-07-28) requests only; check `canRequestInput` first.
 */
export function inputRequired(event: H3Event, spec: InputRequiredSpec): InputRequiredResult {
  const context = event.context.mcp
  if (context?.era !== 'modern') {
    throw catalogError(
      'mcp.INPUT_UNAVAILABLE',
      'Input requests require protocol version 2026-07-28',
    )
  }
  const { inputRequests, requestState, _meta } = spec
  const keys = inputRequests === undefined ? [] : Object.keys(inputRequests)
  if (keys.length === 0 && requestState === undefined) {
    throw catalogError(
      'mcp.INVALID_INPUT_REQUEST',
      'An input_required result needs inputRequests or requestState',
    )
  }
  const missing =
    inputRequests === undefined
      ? undefined
      : missingCapabilities(context.clientCapabilities, inputRequests)
  if (missing !== undefined) {
    throw catalogError('mcp.MISSING_CLIENT_CAPABILITY', 'Missing required client capability', {
      requiredCapabilities: missing,
    })
  }
  if (requestState !== undefined && requestState.length > MAX_REQUEST_STATE_LENGTH) {
    throw catalogError(
      'mcp.INVALID_INPUT_REQUEST',
      `requestState is too long to be echoed back (${requestState.length} > ${MAX_REQUEST_STATE_LENGTH})`,
    )
  }
  return {
    resultType: 'input_required',
    ...(keys.length > 0 && { inputRequests }),
    ...(requestState !== undefined && { requestState }),
    ...(_meta !== undefined && { _meta }),
  }
}

function hasResponse(responses: Record<string, unknown> | undefined, key: string): boolean {
  return responses !== undefined && Object.hasOwn(responses, key) && responses[key] !== undefined
}

/** The answers the client sent back for `requests`, keyed like them. */
export function getInputResponses<TRequests extends InputRequestMap>(
  event: H3Event,
  requests: TRequests,
): InputResponsesFor<TRequests> {
  const collected: Record<string, unknown> = {}
  const responses = event.context.mcp?.inputResponses
  for (const key of Object.keys(requests)) {
    if (responses && hasResponse(responses, key)) collected[key] = responses[key]
  }
  return collected as InputResponsesFor<TRequests>
}

/** The entries of `requests` the client has not answered yet. A declined answer counts as answered. */
export function getMissingInputs<TRequests extends InputRequestMap>(
  event: H3Event,
  requests: TRequests,
): Partial<TRequests> {
  const missing: Partial<TRequests> = {}
  const responses = event.context.mcp?.inputResponses
  for (const key in requests) {
    const request = requests[key]
    if (request !== undefined && !hasResponse(responses, key)) missing[key] = request
  }
  return missing
}

function acceptedContent(response: unknown): Record<string, unknown> | undefined {
  if (!isRecord(response) || response.action !== 'accept') return undefined
  return isRecord(response.content) ? response.content : undefined
}

/** The content of an accepted elicitation, or `undefined` when it is missing or was declined. */
export function getElicitedContent<
  TRequests extends InputRequestMap,
  TKey extends keyof TRequests & string,
>(event: H3Event, requests: TRequests, key: TKey): ElicitedContentFor<TRequests[TKey]> | undefined
export function getElicitedContent<T = ElicitContent>(event: H3Event, key: string): T | undefined
export function getElicitedContent(
  event: H3Event,
  requestsOrKey: InputRequestMap | string,
  key?: string,
): Record<string, unknown> | undefined {
  const name = key ?? (typeof requestsOrKey === 'string' ? requestsOrKey : undefined)
  const responses = event.context.mcp?.inputResponses
  if (name === undefined || responses === undefined || !Object.hasOwn(responses, name))
    return undefined
  return acceptedContent(responses[name])
}

interface RequestStateOptions {
  /** HMAC key, at least 32 bytes. */
  key: string | Uint8Array
  /** How long sealed state stays valid. @default 600_000 */
  ttlMs?: number
  /** Ties the state to the caller, such as a user id, so another caller cannot replay it. */
  bind?: (event: H3Event) => string
}

interface RequestStateCodec<T> {
  seal(payload: T, event?: H3Event): Promise<string>
  open(event: H3Event): Promise<T | undefined>
}

// Kept byte-for-byte with h3-mcp 0.2.0, so state sealed before an upgrade still opens.
const STATE_PREFIX = 'h1.'
const BIND_LABEL = 'h3-mcp.requestState.bind:'
const DEFAULT_TTL_MS = 600_000
const utf8 = new TextEncoder()
const utf8Decoder = new TextDecoder()

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function fromBase64Url(value: string): Uint8Array {
  const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'))
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

function tagEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let index = 0; index < a.length; index++) diff |= a.charCodeAt(index) ^ b.charCodeAt(index)
  return diff === 0
}

const invalidRequestState = () => catalogError('mcp.INVALID_REQUEST_STATE', 'Invalid request state')

/**
 * Seal state a multi round-trip tool needs on the retry into a signed, expiring
 * `requestState`, and open it again. Needs a key of at least 32 bytes.
 */
export function defineRequestState<T = unknown>(
  options: RequestStateOptions,
): RequestStateCodec<T> {
  const subtle = globalThis.crypto?.subtle
  if (subtle === undefined)
    throw new TypeError('defineRequestState requires the Web Crypto API (crypto.subtle)')
  const keyBytes =
    typeof options.key === 'string' ? utf8.encode(options.key) : Uint8Array.from(options.key)
  if (keyBytes.byteLength < 32)
    throw new RangeError('defineRequestState: key must be at least 32 bytes')
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
  if (!Number.isFinite(ttlMs) || ttlMs <= 0)
    throw new RangeError('defineRequestState: ttlMs must be a positive finite number')
  const { bind } = options

  let imported: Promise<CryptoKey> | undefined
  const cryptoKey = () =>
    (imported ??= subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, [
      'sign',
    ]))
  const sign = async (input: string) =>
    new Uint8Array(await subtle.sign('HMAC', await cryptoKey(), utf8.encode(input)))
  const bindTag = async (event: H3Event, by: (event: H3Event) => string) =>
    toBase64Url((await sign(BIND_LABEL + by(event))).slice(0, 16))

  return {
    async seal(payload, event) {
      if (payload === undefined) {
        throw catalogError(
          'mcp.INVALID_INPUT_REQUEST',
          'Sealed request state payload must not be undefined',
        )
      }
      const envelope: { p: T; exp: number; b?: string } = { p: payload, exp: Date.now() + ttlMs }
      if (bind !== undefined) {
        if (event === undefined) {
          throw catalogError(
            'mcp.INVALID_INPUT_REQUEST',
            'Sealing a bound request state requires the request event',
          )
        }
        envelope.b = await bindTag(event, bind)
      }
      const body = toBase64Url(utf8.encode(JSON.stringify(envelope)))
      return `${STATE_PREFIX}${body}.${toBase64Url(await sign(STATE_PREFIX + body))}`
    },
    async open(event) {
      const state = event.context.mcp?.requestState
      if (state === undefined) return undefined
      const separator = state.lastIndexOf('.')
      if (!state.startsWith(STATE_PREFIX) || separator <= STATE_PREFIX.length)
        throw invalidRequestState()
      const body = state.slice(STATE_PREFIX.length, separator)
      if (!tagEquals(state.slice(separator + 1), toBase64Url(await sign(STATE_PREFIX + body))))
        throw invalidRequestState()

      let envelope: unknown
      try {
        envelope = JSON.parse(utf8Decoder.decode(fromBase64Url(body)))
      } catch {
        throw invalidRequestState()
      }
      if (!isRecord(envelope)) throw invalidRequestState()
      const { p, exp, b } = envelope
      if (typeof exp !== 'number' || exp < Date.now()) throw invalidRequestState()
      if (bind === undefined) {
        if (b !== undefined) throw invalidRequestState()
      } else if (typeof b !== 'string' || !tagEquals(b, await bindTag(event, bind))) {
        throw invalidRequestState()
      }
      // Sealed by this codec with a payload of type T, and the signature checked above.
      return p as T
    },
  }
}
