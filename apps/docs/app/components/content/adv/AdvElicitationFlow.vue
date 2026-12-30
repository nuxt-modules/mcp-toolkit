<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

interface ElicitationStep {
  id: string
  badge: string
  label: string
  direction: 'client-to-server' | 'client-local' | 'server-to-client'
  payload: string
  serverState: string
  clientState: string
  summary: string
}

const steps: ElicitationStep[] = [
  {
    id: 'round-1',
    badge: '01',
    label: 'First call',
    direction: 'client-to-server',
    payload: 'tools/call { name: "welcome", arguments: {} }',
    clientState: 'Sends call without optional name argument',
    serverState: 'Runs handler from top → name is missing → returns inputRequired + optional sealed requestState',
    summary: 'The handler returns immediately and exits. Nothing waits or holds memory on the server.',
  },
  {
    id: 'prompt-user',
    badge: '02',
    label: 'User answers',
    direction: 'client-local',
    payload: 'Client form → { action: "accept", content: { name: "Ada" } }',
    clientState: 'Renders the schema form (or opens URL) and collects the user\'s answer',
    serverState: 'Idle — stateless between rounds',
    summary: 'The MCP client owns the UI interaction. The user can accept, decline, or cancel.',
  },
  {
    id: 'round-2',
    badge: '03',
    label: 'Retry from start',
    direction: 'client-to-server',
    payload: 'tools/call + inputResponses (+ echoed requestState)',
    clientState: 'Retries the same tool call with the answer attached',
    serverState: 'Runs handler from top → validates getElicitedContent() → returns "Hello Ada!"',
    summary: 'Your handler runs again from line 1, checks responses first, and returns the final tool result.',
  },
]

const activeIndex = ref(0)
const isPlaying = ref(false)
let timer: ReturnType<typeof setInterval> | undefined

const activeStep = computed(() => steps[activeIndex.value] ?? steps[0]!)

function stopAutoPlay() {
  if (timer) {
    clearInterval(timer)
    timer = undefined
  }
  isPlaying.value = false
}

function startAutoPlay() {
  stopAutoPlay()
  isPlaying.value = true
  timer = setInterval(() => {
    activeIndex.value = (activeIndex.value + 1) % steps.length
  }, 3600)
}

function togglePlay() {
  if (isPlaying.value) stopAutoPlay()
  else startAutoPlay()
}

function selectStep(index: number) {
  stopAutoPlay()
  activeIndex.value = index
}

onMounted(() => {
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    startAutoPlay()
  }
})

onBeforeUnmount(() => {
  stopAutoPlay()
})
</script>

<template>
  <figure
    class="my-6 border border-default bg-default not-prose"
    aria-label="Stateless multi-round-trip elicitation flow"
  >
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-muted/40 px-4 py-2.5">
      <div
        class="flex flex-wrap items-center gap-1"
        role="tablist"
        aria-label="Elicitation round steps"
      >
        <button
          v-for="(step, index) in steps"
          :key="step.id"
          type="button"
          role="tab"
          :aria-selected="activeIndex === index"
          class="inline-flex items-center gap-1.5 border px-2.5 py-1 font-mono text-xs transition-colors focus-visible:outline-2 focus-visible:outline-primary"
          :class="activeIndex === index
            ? 'border-primary bg-primary/10 text-highlighted'
            : 'border-transparent text-muted hover:border-default hover:text-default'"
          @click="selectStep(index)"
        >
          <span :class="activeIndex === index ? 'text-primary' : 'text-dimmed'">{{ step.badge }}</span>
          <span>{{ step.label }}</span>
        </button>
      </div>

      <button
        type="button"
        class="inline-flex items-center gap-1.5 border border-default bg-default px-2.5 py-1 font-mono text-[11px] text-muted transition-colors hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
        :aria-pressed="isPlaying"
        @click="togglePlay"
      >
        <UIcon
          :name="isPlaying ? 'i-lucide-pause' : 'i-lucide-play'"
          class="size-3"
        />
        <span>{{ isPlaying ? 'Pause' : 'Auto-play' }}</span>
      </button>
    </div>

    <div class="grid gap-4 p-4 sm:grid-cols-[1fr_auto_1fr] sm:items-stretch">
      <div
        class="flex flex-col justify-between border p-3.5 transition-colors"
        :class="activeStep.direction === 'client-local'
          ? 'border-primary bg-primary/5'
          : 'border-default bg-elevated/40'"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-highlighted">
            <UIcon
              name="i-lucide-laptop"
              class="size-3.5 text-primary"
            />
            MCP Client
          </span>
          <span class="font-mono text-[10px] uppercase tracking-wider text-dimmed">
            {{ activeStep.direction === 'client-local' ? 'Prompting user' : 'Caller' }}
          </span>
        </div>
        <p class="grid mt-2.5 text-xs leading-relaxed text-default">
          <span
            v-for="(step, index) in steps"
            :key="index"
            class="col-start-1 row-start-1"
            :class="{ invisible: index !== activeIndex }"
            :aria-hidden="index !== activeIndex"
          >{{ step.clientState }}</span>
        </p>
      </div>

      <div class="flex flex-col items-center justify-center gap-1.5 py-1 sm:w-44">
        <div class="grid w-full border border-default bg-muted/50 px-2.5 py-1.5 text-center font-mono text-[11px] leading-snug text-highlighted">
          <span
            v-for="(step, index) in steps"
            :key="index"
            class="col-start-1 row-start-1"
            :class="{ invisible: index !== activeIndex }"
            :aria-hidden="index !== activeIndex"
          >{{ step.payload }}</span>
        </div>

        <div
          class="relative flex h-5 w-full items-center justify-center"
          aria-hidden="true"
        >
          <template v-if="activeStep.direction === 'client-local'">
            <span class="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-dimmed">
              <UIcon
                name="i-lucide-user"
                class="size-3 text-primary"
              />
              No server request
            </span>
          </template>
          <template v-else>
            <div class="relative h-px w-full bg-accented">
              <span
                class="adv-elicit-pulse absolute top-1/2 -translate-y-1/2 size-2 rounded-full bg-primary"
                :class="activeIndex === 0 ? 'adv-pulse-roundtrip' : 'adv-pulse-forward'"
              />
            </div>
            <UIcon
              name="i-lucide-chevron-right"
              class="size-3.5 shrink-0 text-primary -ml-1.5"
            />
          </template>
        </div>
      </div>

      <div
        class="flex flex-col justify-between border p-3.5 transition-colors"
        :class="activeStep.direction === 'client-local'
          ? 'border-dashed border-default bg-muted/20 opacity-75'
          : 'border-primary/60 bg-primary/5'"
      >
        <div class="flex items-center justify-between gap-2">
          <span class="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-highlighted">
            <UIcon
              name="i-lucide-server"
              class="size-3.5 text-primary"
            />
            Nuxt Handler
          </span>
          <span class="font-mono text-[10px] uppercase tracking-wider text-dimmed">
            {{ activeStep.direction === 'client-local' ? 'Idle' : 'Stateless' }}
          </span>
        </div>
        <p class="grid mt-2.5 text-xs leading-relaxed text-default">
          <span
            v-for="(step, index) in steps"
            :key="index"
            class="col-start-1 row-start-1"
            :class="{ invisible: index !== activeIndex }"
            :aria-hidden="index !== activeIndex"
          >{{ step.serverState }}</span>
        </p>
      </div>
    </div>

    <figcaption class="grid border-t border-default bg-muted/30 px-4 py-2.5 text-xs text-muted">
      <span
        v-for="(step, index) in steps"
        :key="index"
        class="col-start-1 row-start-1"
        :class="{ invisible: index !== activeIndex }"
        :aria-hidden="index !== activeIndex"
      >
        <span class="font-mono text-primary mr-1.5">{{ step.badge }}</span>
        {{ step.summary }}
      </span>
    </figcaption>
  </figure>
</template>

<style scoped>
@keyframes adv-flow-forward {
  0% {
    left: 0;
    opacity: 0;
  }
  15% {
    opacity: 1;
  }
  85% {
    opacity: 1;
  }
  100% {
    left: calc(100% - 0.5rem);
    opacity: 0;
  }
}

@keyframes adv-flow-roundtrip {
  0% {
    left: 0;
    opacity: 0.2;
  }
  45% {
    left: calc(100% - 0.5rem);
    opacity: 1;
  }
  55% {
    left: calc(100% - 0.5rem);
    opacity: 1;
  }
  100% {
    left: 0;
    opacity: 0.2;
  }
}

.adv-pulse-forward {
  animation: adv-flow-forward 1.8s ease-in-out infinite;
}

.adv-pulse-roundtrip {
  animation: adv-flow-roundtrip 2.4s ease-in-out infinite;
}

@media (prefers-reduced-motion: reduce) {
  .adv-elicit-pulse {
    animation: none !important;
    left: calc(50% - 0.25rem);
    opacity: 1;
  }
}
</style>
