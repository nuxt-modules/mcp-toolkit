import { mkdtemp, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { loadNuxt } from '@nuxt/kit'
import { describe, expect, it } from 'vitest'
import Mcp from '../src/module'

describe('module options', () => {
  it.each([
    ['default', { oauth: { issuer: 'https://auth.example.com' } }],
    ['admin', { servers: { admin: { oauth: { issuer: 'https://auth.example.com' } } } }],
  ])('refuses oauth in nuxt.config for the %s server', async (key, options) => {
    // Inside the package, so the temporary app resolves the workspace's own `nuxt`.
    const rootDir = await mkdtemp(fileURLToPath(new URL('./fixtures/.options-', import.meta.url)))
    try {
      await expect(loadNuxt({ cwd: rootDir, ready: true, overrides: { modules: [[Mcp, options]] } }))
        .rejects.toThrow(`\`oauth\` is no longer a module option (server \`${key}\`)`)
    }
    finally {
      await rm(rootDir, { recursive: true, force: true })
    }
  })
})
