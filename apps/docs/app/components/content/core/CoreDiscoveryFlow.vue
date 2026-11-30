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
  pathD: string
  nodeY: number
}

const items: CapabilityItem[] = [
  {
    id: 'tool',
    label: 'Tool',
    file: 'tools/greet.ts',
    helper: 'defineMcpTool',
    method: 'tools/call',
    target: 'greet({ name: "Ada" })',
    initiator: 'Model-controlled',
    summary: 'The AI model calls the tool with validated arguments to read data or run an action.',
    icon: 'i-lucide-wrench',
    pathD: 'M 0 22 C 36 22, 36 72, 72 72',
    nodeY: 22,
  },
  {
    id: 'resource',
    label: 'Resource',
    file: 'resources/help.ts',
    helper: 'defineMcpResource',
    method: 'resources/read',
    target: 'docs://help',
    initiator: 'App-controlled',
    summary: 'The client fetches content by URI and attaches it directly to the conversation.',
    icon: 'i-lucide-database',
    pathD: 'M 0 72 L 72 72',
    nodeY: 72,
  },
  {
    id: 'prompt',
    label: 'Prompt',
    file: 'prompts/review-code.ts',
    helper: 'defineMcpPrompt',
    method: 'prompts/get',
    target: '/review-code',
    initiator: 'User-controlled',
    summary: 'The user picks a reusable slash command that expands into conversation messages.',
    icon: 'i-lucide-message-square',
    pathD: 'M 0 122 C 36 122, 36 72, 72 72',
    nodeY: 122,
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
  }, 4400)
})

onBeforeUnmount(() => {
  if (timer) {
    clearInterval(timer)
  }
})
</script>

<template>
  <figure
    class="not-prose my-8 border border-default bg-default"
    aria-label="Automatic MCP file discovery diagram"
    @mouseenter="isPaused = true"
    @mouseleave="isPaused = false"
    @focusin="isPaused = true"
    @focusout="isPaused = false"
  >
    <div class="flex flex-wrap items-center justify-between gap-x-4 border-b border-default px-4">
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
          class="-mb-px cursor-pointer border-b-2 px-3 py-2.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
          :class="activeIndex === index
            ? 'border-primary text-highlighted'
            : 'border-transparent text-muted hover:text-highlighted'"
          @click="selectItem(index)"
        >
          {{ item.label }}
        </button>
      </div>
      <div class="flex items-center gap-2 py-2 text-xs text-muted">
        <span
          class="size-1.5 rounded-full bg-primary core-dot-pulse"
          aria-hidden="true"
        />
        <span>{{ active.initiator }}</span>
      </div>
    </div>

    <div class="core-dot-canvas px-5 py-6 md:px-6 md:py-7">
      <div class="grid grid-cols-1 items-center gap-5 md:grid-cols-[minmax(0,1.05fr)_136px_minmax(0,1.15fr)] md:gap-0">
        <div>
          <div class="mb-2 font-mono text-[11px] text-muted">
            server/mcp/
          </div>
          <div class="space-y-1.5">
            <button
              v-for="(item, index) in items"
              :key="item.id"
              type="button"
              class="group flex h-11 w-full cursor-pointer items-center gap-2.5 border px-3 text-left font-mono text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              :class="activeIndex === index
                ? 'border-primary/60 border-l-2 border-l-primary bg-default text-highlighted'
                : 'border-default bg-default text-muted hover:text-default'"
              @click="selectItem(index)"
            >
              <UIcon
                :name="item.icon"
                class="size-3.5 shrink-0 transition-colors"
                :class="activeIndex === index ? 'text-primary' : 'text-muted group-hover:text-default'"
                aria-hidden="true"
              />
              <span class="truncate">{{ item.file }}</span>
            </button>
          </div>
        </div>

        <div class="relative hidden h-[144px] items-center justify-center self-end md:flex">
          <svg
            viewBox="0 0 136 144"
            class="h-full w-full overflow-visible"
            fill="none"
            aria-hidden="true"
          >
            <g
              v-for="(item, index) in items"
              :key="item.id"
            >
              <path
                :d="item.pathD"
                stroke="currentColor"
                class="text-default transition-opacity duration-200"
                :stroke-opacity="activeIndex === index ? 0.14 : 0.22"
                stroke-width="1"
              />
              <circle
                cx="0"
                :cy="item.nodeY"
                r="2.5"
                :fill="activeIndex === index ? 'var(--ui-primary)' : 'currentColor'"
                :fill-opacity="activeIndex === index ? 1 : 0.25"
                class="text-muted transition-all duration-200"
              />
            </g>

            <path
              d="M 72 72 L 136 72"
              stroke="currentColor"
              class="text-default"
              stroke-opacity="0.18"
              stroke-width="1"
            />

            <path
              :d="active.pathD"
              stroke="var(--ui-primary)"
              stroke-opacity="0.45"
              stroke-width="1.25"
              stroke-linecap="round"
            />
            <path
              :d="active.pathD"
              pathLength="100"
              stroke="var(--ui-primary)"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-dasharray="18 82"
              class="core-beam"
            />

            <path
              d="M 72 72 L 136 72"
              stroke="var(--ui-primary)"
              stroke-opacity="0.45"
              stroke-width="1.25"
              stroke-linecap="round"
            />
            <path
              d="M 72 72 L 136 72"
              pathLength="100"
              stroke="var(--ui-primary)"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-dasharray="22 78"
              class="core-beam core-beam--out"
            />

            <circle
              cx="136"
              cy="72"
              r="2.5"
              fill="var(--ui-primary)"
            />
          </svg>

          <div class="pointer-events-none absolute left-[56%] top-1/2 -translate-x-1/2 -translate-y-1/2 border border-primary/50 bg-default px-2.5 py-1.5 text-center shadow-[0_0_24px_-8px_rgba(0,220,130,0.45)]">
            <div class="font-mono text-xs font-semibold leading-none text-highlighted">
              /mcp
            </div>
            <div class="mt-1 font-mono text-[10px] leading-none text-primary">
              HTTP
            </div>
          </div>
        </div>

        <div class="border border-default bg-default p-4 md:self-end md:min-h-[144px] flex flex-col justify-between">
          <div class="flex items-center justify-between gap-2 text-[11px] text-muted">
            <span class="font-medium text-default">MCP client</span>
            <span class="font-mono text-primary">{{ active.helper }}()</span>
          </div>

          <div class="my-3 space-y-1.5 font-mono text-xs">
            <div class="flex items-baseline gap-2.5">
              <span class="w-12 shrink-0 text-[11px] text-muted">method</span>
              <span class="text-primary">{{ active.method }}</span>
            </div>
            <div class="flex items-baseline gap-2.5">
              <span class="w-12 shrink-0 text-[11px] text-muted">target</span>
              <span class="truncate text-highlighted">{{ active.target }}</span>
            </div>
          </div>

          <p class="m-0 border-t border-default pt-2.5 text-xs leading-relaxed text-muted">
            {{ active.summary }}
          </p>
        </div>
      </div>
    </div>
  </figure>
</template>

<style scoped>
.core-dot-canvas {
  background-image: radial-gradient(color-mix(in srgb, currentColor 11%, transparent) 1px, transparent 1px);
  background-size: 16px 16px;
}

.core-beam {
  animation: core-travel 2.2s linear infinite;
}

.core-beam--out {
  animation-delay: 0.7s;
}

.core-dot-pulse {
  animation: core-pulse 2.6s ease-in-out infinite;
}

@keyframes core-travel {
  from {
    stroke-dashoffset: 100;
  }
  to {
    stroke-dashoffset: 0;
  }
}

@keyframes core-pulse {
  0%, 100% {
    opacity: 1;
  }
  50% {
    opacity: 0.3;
  }
}

@media (prefers-reduced-motion: reduce) {
  .core-beam,
  .core-dot-pulse {
    animation: none;
  }
}
</style>
