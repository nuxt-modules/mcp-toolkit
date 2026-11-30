<script setup lang="ts">
const clients = [
  { label: 'Claude', icon: 'i-simple-icons-claude' },
  { label: 'Cursor', icon: 'custom:cursor' },
  { label: 'VS Code', icon: 'custom:vscode' },
  { label: 'Windsurf', icon: 'i-simple-icons-windsurf' },
  { label: 'ChatGPT', icon: 'i-simple-icons-openai' },
] as const

const runtimes = [
  { label: 'Cloudflare', icon: 'i-simple-icons-cloudflare' },
  { label: 'Vercel', icon: 'i-simple-icons-vercel' },
  { label: 'Netlify', icon: 'i-simple-icons-netlify' },
  { label: 'Node.js', icon: 'i-simple-icons-nodedotjs' },
  { label: 'Deno', icon: 'i-simple-icons-deno' },
  { label: 'Bun', icon: 'i-simple-icons-bun' },
] as const
</script>

<template>
  <section
    aria-label="Supported AI clients and deployment targets"
    class="border-t border-default bg-default"
  >
    <UContainer>
      <div class="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-default">
        <div class="flex flex-wrap items-center gap-x-5 gap-y-2.5 py-5 lg:pr-8">
          <span class="font-mono text-[11px] uppercase tracking-[0.08em] text-dimmed shrink-0">
            Works with
          </span>
          <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span
              v-for="client in clients"
              :key="client.label"
              class="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-highlighted transition-colors duration-150 motion-reduce:transition-none"
            >
              <UIcon
                :name="client.icon"
                class="size-3.5 shrink-0 opacity-80"
              />
              <span>{{ client.label }}</span>
            </span>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-x-5 gap-y-2.5 py-5 lg:pl-8">
          <span class="font-mono text-[11px] uppercase tracking-[0.08em] text-dimmed shrink-0">
            Deploys on
          </span>
          <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span
              v-for="runtime in runtimes"
              :key="runtime.label"
              class="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-highlighted transition-colors duration-150 motion-reduce:transition-none"
            >
              <UIcon
                :name="runtime.icon"
                class="size-3.5 shrink-0 opacity-80"
              />
              <span>{{ runtime.label }}</span>
            </span>
          </div>
        </div>
      </div>
    </UContainer>
  </section>
</template>
