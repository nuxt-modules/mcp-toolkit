import { describe, expect, it } from 'vitest'
import { createMcpHandler, defineMcpTool } from '../src/runtime/index.ts'
import { createMcpTestClient } from '../src/testing/index.ts'

const identity = {
  name: 'catalogue',
  version: '2.1.0',
  title: 'Catalogue',
  description: 'Everything on the shelves',
  icons: [{ src: 'https://example.com/icon.png', mimeType: 'image/png', sizes: ['64x64'] }],
  websiteUrl: 'https://example.com',
}

describe('what the server advertises', () => {
  it('exposes the advertised identity on the handler, without instructions', () => {
    const handler = createMcpHandler({ ...identity, instructions: 'Search first.' })
    expect(handler.server).toEqual(identity)
    expect(Object.isFrozen(handler.server)).toBe(true)
  })

  it('fills in the defaults a client sees when none are configured', () => {
    expect(createMcpHandler().server).toEqual({ name: 'nitro-mcp-server', version: '0.0.0' })
  })

  it('carries its identity, icons and site to the client on both eras', async () => {
    const handler = createMcpHandler({
      ...identity,
      tools: [defineMcpTool({ name: 'greet', handler: () => 'Hello' })],
    })

    await using modern = await createMcpTestClient(handler)
    expect(modern.getServerVersion()).toEqual(identity)
    const result = await modern.callTool({ name: 'greet', arguments: {} })
    expect(result._meta?.['io.modelcontextprotocol/serverInfo']).toEqual(identity)

    await using legacy = await createMcpTestClient(handler, { era: 'legacy' })
    expect(legacy.getServerVersion()).toEqual(identity)
  })

  it('leaves out an empty icon list on both eras', async () => {
    const { icons: _, ...rest } = identity
    const handler = createMcpHandler({ ...rest, icons: [] })

    await using modern = await createMcpTestClient(handler)
    expect(modern.getServerVersion()).toEqual(rest)
    await using legacy = await createMcpTestClient(handler, { era: 'legacy' })
    expect(legacy.getServerVersion()).toEqual(rest)
  })
})
