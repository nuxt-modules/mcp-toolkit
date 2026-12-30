<script setup lang="ts">
import { ref } from 'vue'

interface Step {
  at: string
  label: string
  detail: string
  tone: 'muted' | 'success' | 'error' | 'dimmed'
}

interface Scenario {
  id: string
  label: string
  steps: Step[]
}

const rows = (count: number): Step[] => Array.from({ length: count }, (_, index) => ({
  at: `row ${index + 1}`,
  label: 'notifications/progress',
  detail: `{ progress: ${index + 1}, total: 4, message: 'Imported ${index + 1} of 4' }`,
  tone: 'muted' as const,
}))

const scenarios: Scenario[] = [
  {
    id: 'complete',
    label: 'completes',
    steps: [
      ...rows(4),
      { at: 'end', label: 'result', detail: '{ imported: 4 }', tone: 'success' },
    ],
  },
  {
    id: 'cancel',
    label: 'client cancels',
    steps: [
      ...rows(2),
      { at: 'row 3', label: 'stream closed', detail: 'the user stopped the call; signal.aborted is now true', tone: 'error' },
      { at: 'row 3', label: 'importRow(row, { signal })', detail: 'rejects with an AbortError', tone: 'error' },
      { at: 'end', label: 'no result', detail: 'the error propagates; nobody is listening for a result', tone: 'dimmed' },
    ],
  },
  {
    id: 'token',
    label: 'no progress token',
    steps: [
      { at: 'row 1', label: 'progress(1, 4, …)', detail: 'no-op: the request carried no progressToken', tone: 'dimmed' },
      { at: 'row 2', label: 'progress(2, 4, …)', detail: 'no-op', tone: 'dimmed' },
      { at: 'row 3', label: 'progress(3, 4, …)', detail: 'no-op', tone: 'dimmed' },
      { at: 'row 4', label: 'progress(4, 4, …)', detail: 'no-op', tone: 'dimmed' },
      { at: 'end', label: 'result', detail: '{ imported: 4 }', tone: 'success' },
    ],
  },
]

const toneClass: Record<Step['tone'], string> = {
  muted: 'text-highlighted',
  success: 'text-success',
  error: 'text-error',
  dimmed: 'text-dimmed',
}

const selectedId = ref('complete')
</script>

<template>
  <figure
    class="my-6 border border-default bg-default not-prose"
    aria-label="What the client receives while a tool imports four rows: progress, cancellation, or no progress token"
  >
    <div class="flex items-center justify-between gap-2 border-b border-default bg-muted/40 px-4 py-2">
      <span class="font-mono text-xs font-medium text-highlighted">tools/call import-rows, 4 rows</span>
      <span class="font-mono text-[11px] text-dimmed">Select what happens</span>
    </div>

    <div class="p-4">
      <div
        class="flex flex-wrap gap-1.5"
        role="tablist"
        aria-label="Scenarios"
      >
        <button
          v-for="scenario in scenarios"
          :key="scenario.id"
          type="button"
          role="tab"
          :aria-selected="selectedId === scenario.id"
          class="border px-2.5 py-1 font-mono text-[11px] transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          :class="selectedId === scenario.id
            ? 'border-primary bg-primary/10 text-highlighted'
            : 'border-default bg-elevated/40 text-muted hover:border-accented'"
          @click="selectedId = scenario.id"
        >
          {{ scenario.label }}
        </button>
      </div>

      <div
        class="mt-3 grid"
        role="tabpanel"
      >
        <ol
          v-for="scenario in scenarios"
          :key="scenario.id"
          class="col-start-1 row-start-1 min-w-0 border border-default"
          :class="{ invisible: scenario.id !== selectedId }"
          :aria-hidden="scenario.id !== selectedId"
        >
          <li
            v-for="(step, index) in scenario.steps"
            :key="index"
            class="grid gap-x-3 border-b border-default px-3 py-1.5 font-mono text-[11px] last:border-b-0 sm:grid-cols-[3.5rem_minmax(0,14rem)_minmax(0,1fr)]"
          >
            <span class="text-dimmed">{{ step.at }}</span>
            <span :class="toneClass[step.tone]">{{ step.label }}</span>
            <span class="break-words text-muted">{{ step.detail }}</span>
          </li>
        </ol>
      </div>
    </div>
  </figure>
</template>
