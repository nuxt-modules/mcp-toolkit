import { fileURLToPath } from 'node:url'
import { defineConfig } from 'nitro'

const source = (path: string) =>
  fileURLToPath(new URL(`../../../src/runtime/${path}`, import.meta.url))

export default defineConfig({
  compatibilityDate: '2026-07-01',
  serverDir: 'server',
  // Resolve the toolkit to source, as the discovery fixture does. The subpaths
  // the generated handlers import come first so the bare name does not swallow them.
  alias: {
    'nitro-mcp-toolkit/evlog': source('evlog.ts'),
    'nitro-mcp-toolkit/engines/sdk': source('engines/sdk.ts'),
    'nitro-mcp-toolkit': source('index.ts'),
  },
})
