import { mkdtemp, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { defineNuxtModule, loadNuxt } from '@nuxt/kit'
import { describe, expect, it } from 'vitest'
import Mcp from '../src/module'
import type { NuxtConfig } from '@nuxt/schema'

async function load(overrides: NuxtConfig) {
  // Inside the package, so the temporary app resolves the workspace's own `nuxt`.
  const rootDir = await mkdtemp(fileURLToPath(new URL('./fixtures/.options-', import.meta.url)))
  try {
    const nuxt = await loadNuxt({ cwd: rootDir, ready: true, overrides })
    await nuxt.close()
  }
  finally {
    await rm(rootDir, { recursive: true, force: true })
  }
}

/** Stands in for nuxt-agent-discovery, which sets this runtime config when `mcpServerCard` is on. */
function agentDiscovery(version: string, mcpServerCard: boolean) {
  return defineNuxtModule({
    meta: { name: 'nuxt-agent-discovery', version },
    setup(_, nuxt) {
      if (mcpServerCard) nuxt.options.runtimeConfig.agentDiscoveryMcp = { name: 'site' }
    },
  })
}

describe('module options', () => {
  it.each([
    ['default', { oauth: { issuer: 'https://auth.example.com' } }],
    ['admin', { servers: { admin: { oauth: { issuer: 'https://auth.example.com' } } } }],
  ])('refuses oauth in nuxt.config for the %s server', async (key, options) => {
    await expect(load({ modules: [[Mcp, options]] }))
      .rejects.toThrow(`\`oauth\` is no longer a module option (server \`${key}\`)`)
  })
})

describe('nuxt-agent-discovery', () => {
  it.each(['0.8.3', '0.9.0'])('refuses %s with mcpServerCard, before the bundler fails', async (version) => {
    await expect(load({ modules: [Mcp, agentDiscovery(version, true)] }))
      .rejects.toThrow(`nuxt-agent-discovery ${version} builds its MCP Server Card from \`listMcpDefinitions\`, which @nuxtjs/mcp-toolkit 1.x removed. Set \`agentDiscovery: { discovery: { mcpServerCard: false } }\``)
  })

  it.each([
    ['0.9.0 without mcpServerCard', agentDiscovery('0.9.0', false)],
    ['0.9.1 with mcpServerCard', agentDiscovery('0.9.1', true)],
  ])('accepts %s', async (_, module) => {
    await expect(load({ modules: [Mcp, module] })).resolves.toBeUndefined()
  })
})
