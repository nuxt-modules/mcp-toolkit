import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'
import { setup, $fetch, url } from '@nuxt/test-utils/e2e'
import { MODERN_PROTOCOL_VERSION } from 'nitro-mcp-toolkit'
import { createMcpTestClient, textOf } from 'nitro-mcp-toolkit/testing'

describe('ssr', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/basic', import.meta.url)),
  })

  const handler = { fetch: (request: Request) => fetch(request) }
  const connect = () => createMcpTestClient(handler, { url: url('/mcp') })

  it('renders the index page', async () => {
    // Get response to a server-rendered page with `$fetch`.
    const html = await $fetch('/')
    expect(html).toContain('<div>basic</div>')
  })

  it('serves ordinary definitions without registering Vue components as MCP Apps', async () => {
    await using client = await connect()
    const { tools } = await client.listTools()
    const { resources } = await client.listResources()
    expect(tools.map(tool => tool.name)).not.toContain('legacy-widget')
    expect(resources.map(resource => resource.uri)).not.toContain('ui://mcp-app/legacy-widget')
    expect(await client.callTool({ name: 'string_tool', arguments: { name: 'Ada' } })).toMatchObject({
      content: [{ type: 'text', text: 'Hello Ada' }],
    })
    expect(await client.readResource({ uri: 'test://resource/test' })).toMatchObject({
      contents: [{ text: 'This is test resource content' }],
    })
    expect(await client.getPrompt({ name: 'string_prompt' })).toMatchObject({
      messages: [{ role: 'user', content: { type: 'text', text: 'You are a helpful assistant that helps with code review.' } }],
    })
    expect(await client.getPrompt({ name: 'design_system' })).toMatchObject({
      messages: [{ role: 'user', content: { type: 'text', text: 'Use the shared tokens before building UI.' } }],
    })
  })

  it('auto-imports every core runtime export into server code', async () => {
    await using client = await connect()
    expect(await client.callTool({ name: 'protocol_version', arguments: {} })).toMatchObject({
      content: [{ type: 'text', text: MODERN_PROTOCOL_VERSION }],
    })
  })

  it('serves included modules by alias, relative path and virtual id', async () => {
    await using client = await connect()
    expect(await client.callTool({ name: 'aliased-tool', arguments: {} })).toMatchObject({
      content: [{ type: 'text', text: 'from ~~/server/generated' }],
    })
    expect(await client.getPrompt({ name: 'relative-prompt' })).toMatchObject({
      messages: [{ content: { text: 'from ./server/generated' } }],
    })
    expect(await client.readResource({ uri: 'generated://virtual' })).toMatchObject({
      contents: [{ text: 'from a virtual module' }],
    })
  })

  it('reports a Nuxt createError with its status and data', async () => {
    await using client = await connect()
    expect(await client.callTool({ name: 'error_tool', arguments: { mode: 'h3' } })).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: '[404] User not found' }],
    })
    const withData = await client.callTool({ name: 'error_tool', arguments: { mode: 'h3-data' } })
    expect(withData.isError).toBe(true)
    expect(textOf(withData)).toContain('[400] Validation failed')
    expect(textOf(withData)).toContain('"fields"')
  })

  it('reads a resource from the server assets storage', async () => {
    await using client = await connect()
    expect(textOf(await client.readResource({ uri: 'file:///test-file.txt' }))).toContain('Hello from file resource!')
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
    const response = await fetch(url('/mcp'), { method: 'GET', headers: { accept } })
    expect(response.status).toBe(status)
    expect(await response.json()).toEqual({ error })
  })
})
