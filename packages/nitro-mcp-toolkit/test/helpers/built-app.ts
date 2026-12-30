import { createServer } from 'node:http'
import { once } from 'node:events'
import { build as build3, createNitro as nitro3 } from 'nitro/builder'
import type { NitroConfig as Nitro3Config } from 'nitro/types'
import { build as build2, createNitro as nitro2 } from 'nitropack/core'
import type { NitroConfig as Nitro2Config } from 'nitropack/types'
import mcp3 from '../../src/module/index.ts'
import mcp2 from '../../src/module/nitro2.ts'
import type { McpModuleOptions } from '../../src/module/options.ts'

export interface BuiltApp {
  /** Serves a request by path and query, whatever origin it names. */
  fetch: (request: Request) => Promise<Response>
  close: () => Promise<void>
}

/** Builds a Nitro 2 app and serves its Node listener on a free loopback port. */
export async function buildNitro2(config: Nitro2Config): Promise<BuiltApp & { origin: string }> {
  const nitro = await nitro2({ dev: false, preset: 'node-listener', ...config })
  await build2(nitro)
  const entry: { listener: Parameters<typeof createServer>[0] } = await import(
    `${nitro.options.output.serverDir}/index.mjs`
  )
  const server = createServer(entry.listener)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a TCP test server.')
  const origin = `http://127.0.0.1:${address.port}`
  return {
    origin,
    fetch: (request) => {
      const url = new URL(request.url)
      return fetch(new Request(`${origin}${url.pathname}${url.search}`, request), {
        redirect: 'manual',
      })
    },
    async close() {
      server.closeAllConnections()
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      )
      await nitro.close()
    },
  }
}

/** Builds a Nitro 3 app with the standard preset and serves its fetch entry in memory. */
export async function buildNitro3(config: Nitro3Config): Promise<BuiltApp> {
  const nitro = await nitro3({ dev: false, preset: 'standard', ...config })
  await build3(nitro)
  const entry: { default: { fetch: (request: Request) => Promise<Response> } } = await import(
    `${nitro.options.output.serverDir}/index.mjs`
  )
  return { fetch: entry.default.fetch, close: () => nitro.close() }
}

/** Builds an app with one `mcp()` endpoint on either Nitro major. */
export function buildApp(
  version: 2 | 3,
  config: { rootDir: string; alias?: Record<string, string> },
  options: McpModuleOptions,
): Promise<BuiltApp> {
  return version === 3
    ? buildNitro3({ ...config, modules: [mcp3(options)] })
    : buildNitro2({ ...config, modules: [mcp2(options)] })
}
