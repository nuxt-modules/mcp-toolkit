import { fileURLToPath } from 'node:url'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { setup, url } from '@nuxt/test-utils/e2e'
import { setupMcpClient, cleanupMcpTests } from './helpers/mcp-setup.js'

describe('Endpoint', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/basic', import.meta.url)),
  })

  beforeAll(async () => {
    const baseUrl = url('/')
    const baseUrlObj = new URL(baseUrl)
    const origin = `${baseUrlObj.protocol}//${baseUrlObj.host}`
    const mcpUrl = new URL('/mcp', origin)
    await setupMcpClient(mcpUrl)
  })

  afterAll(async () => {
    await cleanupMcpTests()
  })

  it('serves no installation routes unless install is enabled', async () => {
    const badge = await fetch(url('/mcp/badge.svg'))
    expect(badge.headers.get('content-type')).not.toContain('image/svg+xml')
    expect(await (await fetch(url('/mcp/deeplink'))).text()).not.toContain('mcp/install')
  })

  it.each([
    { accept: 'application/json', status: 406, error: 'Not Acceptable' },
    { accept: 'text/event-stream', status: 405, error: 'Method not allowed' },
  ])('rejects stateless GET requests accepting $accept', async ({ accept, status, error }) => {
    const response = await fetch(url('/mcp'), {
      method: 'GET',
      headers: { accept },
    })
    expect(response.status).toBe(status)
    expect(await response.json()).toEqual({ error })
  })
})
