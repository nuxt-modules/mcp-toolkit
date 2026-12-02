<script setup lang="ts">
interface ResolvedEntry {
  file: string
  winnerLayer: string
  shadowedLayer?: string
  note: string
}

const entries: ResolvedEntry[] = [
  {
    file: 'tools/search.ts',
    winnerLayer: 'app-overrides',
    shadowedLayer: 'base-mcp',
    note: 'Matched by relative path: app/server/mcp-overrides wins over layers/base/server/mcp.',
  },
  {
    file: 'index.ts',
    winnerLayer: 'app-mcp',
    shadowedLayer: 'base-mcp',
    note: 'First root with an index.ts wins: app/server/mcp overrides the layer config.',
  },
  {
    file: 'tools/orders.ts',
    winnerLayer: 'app-mcp',
    note: 'Exists only in app/server/mcp and is added to the merged registry.',
  },
  {
    file: 'tools/get-page.ts',
    winnerLayer: 'base-mcp',
    note: 'Not overridden above, so it is inherited from layers/base/server/mcp.',
  },
]

const roots = [
  {
    id: 'app-overrides',
    priority: 1,
    path: 'app/server/mcp-overrides/',
    files: ['tools/search.ts'],
  },
  {
    id: 'base-overrides',
    priority: 2,
    path: 'layers/base/server/mcp-overrides/',
    files: [],
  },
  {
    id: 'app-mcp',
    priority: 3,
    path: 'app/server/mcp/',
    files: ['index.ts', 'tools/orders.ts'],
  },
  {
    id: 'base-mcp',
    priority: 4,
    path: 'layers/base/server/mcp/',
    files: ['index.ts', 'tools/search.ts', 'tools/get-page.ts'],
  },
]

const selectedFile = ref<string>('tools/search.ts')

const activeEntry = computed(() =>
  entries.find(entry => entry.file === selectedFile.value) ?? entries[0]!,
)

function fileStatus(rootId: string, file: string): 'winner' | 'shadowed' | 'idle' {
  if (file !== activeEntry.value.file) return 'idle'
  if (rootId === activeEntry.value.winnerLayer) return 'winner'
  if (rootId === activeEntry.value.shadowedLayer) return 'shadowed'
  return 'idle'
}
</script>

<template>
  <figure
    role="figure"
    aria-label="Directory and Nuxt layer resolution order for dir: ['mcp-overrides', 'mcp'] showing how earlier roots override later roots by relative path"
    class="not-prose my-6 border border-default bg-default"
  >
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-elevated/60 px-4 py-2.5">
      <div class="flex items-center gap-2 font-mono text-xs text-muted">
        <UIcon
          name="i-lucide-folders"
          class="size-3.5 text-primary"
        />
        <span>dir: ['mcp-overrides', 'mcp']</span>
      </div>
      <span class="text-xs text-muted">Select a merged file to trace its source</span>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-default">
      <!-- Scan order (left) -->
      <div class="md:col-span-7 p-4 space-y-2">
        <div class="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-muted mb-2">
          <span>Scan order (highest priority first)</span>
        </div>

        <div
          v-for="root in roots"
          :key="root.id"
          class="border p-2.5 transition-colors duration-200 motion-reduce:transition-none"
          :class="root.id === activeEntry.winnerLayer
            ? 'border-emerald-500/50 bg-emerald-500/5'
            : root.id === activeEntry.shadowedLayer
              ? 'border-amber-500/40 bg-amber-500/5'
              : 'border-default bg-muted/30'"
        >
          <div class="flex items-center gap-2 font-mono text-xs">
            <span
              class="inline-flex size-4.5 items-center justify-center text-[10px] font-semibold shrink-0"
              :class="root.id === activeEntry.winnerLayer
                ? 'bg-emerald-500 text-white dark:text-zinc-950'
                : 'bg-elevated text-muted border border-default'"
            >
              {{ root.priority }}
            </span>
            <span class="text-highlighted truncate">{{ root.path }}</span>
          </div>

          <div
            v-if="root.files.length > 0"
            class="mt-2 flex flex-wrap gap-1.5 pl-6.5"
          >
            <button
              v-for="file in root.files"
              :key="file"
              type="button"
              class="px-1.5 py-0.5 font-mono text-[11px] border transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
              :class="fileStatus(root.id, file) === 'winner'
                ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-medium'
                : fileStatus(root.id, file) === 'shadowed'
                  ? 'border-amber-500/40 bg-amber-500/10 text-muted line-through'
                  : 'border-default bg-default text-muted hover:text-highlighted'"
              @click="selectedFile = file"
            >
              {{ file }}
            </button>
          </div>
          <p
            v-else
            class="mt-1.5 pl-6.5 font-mono text-[11px] text-muted italic"
          >
            no files
          </p>
        </div>
      </div>

      <!-- Merged registry (right) -->
      <div class="md:col-span-5 p-4 flex flex-col justify-between gap-4 bg-muted/20">
        <div>
          <div class="text-[11px] font-mono uppercase tracking-wider text-muted mb-2">
            Merged server registry
          </div>

          <div
            class="space-y-1.5"
            role="listbox"
            aria-label="Merged registry files"
          >
            <button
              v-for="entry in entries"
              :key="entry.file"
              type="button"
              role="option"
              :aria-selected="selectedFile === entry.file"
              class="w-full text-left border px-3 py-2 font-mono text-xs transition-colors motion-reduce:transition-none cursor-pointer flex items-center justify-between gap-2 focus-visible:outline-2 focus-visible:outline-primary"
              :class="selectedFile === entry.file
                ? 'border-primary bg-primary/10 text-highlighted'
                : 'border-default bg-default text-default hover:border-accented'"
              @click="selectedFile = entry.file"
            >
              <span>{{ entry.file }}</span>
              <span
                class="text-[10px] px-1.5 py-0.5 shrink-0"
                :class="entry.shadowedLayer
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-elevated text-muted'"
              >
                {{ entry.shadowedLayer ? 'overridden' : entry.winnerLayer === 'base-mcp' ? 'inherited' : 'app only' }}
              </span>
            </button>
          </div>
        </div>

        <div class="grid border-t border-default pt-3 text-xs text-muted">
          <span
            v-for="entry in entries"
            :key="entry.file"
            class="col-start-1 row-start-1"
            :class="{ invisible: entry.file !== selectedFile }"
            :aria-hidden="entry.file !== selectedFile"
          ><span class="font-mono text-highlighted">{{ entry.file }}:</span> {{ entry.note }}</span>
        </div>
      </div>
    </div>
  </figure>
</template>
