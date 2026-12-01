import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'
import { setup, $fetch } from '@nuxt/test-utils/e2e'

describe('llms.txt integration', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/llms', import.meta.url)),
  })

  it('appends an MCP Server section to /llms.txt', async () => {
    const txt = await $fetch<string>('/llms.txt')

    expect(txt).toContain('## MCP Server')
  })

  it('advertises the absolute streamable HTTP endpoint', async () => {
    const txt = await $fetch<string>('/llms.txt')

    expect(txt).toContain('[Fixture MCP](https://fixture.test/mcp)')
  })

  it('uses the MCP description as the section description', async () => {
    const txt = await $fetch<string>('/llms.txt')

    expect(txt).toContain('Fixture MCP server used in tests.')
  })

  it('links the server website as documentation entry point', async () => {
    const txt = await $fetch<string>('/llms.txt')

    expect(txt).toContain('[Fixture MCP documentation](https://docs.fixture.test/mcp)')
  })

  it('uses the discovered server name in installation links', async () => {
    const html = await $fetch<string>('/mcp/deeplink')
    expect(html).toContain('name=Fixture%20MCP')
  })

  it('preserves user-defined sections', async () => {
    const txt = await $fetch<string>('/llms.txt')

    expect(txt).toContain('## Docs')
    expect(txt).toContain('[Home](https://fixture.test/)')
  })
})
