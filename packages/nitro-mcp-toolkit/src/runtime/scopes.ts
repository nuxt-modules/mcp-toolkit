import { asProtocolError, mcpErrors, protocolData } from './errors.ts'
import { peekBody } from './cancellation.ts'
import { MODERN_PROTOCOL_VERSION } from './protocol.ts'
import type { H3Event } from 'h3'
import type { McpCatalog, McpDefinition } from './definition.ts'
import type { McpRegistration } from './validate.ts'
import type { McpOAuthClaims } from './oauth.ts'

/** Scopes a refused call needs, per request, for the `403` `WWW-Authenticate` challenge. */
export const insufficientScope = new WeakMap<object, string[]>()

/** Scopes `authorize` allows the user on this request, when it returned a list. */
const permittedScopes = new WeakMap<object, ReadonlySet<string>>()

function spaceDelimited(value: unknown): string[] {
  return typeof value === 'string' ? value.split(' ').filter((scope) => scope !== '') : []
}

/**
 * The scopes a verified access token carries: `scope` as RFC 6749 writes it,
 * space-delimited, plus `scp` — the same thing under Okta and Entra ID, which
 * may send it as an array.
 */
export function grantedScopes(claims: McpOAuthClaims | undefined): Set<string> {
  if (!claims) return new Set()

  const scp = Array.isArray(claims.scp)
    ? claims.scp.filter((scope): scope is string => typeof scope === 'string')
    : spaceDelimited(claims.scp)

  return new Set([...spaceDelimited(claims.scope), ...scp])
}

/**
 * Narrow the request's claims to the token's scopes that `authorize` allows
 * this user, so definitions and handlers see the same scopes.
 */
export function restrictScopes(event: H3Event, permitted: readonly string[]): void {
  const allowed = new Set(permitted)
  const { scp, ...claims } = event.context.oauth ?? {}
  const scope = [...grantedScopes({ ...claims, scp })].filter((name) => allowed.has(name))
  event.context.oauth = { ...claims, scope: scope.join(' ') }
  permittedScopes.set(event, allowed)
}

/**
 * Refuse the call when the token lacks any scope the definition declares.
 *
 * This runs at call time rather than filtering the listings: the engine
 * resolves a handler's options before it authenticates, so no listing can see
 * the claims. It fails closed — a definition declaring scopes on an endpoint
 * with no OAuth has nothing to satisfy it.
 */
export function requireScopes(
  event: H3Event,
  scopes: string[] | undefined,
  kind: McpDefinition['kind'],
  name: string,
): void {
  if (!scopes?.length) return

  const granted = grantedScopes(event.context.oauth)
  const missing = scopes.filter((scope) => !granted.has(scope))

  if (missing.length === 0) return

  // Read by the handler to send RFC 6750's `insufficient_scope` challenge,
  // asking for what the token already holds plus what this call needs. A scope
  // `authorize` withholds gets a plain refusal: signing in again cannot grant it.
  const permitted = permittedScopes.get(event)
  if (!permitted || missing.every((scope) => permitted.has(scope)))
    insufficientScope.set(event, [...new Set([...granted, ...scopes])])

  throw mcpErrors.INSUFFICIENT_SCOPE({
    kind,
    name,
    missing,
    data: { requiredScopes: scopes, missingScopes: missing },
  })
}

/** Carries a scope refusal out of authentication, past the engine. @internal */
export class ScopeRefusal extends Error {
  readonly response: Response

  constructor(response: Response) {
    super('Insufficient scope')
    this.response = response
  }
}

/** A definition a modern request names in its `Mcp-Method` and `Mcp-Name` headers. */
export interface McpScopedCall {
  kind: McpDefinition['kind']
  name: string
  scopes: string[]
}

const NAMED_BY: Record<string, 'name' | 'uri'> = {
  'tools/call': 'name',
  'prompts/get': 'name',
  'resources/read': 'uri',
}

// Event methods answer with JSON, never a stream, so the definition's own refusal reaches the client.
const METHOD_OF: Record<Exclude<McpDefinition['kind'], 'event'>, string> = {
  tool: 'tools/call',
  prompt: 'prompts/get',
  resource: 'resources/read',
}

/**
 * The scoped definitions a call names directly, keyed by method and name or
 * URI. Resource templates are left out: matching a URI against them is the
 * engine's job.
 */
export function scopedCalls(
  registrations: readonly McpRegistration[],
  catalog: McpCatalog,
): Map<string, McpScopedCall> {
  const calls = new Map<string, McpScopedCall>()
  for (const { definition, identity } of registrations) {
    if (!definition.scopes?.length || definition.kind === 'event') continue
    const key =
      'uri' in definition && typeof definition.uri === 'string'
        ? catalog.resources.some((resource) => resource.uri === definition.uri)
          ? definition.uri
          : undefined
        : identity.name
    if (key === undefined) continue
    calls.set(`${METHOD_OF[definition.kind]} ${key}`, {
      kind: definition.kind,
      name: identity.name,
      scopes: definition.scopes,
    })
  }
  return calls
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Refuse a modern call to a scoped definition before the engine answers it.
 *
 * The engine streams its answer when a request carries a progress token, and
 * a stream has already sent `200` by the time the definition refuses the call,
 * so the `403` and its `insufficient_scope` challenge never reach the client.
 * The definition still checks its scopes; this only moves the refusal ahead of
 * the stream.
 */
export async function refuseOutOfScope(
  event: H3Event,
  calls: ReadonlyMap<string, McpScopedCall>,
  maxBodySize: number | undefined,
): Promise<{ response: Response; call: McpScopedCall; missing: string[] } | undefined> {
  const method = event.req.headers.get('mcp-method')
  if (
    !method ||
    !(method in NAMED_BY) ||
    event.req.headers.get('mcp-protocol-version') !== MODERN_PROTOCOL_VERSION
  )
    return undefined

  const body = await peekBody(event, maxBodySize)
  if (!isRecord(body) || body.method !== method || !isRecord(body.params)) return undefined
  const meta = body.params._meta
  if (
    !isRecord(meta) ||
    meta['io.modelcontextprotocol/protocolVersion'] !== MODERN_PROTOCOL_VERSION
  )
    return undefined
  const { id } = body
  if (typeof id !== 'string' && !(typeof id === 'number' && Number.isInteger(id))) return undefined
  const target = body.params[NAMED_BY[method]!]
  const call = typeof target === 'string' ? calls.get(`${method} ${target}`) : undefined
  if (!call) return undefined

  try {
    requireScopes(event, call.scopes, call.kind, call.name)
    return undefined
  } catch (thrown) {
    const error = asProtocolError(thrown)
    if (!error) throw thrown
    const data = protocolData(error)
    const response = new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        id,
        error: { code: error.code, message: error.message, ...(data ? { data } : {}) },
      }),
      { status: error.status, headers: { 'content-type': 'application/json' } },
    )
    const granted = grantedScopes(event.context.oauth)
    return { response, call, missing: call.scopes.filter((scope) => !granted.has(scope)) }
  }
}
