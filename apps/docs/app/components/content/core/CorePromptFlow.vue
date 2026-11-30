<script setup lang="ts">
interface PromptMode {
  id: 'string' | 'messages'
  label: string
  handlerReturn: string
  messages: { role: 'user' | 'assistant', text: string }[]
  note: string
}

const modes: PromptMode[] = [
  {
    id: 'string',
    label: 'String return',
    handlerReturn: '`Review this code for ${focus}:\\n\\n${code}`',
    messages: [
      { role: 'user', text: 'Review this code for security:\n\nexport default ...' },
    ],
    note: 'Returning a string expands into a single user message. Your server never calls a model itself.',
  },
  {
    id: 'messages',
    label: 'Multi-message return',
    handlerReturn: '{ messages: [assistantMsg, userMsg] }',
    messages: [
      { role: 'assistant', text: 'I will review correctness and point to concrete issues.' },
      { role: 'user', text: 'export default defineEventHandler(...)' },
    ],
    note: 'Returning { messages } lets you seed both assistant framing and user input, or attach embedded resources.',
  },
]

const activeIndex = ref(0)
const current = computed(() => modes[activeIndex.value]!)
</script>

<template>
  <figure
    class="not-prose my-6 border border-default bg-default"
    aria-label="MCP prompt expansion flow from slash command to client conversation messages"
  >
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-elevated/40 px-4 py-2.5">
      <span class="font-mono text-[11px] uppercase tracking-wider text-muted">
        Prompt expansion
      </span>
      <div
        class="flex items-center gap-1"
        role="tablist"
        aria-label="Prompt return shapes"
      >
        <button
          v-for="(mode, index) in modes"
          :key="mode.id"
          type="button"
          role="tab"
          :aria-selected="activeIndex === index"
          class="cursor-pointer border px-2.5 py-1 font-mono text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          :class="activeIndex === index
            ? 'border-primary bg-primary/10 text-primary'
            : 'border-transparent text-muted hover:text-highlighted'"
          @click="activeIndex = index"
        >
          {{ mode.label }}
        </button>
      </div>
    </div>

    <div class="grid grid-cols-1 items-center gap-3 p-5 md:grid-cols-[minmax(0,0.85fr)_auto_minmax(0,1fr)_auto_minmax(0,1.25fr)]">
      <div class="border border-default bg-elevated/30 p-3 font-mono text-xs space-y-1.5">
        <div class="text-[10px] uppercase tracking-wider text-muted">
          1. User picks prompt
        </div>
        <div class="border border-primary/40 bg-primary/10 px-2 py-1 text-primary">
          /review-code
        </div>
        <div class="text-[11px] text-muted">
          prompts/get (string args)
        </div>
      </div>

      <div
        class="hidden items-center justify-center md:flex"
        aria-hidden="true"
      >
        <svg
          width="28"
          height="16"
          viewBox="0 0 28 16"
          fill="none"
          class="text-muted"
        >
          <line
            x1="0"
            y1="8"
            x2="20"
            y2="8"
            stroke="currentColor"
            stroke-opacity="0.35"
            stroke-width="1"
          />
          <line
            x1="0"
            y1="8"
            x2="20"
            y2="8"
            stroke="var(--ui-primary)"
            stroke-width="1.5"
            stroke-dasharray="5 18"
            class="core-flow-line"
          />
          <path
            d="M17 4.5L22.5 8L17 11.5"
            stroke="var(--ui-primary)"
            stroke-width="1.25"
            stroke-linecap="square"
          />
        </svg>
      </div>

      <div class="border border-default bg-elevated/30 p-3 font-mono text-xs space-y-1.5">
        <div class="text-[10px] uppercase tracking-wider text-muted">
          2. Nuxt handler returns
        </div>
        <div class="break-words text-highlighted">
          {{ current.handlerReturn }}
        </div>
      </div>

      <div
        class="hidden items-center justify-center md:flex"
        aria-hidden="true"
      >
        <svg
          width="28"
          height="16"
          viewBox="0 0 28 16"
          fill="none"
          class="text-muted"
        >
          <line
            x1="0"
            y1="8"
            x2="20"
            y2="8"
            stroke="currentColor"
            stroke-opacity="0.35"
            stroke-width="1"
          />
          <line
            x1="0"
            y1="8"
            x2="20"
            y2="8"
            stroke="var(--ui-primary)"
            stroke-width="1.5"
            stroke-dasharray="5 18"
            class="core-flow-line core-flow-line--delayed"
          />
          <path
            d="M17 4.5L22.5 8L17 11.5"
            stroke="var(--ui-primary)"
            stroke-width="1.25"
            stroke-linecap="square"
          />
        </svg>
      </div>

      <div class="border border-default bg-elevated/30 p-3 space-y-2">
        <div class="font-mono text-[10px] uppercase tracking-wider text-muted">
          3. Inserted into client chat
        </div>
        <div
          v-for="(message, idx) in current.messages"
          :key="idx"
          class="border border-default bg-default px-2.5 py-1.5 text-xs"
        >
          <span
            class="mr-1.5 font-mono text-[10px] uppercase"
            :class="message.role === 'assistant' ? 'text-primary' : 'text-muted'"
          >
            {{ message.role }}
          </span>
          <span class="font-mono text-[11px] text-highlighted">{{ message.text }}</span>
        </div>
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

.core-flow-line--delayed {
  animation-delay: 0.45s;
}

@keyframes core-dash {
  from {
    stroke-dashoffset: 23;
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
