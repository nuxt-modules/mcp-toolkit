<script setup lang="ts">
import { ref } from 'vue'

interface TraceSpan {
  name: string
  source: string
  start: number
  duration: number
  depth: number
  failed?: boolean
  mcp?: boolean
}

interface Scenario {
  id: string
  label: string
  summary: string
  failed: boolean
  clientError?: boolean
  spans: TraceSpan[]
  attributes: [string, string][]
}

const request: TraceSpan = { name: 'POST /mcp', source: 'Vercel', start: 0, duration: 100, depth: 0 }

const scenarios: Scenario[] = [
  {
    id: 'success',
    label: 'Success',
    summary: 'The tool returned a result. Spans that the handler creates, such as a database query, nest under the MCP span.',
    failed: false,
    spans: [
      request,
      { name: 'tools/call search-orders', source: 'toolkit', start: 8, duration: 84, depth: 1, mcp: true },
      { name: 'SELECT orders', source: 'your handler', start: 22, duration: 46, depth: 2 },
    ],
    attributes: [
      ['vercel.rpc.outcome', 'success'],
      ['gen_ai.tool.name', 'search-orders'],
      ['vercel.rpc.client.name', 'claude-code'],
      ['vercel.rpc.auth.outcome', 'authorized'],
    ],
  },
  {
    id: 'tool-error',
    label: 'Tool error',
    summary: 'The tool returned an isError result. It handled the failure, but the span is still marked failed so you can alert on it.',
    failed: true,
    spans: [
      request,
      { name: 'tools/call refund', source: 'toolkit', start: 8, duration: 60, depth: 1, mcp: true, failed: true },
    ],
    attributes: [
      ['vercel.rpc.outcome', 'tool_error'],
      ['error.type', 'tool_error'],
      ['gen_ai.tool.name', 'refund'],
      ['vercel.rpc.client.name', 'cursor'],
    ],
  },
  {
    id: 'thrown',
    label: 'Thrown error',
    summary: 'The handler threw. The client receives an isError result, and the span records the original exception with its stack.',
    failed: true,
    spans: [
      request,
      { name: 'tools/call refund', source: 'toolkit', start: 8, duration: 38, depth: 1, mcp: true, failed: true },
      { name: 'POST payments API', source: 'your handler', start: 14, duration: 26, depth: 2 },
    ],
    attributes: [
      ['vercel.rpc.outcome', 'execution_failure'],
      ['error.type', 'internal_error'],
      ['exception event', 'Payment provider timed out'],
      ['vercel.rpc.client.name', 'chatgpt'],
    ],
  },
  {
    id: 'unknown',
    label: 'Unknown tool',
    summary: 'The client asked for a tool that doesn\'t exist. That\'s the client\'s mistake, so the span isn\'t failed and never names the tool.',
    failed: false,
    clientError: true,
    spans: [
      request,
      { name: 'tools/call', source: 'toolkit', start: 8, duration: 10, depth: 1, mcp: true },
    ],
    attributes: [
      ['vercel.rpc.outcome', 'request_error'],
      ['error.type', 'not_found'],
      ['rpc.response.status_code', '-32004'],
      ['vercel.rpc.client.name', 'node'],
    ],
  },
  {
    id: 'refused',
    label: 'Refused',
    summary: 'Authentication refused the request with 401 before any MCP message ran. The HTTP request span remains, but no MCP span is written.',
    failed: false,
    spans: [
      { ...request, duration: 18 },
    ],
    attributes: [],
  },
]

const selectedId = ref('success')
</script>

<template>
  <figure
    class="my-6 border border-default bg-default not-prose"
    aria-label="Example traces for MCP calls with different outcomes"
  >
    <div class="flex items-center justify-between gap-2 border-b border-default bg-muted/40 px-4 py-2">
      <span class="font-mono text-xs font-medium text-highlighted">Example trace</span>
      <span class="font-mono text-[11px] text-dimmed">Select an outcome</span>
    </div>

    <div class="p-4">
      <div
        class="flex flex-wrap gap-1.5"
        role="tablist"
        aria-label="Call outcomes"
      >
        <button
          v-for="scenario in scenarios"
          :key="scenario.id"
          type="button"
          role="tab"
          :aria-selected="selectedId === scenario.id"
          class="flex items-center gap-1.5 border px-2.5 py-1 font-mono text-[11px] transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          :class="selectedId === scenario.id
            ? 'border-primary bg-primary/10 text-highlighted'
            : 'border-default bg-elevated/40 text-muted hover:border-accented'"
          @click="selectedId = scenario.id"
        >
          <span
            class="size-1.5 rounded-full"
            :class="scenario.failed ? 'bg-error' : scenario.clientError ? 'bg-warning' : scenario.id === 'refused' ? 'bg-accented' : 'bg-success'"
          />
          {{ scenario.label }}
        </button>
      </div>

      <div
        class="grid mt-3"
        role="tabpanel"
      >
        <div
          v-for="scenario in scenarios"
          :key="scenario.id"
          class="col-start-1 row-start-1"
          :class="{ invisible: scenario.id !== selectedId }"
          :aria-hidden="scenario.id !== selectedId"
        >
          <div class="border border-default">
            <div
              v-for="(span, index) in scenario.spans"
              :key="`${scenario.id}-${index}`"
              class="grid grid-cols-[minmax(0,13rem)_1fr] items-center gap-3 border-b border-default px-3 py-2 last:border-b-0 max-sm:grid-cols-1 max-sm:gap-1.5"
            >
              <div
                class="flex min-w-0 items-center gap-1.5"
                :style="{ paddingLeft: `${span.depth * 12}px` }"
              >
                <span
                  v-if="span.depth"
                  class="font-mono text-[11px] text-dimmed"
                >└</span>
                <span
                  class="truncate font-mono text-[11px]"
                  :class="span.mcp ? 'font-medium text-highlighted' : 'text-default'"
                >{{ span.name }}</span>
                <span class="shrink-0 font-mono text-[10px] text-dimmed">{{ span.source }}</span>
              </div>
              <div class="relative h-4 bg-muted/40">
                <div
                  class="absolute inset-y-0.5"
                  :class="[
                    span.failed ? 'bg-error/70' : span.mcp && scenario.clientError ? 'bg-warning/70' : span.mcp ? 'bg-primary/70' : 'bg-accented',
                    { 'trace-bar': scenario.id === selectedId },
                  ]"
                  :style="{ left: `${span.start}%`, width: `${span.duration}%`, animationDelay: `${index * 90}ms` }"
                />
              </div>
            </div>
            <div
              v-if="scenario.id === 'refused'"
              class="flex items-center gap-1.5 px-3 py-2 font-mono text-[11px] text-dimmed"
            >
              <UIcon
                name="i-lucide-shield-x"
                class="size-3.5"
              />
              401 Unauthorized · no MCP span
            </div>
          </div>
          <div class="mt-3 grid gap-3 md:grid-cols-[1fr_minmax(0,22rem)]">
            <p class="text-xs leading-relaxed text-default">
              {{ scenario.summary }}
            </p>
            <dl
              v-if="scenario.attributes.length"
              class="border border-default bg-muted/30 p-2.5 font-mono text-[11px]"
            >
              <div
                v-for="[key, value] in scenario.attributes"
                :key="key"
                class="flex justify-between gap-3 py-0.5"
              >
                <dt class="text-dimmed">
                  {{ key }}
                </dt>
                <dd
                  class="shrink-0"
                  :class="key === 'vercel.rpc.outcome' && scenario.failed ? 'text-error' : 'text-highlighted'"
                >
                  {{ value }}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </div>
    </div>
  </figure>
</template>

<style scoped>
@media (prefers-reduced-motion: no-preference) {
  .trace-bar {
    transform-origin: left;
    animation: trace-grow 450ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
  }
}

@keyframes trace-grow {
  from {
    transform: scaleX(0);
  }
  to {
    transform: scaleX(1);
  }
}
</style>
