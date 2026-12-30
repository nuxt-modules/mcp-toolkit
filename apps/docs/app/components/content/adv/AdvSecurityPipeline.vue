<script setup lang="ts">
import { ref } from 'vue'

interface SecurityGate {
  id: string
  order: string
  name: string
  rejectCode: string
  defaultBehavior: string
  detail: string
}

const gates: SecurityGate[] = [
  {
    id: 'origin',
    order: '01',
    name: 'Origin',
    rejectCode: '403',
    defaultBehavior: 'Loopback only; no-Origin allowed',
    detail: 'Checks browser Origin headers before auth. Accepts requests without Origin (standard MCP clients) and same-origin loopback pages (localhost, 127.0.0.1, [::1]) to block DNS rebinding.',
  },
  {
    id: 'auth',
    order: '02',
    name: 'Auth & authorize',
    rejectCode: '401 / 403',
    defaultBehavior: 'Bearer / OAuth JWT + authorize()',
    detail: 'Verifies tokens and populates event.context.oauth, then runs authorize(identity, event). Missing or invalid tokens return 401 with RFC 9728 metadata; denied users receive 403.',
  },
  {
    id: 'tools-header',
    order: '03',
    name: 'X-MCP-Tools',
    rejectCode: '400',
    defaultBehavior: 'Optional tool allowlist',
    detail: 'Runs only after Origin and Auth succeed, so unauthenticated callers cannot probe tool names. Unknown tool names return HTTP 400.',
  },
  {
    id: 'limits',
    order: '04',
    name: 'Limits',
    rejectCode: '413 / 415',
    defaultBehavior: '4 MiB · JSON · 50 batch',
    detail: 'Enforces POST Content-Type (400/415/422), maxBodySize (4 MiB, returning 413 without reading the full body), and legacy JSON-RPC maxBatchSize (50).',
  },
  {
    id: 'scopes',
    order: '05',
    name: 'Scopes',
    rejectCode: '-32003',
    defaultBehavior: 'Fail-closed per definition (HTTP 403 / -32003)',
    detail: 'Checks scopes declared on the tool, resource, or prompt against event.context.oauth. Returns HTTP 403 insufficient_scope with JSON-RPC -32003 on modern requests.',
  },
  {
    id: 'handler',
    order: '06',
    name: 'Handler',
    rejectCode: 'isError',
    defaultBehavior: 'Validated input & output',
    detail: 'Validates inputSchema, runs your handler with verified event.context.oauth, catches thrown errors as isError results, and validates outputSchema.',
  },
]

const selectedId = ref<string>('origin')
</script>

<template>
  <figure
    class="my-6 border border-default bg-default not-prose"
    aria-label="MCP server request security pipeline"
  >
    <div class="flex items-center justify-between gap-2 border-b border-default bg-muted/40 px-4 py-2">
      <span class="font-mono text-xs font-medium text-highlighted">Request security pipeline</span>
      <span class="font-mono text-[11px] text-dimmed">Select a gate to inspect</span>
    </div>

    <div class="p-4">
      <div
        class="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6"
        role="tablist"
        aria-label="Security pipeline stages"
      >
        <button
          v-for="gate in gates"
          :key="gate.id"
          type="button"
          role="tab"
          :aria-selected="selectedId === gate.id"
          class="group relative flex flex-col items-start justify-between border p-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary"
          :class="selectedId === gate.id
            ? 'border-primary bg-primary/10'
            : 'border-default bg-elevated/40 hover:border-accented'"
          @click="selectedId = gate.id"
        >
          <div class="flex w-full items-center justify-between gap-1">
            <span
              class="font-mono text-[10px]"
              :class="selectedId === gate.id ? 'text-primary' : 'text-dimmed'"
            >
              {{ gate.order }}
            </span>
            <span
              class="whitespace-nowrap border px-1 py-0.5 font-mono text-[10px] leading-none"
              :class="gate.id === 'handler'
                ? 'border-primary/40 bg-primary/10 text-primary'
                : 'border-default bg-muted/60 text-muted'"
            >
              {{ gate.rejectCode }}
            </span>
          </div>
          <span class="mt-2 font-mono text-[11px] font-medium leading-tight text-highlighted">
            {{ gate.name }}
          </span>
        </button>
      </div>

      <div class="mt-3 border border-default bg-muted/30 p-3.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <span class="grid font-mono text-xs font-medium text-primary">
              <span
                v-for="gate in gates"
                :key="gate.id"
                class="col-start-1 row-start-1"
                :class="{ invisible: gate.id !== selectedId }"
                :aria-hidden="gate.id !== selectedId"
              >{{ gate.order }}</span>
            </span>
            <span class="grid font-mono text-xs font-semibold text-highlighted">
              <span
                v-for="gate in gates"
                :key="gate.id"
                class="col-start-1 row-start-1"
                :class="{ invisible: gate.id !== selectedId }"
                :aria-hidden="gate.id !== selectedId"
              >{{ gate.name }}</span>
            </span>
          </div>
          <span class="grid font-mono text-[11px] text-dimmed">
            <span
              v-for="gate in gates"
              :key="gate.id"
              class="col-start-1 row-start-1"
              :class="{ invisible: gate.id !== selectedId }"
              :aria-hidden="gate.id !== selectedId"
            >Default: {{ gate.defaultBehavior }}</span>
          </span>
        </div>
        <p class="grid mt-2 text-xs leading-relaxed text-default">
          <span
            v-for="gate in gates"
            :key="gate.id"
            class="col-start-1 row-start-1"
            :class="{ invisible: gate.id !== selectedId }"
            :aria-hidden="gate.id !== selectedId"
          >{{ gate.detail }}</span>
        </p>
      </div>
    </div>
  </figure>
</template>
