<script setup lang="ts">
interface CapabilityItem {
  id: 'tool' | 'resource' | 'prompt'
  label: string
  file: string
  helper: string
  method: string
  target: string
  initiator: string
  summary: string
  icon: string
}

const items: CapabilityItem[] = [
  {
    id: 'tool',
    label: 'Tool',
    file: 'tools/greet.ts',
    helper: 'defineMcpTool()',
    method: 'tools/call',
    target: 'greet({ name })',
    initiator: 'Model-controlled',
    summary: 'The AI model chooses and invokes the tool to read data or perform an action.',
    icon: 'i-lucide-wrench',
  },
  {
    id: 'resource',
    label: 'Resource',
    file: 'resources/help.ts',
    helper: 'defineMcpResource()',
    method: 'resources/read',
    target: 'docs://help',
    initiator: 'App-controlled',
    summary: 'The client fetches content by URI and attaches it as conversation context.',
    icon: 'i-lucide-database',
  },
  {
    id: 'prompt',
    label: 'Prompt',
    file: 'prompts/review-code.ts',
    helper: 'defineMcpPrompt()',
    method: 'prompts/get',
    target: '/review-code',
    initiator: 'User-controlled',
    summary: 'The user picks a reusable template that expands into conversation messages.',
    icon: 'i-lucide-message-square',
  },
]

const activeIndex = ref(0)
const isPaused = ref(false)
const hasInteracted = ref(false)

const active = computed(() => items[activeIndex.value]!)

function selectItem(index: number) {
  activeIndex.value = index
  hasInteracted.value = true
}

let timer: ReturnType<typeof setInterval> | undefined

onMounted(() => {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return
  }
  timer = setInterval(() => {
    if (!isPaused.value && !hasInteracted.value) {
      activeIndex.value = (activeIndex.value + 1) % items.length
    }
  }, 4200)
})

onBeforeUnmount(() => {
  if (timer) {
    clearInterval(timer)
  }
})
</script>

<template>
  <figure
    class="not-prose my-6 border border-default bg-default"
    aria-label="Automatic MCP file discovery diagram"
    @mouseenter="isPaused = true"
    @mouseleave="isPaused = false"
    @focusin="isPaused = true"
    @focusout="isPaused = false"
  >
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-elevated/40 px-4 py-2.5">
      <div class="flex items-center gap-2">
        <span
          class="size-1.5 bg-primary core-pulse"
          aria-hidden="true"
        />
        <span class="font-mono text-[11px] uppercase tracking-wider text-muted">
          File discovery to HTTP endpoint
        </span>
      </div>
      <div
        class="flex items-center gap-1"
        role="tablist"
        aria-label="MCP capability types"
      >
        <button
          v-for="(item, index) in items"
          :key="item.id"
          type="button"
          role="tab"
          :aria-selected="activeIndex === index"
          class="cursor-pointer border px-2.5 py-1 font-mono text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          :class="activeIndex === index
            ? 'border-primary bg-primary/10 text-primary'
            : 'border-transparent text-muted hover:text-highlighted'"
          @click="selectItem(index)"
        >
          {{ item.label }}
        </button>
      </div>
    </div>

    <div class="grid grid-cols-1 items-center gap-4 p-5 md:grid-cols-[minmax(0,1.2fr)_auto_minmax(0,0.85fr)_auto_minmax(0,1.15fr)] md:gap-2.5">
      <div class="space-y-1.5">
        <div class="font-mono text-[11px] uppercase tracking-wider text-muted">
          server/mcp/
        </div>
        <div class="border border-default bg-elevated/30 p-1.5 space-y-1">
          <button
            v-for="(item, index) in items"
            :key="item.id"
            type="button"
            class="flex w-full cursor-pointer items-center gap-2 border px-2 py-1.5 text-left font-mono text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            :class="activeIndex === index
              ? 'border-primary/60 bg-primary/10 text-highlighted'
              : 'border-transparent text-muted hover:bg-elevated hover:text-default'"
            @click="selectItem(index)"
          >
            <UIcon
              :name="item.icon"
              class="size-3.5 shrink-0"
              :class="activeIndex === index ? 'text-primary' : 'text-muted'"
              aria-hidden="true"
            />
            <span class="whitespace-nowrap">{{ item.file }}</span>
          </button>
        </div>
      </div>

      <div
        class="hidden items-center justify-center md:flex"
        aria-hidden="true"
      >
        <svg
          width="24"
          height="16"
          viewBox="0 0 24 16"
          fill="none"
          class="text-muted"
        >
          <line
            x1="0"
            y1="8"
            x2="17"
            y2="8"
            stroke="currentColor"
            stroke-opacity="0.35"
            stroke-width="1"
          />
          <line
            x1="0"
            y1="8"
            x2="17"
            y2="8"
            stroke="var(--ui-primary)"
            stroke-width="1.5"
            stroke-dasharray="5 16"
            class="core-flow-line"
          />
          <path
            d="M14 4.5L19.5 8L14 11.5"
            stroke="var(--ui-primary)"
            stroke-width="1.25"
            stroke-linecap="square"
          />
        </svg>
      </div>

      <div class="flex flex-col items-center justify-center border border-primary/40 bg-primary/5 px-3 py-4 text-center">
        <span class="font-mono text-[10px] uppercase tracking-wider text-primary whitespace-nowrap">
          Streamable HTTP
        </span>
        <span class="mt-1 font-mono text-sm font-semibold text-highlighted">
          /mcp
        </span>
        <span class="mt-1.5 font-mono text-[11px] text-muted whitespace-nowrap">
          {{ active.helper }}
        </span>
      </div>

      <div
        class="hidden items-center justify-center md:flex"
        aria-hidden="true"
      >
        <svg
          width="24"
          height="16"
          viewBox="0 0 24 16"
          fill="none"
          class="text-muted"
        >
          <line
            x1="0"
            y1="8"
            x2="17"
            y2="8"
            stroke="currentColor"
            stroke-opacity="0.35"
            stroke-width="1"
          />
          <line
            x1="0"
            y1="8"
            x2="17"
            y2="8"
            stroke="var(--ui-primary)"
            stroke-width="1.5"
            stroke-dasharray="5 16"
            class="core-flow-line core-flow-line--delayed"
          />
          <path
            d="M14 4.5L19.5 8L14 11.5"
            stroke="var(--ui-primary)"
            stroke-width="1.25"
            stroke-linecap="square"
          />
        </svg>
      </div>

      <div class="space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="font-mono text-[11px] uppercase tracking-wider text-muted whitespace-nowrap">
            AI client
          </span>
          <span class="border border-default bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-default whitespace-nowrap">
            {{ active.initiator }}
          </span>
        </div>
        <div class="border border-default bg-elevated/30 p-3 font-mono text-xs space-y-1.5">
          <div class="flex items-center justify-between gap-2 text-muted">
            <span>method</span>
            <span class="text-primary whitespace-nowrap">{{ active.method }}</span>
          </div>
          <div class="flex items-center justify-between gap-2 text-muted">
            <span>target</span>
            <span class="text-highlighted whitespace-nowrap">{{ active.target }}</span>
          </div>
        </div>
      </div>
    </div>

    <figcaption class="border-t border-default bg-elevated/20 px-4 py-2.5 text-xs text-muted">
      <span class="font-medium text-highlighted">{{ active.label }}:</span>
      {{ active.summary }}
    </figcaption>
  </figure>
</template>

<style scoped>
.core-flow-line {
  animation: core-dash 1.8s linear infinite;
}

.core-flow-line--delayed {
  animation-delay: 0.45s;
}

.core-pulse {
  animation: core-blink 2.4s ease-in-out infinite;
}

@keyframes core-dash {
  from {
    stroke-dashoffset: 30;
  }
  to {
    stroke-dashoffset: 0;
  }
}

@keyframes core-blink {
  0%, 100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}

@media (prefers-reduced-motion: reduce) {
  .core-flow-line,
  .core-pulse {
    animation: none;
  }
}
</style>
