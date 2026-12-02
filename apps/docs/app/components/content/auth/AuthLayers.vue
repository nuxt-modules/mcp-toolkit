<script setup lang="ts">
interface Gate {
  step: number
  title: string
  option: string
  question: string
  where: string
  onRefusal: string
  statusBadge: string
}

const gates: Gate[] = [
  {
    step: 1,
    title: 'Authentication',
    option: 'oauth / auth',
    question: 'Is this a valid caller for this server?',
    where: 'server/mcp/index.ts (or nuxt.config.ts)',
    onRefusal: '401 Unauthorized with WWW-Authenticate challenge',
    statusBadge: '401',
  },
  {
    step: 2,
    title: 'Server policy',
    option: 'authorize',
    question: 'May this verified person use this server at all?',
    where: 'defineMcpServer({ oauth, authorize })',
    onRefusal: '403 Forbidden with no challenge (client stops retrying)',
    statusBadge: '403',
  },
  {
    step: 3,
    title: 'Definition scopes',
    option: 'scopes',
    question: 'Does the token grant access to this tool, resource, or prompt?',
    where: 'defineMcpTool / Resource / Prompt ({ scopes })',
    onRefusal: '403 insufficient_scope + JSON-RPC -32003 (200 stream on 2025 revision)',
    statusBadge: '-32003',
  },
  {
    step: 4,
    title: 'Service ownership',
    option: 'your service',
    question: 'Which records belong to this user or tenant?',
    where: 'server/services/* using event.context.oauth.sub',
    onRefusal: 'Filtered query results or application error',
    statusBadge: 'sub',
  },
]

const activeStep = ref(1)
</script>

<template>
  <figure
    role="figure"
    aria-label="Four sequential access control layers for an MCP request: authentication, server policy, definition scopes, and service ownership checks"
    class="not-prose my-6 border border-default bg-default"
  >
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-elevated/60 px-4 py-2.5">
      <div class="flex items-center gap-2 font-mono text-xs text-muted">
        <UIcon
          name="i-lucide-shield-check"
          class="size-3.5 text-primary"
        />
        <span>Request access pipeline</span>
      </div>
      <span class="text-xs text-muted">Select a layer to inspect its refusal behavior</span>
    </div>

    <!-- 4-gate pipeline -->
    <div class="p-4">
      <div class="grid grid-cols-1 sm:grid-cols-4 gap-2">
        <button
          v-for="gate in gates"
          :key="gate.step"
          type="button"
          :aria-pressed="activeStep === gate.step"
          class="relative text-left border p-3 transition-colors duration-200 motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          :class="activeStep === gate.step
            ? 'border-primary bg-primary/10'
            : gate.step < activeStep
              ? 'border-emerald-500/35 bg-emerald-500/5'
              : 'border-default bg-muted/30 hover:border-accented'"
          @click="activeStep = gate.step"
        >
          <div class="flex items-center justify-between gap-2 mb-1.5">
            <span
              class="inline-flex size-5 items-center justify-center font-mono text-[11px] font-semibold"
              :class="activeStep === gate.step
                ? 'bg-primary text-white dark:text-zinc-950'
                : gate.step < activeStep
                  ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                  : 'bg-elevated text-muted border border-default'"
            >
              {{ gate.step }}
            </span>
            <span class="font-mono text-[10px] px-1.5 py-0.5 border border-default bg-default text-muted">
              {{ gate.statusBadge }}
            </span>
          </div>

          <div class="text-xs font-semibold text-highlighted">
            {{ gate.title }}
          </div>
          <div class="mt-0.5 font-mono text-[11px] text-muted">
            {{ gate.option }}
          </div>
        </button>
      </div>

      <!-- Detail panel for selected gate -->
      <div class="mt-3 border border-default bg-muted/30 p-3.5">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
          <span class="grid min-w-0 flex-1 text-xs font-semibold text-highlighted">
            <span
              v-for="gate in gates"
              :key="gate.step"
              class="col-start-1 row-start-1"
              :class="{ invisible: gate.step !== activeStep }"
              :aria-hidden="gate.step !== activeStep"
            >{{ gate.step }}. {{ gate.title }} — {{ gate.question }}</span>
          </span>
          <div class="flex items-center gap-1">
            <button
              type="button"
              class="px-2 py-0.5 font-mono text-[11px] border border-default bg-default text-muted hover:text-highlighted disabled:opacity-35 cursor-pointer disabled:cursor-default focus-visible:outline-2 focus-visible:outline-primary"
              :disabled="activeStep <= 1"
              aria-label="Previous layer"
              @click="activeStep--"
            >
              Prev
            </button>
            <button
              type="button"
              class="px-2 py-0.5 font-mono text-[11px] border border-default bg-default text-muted hover:text-highlighted disabled:opacity-35 cursor-pointer disabled:cursor-default focus-visible:outline-2 focus-visible:outline-primary"
              :disabled="activeStep >= gates.length"
              aria-label="Next layer"
              @click="activeStep++"
            >
              Next
            </button>
          </div>
        </div>

        <dl class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          <div class="border border-default bg-default px-2.5 py-2">
            <dt class="font-mono text-[10px] uppercase tracking-wider text-muted">
              Configured in
            </dt>
            <dd class="grid mt-0.5 font-mono text-default">
              <span
                v-for="gate in gates"
                :key="gate.step"
                class="col-start-1 row-start-1"
                :class="{ invisible: gate.step !== activeStep }"
                :aria-hidden="gate.step !== activeStep"
              >{{ gate.where }}</span>
            </dd>
          </div>
          <div class="border border-default bg-default px-2.5 py-2">
            <dt class="font-mono text-[10px] uppercase tracking-wider text-muted">
              When denied
            </dt>
            <dd class="grid mt-0.5 text-default">
              <span
                v-for="gate in gates"
                :key="gate.step"
                class="col-start-1 row-start-1"
                :class="{ invisible: gate.step !== activeStep }"
                :aria-hidden="gate.step !== activeStep"
              >{{ gate.onRefusal }}</span>
            </dd>
          </div>
        </dl>
      </div>
    </div>

    <figcaption class="border-t border-default bg-elevated/40 px-4 py-2 text-xs text-muted">
      A request stops at the first layer that refuses it; later layers and tool handlers don't run.
    </figcaption>
  </figure>
</template>
