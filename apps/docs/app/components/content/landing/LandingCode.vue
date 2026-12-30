<script setup lang="ts">
const items = [
  {
    id: 'tools',
    label: 'Tools',
    file: 'server/mcp/tools/calculate-total.ts',
    description: 'Validate arguments with Zod, Valibot, or ArkType and return typed JSON straight to the model.',
    icon: 'i-lucide-wrench',
  },
  {
    id: 'resources',
    label: 'Resources',
    file: 'server/mcp/resources/guide.ts',
    description: 'Expose files, database records, or dynamic URI patterns that AI clients can read on demand.',
    icon: 'i-lucide-file-text',
  },
  {
    id: 'prompts',
    label: 'Prompts',
    file: 'server/mcp/prompts/weekly-digest.ts',
    description: 'Ship reusable prompt workflows with typed arguments and optional per-prompt OAuth scopes.',
    icon: 'i-lucide-message-square-code',
  },
  {
    id: 'servers',
    label: 'Servers & OAuth',
    file: 'server/mcp-admin/index.ts',
    description: 'Isolate private endpoints with defineMcpServer, OAuth 2.1 adapters, and custom access rules.',
    icon: 'i-lucide-shield-check',
  },
] as const

const activeTab = ref(0)
const activeItem = computed(() => items[activeTab.value] ?? items[0]!)

function onTabKeydown(event: KeyboardEvent, index: number) {
  if (event.key === 'ArrowRight') {
    event.preventDefault()
    activeTab.value = (index + 1) % items.length
  }
  else if (event.key === 'ArrowLeft') {
    event.preventDefault()
    activeTab.value = (index - 1 + items.length) % items.length
  }
}
</script>

<template>
  <UPageSection
    :ui="{
      root: 'border-t border-default bg-default',
      container: 'py-16 sm:py-22 lg:py-26',
      title: 'text-left',
      description: 'text-left',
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
          class="group flex items-start gap-3.5 border-b border-default border-l-2 px-4 py-4 text-left transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          :class="activeTab === index
            ? 'border-l-primary bg-muted/45'
            : 'border-l-transparent hover:bg-muted/25'"
          @click="activeTab = index"
          @keydown="onTabKeydown($event, index)"
        >
          <UIcon
            :name="item.icon"
            class="mt-0.5 size-5 shrink-0 transition-colors duration-150 motion-reduce:transition-none"
            :class="activeTab === index ? 'text-primary' : 'text-muted group-hover:text-highlighted'"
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
              class="px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none cursor-pointer"
              :class="activeTab === index
                ? 'bg-default text-highlighted border border-default'
                : 'text-muted hover:text-highlighted border border-transparent'"
              @click="activeTab = index"
            >
              {{ item.label }}
            </button>
          </div>
          <span class="hidden sm:inline font-mono text-[11px] text-dimmed truncate">
            {{ activeItem.file }}
          </span>
        </div>

        <div class="grid lg:min-h-[380px] bg-muted/10">
          <div
            id="landing-code-panel-tools"
            role="tabpanel"
            aria-labelledby="landing-code-tab-tools"
            :class="{ invisible: activeTab !== 0 }"
            :aria-hidden="activeTab !== 0"
            class="col-start-1 row-start-1 *:my-0 [&_pre]:!border-0 [&_pre]:!my-0"
          >
            <slot name="tools" />
          </div>
          <div
            id="landing-code-panel-resources"
            role="tabpanel"
            aria-labelledby="landing-code-tab-resources"
            :class="{ invisible: activeTab !== 1 }"
            :aria-hidden="activeTab !== 1"
            class="col-start-1 row-start-1 *:my-0 [&_pre]:!border-0 [&_pre]:!my-0"
          >
            <slot name="resources" />
          </div>
          <div
            id="landing-code-panel-prompts"
            role="tabpanel"
            aria-labelledby="landing-code-tab-prompts"
            :class="{ invisible: activeTab !== 2 }"
            :aria-hidden="activeTab !== 2"
            class="col-start-1 row-start-1 *:my-0 [&_pre]:!border-0 [&_pre]:!my-0"
          >
            <slot name="prompts" />
          </div>
          <div
            id="landing-code-panel-servers"
            role="tabpanel"
            aria-labelledby="landing-code-tab-servers"
            :class="{ invisible: activeTab !== 3 }"
            :aria-hidden="activeTab !== 3"
            class="col-start-1 row-start-1 *:my-0 [&_pre]:!border-0 [&_pre]:!my-0"
          >
            <slot name="servers" />
          </div>
        </div>
      </div>
    </div>
  </UPageSection>
</template>
