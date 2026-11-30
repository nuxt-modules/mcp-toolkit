<script setup lang="ts">
type TargetRoute = 'both' | 'discovered' | 'composed'

const selected = ref<TargetRoute>('both')

const routes: { id: TargetRoute, label: string }[] = [
  { id: 'both', label: 'All routes' },
  { id: 'discovered', label: '/mcp (discovered)' },
  { id: 'composed', label: '/partner-mcp (composed)' },
]

const showDiscovered = computed(() => selected.value === 'both' || selected.value === 'discovered')
const showComposed = computed(() => selected.value === 'both' || selected.value === 'composed')
</script>

<template>
  <figure
    role="figure"
    aria-label="Composing shared MCP definitions and services across a discovered server at /mcp and a manually composed route at /partner-mcp"
    class="not-prose my-6 border border-default bg-default"
  >
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-elevated/60 px-4 py-2.5">
      <div class="flex items-center gap-2 font-mono text-xs text-muted">
        <UIcon
          name="i-lucide-blocks"
          class="size-3.5 text-primary"
        />
        <span>Shared definitions, separate endpoints</span>
      </div>

      <div
        class="flex items-center gap-1"
        role="group"
        aria-label="Filter route view"
      >
        <button
          v-for="route in routes"
          :key="route.id"
          type="button"
          :aria-pressed="selected === route.id"
          class="px-2 py-1 text-xs font-mono transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          :class="selected === route.id
            ? 'bg-primary/15 text-primary font-medium'
            : 'text-muted hover:text-highlighted'"
          @click="selected = route.id"
        >
          {{ route.label }}
        </button>
      </div>
    </div>

    <div class="p-4">
      <div class="grid grid-cols-1 md:grid-cols-11 gap-3 items-center">
        <!-- Left: Shared services and definitions -->
        <div class="md:col-span-5 space-y-2.5">
          <div class="border border-default bg-muted/40 p-3">
            <div class="text-[11px] font-mono uppercase tracking-wider text-muted mb-1.5">
              Application service
            </div>
            <div class="font-mono text-xs text-highlighted">
              server/services/docs.ts
            </div>
            <p class="mt-1 text-xs text-muted">
              Business logic receives caller identity and abort signal per call.
            </p>
          </div>

          <div class="border border-default bg-default p-3">
            <div class="text-[11px] font-mono uppercase tracking-wider text-muted mb-2">
              Unscanned shared definitions
            </div>
            <div class="space-y-1.5 font-mono text-xs">
              <div
                class="flex items-center justify-between border px-2.5 py-1.5 transition-colors motion-reduce:transition-none"
                :class="showDiscovered || showComposed ? 'border-emerald-500/40 bg-emerald-500/5 text-highlighted' : 'border-default text-muted'"
              >
                <span>shared-mcp/search.ts</span>
                <span class="text-[10px] text-muted">name: 'search'</span>
              </div>
              <div
                class="flex items-center justify-between border px-2.5 py-1.5 transition-colors motion-reduce:transition-none"
                :class="showComposed ? 'border-emerald-500/40 bg-emerald-500/5 text-highlighted' : 'border-default opacity-45 text-muted'"
              >
                <span>shared-mcp/get-page.ts</span>
                <span class="text-[10px] text-muted">name: 'get-page'</span>
              </div>
            </div>
          </div>
        </div>

        <!-- Middle: Connector SVG (desktop) -->
        <div
          class="hidden md:flex md:col-span-1 items-center justify-center -mx-3"
          aria-hidden="true"
        >
          <svg
            class="w-full h-36 overflow-visible"
            viewBox="0 0 60 144"
            preserveAspectRatio="none"
            fill="none"
          >
            <!-- Top branch from shared search to /mcp -->
            <path
              d="M0 98 H28 V34 H58"
              class="stroke-zinc-300 dark:stroke-zinc-700"
              stroke-width="1.5"
              vector-effect="non-scaling-stroke"
            />
            <path
              d="M0 98 H28 V34 H58"
              class="stroke-emerald-500 compose-pulse transition-opacity duration-200 motion-reduce:transition-none"
              :class="showDiscovered ? 'opacity-100' : 'opacity-15'"
              stroke-width="1.5"
              stroke-dasharray="4 10"
              vector-effect="non-scaling-stroke"
            />
            <!-- Bottom branch from shared definitions to /partner-mcp -->
            <path
              d="M0 112 H28 V112 H58"
              class="stroke-zinc-300 dark:stroke-zinc-700"
              stroke-width="1.5"
              vector-effect="non-scaling-stroke"
            />
            <path
              d="M0 112 H28 V112 H58"
              class="stroke-emerald-500 compose-pulse transition-opacity duration-200 motion-reduce:transition-none"
              :class="showComposed ? 'opacity-100' : 'opacity-15'"
              stroke-width="1.5"
              stroke-dasharray="4 10"
              vector-effect="non-scaling-stroke"
            />
          </svg>
        </div>

        <!-- Right: Endpoints -->
        <div class="md:col-span-5 space-y-2.5">
          <div
            class="border p-3 transition-opacity duration-200 motion-reduce:transition-none cursor-pointer"
            :class="showDiscovered
              ? 'border-emerald-500/40 bg-emerald-500/5 opacity-100'
              : 'border-default bg-muted/20 opacity-35 hover:opacity-70'"
            @click="selected = selected === 'discovered' ? 'both' : 'discovered'"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono text-xs font-semibold text-highlighted">/mcp</span>
              <span class="font-mono text-[10px] px-1.5 py-0.5 bg-elevated text-muted">discovered</span>
            </div>
            <div class="mt-1.5 font-mono text-[11px] text-default">
              server/mcp/tools/search.ts
            </div>
            <p class="mt-1 text-xs text-muted">
              Re-exports <code class="font-mono text-default">search</code>; gets its own notifier and auto-mounted metadata.
            </p>
          </div>

          <div
            class="border p-3 transition-opacity duration-200 motion-reduce:transition-none cursor-pointer"
            :class="showComposed
              ? 'border-emerald-500/40 bg-emerald-500/5 opacity-100'
              : 'border-default bg-muted/20 opacity-35 hover:opacity-70'"
            @click="selected = selected === 'composed' ? 'both' : 'composed'"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono text-xs font-semibold text-highlighted">/partner-mcp</span>
              <span class="font-mono text-[10px] px-1.5 py-0.5 bg-elevated text-muted">createMcpHandler()</span>
            </div>
            <div class="mt-1.5 font-mono text-[11px] text-default">
              server/routes/partner-mcp.ts
            </div>
            <p class="mt-1 text-xs text-muted">
              Passes <code class="font-mono text-default">[search, getPage]</code> with partner auth, its own catalog, and notifier.
            </p>
          </div>
        </div>
      </div>
    </div>

    <figcaption class="border-t border-default bg-elevated/40 px-4 py-2 text-xs text-muted">
      Per-request context (<code class="font-mono text-default">event.context.oauth</code>, <code class="font-mono text-default">event.context.mcp.signal</code>, <code class="font-mono text-default">notifier</code>) is passed on every call, never captured at module load.
    </figcaption>
  </figure>
</template>

<style scoped>
@media (prefers-reduced-motion: no-preference) {
  .compose-pulse {
    animation: compose-flow 2s linear infinite;
  }
}

@keyframes compose-flow {
  from {
    stroke-dashoffset: 14;
  }
  to {
    stroke-dashoffset: 0;
  }
}
</style>
