<script setup lang="ts">
const items = [
  {
    id: 'tools',
    label: 'Tools',
    file: 'server/mcp/tools/calculate-total.ts',
    endpoint: 'POST /mcp',
    method: 'tools/call',
    guarantee: 'Zod input → JSON Schema · Typed output',
    stepNote: 'Input validated against Zod schema',
    latency: '8 ms',
    status: '200 OK',
    isError: false,
    request: `{\n  "jsonrpc": "2.0",\n  "method": "tools/call",\n  "params": {\n    "name": "calculate-total",\n    "arguments": { "values": [19, 23, 8] }\n  }\n}`,
    response: `{\n  "structuredContent": { "total": 50 },\n  "isError": false\n}`,
    icon: 'i-lucide-wrench',
  },
  {
    id: 'resources',
    label: 'Resources',
    file: 'server/mcp/resources/guide.ts',
    endpoint: 'POST /mcp',
    method: 'resources/read',
    guarantee: 'RFC 6570 URI template matched automatically',
    stepNote: 'Template docs://guides/{slug} resolved',
    latency: '5 ms',
    status: '200 OK',
    isError: false,
    request: `{\n  "jsonrpc": "2.0",\n  "method": "resources/read",\n  "params": { "uri": "docs://guides/oauth" }\n}`,
    response: `{\n  "contents": [{\n    "uri": "docs://guides/oauth",\n    "mimeType": "text/markdown",\n    "text": "# OAuth 2.1\\nVerify JWT tokens..."\n  }]\n}`,
    icon: 'i-lucide-file-text',
  },
  {
    id: 'prompts',
    label: 'Prompts',
    file: 'server/mcp/prompts/weekly-digest.ts',
    endpoint: 'POST /mcp',
    method: 'prompts/get',
    guarantee: 'Scope admin:analytics verified before execution',
    stepNote: 'Token scopes checked · arguments coerced',
    latency: '4 ms',
    status: '200 OK',
    isError: false,
    request: `{\n  "jsonrpc": "2.0",\n  "method": "prompts/get",\n  "params": {\n    "name": "weekly-digest",\n    "arguments": { "sinceDays": "7" }\n  }\n}`,
    response: `{\n  "messages": [{\n    "role": "user",\n    "content": {\n      "type": "text",\n      "text": "Summarize feedback and traffic for the last 7 days."\n    }\n  }]\n}`,
    icon: 'i-lucide-message-square-code',
  },
  {
    id: 'servers',
    label: 'Servers & OAuth',
    file: 'server/mcp-admin/index.ts',
    endpoint: 'POST /mcp/admin',
    method: 'tools/list',
    guarantee: 'Isolated catalog · Better Auth JWKS verified',
    stepNote: 'Missing Bearer token · RFC 9728 metadata advertised',
    latency: '2 ms',
    status: '401 Auth',
    isError: true,
    request: `{\n  "jsonrpc": "2.0",\n  "method": "tools/list"\n}`,
    response: `WWW-Authenticate: Bearer\n  resource_metadata="/.well-known/oauth-protected-resource"\n\n// Client launches OAuth 2.1 sign-in flow automatically`,
    icon: 'i-lucide-shield-check',
  },
] as const

const activeTab = ref(0)
const replayTick = ref(0)
const activeItem = computed(() => items[activeTab.value] ?? items[0]!)

function selectTab(index: number) {
  activeTab.value = index
  replayTick.value++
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
    <template #headline>
      <span class="font-mono text-xs uppercase tracking-[0.1em] text-primary">
        01 / Zero-boilerplate discovery
      </span>
    </template>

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

    <div class="border border-default bg-default">
      <!-- Top architectural file tab bar -->
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-muted/25">
        <div
          class="flex items-center overflow-x-auto"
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
            class="group relative inline-flex items-center gap-2 border-r border-default px-4 py-3 text-xs font-medium whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
            :class="activeTab === index
              ? 'bg-default text-highlighted'
              : 'text-muted hover:text-highlighted hover:bg-muted/30'"
            @click="selectTab(index)"
            @keydown="onTabKeydown($event, index)"
          >
            <UIcon
              :name="item.icon"
              class="size-3.5 shrink-0"
              :class="activeTab === index ? 'text-primary' : 'text-dimmed group-hover:text-muted'"
            />
            <span>{{ item.label }}</span>
            <span
              v-if="activeTab === index"
              aria-hidden="true"
              class="absolute inset-x-0 bottom-0 h-0.5 bg-primary"
            />
          </button>
        </div>

        <div class="hidden md:flex items-center gap-2.5 px-4 font-mono text-[11px] text-dimmed">
          <span>{{ activeItem.file }}</span>
          <span class="text-default">·</span>
          <span class="text-highlighted">{{ activeItem.endpoint }}</span>
        </div>
      </div>

      <!-- Split workbench: left SSR code, right live MCP wire inspector -->
      <div class="grid grid-cols-1 lg:grid-cols-[minmax(0,1.18fr)_minmax(0,0.82fr)]">
        <div class="min-w-0 flex flex-col justify-between">
          <div class="lg:min-h-[388px] bg-default">
            <div
              id="landing-code-panel-tools"
              role="tabpanel"
              aria-labelledby="landing-code-tab-tools"
              :hidden="activeTab !== 0"
              class="*:my-0 [&_pre]:!border-0 [&_pre]:!my-0 [&_pre]:!bg-transparent"
            >
              <slot name="tools" />
            </div>
            <div
              id="landing-code-panel-resources"
              role="tabpanel"
              aria-labelledby="landing-code-tab-resources"
              :hidden="activeTab !== 1"
              class="*:my-0 [&_pre]:!border-0 [&_pre]:!my-0 [&_pre]:!bg-transparent"
            >
              <slot name="resources" />
            </div>
            <div
              id="landing-code-panel-prompts"
              role="tabpanel"
              aria-labelledby="landing-code-tab-prompts"
              :hidden="activeTab !== 2"
              class="*:my-0 [&_pre]:!border-0 [&_pre]:!my-0 [&_pre]:!bg-transparent"
            >
              <slot name="prompts" />
            </div>
            <div
              id="landing-code-panel-servers"
              role="tabpanel"
              aria-labelledby="landing-code-tab-servers"
              :hidden="activeTab !== 3"
              class="*:my-0 [&_pre]:!border-0 [&_pre]:!my-0 [&_pre]:!bg-transparent"
            >
              <slot name="servers" />
            </div>
          </div>

          <div class="flex items-center justify-between gap-3 border-t border-default bg-muted/15 px-4 py-2.5 font-mono text-[11px] text-muted">
            <span class="truncate">{{ activeItem.guarantee }}</span>
            <span class="shrink-0 text-dimmed">Auto-discovered</span>
          </div>
        </div>

        <div class="min-w-0 border-t lg:border-t-0 lg:border-l border-default bg-muted/20 flex flex-col justify-between">
          <div class="flex items-center justify-between gap-2 border-b border-default px-4 py-2.5">
            <div class="flex items-center gap-2 font-mono text-[11px]">
              <span class="size-1.5 bg-primary" />
              <span class="uppercase tracking-[0.06em] text-dimmed">AI Client Wire</span>
              <span class="text-highlighted">{{ activeItem.method }}</span>
            </div>

            <button
              type="button"
              class="inline-flex items-center gap-1 border border-default bg-default px-2 py-0.5 font-mono text-[11px] text-muted hover:text-highlighted hover:border-primary/50 transition-colors motion-reduce:transition-none cursor-pointer"
              @click="replayTick++"
            >
              <UIcon
                name="i-lucide-rotate-cw"
                class="size-3"
              />
              <span>Replay</span>
            </button>
          </div>

          <div
            :key="`${activeItem.id}-${replayTick}`"
            class="p-4 sm:p-5 space-y-3 lp-wire-enter"
          >
            <div class="border border-default bg-default p-3.5 space-y-2">
              <div class="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em] text-dimmed">
                <span>Request</span>
                <span>JSON-RPC 2.0</span>
              </div>
              <pre class="font-mono text-[11.5px] leading-relaxed text-muted overflow-x-auto"><code>{{ activeItem.request }}</code></pre>
            </div>

            <div class="flex items-center gap-2 px-1 font-mono text-[11px] text-dimmed">
              <UIcon
                name="i-lucide-arrow-down"
                class="size-3.5 shrink-0 text-primary"
              />
              <span class="truncate">{{ activeItem.stepNote }}</span>
            </div>

            <div class="border border-default bg-default p-3.5 space-y-2">
              <div class="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.08em]">
                <span class="text-dimmed">Response</span>
                <span
                  class="px-1.5 py-0.5 border"
                  :class="activeItem.isError
                    ? 'border-warning/50 bg-warning/10 text-warning'
                    : 'border-primary/40 bg-primary/10 text-primary'"
                >
                  {{ activeItem.status }}
                </span>
              </div>
              <pre class="font-mono text-[11.5px] leading-relaxed text-highlighted overflow-x-auto"><code>{{ activeItem.response }}</code></pre>
            </div>
          </div>

          <div class="flex items-center justify-between gap-2 border-t border-default bg-muted/15 px-4 py-2.5 font-mono text-[11px] text-dimmed">
            <span>Streamable HTTP</span>
            <span class="tabular-nums text-muted">{{ activeItem.latency }}</span>
          </div>
        </div>
      </div>
    </div>
  </UPageSection>
</template>
