import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  createMcpHandler,
  defineMcpPrompt,
  defineMcpResource,
  defineMcpTool,
} from '../src/runtime/index.ts'
import { MODERN_PROTOCOL_VERSION } from '../src/runtime/protocol.ts'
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

  it('stamps the full identity on every modern result and none on legacy ones', async () => {
    const handler = createMcpHandler({
      ...identity,
      tools: [
        defineMcpTool({
          name: 'add',
          inputSchema: z.object({ value: z.number() }),
          handler: ({ value }) => String(value + 1),
        }),
      ],
      resources: [
        defineMcpResource({ name: 'notes', uri: 'file:///notes', handler: () => 'notes' }),
      ],
      prompts: [defineMcpPrompt({ name: 'hello', handler: () => 'Hello' })],
    })
    const send = async (method: string, params: Record<string, unknown>, extra = {}) => {
      const response = await handler.fetch(
        new Request('http://localhost/mcp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'mcp-protocol-version': MODERN_PROTOCOL_VERSION,
            'mcp-method': method,
            ...('name' in params ? { 'mcp-name': String(params.name) } : {}),
            ...('uri' in params ? { 'mcp-name': String(params.uri) } : {}),
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method,
            params: {
              ...params,
              _meta: {
                'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION,
                'io.modelcontextprotocol/clientCapabilities': {},
                ...extra,
              },
            },
          }),
        }),
      )
      const text = await response.text()
      const data = response.headers.get('content-type')?.includes('text/event-stream')
        ? text
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => JSON.parse(line.slice(5)))
            .find((message) => 'result' in message)
        : JSON.parse(text)
      return data.result._meta?.['io.modelcontextprotocol/serverInfo']
    }

    // Results the toolkit builds.
    expect(await send('tools/call', { name: 'add', arguments: { value: 1 } })).toEqual(identity)
    expect(await send('resources/read', { uri: 'file:///notes' })).toEqual(identity)
    expect(await send('prompts/get', { name: 'hello' })).toEqual(identity)
    // Results the engine builds itself, and a streamed answer.
    expect(await send('tools/list', {})).toEqual(identity)
    expect(await send('tools/call', { name: 'add', arguments: { value: 'x' } })).toEqual(identity)
    expect(
      await send('tools/call', { name: 'add', arguments: { value: 1 } }, { progressToken: 'p' }),
    ).toEqual(identity)

    await using legacy = await createMcpTestClient(handler, { era: 'legacy' })
    const result = await legacy.callTool({ name: 'add', arguments: { value: 1 } })
    expect(result._meta?.['io.modelcontextprotocol/serverInfo']).toBeUndefined()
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
