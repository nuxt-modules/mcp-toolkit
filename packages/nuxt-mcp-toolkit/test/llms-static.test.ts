import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'
import { setup, useTestContext } from '@nuxt/test-utils/e2e'

describe('llms.txt on a static preset', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/llms-static', import.meta.url)),
    server: false,
    build: true,
  })

  it('leaves out the MCP server that the static build does not serve', async () => {
    const output = useTestContext().nuxt?.options.nitro.output?.dir ?? ''
    const txt = await readFile(join(output, 'public', 'llms.txt'), 'utf8')

    expect(txt).toContain('## Docs')
    expect(txt).not.toContain('## MCP Server')
  })
})
