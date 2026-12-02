import { rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import evlogModule from 'evlog/nitro/v3'
import { build, createNitro } from 'nitro/builder'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import mcp from '../src/module/index.ts'
import { createMcpTestClient } from '../src/testing/index.ts'
import type { Nitro } from 'nitro/types'

interface StandardServerEntry {
  fetch: (request: Request) => Response | Promise<Response>
}

const rootDir = fileURLToPath(new URL('./fixtures/evlog', import.meta.url))

// Proves the logger evlog's Nitro plugin attaches is the one tools reach through
// `useLogger(event)`, on both engines, and that MCP fields land on that event.
describe('a built Nitro app with evlog and mcp({ evlog })', () => {
  let nitro: Nitro
  let server: StandardServerEntry

  beforeAll(async () => {
    nitro = await createNitro({
      rootDir,
      dev: false,
      preset: 'standard',
      modules: [
        // Before evlog's module, so detection has to wait until the handler renders.
        mcp({ route: '/auto/mcp' }),
        evlogModule({ pretty: false }),
        mcp({ evlog: { arguments: true } }),
        mcp({ route: '/sdk/mcp', engine: 'sdk', evlog: true }),
        mcp({ route: '/off/mcp', evlog: false }),
      ],
    })
    await build(nitro)
    const entry = (await import(
      /* @vite-ignore */ `${nitro.options.output.serverDir}/index.mjs`
    )) as { default: StandardServerEntry }
    server = entry.default
  })

  afterAll(async () => {
    await nitro.close()
    await rm(new URL('./fixtures/evlog/.output', import.meta.url), {
      recursive: true,
      force: true,
    })
  })

  it.each([
    ['h3-mcp', '/mcp'],
    ['sdk', '/sdk/mcp'],
  ])(
    'puts MCP fields and the tool’s own fields on one wide event with %s',
    async (_engine, route) => {
      const handler = { fetch: (request: Request) => Promise.resolve(server.fetch(request)) }
      await using client = await createMcpTestClient(handler, { url: `http://localhost${route}` })

      const result = await client.callTool({
        name: 'refund',
        arguments: { orderId: `o_${route}` },
      })
      expect(result.isError).toBe(true)

      const read = async () => {
        const events = (await (
          await server.fetch(new Request('http://localhost/events'))
        ).json()) as {
          order?: { id: string }
        }[]
        return events.filter((event) => event.order?.id === `o_${route}`)
      }
      await expect.poll(async () => (await read()).length).toBe(1)
      const [event] = await read()
      expect(event).toMatchObject({
        level: 'error',
        path: route,
        mcp: { method: { name: 'tools/call' }, operation: { outcome: 'error' } },
        gen_ai: { tool: { name: 'refund' } },
        error: { message: 'Refund window closed', why: 'Order older than 30 days' },
      })
      if (route === '/mcp')
        expect(event).toMatchObject({
          gen_ai: { tool: { call: { arguments: JSON.stringify({ orderId: 'o_/mcp' }) } } },
        })
      else expect(event).not.toHaveProperty('gen_ai.tool.call')
    },
  )

  it.each([
    ['joins evlog without being configured', '/auto/mcp', true],
    ['stays off with evlog: false', '/off/mcp', false],
  ])('%s', async (_name, route, joined) => {
    const handler = { fetch: (request: Request) => Promise.resolve(server.fetch(request)) }
    await using client = await createMcpTestClient(handler, { url: `http://localhost${route}` })
    await client.callTool({ name: 'refund', arguments: { orderId: `o_${route}` } })

    const read = async () => {
      const events = (await (
        await server.fetch(new Request('http://localhost/events'))
      ).json()) as {
        order?: { id: string }
        mcp?: unknown
      }[]
      return events.filter((event) => event.order?.id === `o_${route}`)
    }
    await expect.poll(async () => (await read()).length).toBe(1)
    const [event] = await read()
    if (joined) expect(event).toMatchObject({ mcp: { method: { name: 'tools/call' } } })
    else expect(event).not.toHaveProperty('mcp')
  })
})
