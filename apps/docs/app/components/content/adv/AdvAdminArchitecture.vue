<script setup lang="ts">
import { ref } from 'vue'

type Lane = 'both' | 'public' | 'admin'

const activeLane = ref<Lane>('both')
</script>

<template>
  <figure
    class="my-6 border border-default bg-default not-prose"
    aria-label="Isolated public and admin MCP server architecture"
  >
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-muted/40 px-4 py-2.5">
      <span class="font-mono text-xs font-medium text-highlighted">One Nuxt app · Two isolated MCP servers</span>
      <div
        class="flex items-center gap-1"
        role="tablist"
        aria-label="Highlight server lane"
      >
        <button
          v-for="option in ([
            { id: 'both', label: 'Both' },
            { id: 'public', label: '/mcp' },
            { id: 'admin', label: '/mcp/admin' },
          ] as const)"
          :key="option.id"
          type="button"
          role="tab"
          :aria-selected="activeLane === option.id"
          class="border px-2 py-0.5 font-mono text-[11px] transition-colors focus-visible:outline-2 focus-visible:outline-primary"
          :class="activeLane === option.id
            ? 'border-primary bg-primary/10 text-highlighted'
            : 'border-transparent text-muted hover:border-default hover:text-default'"
          @click="activeLane = option.id"
        >
          {{ option.label }}
        </button>
      </div>
    </div>

    <div class="grid gap-3 p-4 md:grid-cols-2">
      <div
        class="flex flex-col gap-3 border p-3.5 transition-opacity"
        :class="[
          activeLane === 'admin' ? 'opacity-40 border-default' : 'border-default bg-elevated/30',
          activeLane === 'public' ? 'border-primary bg-primary/5' : '',
        ]"
      >
        <div class="flex items-center justify-between gap-2 border-b border-default pb-2">
          <span class="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-highlighted">
            <UIcon
              name="i-lucide-globe"
              class="size-3.5 text-primary"
            />
            /mcp
          </span>
          <span class="border border-default bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted">
            Public catalog
          </span>
        </div>

        <div class="space-y-2 text-xs">
          <div class="flex items-center justify-between border border-default bg-default px-2.5 py-1.5 font-mono text-[11px]">
            <span class="text-muted">Directory</span>
            <span class="text-highlighted">server/mcp/</span>
          </div>
          <div class="flex items-center justify-between border border-default bg-default px-2.5 py-1.5 font-mono text-[11px]">
            <span class="text-muted">Auth</span>
            <span class="text-default">Open (read-only docs)</span>
          </div>
          <div class="border border-default bg-default px-2.5 py-2 font-mono text-[11px] text-default">
            <span class="text-dimmed">tools/</span> search-documentation.ts
          </div>
        </div>
      </div>

      <div
        class="flex flex-col gap-3 border p-3.5 transition-opacity"
        :class="[
          activeLane === 'public' ? 'opacity-40 border-default' : 'border-primary/60 bg-primary/5',
        ]"
      >
        <div class="flex items-center justify-between gap-2 border-b border-default pb-2">
          <span class="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-highlighted">
            <UIcon
              name="i-lucide-shield-user"
              class="size-3.5 text-primary"
            />
            /mcp/admin
          </span>
          <span class="border border-primary/40 bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] text-primary">
            Team only
          </span>
        </div>

        <div class="space-y-2 text-xs">
          <div class="flex items-center justify-between border border-default bg-default px-2.5 py-1.5 font-mono text-[11px]">
            <span class="text-muted">Directory</span>
            <span class="text-highlighted">server/mcp-admin/</span>
          </div>
          <div class="flex flex-wrap items-center gap-1.5 border border-default bg-default px-2.5 py-1.5 font-mono text-[11px]">
            <span class="text-primary">Better Auth JWT</span>
            <span class="text-dimmed">→</span>
            <span class="text-highlighted">authorize(sub)</span>
            <span class="text-dimmed">→</span>
            <span class="text-default">scopes</span>
          </div>
          <div class="border border-default bg-default px-2.5 py-2 font-mono text-[11px] leading-relaxed text-default">
            <div><span class="text-dimmed">tools/</span> feedback-stats, list-feedback, search-console-analytics</div>
            <div><span class="text-dimmed">prompts/</span> summarize-feedback, weekly-digest</div>
          </div>
        </div>
      </div>
    </div>

    <figcaption class="border-t border-default bg-muted/30 px-4 py-2.5 text-xs text-muted">
      Each server scans its own directory. Public clients connecting to <code class="font-mono text-default">/mcp</code> never receive admin tool names, descriptions, or prompts in <code class="font-mono text-default">tools/list</code>.
    </figcaption>
  </figure>
</template>
