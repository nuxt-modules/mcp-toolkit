<script setup lang="ts">
import { useClipboard } from '@vueuse/core'

const MCP_ENDPOINT = 'https://mcp-toolkit.nuxt.dev/mcp'
const { copy, copied } = useClipboard()

const columns = [
  {
    title: 'Documentation',
    links: [
      { label: 'Getting Started', to: '/1.x/getting-started/installation' },
      { label: 'Define Tools', to: '/1.x/core/tools/define-tools' },
      { label: 'Servers & Composition', to: '/1.x/servers/overview' },
      { label: 'OAuth 2.1 & Scopes', to: '/1.x/authentication/overview' },
      { label: 'Migrate from 0.x', to: '/1.x/getting-started/migration' },
    ],
  },
  {
    title: 'Ecosystem',
    links: [
      { label: '@nuxtjs/mcp-toolkit', to: 'https://www.npmjs.com/package/@nuxtjs/mcp-toolkit', external: true },
      { label: 'nitro-mcp-toolkit', to: 'https://www.npmjs.com/package/nitro-mcp-toolkit', external: true },
      { label: 'Agent Skills', to: '/1.x/getting-started/agent-skills' },
      { label: 'DevTools Inspector', to: '/1.x/getting-started/inspector' },
      { label: 'llms-full.txt', to: '/llms-full.txt', external: true },
    ],
  },
  {
    title: 'Community',
    links: [
      { label: 'GitHub', to: 'https://github.com/nuxt-modules/mcp-toolkit', external: true },
      { label: 'Releases', to: 'https://github.com/nuxt-modules/mcp-toolkit/releases', external: true },
      { label: 'Nuxt Discord', to: 'https://discord.com/invite/ps2h6QT', external: true },
      { label: 'MCP Specification', to: 'https://modelcontextprotocol.io', external: true },
    ],
  },
] as const

const socials = [
  { label: 'GitHub', icon: 'i-simple-icons-github', to: 'https://github.com/nuxt-modules/mcp-toolkit' },
  { label: 'Discord', icon: 'i-simple-icons-discord', to: 'https://discord.com/invite/ps2h6QT' },
  { label: 'X', icon: 'i-simple-icons-x', to: 'https://x.com/nuxt_js' },
] as const
</script>

<template>
  <footer class="border-t border-default bg-default">
    <UContainer class="py-12 sm:py-16">
      <div class="grid grid-cols-1 gap-10 lg:grid-cols-12">
        <div class="lg:col-span-5 space-y-4">
          <NuxtLink
            to="/"
            class="inline-flex items-center gap-2 text-base font-medium text-highlighted"
          >
            <UIcon
              name="custom:mcp"
              class="size-5 text-primary"
            />
            <span>Nuxt MCP Toolkit</span>
          </NuxtLink>

          <p class="text-sm text-muted max-w-sm leading-relaxed">
            Typed Model Context Protocol servers for Nuxt &amp; Nitro. Auto-discovered tools, OAuth 2.1, and built-in DevTools.
          </p>

          <div class="pt-1">
            <button
              type="button"
              class="group inline-flex items-center gap-2.5 border border-default bg-muted/25 px-3 py-1.5 font-mono text-xs text-muted hover:border-primary/50 hover:text-highlighted transition-colors motion-reduce:transition-none cursor-copy focus-visible:outline-2 focus-visible:outline-primary"
              :aria-label="copied ? 'Copied live MCP endpoint' : `Copy live MCP endpoint: ${MCP_ENDPOINT}`"
              @click="copy(MCP_ENDPOINT)"
            >
              <span class="size-1.5 bg-primary lp-beacon" />
              <span>{{ copied ? 'Copied mcp-toolkit.nuxt.dev/mcp' : 'mcp-toolkit.nuxt.dev/mcp' }}</span>
              <UIcon
                :name="copied ? 'i-lucide-check' : 'i-lucide-copy'"
                class="size-3.5 opacity-60 group-hover:opacity-100"
                :class="copied ? 'text-primary opacity-100' : ''"
              />
            </button>
          </div>
        </div>

        <div class="lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-8">
          <div
            v-for="col in columns"
            :key="col.title"
            class="space-y-3"
          >
            <div class="font-mono text-[11px] uppercase tracking-[0.08em] text-dimmed">
              {{ col.title }}
            </div>
            <ul class="space-y-2.5">
              <li
                v-for="link in col.links"
                :key="link.label"
              >
                <NuxtLink
                  :to="link.to"
                  :target="'external' in link && link.external ? '_blank' : undefined"
                  :rel="'external' in link && link.external ? 'noopener noreferrer' : undefined"
                  class="inline-flex items-center gap-1 text-sm text-muted hover:text-highlighted transition-colors motion-reduce:transition-none"
                >
                  <span>{{ link.label }}</span>
                  <UIcon
                    v-if="'external' in link && link.external"
                    name="i-lucide-arrow-up-right"
                    class="size-3 opacity-50"
                  />
                </NuxtLink>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </UContainer>

    <div class="border-t border-default">
      <UContainer class="py-5 flex flex-wrap items-center justify-between gap-4">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
          <span>MIT License · © {{ new Date().getFullYear() }} Nuxt MCP Toolkit</span>
          <span class="hidden sm:inline text-default">·</span>
          <div class="flex items-center gap-3 font-mono text-[11px]">
            <NuxtLink
              to="/0.x/getting-started/introduction"
              class="hover:text-highlighted transition-colors"
            >
              0.x docs
            </NuxtLink>
            <NuxtLink
              to="/1.x/getting-started/introduction"
              class="hover:text-highlighted transition-colors"
            >
              1.x beta
            </NuxtLink>
          </div>
        </div>

        <div class="flex items-center gap-1">
          <UButton
            v-for="social in socials"
            :key="social.label"
            :to="social.to"
            :icon="social.icon"
            :aria-label="social.label"
            target="_blank"
            rel="noopener noreferrer"
            size="sm"
            color="neutral"
            variant="ghost"
          />
          <UColorModeButton />
        </div>
      </UContainer>
    </div>
  </footer>
</template>
