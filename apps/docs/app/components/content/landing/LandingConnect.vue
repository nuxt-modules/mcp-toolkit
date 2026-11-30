<script setup lang="ts">
import { useClipboard } from '@vueuse/core'

const DOCS_MCP_URL = 'https://mcp-toolkit.nuxt.dev/mcp'

const clients = [
  {
    id: 'cursor',
    label: 'Cursor',
    icon: 'custom:cursor',
    actionLabel: 'Install MCP in Cursor',
    actionHref: `${DOCS_MCP_URL}/deeplink?ide=cursor`,
    actionHint: 'Opens Cursor directly via /mcp/deeplink?ide=cursor with zero JSON edits.',
    usageLabel: 'Drop into any Vue page',
    usageCode: `<InstallButton\n  url="https://your-app.com/mcp"\n  ide="cursor"\n/>`,
    outputLabel: 'Auto-generated deeplink route',
    outputCode: `GET /mcp/deeplink?ide=cursor\n→ cursor://anysphere.cursor-deeplink/mcp/install`,
  },
  {
    id: 'vscode',
    label: 'VS Code',
    icon: 'custom:vscode',
    actionLabel: 'Install MCP in VS Code',
    actionHref: `${DOCS_MCP_URL}/deeplink?ide=vscode`,
    actionHint: 'Triggers VS Code’s native MCP installer via /mcp/deeplink?ide=vscode.',
    usageLabel: 'Drop into any Vue page',
    usageCode: `<InstallButton\n  url="https://your-app.com/mcp"\n  ide="vscode"\n/>`,
    outputLabel: 'Workspace config written for user',
    outputCode: `// .vscode/mcp.json\n{\n  "servers": {\n    "your-app": { "type": "http", "url": "https://your-app.com/mcp" }\n  }\n}`,
  },
  {
    id: 'claude',
    label: 'Claude Code',
    icon: 'i-simple-icons-claude',
    actionLabel: 'Copy Claude CLI command',
    copyValue: `claude mcp add --transport http nuxt-mcp-toolkit ${DOCS_MCP_URL}`,
    actionHint: 'Connects Claude Code over Streamable HTTP in a single terminal command.',
    usageLabel: 'Share this command with users',
    usageCode: `claude mcp add --transport http \\\n  nuxt-mcp-toolkit \\\n  ${DOCS_MCP_URL}`,
    outputLabel: 'Live tools discovered on this site',
    outputCode: `tools:   list-pages, get-page\nprompts: setup-mcp-server, create-tool, create-resource,\n         create-prompt, create-eval, troubleshoot`,
  },
  {
    id: 'url',
    label: 'Any MCP Client',
    icon: 'custom:mcp',
    actionLabel: 'Copy MCP endpoint URL',
    copyValue: DOCS_MCP_URL,
    actionHint: 'Works with Windsurf, ChatGPT, Amp, and any Streamable HTTP client.',
    usageLabel: 'Expose one URL per server',
    usageCode: DOCS_MCP_URL,
    outputLabel: 'Protocol handshake',
    outputCode: `POST ${DOCS_MCP_URL}\nAccept: application/json, text/event-stream\n// Dual-era Streamable HTTP (2025-03-26 & 2026-07-28)`,
  },
] as const

const activeId = ref<(typeof clients)[number]['id']>('cursor')
const active = computed(() => clients.find(c => c.id === activeId.value) ?? clients[0]!)

const { copy: copyAction, copied: copiedAction } = useClipboard()
const { copy: copyUsage, copied: copiedUsage } = useClipboard()

function handlePrimaryAction() {
  if ('copyValue' in active.value && active.value.copyValue) {
    copyAction(active.value.copyValue)
  }
}
</script>

<template>
  <UPageSection
    :ui="{
      root: 'border-t border-default bg-default',
      container: 'py-16 sm:py-22 lg:py-26',
      title: 'text-left',
      description: 'text-left',
    }"
  >
    <template #headline>
      <span class="font-mono text-xs uppercase tracking-[0.1em] text-primary">
        02 / One-click distribution
      </span>
    </template>

    <template #title>
      <ChromaText>
        <slot
          name="title"
          mdc-unwrap="p"
        />
      </ChromaText>
    </template>

    <template #description>
      <slot
        name="description"
        mdc-unwrap="p"
      />
    </template>

    <div class="grid grid-cols-1 lg:grid-cols-12 border border-default bg-default">
      <div class="lg:col-span-6 p-6 sm:p-8 flex flex-col justify-between gap-6 border-b lg:border-b-0 lg:border-r border-default">
        <div class="space-y-6">
          <div
            class="flex flex-wrap gap-1.5"
            role="tablist"
            aria-label="MCP client connection options"
          >
            <button
              v-for="client in clients"
              :key="client.id"
              type="button"
              role="tab"
              :aria-selected="activeId === client.id"
              class="inline-flex items-center gap-2 border px-3 py-1.5 font-mono text-xs transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
              :class="activeId === client.id
                ? 'border-primary/60 bg-primary/10 text-highlighted'
                : 'border-default bg-muted/20 text-muted hover:text-highlighted hover:border-accented'"
              @click="activeId = client.id"
            >
              <UIcon
                :name="client.icon"
                class="size-3.5 shrink-0"
              />
              <span>{{ client.label }}</span>
            </button>
          </div>

          <div class="border border-default bg-muted/20 p-5 sm:p-6 space-y-4">
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono text-[11px] uppercase tracking-[0.08em] text-dimmed">
                Try it live · This docs site
              </span>
              <span class="inline-flex items-center gap-1.5 font-mono text-[11px] text-primary">
                <span class="size-1.5 bg-primary lp-beacon" />
                Live MCP
              </span>
            </div>

            <div>
              <UButton
                v-if="'actionHref' in active && active.actionHref"
                :to="active.actionHref"
                target="_blank"
                rel="noopener noreferrer"
                size="lg"
                color="neutral"
                variant="solid"
                :leading-icon="active.icon"
                trailing-icon="i-lucide-arrow-up-right"
                :label="active.actionLabel"
              />
              <UButton
                v-else
                size="lg"
                color="neutral"
                variant="solid"
                :leading-icon="copiedAction ? 'i-lucide-check' : active.icon"
                :trailing-icon="copiedAction ? undefined : 'i-lucide-copy'"
                :label="copiedAction ? 'Copied to clipboard' : active.actionLabel"
                @click="handlePrimaryAction"
              />
            </div>

            <p class="text-sm text-muted leading-relaxed">
              {{ active.actionHint }}
            </p>
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-3 border-t border-default pt-4">
          <div class="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted">
            <span class="text-dimmed">Exposed right now:</span>
            <span class="border border-default bg-muted/30 px-2 py-0.5 text-highlighted">list-pages</span>
            <span class="border border-default bg-muted/30 px-2 py-0.5 text-highlighted">get-page</span>
            <span class="border border-default bg-muted/30 px-2 py-0.5">6 prompts</span>
          </div>
          <NuxtLink
            to="/1.x/getting-started/connection"
            class="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-primary transition-colors motion-reduce:transition-none"
          >
            <span>Connection docs</span>
            <UIcon
              name="i-lucide-arrow-right"
              class="size-3.5 text-primary"
            />
          </NuxtLink>
        </div>
      </div>

      <div class="lg:col-span-6 p-6 sm:p-8 bg-muted/15 flex flex-col justify-between gap-5">
        <div class="space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <span class="font-mono text-[11px] uppercase tracking-[0.08em] text-dimmed">
              {{ active.usageLabel }}
            </span>
            <button
              type="button"
              class="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted hover:text-highlighted transition-colors motion-reduce:transition-none cursor-pointer"
              @click="copyUsage(active.usageCode)"
            >
              <UIcon
                :name="copiedUsage ? 'i-lucide-check' : 'i-lucide-copy'"
                class="size-3.5"
                :class="copiedUsage ? 'text-primary' : ''"
              />
              <span>{{ copiedUsage ? 'Copied' : 'Copy' }}</span>
            </button>
          </div>
          <pre class="border border-default bg-default p-4 font-mono text-xs leading-relaxed text-highlighted overflow-x-auto"><code>{{ active.usageCode }}</code></pre>
        </div>

        <div class="space-y-2.5">
          <span class="font-mono text-[11px] uppercase tracking-[0.08em] text-dimmed block">
            {{ active.outputLabel }}
          </span>
          <pre class="border border-default bg-default p-4 font-mono text-xs leading-relaxed text-muted overflow-x-auto"><code>{{ active.outputCode }}</code></pre>
        </div>
      </div>
    </div>
  </UPageSection>
</template>
