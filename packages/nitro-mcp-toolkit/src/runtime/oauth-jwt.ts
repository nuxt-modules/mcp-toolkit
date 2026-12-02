import { createRemoteJWKSet, errors, jwtVerify } from 'jose'
import { assertAbsoluteHttpUrl, authorizationServerMetadataUrl } from './oauth-url.ts'
import { OAuthUnavailable, normalizeIssuer, refuse, stashClaims } from './oauth.ts'
import type { H3Event } from 'h3/generic'
import type { JWTVerifyGetKey } from 'jose'
import type { McpAuthFailure, McpOAuthJwtOptions } from './oauth.ts'

// The only module that imports jose. `buildMcpOAuth` loads it on the first token it verifies,
// so an endpoint without OAuth never loads it.

// jose raises these when the key set cannot be fetched or read, never for a bad token.
const KEY_SET_FAILURES = new Set(['ERR_JOSE_GENERIC', 'ERR_JWKS_TIMEOUT', 'ERR_JWKS_INVALID'])

function joseFailure(error: errors.JOSEError): McpAuthFailure {
  if (error instanceof errors.JWTExpired) return 'expired'
  if (error instanceof errors.JWTClaimValidationFailed) {
    if (error.reason === 'missing') return 'missing_claim'
    if (error.claim === 'aud') return 'audience_mismatch'
    if (error.claim === 'iss') return 'issuer_mismatch'
    if (error.claim === 'nbf') return 'not_yet_valid'
    return 'invalid_claim'
  }
  if (error instanceof errors.JWKSNoMatchingKey) return 'unknown_key'
  if (error instanceof errors.JWSSignatureVerificationFailed) return 'invalid_signature'
  return 'malformed'
}

async function fetchMetadata(url: URL): Promise<object | undefined> {
  const response = await fetch(url).catch(() => undefined)
  if (!response?.ok) return undefined
  const body: unknown = await response.json().catch(() => undefined)
  return typeof body === 'object' && body !== null ? body : undefined
}

// RFC 8414 first, then OpenID discovery; the document must name the configured issuer.
async function discoverKeySet(issuer: string): Promise<JWTVerifyGetKey> {
  for (const url of [
    authorizationServerMetadataUrl(issuer),
    new URL(`${issuer}/.well-known/openid-configuration`),
  ]) {
    const metadata = await fetchMetadata(url)
    if (!metadata) continue
    const named = 'issuer' in metadata ? metadata.issuer : undefined
    if (typeof named !== 'string' || normalizeIssuer(named, 'issuer') !== issuer)
      throw new OAuthUnavailable(
        new Error(`${url.href} names issuer ${String(named)}, expected ${issuer}.`),
      )
    const jwksUri = 'jwks_uri' in metadata ? metadata.jwks_uri : undefined
    if (typeof jwksUri !== 'string')
      throw new OAuthUnavailable(new Error(`${url.href} has no jwks_uri.`))
    return createRemoteJWKSet(assertAbsoluteHttpUrl(jwksUri, '`jwks_uri`', true))
  }
  throw new OAuthUnavailable(new Error(`No authorization server metadata found for ${issuer}.`))
}

/** The issuer's key set, discovered on first use and again after a failed discovery. */
function discoveredKeySet(issuer: string): JWTVerifyGetKey {
  let keys: Promise<JWTVerifyGetKey> | undefined
  return async (header, token) => {
    keys ??= discoverKeySet(issuer).catch((error: unknown) => {
      keys = undefined
      throw error
    })
    return (await keys)(header, token)
  }
}

export function createJwtVerifier(jwt: McpOAuthJwtOptions, resource: string, issuer: string[]) {
  const JWKS: JWTVerifyGetKey = jwt.jwks
    ? createRemoteJWKSet(assertAbsoluteHttpUrl(jwt.jwks, '`jwt.jwks`', true))
    : discoveredKeySet(issuer[0]!)
  const audience = jwt.audience === false ? undefined : (jwt.audience ?? resource)
  const parties = jwt.authorizedParties

  return async (token: string, event: H3Event): Promise<boolean> => {
    try {
      const { payload } = await jwtVerify(token, JWKS, {
        issuer,
        ...(audience === undefined ? {} : { audience }),
        clockTolerance: 5,
        requiredClaims: ['exp', 'sub', ...(jwt.requiredClaims ?? [])],
        ...(jwt.typ ? { typ: jwt.typ } : {}),
      })

      if (typeof payload.sub !== 'string' || payload.sub === '')
        return refuse(event, 'missing_claim')
      if (payload.cnf !== undefined) return refuse(event, 'proof_bound')
      if (payload.azp !== undefined && (typeof payload.azp !== 'string' || payload.azp === ''))
        return refuse(event, 'invalid_claim')

      if (parties) {
        if (typeof payload.azp !== 'string' || !parties.includes(payload.azp))
          return refuse(event, 'unauthorized_party')
      }

      stashClaims(event, { ...payload })
      return true
    } catch (error) {
      if (!(error instanceof errors.JOSEError)) throw error
      if (KEY_SET_FAILURES.has(error.code)) throw new OAuthUnavailable(error)
      return refuse(event, joseFailure(error))
    }
  }
}
