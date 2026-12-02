<script setup lang="ts">
import { ref } from 'vue'

type Source = 'evlog' | 'toolkit' | 'tool'

interface Line {
  text: string
  source?: Source
  depth: number
}

const sources: { id: Source, label: string, summary: string }[] = [
  { id: 'toolkit', label: 'Toolkit', summary: 'MCP fields the toolkit adds to every MCP request, named after the OpenTelemetry MCP semantic conventions.' },
  { id: 'tool', label: 'Your tool', summary: 'Fields the tool set with useLogger(event), and the why it passed to createError. They land on the same event.' },
  { id: 'evlog', label: 'evlog', summary: 'What evlog records for any HTTP request. A thrown error raises the level to error.' },
]

const lines: Line[] = [
  { text: '{', depth: 0 },
  { text: '"level": "error",', source: 'evlog', depth: 1 },
  { text: '"path": "/mcp",', source: 'evlog', depth: 1 },
  { text: '"order": { "id": "o_42" },', source: 'tool', depth: 1 },
  { text: '"mcp": {', source: 'toolkit', depth: 1 },
  { text: '"method": { "name": "tools/call" },', source: 'toolkit', depth: 2 },
  { text: '"protocol": { "version": "2026-07-28" },', source: 'toolkit', depth: 2 },
  { text: '"client": { "name": "claude-code", "version": "2.1.0" },', source: 'toolkit', depth: 2 },
  { text: '"operation": { "kind": "tool", "outcome": "error", "duration_ms": 37 }', source: 'toolkit', depth: 2 },
  { text: '},', source: 'toolkit', depth: 1 },
  { text: '"gen_ai": { "operation": { "name": "execute_tool" }, "tool": { "name": "refund" } },', source: 'toolkit', depth: 1 },
  { text: '"jsonrpc": { "request": { "id": "7" } },', source: 'toolkit', depth: 1 },
  { text: '"error": { "message": "Refund window closed", "why": "Order older than 30 days", "type": "EvlogError" }', source: 'tool', depth: 1 },
  { text: '}', depth: 0 },
]

const selectedId = ref<Source>('toolkit')
</script>

<template>
  <figure
    class="my-6 border border-default bg-default not-prose"
    aria-label="Where each field of an evlog wide event for an MCP call comes from"
  >
    <div class="flex items-center justify-between gap-2 border-b border-default bg-muted/40 px-4 py-2">
      <span class="font-mono text-xs font-medium text-highlighted">Wide event for tools/call refund</span>
      <span class="font-mono text-[11px] text-dimmed">Select a source</span>
    </div>

    <div class="p-4">
      <div
        class="flex flex-wrap gap-1.5"
        role="tablist"
        aria-label="Field sources"
      >
        <button
          v-for="source in sources"
          :key="source.id"
          type="button"
          role="tab"
          :aria-selected="selectedId === source.id"
          class="border px-2.5 py-1 font-mono text-[11px] transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          :class="selectedId === source.id
            ? 'border-primary bg-primary/10 text-highlighted'
            : 'border-default bg-elevated/40 text-muted hover:border-accented'"
          @click="selectedId = source.id"
        >
          {{ source.label }}
        </button>
      </div>

      <div
        class="grid mt-3"
        role="tabpanel"
      >
        <div
          v-for="source in sources"
          :key="source.id"
          class="col-start-1 row-start-1"
          :class="{ invisible: source.id !== selectedId }"
          :aria-hidden="source.id !== selectedId"
        >
          <pre class="overflow-x-auto border border-default bg-muted/30 py-2 font-mono text-[11px] leading-relaxed"><div
          v-for="(line, index) in lines"
          :key="index"
          class="border-l-2 px-3 transition-colors motion-reduce:transition-none"
          :class="line.source === selectedId
            ? 'border-primary bg-primary/10 text-highlighted'
            : 'border-transparent text-dimmed'"
          :style="{ paddingLeft: `${0.75 + line.depth}rem` }"
        >{{ line.text }}</div></pre>
          <p class="mt-3 text-xs leading-relaxed text-default">
            {{ source.summary }}
          </p>
        </div>
      </div>
    </div>
  </figure>
</template>
