<script setup lang="ts">
import { computed, ref } from 'vue'

type CacheMode = 'miss' | 'nitro-hit' | 'client-hit'

interface ModeConfig {
  id: CacheMode
  label: string
  unit: string
  caption: string
  clientHit: boolean
  reachesServer: boolean
  hitsNitroCache: boolean
  callsUpstream: boolean
}

const modes: ModeConfig[] = [
  {
    id: 'miss',
    label: 'Cache miss',
    unit: 'Full path',
    caption: 'The request passes auth, runs the handler, misses Nitro cache, fetches upstream data, validates it, and stores it for maxAge seconds.',
    clientHit: false,
    reachesServer: true,
    hitsNitroCache: false,
    callsUpstream: true,
  },
  {
    id: 'nitro-hit',
    label: 'Nitro cache hit',
    unit: 'maxAge (s)',
    caption: 'Auth, scopes, and outputSchema validation still run on every call. Only the cached work inside defineCachedFunction is reused.',
    clientHit: false,
    reachesServer: true,
    hitsNitroCache: true,
    callsUpstream: false,
  },
  {
    id: 'client-hit',
    label: 'Client hint hit',
    unit: 'ttlMs (ms)',
    caption: 'For resources advertising cache: { ttlMs, cacheScope }, supporting modern clients reuse the previous read locally without calling your server.',
    clientHit: true,
    reachesServer: false,
    hitsNitroCache: false,
    callsUpstream: false,
  },
]

const activeMode = ref<CacheMode>('nitro-hit')
const current = computed(() => modes.find(m => m.id === activeMode.value) ?? modes[1]!)
</script>

<template>
  <figure
    class="my-6 border border-default bg-default not-prose"
    aria-label="Comparison of client-side MCP cache hints and server-side Nitro cached functions"
  >
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-muted/40 px-4 py-2.5">
      <div
        class="flex flex-wrap items-center gap-1"
        role="tablist"
        aria-label="Caching scenario"
      >
        <button
          v-for="mode in modes"
          :key="mode.id"
          type="button"
          role="tab"
          :aria-selected="activeMode === mode.id"
          class="inline-flex items-center gap-1.5 border px-2.5 py-1 font-mono text-xs transition-colors focus-visible:outline-2 focus-visible:outline-primary"
          :class="activeMode === mode.id
            ? 'border-primary bg-primary/10 text-highlighted'
            : 'border-transparent text-muted hover:border-default hover:text-default'"
          @click="activeMode = mode.id"
        >
          <span>{{ mode.label }}</span>
        </button>
      </div>
      <span class="grid font-mono text-[11px] text-dimmed">
        <span
          v-for="mode in modes"
          :key="mode.id"
          class="col-start-1 row-start-1"
          :class="{ invisible: mode.id !== activeMode }"
          :aria-hidden="mode.id !== activeMode"
        >{{ mode.unit }}</span>
      </span>
    </div>

    <div class="grid grid-cols-2 gap-2.5 p-4 sm:grid-cols-4">
      <div
        class="flex flex-col justify-between gap-2 border p-3 transition-colors"
        :class="current.clientHit ? 'border-primary bg-primary/8' : 'border-default bg-elevated/40'"
      >
        <div class="flex items-center justify-between gap-1">
          <UIcon
            name="i-lucide-laptop"
            class="size-3.5 shrink-0"
            :class="current.clientHit ? 'text-primary' : 'text-muted'"
          />
          <span
            class="whitespace-nowrap font-mono text-[10px] uppercase"
            :class="current.clientHit ? 'text-primary' : 'text-dimmed'"
          >
            {{ current.clientHit ? 'Reused' : 'Calls' }}
          </span>
        </div>
        <div>
          <div class="font-mono text-xs font-medium text-highlighted">
            MCP Client
          </div>
          <p class="mt-1 font-mono text-[11px] text-muted">
            cache.ttlMs (ms)
          </p>
        </div>
      </div>

      <div
        class="flex flex-col justify-between gap-2 border p-3 transition-colors"
        :class="current.reachesServer
          ? 'border-primary/60 bg-primary/5'
          : 'border-dashed border-default bg-muted/20 opacity-50'"
      >
        <div class="flex items-center justify-between gap-1">
          <UIcon
            :name="current.reachesServer ? 'i-lucide-shield-check' : 'i-lucide-minus'"
            class="size-3.5 shrink-0"
            :class="current.reachesServer ? 'text-primary' : 'text-dimmed'"
          />
          <span
            class="whitespace-nowrap font-mono text-[10px] uppercase"
            :class="current.reachesServer ? 'text-primary' : 'text-dimmed'"
          >
            {{ current.reachesServer ? 'Verified' : 'Skipped' }}
          </span>
        </div>
        <div>
          <div class="font-mono text-xs font-medium text-highlighted">
            Auth &amp; schema
          </div>
          <p class="mt-1 text-[11px] text-muted">
            {{ current.reachesServer ? 'Every request' : 'Not reached' }}
          </p>
        </div>
      </div>

      <div
        class="flex flex-col justify-between gap-2 border p-3 transition-colors"
        :class="current.hitsNitroCache
          ? 'border-primary bg-primary/10'
          : current.reachesServer
            ? 'border-default bg-elevated/40'
            : 'border-dashed border-default bg-muted/20 opacity-50'"
      >
        <div class="flex items-center justify-between gap-1">
          <UIcon
            name="i-lucide-zap"
            class="size-3.5 shrink-0"
            :class="current.hitsNitroCache ? 'text-primary' : 'text-dimmed'"
          />
          <span
            class="whitespace-nowrap font-mono text-[10px] uppercase"
            :class="current.hitsNitroCache ? 'text-primary' : 'text-dimmed'"
          >
            {{ current.hitsNitroCache ? 'Hit' : current.reachesServer ? 'Miss' : 'Skipped' }}
          </span>
        </div>
        <div>
          <div class="font-mono text-xs font-medium text-highlighted">
            Nitro cache
          </div>
          <p class="mt-1 font-mono text-[11px] text-muted">
            maxAge (s)
          </p>
        </div>
      </div>

      <div
        class="flex flex-col justify-between gap-2 border p-3 transition-colors"
        :class="current.callsUpstream
          ? 'border-primary/60 bg-primary/5'
          : 'border-dashed border-default bg-muted/20 opacity-50'"
      >
        <div class="flex items-center justify-between gap-1">
          <UIcon
            name="i-lucide-database"
            class="size-3.5 shrink-0"
            :class="current.callsUpstream ? 'text-primary' : 'text-dimmed'"
          />
          <span
            class="whitespace-nowrap font-mono text-[10px] uppercase"
            :class="current.callsUpstream ? 'text-primary' : 'text-dimmed'"
          >
            {{ current.callsUpstream ? 'Fetched' : 'Skipped' }}
          </span>
        </div>
        <div>
          <div class="font-mono text-xs font-medium text-highlighted">
            Upstream / DB
          </div>
          <p class="mt-1 text-[11px] text-muted">
            {{ current.callsUpstream ? 'Parsed first' : 'Protected' }}
          </p>
        </div>
      </div>
    </div>

    <figcaption class="grid border-t border-default bg-muted/30 px-4 py-2.5 text-xs text-muted">
      <span
        v-for="mode in modes"
        :key="mode.id"
        class="col-start-1 row-start-1"
        :class="{ invisible: mode.id !== activeMode }"
        :aria-hidden="mode.id !== activeMode"
      >{{ mode.caption }}</span>
    </figcaption>
  </figure>
</template>
