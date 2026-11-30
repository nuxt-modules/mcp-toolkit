<script setup lang="ts">
interface LifecycleCase {
  id: 'plain' | 'schema' | 'thrown' | 'protocol'
  label: string
  handlerCode: string
  stageLabel: string
  wireBadge: string
  wireTone: 'primary' | 'amber' | 'red'
  wirePayload: string
  note: string
}

const cases: LifecycleCase[] = [
  {
    id: 'plain',
    label: 'Plain value',
    handlerCode: 'return "pong"',
    stageLabel: 'Wrap text block',
    wireBadge: 'CallToolResult',
    wireTone: 'primary',
    wirePayload: '{\n  "content": [\n    { "type": "text", "text": "pong" }\n  ]\n}',
    note: 'Without outputSchema, strings, numbers, booleans, arrays, and plain objects become a text block.',
  },
  {
    id: 'schema',
    label: 'outputSchema',
    handlerCode: 'return { quotient: 5 }',
    stageLabel: 'Validate outputSchema',
    wireBadge: 'structuredContent',
    wireTone: 'primary',
    wirePayload: '{\n  "structuredContent": {\n    "quotient": 5\n  },\n  "content": [{\n    "type": "text",\n    "text": "{\\"quotient\\": 5}"\n  }]\n}',
    note: 'With outputSchema, returned objects are validated, placed in structuredContent, and mirrored as JSON text.',
  },
  {
    id: 'thrown',
    label: 'Thrown error',
    handlerCode: 'throw createError({\n  status: 404,\n  message: "Order not found"\n})',
    stageLabel: 'Catch into isError',
    wireBadge: 'isError: true',
    wireTone: 'amber',
    wirePayload: '{\n  "isError": true,\n  "content": [{\n    "type": "text",\n    "text": "[404] Order not found"\n  }]\n}',
    note: 'Thrown Errors and H3 errors become in-band isError results so the model can read the message and recover.',
  },
  {
    id: 'protocol',
    label: 'Protocol error',
    handlerCode: 'throw new McpJsonRpcError(\n  -32003,\n  "Missing scope"\n)',
    stageLabel: 'Pass through JSON-RPC',
    wireBadge: 'JSON-RPC error',
    wireTone: 'red',
    wirePayload: '{\n  "error": {\n    "code": -32003,\n    "message": "Missing scope"\n  }\n}',
    note: 'McpJsonRpcError, missing scopes, unknown tools, and invalid outputSchema results surface as JSON-RPC errors.',
  },
]

const activeIndex = ref(0)
const current = computed(() => cases[activeIndex.value]!)

const badgeClass = computed(() => {
  if (current.value.wireTone === 'amber') {
    return 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
  }
  if (current.value.wireTone === 'red') {
    return 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400'
  }
  return 'border-primary/40 bg-primary/10 text-primary'
})

const strokeColor = computed(() => {
  if (current.value.wireTone === 'amber') {
    return '#f59e0b'
  }
  if (current.value.wireTone === 'red') {
    return '#ef4444'
  }
  return 'var(--ui-primary)'
})
</script>

<template>
  <figure
    class="not-prose my-6 border border-default bg-default"
    aria-label="Tool return value and error normalization pipeline"
  >
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-elevated/40 px-4 py-2.5">
      <span class="font-mono text-[11px] uppercase tracking-wider text-muted">
        How tool outcomes map to the wire
      </span>
      <div
        class="flex flex-wrap items-center gap-1"
        role="tablist"
        aria-label="Tool outcome scenarios"
      >
        <button
          v-for="(item, index) in cases"
          :key="item.id"
          type="button"
          role="tab"
          :aria-selected="activeIndex === index"
          class="cursor-pointer border px-2.5 py-1 font-mono text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          :class="activeIndex === index
            ? 'border-primary bg-primary/10 text-primary'
            : 'border-transparent text-muted hover:text-highlighted'"
          @click="activeIndex = index"
        >
          {{ item.label }}
        </button>
      </div>
    </div>

    <div class="grid grid-cols-1 items-stretch gap-3 p-5 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1.25fr)] md:items-center">
      <div class="flex flex-col border border-default bg-elevated/30">
        <div class="border-b border-default px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider text-muted">
          Your handler
        </div>
        <pre class="overflow-x-auto p-3 font-mono text-xs leading-relaxed text-highlighted"><code>{{ current.handlerCode }}</code></pre>
      </div>

      <div class="flex flex-col items-center justify-center gap-1.5 py-1 md:px-1">
        <span class="border border-default bg-elevated px-2 py-0.5 font-mono text-[10px] text-default whitespace-nowrap">
          {{ current.stageLabel }}
        </span>
        <svg
          width="44"
          height="16"
          viewBox="0 0 44 16"
          fill="none"
          class="hidden md:block"
          aria-hidden="true"
        >
          <line
            x1="0"
            y1="8"
            x2="36"
            y2="8"
            stroke="currentColor"
            stroke-opacity="0.25"
            stroke-width="1"
          />
          <line
            x1="0"
            y1="8"
            x2="36"
            y2="8"
            :stroke="strokeColor"
            stroke-width="1.5"
            stroke-dasharray="7 28"
            class="core-flow-line"
          />
          <path
            d="M33 4.5L38.5 8L33 11.5"
            :stroke="strokeColor"
            stroke-width="1.25"
            stroke-linecap="square"
          />
        </svg>
      </div>

      <div class="flex flex-col border border-default bg-elevated/30">
        <div class="flex items-center justify-between gap-2 border-b border-default px-3 py-1.5">
          <span class="font-mono text-[11px] uppercase tracking-wider text-muted">
            Client receives
          </span>
          <span
            class="border px-1.5 py-0.5 font-mono text-[10px]"
            :class="badgeClass"
          >
            {{ current.wireBadge }}
          </span>
        </div>
        <pre class="whitespace-pre-wrap break-words p-3 font-mono text-xs leading-relaxed text-highlighted"><code>{{ current.wirePayload }}</code></pre>
      </div>
    </div>

    <figcaption class="border-t border-default bg-elevated/20 px-4 py-2.5 text-xs text-muted">
      {{ current.note }}
    </figcaption>
  </figure>
</template>

<style scoped>
.core-flow-line {
  animation: core-dash 1.8s linear infinite;
}

@keyframes core-dash {
  from {
    stroke-dashoffset: 35;
  }
  to {
    stroke-dashoffset: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .core-flow-line {
    animation: none;
  }
}
</style>
