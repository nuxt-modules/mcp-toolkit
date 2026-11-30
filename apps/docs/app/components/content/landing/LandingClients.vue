<script setup lang="ts">
import { useClipboard } from '@vueuse/core'

const clients = [
  {
    id: 'claude',
    name: 'Claude',
    icon: 'i-simple-icons-claude',
    command: 'claude mcp add --transport http my-app https://your-app.com/mcp',
  },
  {
    id: 'cursor',
    name: 'Cursor',
    icon: 'i-simple-icons-cursor',
    command: 'cursor://anysphere.cursor-deeplink/mcp/install?name=my-app&config=…',
  },
  {
    id: 'vscode',
    name: 'VS Code',
    icon: 'i-simple-icons-visualstudiocode',
    command: 'vscode:mcp/install?{"name":"my-app","url":"https://your-app.com/mcp"}',
  },
  {
    id: 'windsurf',
    name: 'Windsurf',
    icon: 'i-simple-icons-windsurf',
    command: '{ "mcpServers": { "my-app": { "serverUrl": "https://your-app.com/mcp" } } }',
  },
  {
    id: 'openai',
    name: 'ChatGPT & Codex',
    icon: 'i-simple-icons-openai',
    command: 'codex mcp add my-app --url https://your-app.com/mcp',
  },
  {
    id: 'zed',
    name: 'Zed',
    icon: 'i-simple-icons-zedindustries',
    command: '{ "context_servers": { "my-app": { "url": "https://your-app.com/mcp" } } }',
  },
] as const

const activeIndex = ref(0)
const activeClient = computed(() => clients[activeIndex.value] ?? clients[0]!)
const { copy, copied } = useClipboard()

function copyActive() {
  copy(activeClient.value.command)
}
</script>

<template>
  <section class="border-t border-default bg-default">
    <UContainer class="py-6 sm:py-7">
      <div class="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div class="flex flex-wrap lg:flex-nowrap items-center gap-1.5 shrink-0">
          <span class="mr-2 font-mono text-[11px] uppercase tracking-wider text-dimmed whitespace-nowrap">
            Works with
          </span>
          <button
            v-for="(client, index) in clients"
            :key="client.id"
            type="button"
            class="group inline-flex items-center gap-2 border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-all duration-200 motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
            :class="activeIndex === index
              ? 'border-primary/50 bg-primary/10 text-highlighted'
              : 'border-default bg-default text-muted hover:border-accented hover:text-highlighted hover:-translate-y-0.5 motion-reduce:hover:translate-y-0'"
            @click="activeIndex = index"
          >
            <UIcon
              :name="client.icon"
              class="size-3.5 transition-colors motion-reduce:transition-none"
              :class="activeIndex === index ? 'text-primary' : 'text-dimmed group-hover:text-highlighted'"
            />
            <span>{{ client.name }}</span>
          </button>
        </div>

        <button
          type="button"
          class="group flex min-w-0 lg:w-[430px] items-center justify-between gap-2.5 border border-default bg-muted/30 px-3 py-1.5 font-mono text-xs text-muted hover:border-primary/50 hover:text-highlighted transition-colors motion-reduce:transition-none cursor-copy focus-visible:outline-2 focus-visible:outline-primary"
          :aria-label="copied ? `Copied ${activeClient.name} snippet` : `Copy ${activeClient.name} connect command`"
          @click="copyActive"
        >
          <span class="flex min-w-0 items-center gap-2">
            <span class="size-1.5 shrink-0 bg-primary lp-beacon" />
            <span class="truncate">{{ copied ? `Copied for ${activeClient.name}` : activeClient.command }}</span>
          </span>
          <UIcon
            :name="copied ? 'i-lucide-check' : 'i-lucide-copy'"
            class="size-3.5 shrink-0 transition-colors motion-reduce:transition-none"
            :class="copied ? 'text-primary' : 'opacity-60 group-hover:opacity-100'"
          />
        </button>
      </div>
    </UContainer>
  </section>
</template>
