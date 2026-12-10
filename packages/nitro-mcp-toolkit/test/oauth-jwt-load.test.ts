import { H3Event } from 'h3'
import { expect, it, vi } from 'vitest'
import { createMcpOAuth } from '../src/runtime/oauth.ts'

let loads = 0
vi.mock('../src/runtime/oauth-jwt.ts', () => ({
  createJwtVerifier: () => {
    if (++loads === 1) throw new Error('jose failed to load')
    return async () => true
  },
}))

it('loads the JWT verifier again after a failed load', async () => {
  const oauth = createMcpOAuth({
    resource: 'https://api.example.com/mcp',
    issuer: ['https://auth.example.com'],
    jwt: { jwks: 'https://auth.example.com/jwks' },
  })
  const validate = () =>
    oauth.auth.validate!(
      { scheme: 'bearer', token: 'token' },
      new H3Event(new Request('https://api.example.com/mcp')),
    )
  await expect(validate()).rejects.toThrow('jose failed to load')
  expect(await validate()).toBe(true)
  expect(loads).toBe(2)
})
