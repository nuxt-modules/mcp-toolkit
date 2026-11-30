<script setup lang="ts">
const items = [
  {
    id: 'tools',
    label: 'Tools',
    file: 'server/mcp/tools/calculate-total.ts',
    description: 'Validate arguments with Zod, Valibot, or ArkType and return typed JSON straight to the model.',
    icon: 'i-lucide-wrench',
    rpc: 'tools/call · calculate-total({ values: [12, 18, 12] })',
    status: '200 OK · 4ms',
    response: '{ "total": 42 }',
  },
  {
    id: 'resources',
    label: 'Resources',
    file: 'server/mcp/resources/guide.ts',
    description: 'Expose files, database records, or dynamic URI patterns that AI clients can read on demand.',
    icon: 'i-lucide-file-text',
    rpc: 'resources/read · docs://guides/auth',
    status: '200 OK · 6ms',
    response: '{ "uri": "docs://guides/auth", "mimeType": "text/markdown" }',
  },
  {
    id: 'prompts',
    label: 'Prompts',
    file: 'server/mcp/prompts/weekly-digest.ts',
    description: 'Ship reusable prompt workflows with typed arguments and optional per-prompt OAuth scopes.',
    icon: 'i-lucide-message-square-code',
    rpc: 'prompts/get · weekly-digest({ sinceDays: 7 })',
    status: '200 OK · 3ms',
    response: '"Summarize feedback and traffic for the last 7 days."',
  },
  {
    id: 'servers',
    label: 'Servers & OAuth',
    file: 'server/mcp-admin/index.ts',
    description: 'Isolate private endpoints with defineMcpServer, OAuth 2.1 adapters, and custom access rules.',
    icon: 'i-lucide-shield-check',
    rpc: 'POST /mcp/admin · Bearer eyJhbGci…',
    status: '200 OK · verified',
    response: '{ "sub": "usr_42", "scopes": ["admin:analytics"] }',
  },
] as const

const activeTab = ref(0)
const activeItem = computed(() => items[activeTab.value] ?? items[0]!)
const runCount = ref(0)
const showResponse = ref(true)
const pulsing = ref(false)
let pulseTimer: ReturnType<typeof setTimeout> | undefined

function triggerPulse() {
  clearTimeout(pulseTimer)
  runCount.value += 1
  showResponse.value = true
  pulsing.value = true
  pulseTimer = setTimeout(() => {
    pulsing.value = false
  }, 580)
}

function selectTab(index: number) {
  if (activeTab.value === index) return
  activeTab.value = index
  triggerPulse()
}

function onTabKeydown(event: KeyboardEvent, index: number) {
  if (event.key === 'ArrowRight') {
    event.preventDefault()
    selectTab((index + 1) % items.length)
  }
  else if (event.key === 'ArrowLeft') {
    event.preventDefault()
    selectTab((index - 1 + items.length) % items.length)
  }
}

onBeforeUnmount(() => {
  clearTimeout(pulseTimer)
})
</script>

<template>
  <UPageSection
    :ui="{
      root: 'border-t border-default',
      container: 'py-16 sm:py-22 lg:py-26',
    }"
  >
    <template #title>
      <ChromaText>
        <slot
          name="title"
          mdc-unwrap="p"
        />
      </ChromaText>
    </template>

    <template #description>
      <slot
        name="description"
        mdc-unwrap="p"
      />
    </template>

    <div class="grid grid-cols-1 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] gap-8 lg:gap-10 items-start">
      <div
        class="flex flex-col border-t border-default"
        role="tablist"
        aria-label="MCP definition examples"
      >
        <button
          v-for="(item, index) in items"
          :id="`landing-code-tab-${item.id}`"
          :key="item.id"
          type="button"
          role="tab"
          :aria-selected="activeTab === index"
          :aria-controls="`landing-code-panel-${item.id}`"
          :tabindex="activeTab === index ? 0 : -1"
          class="group flex items-start gap-3.5 border-b border-default border-l-2 px-4 py-4 text-left transition-all duration-200 motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          :class="activeTab === index
            ? 'border-l-primary bg-muted/45'
            : 'border-l-transparent hover:bg-muted/25'"
          @click="selectTab(index)"
          @keydown="onTabKeydown($event, index)"
        >
          <UIcon
            :name="item.icon"
            class="mt-0.5 size-5 shrink-0 transition-transform duration-200 motion-reduce:transition-none"
            :class="activeTab === index ? 'text-primary scale-105 motion-reduce:scale-100' : 'text-muted group-hover:text-highlighted'"
          />
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="text-sm font-semibold text-highlighted">{{ item.label }}</span>
              <span class="hidden sm:inline font-mono text-[11px] text-dimmed">{{ item.file }}</span>
            </div>
            <p class="mt-1 text-sm text-muted leading-relaxed">
              {{ item.description }}
            </p>
          </div>
        </button>
      </div>

      <div class="min-w-0 border border-default bg-default">
        <div class="flex items-center justify-between gap-2 border-b border-default bg-muted/40 px-3.5 py-2">
          <div class="flex items-center gap-1 overflow-x-auto">
            <button
              v-for="(item, index) in items"
              :key="item.id"
              type="button"
              class="px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors motion-reduce:transition-none cursor-pointer"
              :class="activeTab === index
                ? 'bg-default text-highlighted border border-default'
                : 'text-muted hover:text-highlighted border border-transparent'"
              @click="selectTab(index)"
            >
              {{ item.label }}
            </button>
          </div>
          <span class="hidden sm:inline font-mono text-[11px] text-dimmed truncate">
            {{ activeItem.file }}
          </span>
        </div>

        <div
          id="landing-code-panel-tools"
          role="tabpanel"
          aria-labelledby="landing-code-tab-tools"
          :hidden="activeTab !== 0"
          class="*:my-0 [&_pre]:!border-0 [&_pre]:!my-0"
        >
          <slot name="tools" />
        </div>
        <div
          id="landing-code-panel-resources"
          role="tabpanel"
          aria-labelledby="landing-code-tab-resources"
          :hidden="activeTab !== 1"
          class="*:my-0 [&_pre]:!border-0 [&_pre]:!my-0"
        >
          <slot name="resources" />
        </div>
        <div
          id="landing-code-panel-prompts"
          role="tabpanel"
          aria-labelledby="landing-code-tab-prompts"
          :hidden="activeTab !== 2"
          class="*:my-0 [&_pre]:!border-0 [&_pre]:!my-0"
        >
          <slot name="prompts" />
        </div>
        <div
          id="landing-code-panel-servers"
          role="tabpanel"
          aria-labelledby="landing-code-tab-servers"
          :hidden="activeTab !== 3"
          class="*:my-0 [&_pre]:!border-0 [&_pre]:!my-0"
        >
          <slot name="servers" />
        </div>

        <!-- Live wire preview bar with travelling signal micro-animation -->
        <div class="relative overflow-hidden border-t border-default bg-muted/25 px-3.5 py-2.5 font-mono text-xs">
          <div
            v-if="pulsing"
            :key="runCount"
            aria-hidden="true"
            class="pointer-events-none absolute top-0 left-0 h-px w-1/3 bg-gradient-to-r from-transparent via-primary to-transparent lp-packet-sweep"
          />
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2">
              <span class="text-primary">→</span>
              <span class="truncate text-muted">{{ activeItem.rpc }}</span>
            </div>
            <button
              type="button"
              class="inline-flex items-center gap-1.5 border border-default bg-default px-2 py-0.5 text-[11px] font-medium text-highlighted hover:border-primary/60 hover:text-primary transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
              @click="triggerPulse"
            >
              <UIcon
                name="i-lucide-play"
                class="size-3 text-primary"
              />
              <span>Simulate</span>
            </button>
          </div>
          <div
            v-if="showResponse"
            class="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
          >
            <span class="truncate text-highlighted">{{ activeItem.response }}</span>
            <span class="shrink-0 text-primary">{{ activeItem.status }}</span>
          </div>
        </div>
      </div>
    </div>
  </UPageSection>
</template>
