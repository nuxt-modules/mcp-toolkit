import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { $fetch, setup, url } from '@nuxt/test-utils/e2e'
import { createMcpTestClient } from 'nitro-mcp-toolkit/testing'

describe('evlog integration', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/evlog', import.meta.url)),
  })

  it('puts MCP fields on the wide event evlog writes, without being configured', async () => {
    const server = { fetch: (request: Request) => fetch(new Request(url(new URL(request.url).pathname), request)) }
    await using client = await createMcpTestClient(server)

    await client.callTool({ name: 'refund', arguments: { orderId: 'o_nuxt' } })

    const read = async () =>
      (await $fetch<{ order?: { id: string } }[]>('/events')).filter(event => event.order?.id === 'o_nuxt')
    await expect.poll(async () => (await read()).length).toBe(1)
    expect((await read())[0]).toMatchObject({
      path: '/mcp',
      mcp: { method: { name: 'tools/call' }, operation: { outcome: 'success' } },
      gen_ai: { tool: { name: 'refund' } },
    })
  })
})
