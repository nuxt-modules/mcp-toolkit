<script setup lang="ts">
import { ref } from 'vue'

type Outcome = 'success' | 'tool_error' | 'execution_failure' | 'request_error' | 'input_required'

interface Call {
  tool: string
  client: string
  route: string
  auth: 'authorized' | 'anonymous'
  outcome: Outcome
}

const calls: Call[] = [
  { tool: 'search-orders', client: 'claude-code', route: 'mcp', auth: 'authorized', outcome: 'success' },
  { tool: 'search-orders', client: 'cursor', route: 'mcp', auth: 'authorized', outcome: 'success' },
  { tool: 'search-orders', client: 'chatgpt', route: 'mcp', auth: 'authorized', outcome: 'success' },
  { tool: 'search-orders', client: 'claude-code', route: 'mcp', auth: 'authorized', outcome: 'success' },
  { tool: 'refund', client: 'claude-code', route: 'mcp', auth: 'authorized', outcome: 'execution_failure' },
  { tool: 'refund', client: 'cursor', route: 'mcp', auth: 'authorized', outcome: 'tool_error' },
  { tool: 'refund', client: 'chatgpt', route: 'mcp', auth: 'authorized', outcome: 'input_required' },
  { tool: 'list-docs', client: 'node', route: 'docs/mcp', auth: 'anonymous', outcome: 'success' },
  { tool: 'list-docs', client: 'opencode', route: 'docs/mcp', auth: 'anonymous', outcome: 'success' },
  { tool: 'ban-user', client: 'claude-code', route: 'admin/mcp', auth: 'authorized', outcome: 'request_error' },
]

const dimensions = [
  { id: 'tool', label: 'gen_ai.tool.name', key: (call: Call) => call.tool },
  { id: 'client', label: 'vercel.rpc.client.name', key: (call: Call) => call.client },
  { id: 'outcome', label: 'vercel.rpc.outcome', key: (call: Call) => call.outcome },
  { id: 'route', label: 'vercel.rpc.route', key: (call: Call) => call.route },
  { id: 'auth', label: 'vercel.rpc.auth.outcome', key: (call: Call) => call.auth },
] as const

const failed = (call: Call) => call.outcome === 'execution_failure' || call.outcome === 'tool_error'
const clientError = (call: Call) => call.outcome === 'request_error'

const selectedId = ref<typeof dimensions[number]['id']>('tool')

function groupsBy(key: (call: Call) => string) {
  const byKey = new Map<string, Call[]>()
  for (const call of calls) byKey.set(key(call), [...(byKey.get(key(call)) ?? []), call])
  return [...byKey.entries()]
    .map(([name, members]) => ({
      key: name,
      total: members.length,
      ok: members.filter(call => !failed(call) && !clientError(call)).length,
      clientErrors: members.filter(clientError).length,
      failures: members.filter(failed).length,
    }))
    .sort((a, b) => b.total - a.total)
}

// Every grouping is rendered, stacked in one grid cell, so the figure keeps the height of the tallest one.
const groupings = dimensions.map(dimension => ({ id: dimension.id, groups: groupsBy(dimension.key) }))
const max = Math.max(...groupings.flatMap(grouping => grouping.groups.map(group => group.total)))
</script>

<template>
  <figure
    class="my-6 border border-default bg-default not-prose"
    aria-label="Sample MCP calls grouped by the attributes Vercel MCP observability reads"
  >
    <div class="flex items-center justify-between gap-2 border-b border-default bg-muted/40 px-4 py-2">
      <span class="font-mono text-xs font-medium text-highlighted">{{ calls.length }} sample calls</span>
      <span class="font-mono text-[11px] text-dimmed">Group by</span>
    </div>

    <div class="p-4">
      <div
        class="flex flex-wrap gap-1.5"
        role="tablist"
        aria-label="Attributes"
      >
        <button
          v-for="dimension in dimensions"
          :key="dimension.id"
          type="button"
          role="tab"
          :aria-selected="selectedId === dimension.id"
          class="border px-2.5 py-1 font-mono text-[11px] transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          :class="selectedId === dimension.id
            ? 'border-primary bg-primary/10 text-highlighted'
            : 'border-default bg-elevated/40 text-muted hover:border-accented'"
          @click="selectedId = dimension.id"
        >
          {{ dimension.label }}
        </button>
      </div>

      <div
        class="mt-3 grid"
        role="tabpanel"
      >
        <div
          v-for="grouping in groupings"
          :key="grouping.id"
          class="col-start-1 row-start-1 self-start border border-default"
          :class="{ invisible: grouping.id !== selectedId }"
          :aria-hidden="grouping.id !== selectedId"
        >
          <div
            v-for="group in grouping.groups"
            :key="group.key"
            class="grid grid-cols-[minmax(0,10rem)_1fr_2rem] items-center gap-3 border-b border-default px-3 py-2 last:border-b-0"
          >
            <span class="truncate font-mono text-[11px] text-highlighted">{{ group.key }}</span>
            <div class="flex h-3">
              <div
                class="flex h-full"
                :class="{ 'group-bar': grouping.id === selectedId }"
                :style="{ width: `${group.total / max * 100}%` }"
              >
                <div
                  class="h-full bg-primary/70"
                  :style="{ flexGrow: group.ok }"
                />
                <div
                  class="h-full bg-warning/70"
                  :style="{ flexGrow: group.clientErrors }"
                />
                <div
                  class="h-full bg-error/70"
                  :style="{ flexGrow: group.failures }"
                />
              </div>
            </div>
            <span class="text-right font-mono text-[11px] text-muted">{{ group.total }}</span>
          </div>
        </div>
      </div>

      <div class="mt-3 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-dimmed">
        <span class="flex items-center gap-1.5"><span class="size-1.5 rounded-full bg-primary" />success, input_required</span>
        <span class="flex items-center gap-1.5"><span class="size-1.5 rounded-full bg-warning" />request_error (the client's mistake)</span>
        <span class="flex items-center gap-1.5"><span class="size-1.5 rounded-full bg-error" />tool_error, execution_failure</span>
      </div>
    </div>
  </figure>
</template>

<style scoped>
@media (prefers-reduced-motion: no-preference) {
  .group-bar {
    transform-origin: left;
    animation: group-grow 450ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
  }
}

@keyframes group-grow {
  from {
    transform: scaleX(0);
  }
  to {
    transform: scaleX(1);
  }
}
</style>
