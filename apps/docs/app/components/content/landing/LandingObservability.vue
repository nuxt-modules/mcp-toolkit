<script setup lang="ts">
defineProps<{
  to?: string
  linkLabel?: string
}>()

const views = [
  { id: 'trace', label: 'OpenTelemetry trace', icon: 'i-lucide-chart-no-axes-gantt' },
  { id: 'event', label: 'evlog wide event', icon: 'i-lucide-scroll-text' },
] as const
const activeView = ref<'event' | 'trace'>('trace')

// The trace plays once when it scrolls into view; switching back to it or Replay plays it again.
const MS_PER_PERCENT = 22
const panel = useTemplateRef('panel')
const run = ref(0)
const playing = ref(false)
const settled = computed(() => run.value > 0 && !playing.value)
let finished: ReturnType<typeof setTimeout> | undefined

function play() {
  clearTimeout(finished)
  run.value++
  playing.value = true
  finished = setTimeout(() => (playing.value = false), 100 * MS_PER_PERCENT)
}

function show(view: 'event' | 'trace') {
  activeView.value = view
  if (view === 'trace') play()
}

let observer: IntersectionObserver | undefined

onMounted(() => {
  observer = new IntersectionObserver(([entry]) => {
    if (!entry?.isIntersecting) return
    play()
    observer?.disconnect()
  }, { threshold: 0.4 })
  if (panel.value) observer.observe(panel.value)
})

onBeforeUnmount(() => {
  observer?.disconnect()
  clearTimeout(finished)
})

const lifecycle = [
  { icon: 'i-lucide-arrow-down-to-line', title: 'Requests', description: 'Method, session, protocol version, client, HTTP status, duration.' },
  { icon: 'i-lucide-key-round', title: 'Auth decisions', description: 'Authentication, authorize denials, and missing scopes, with the subject.' },
  { icon: 'i-lucide-wrench', title: 'Tool, resource & prompt calls', description: 'Name, group, tags, arguments, result, and duration of every call.' },
  { icon: 'i-lucide-circle-alert', title: 'Outcomes', description: 'success, tool_error, error, refused, cancelled, or input_required.' },
  { icon: 'i-lucide-eye-off', title: 'Redaction built in', description: 'Arguments and results are opt-in and pass through your redact rules.' },
  { icon: 'i-lucide-feather', title: 'Zero cost when unused', description: 'Same events on h3-mcp and the SDK engine. No observers, no wrapping.' },
] as const

const integrations = ['evlog', 'OpenTelemetry', 'Sentry', 'Datadog', 'Pino', 'your own metrics'] as const

// Offsets and widths in percent of the client's 42 ms call.
const spans = [
  { name: 'claude-code tools/call', detail: 'client span, from traceparent', start: 0, width: 100, depth: 0, status: 'error' },
  { name: 'tools/call refund', detail: 'gen_ai.tool.name refund', start: 8, width: 88, depth: 1, status: 'error' },
  { name: 'db.query orders', detail: 'your span, nested', start: 12, width: 52, depth: 2, status: 'ok' },
  { name: 'payments.refund', detail: 'your span, status ERROR', start: 68, width: 26, depth: 2, status: 'error' },
] as const

const attributes = [
  ['mcp.method.name', 'tools/call'],
  ['gen_ai.tool.name', 'refund'],
  ['gen_ai.operation.name', 'execute_tool'],
  ['jsonrpc.request.id', '7'],
  ['mcp.protocol.version', '2026-07-28'],
  ['error.type', 'RefundWindowClosed'],
] as const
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

    <div class="border-t border-l border-default">
      <div class="grid grid-cols-1 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <ul class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 border-r border-b border-default">
          <li
            v-for="item in lifecycle"
            :key="item.title"
            class="flex items-start gap-3 border-b last:border-b-0 sm:[&:nth-last-child(2)]:border-b-0 lg:[&:nth-last-child(2)]:border-b border-default px-5 py-3.5"
          >
            <UIcon
              :name="item.icon"
              class="mt-0.5 size-4 shrink-0 text-primary"
            />
            <div class="min-w-0">
              <div class="text-sm font-semibold text-highlighted">
                {{ item.title }}
              </div>
              <p class="text-xs text-muted leading-relaxed">
                {{ item.description }}
              </p>
            </div>
          </li>
        </ul>

        <div
          ref="panel"
          class="min-w-0 flex flex-col border-r border-b border-default"
        >
          <div class="flex items-center justify-between gap-2 border-b border-default bg-muted/40 px-3.5 py-2">
            <div
              class="flex items-center gap-1 overflow-x-auto"
              role="tablist"
              aria-label="Observability output"
            >
              <button
                v-for="view in views"
                :key="view.id"
                type="button"
                role="tab"
                :aria-selected="activeView === view.id"
                class="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none cursor-pointer"
                :class="activeView === view.id
                  ? 'bg-default text-highlighted border border-default'
                  : 'text-muted hover:text-highlighted border border-transparent'"
                @click="show(view.id)"
              >
                <UIcon
                  :name="view.icon"
                  class="size-3.5"
                />
                {{ view.label }}
              </button>
            </div>
            <span
              class="hidden sm:inline-flex items-center gap-1.5 font-mono text-[11px] truncate"
              :class="settled ? 'text-error' : 'text-muted'"
            >
              <span
                class="size-1.5"
                :class="settled ? 'bg-error' : 'bg-primary animate-pulse motion-reduce:animate-none'"
              />
              {{ settled ? 'tools/call refund · error · 42 ms' : 'tools/call refund · running…' }}
            </span>
          </div>

          <div class="flex-1 bg-muted/10">
            <div
              v-show="activeView === 'event'"
              role="tabpanel"
              class="*:my-0 [&_pre]:!border-0 [&_pre]:!my-0"
            >
              <slot name="event" />
            </div>

            <div
              v-show="activeView === 'trace'"
              :key="run"
              role="tabpanel"
              class="trace p-4 space-y-3 sm:space-y-1.5 font-mono text-[11px]"
              :class="{ 'trace-idle': run === 0 }"
            >
              <div
                v-for="span in spans"
                :key="span.name"
                class="grid grid-cols-1 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] items-center gap-x-3 gap-y-1"
              >
                <div
                  class="min-w-0 trace-label"
                  :style="{ paddingLeft: `${span.depth * 0.9}rem`, animationDelay: `${span.start * MS_PER_PERCENT}ms` }"
                >
                  <div
                    class="truncate"
                    :class="span.status === 'error' ? 'text-error' : 'text-highlighted'"
                  >
                    {{ span.name }}
                  </div>
                  <div class="truncate text-dimmed">
                    {{ span.detail }}
                  </div>
                </div>
                <div class="relative h-4 bg-muted/30">
                  <div
                    class="trace-bar absolute inset-y-0"
                    :class="span.status === 'error' ? 'bg-error/70' : 'bg-primary/70'"
                    :style="{
                      left: `${span.start}%`,
                      width: `${span.width}%`,
                      animationDelay: `${span.start * MS_PER_PERCENT}ms`,
                      animationDuration: `${span.width * MS_PER_PERCENT}ms`,
                    }"
                  />
                </div>
              </div>

              <dl
                class="trace-attributes mt-4 grid grid-cols-1 sm:grid-cols-2 border-t border-l border-default"
                :style="{ animationDelay: `${100 * MS_PER_PERCENT}ms` }"
              >
                <div
                  v-for="[key, value] in attributes"
                  :key="key"
                  class="flex items-center justify-between gap-3 border-r border-b border-default px-3 py-2"
                >
                  <dt class="truncate text-dimmed">
                    {{ key }}
                  </dt>
                  <dd
                    class="truncate"
                    :class="key === 'error.type' ? 'text-error' : 'text-highlighted'"
                  >
                    {{ value }}
                  </dd>
                </div>
              </dl>

              <div class="flex items-start justify-between gap-4 pt-3">
                <p class="font-sans text-xs text-muted leading-relaxed">
                  <code class="font-mono text-highlighted">otel()</code> names each span after the MCP semantic conventions, continues the client's <code class="font-mono text-highlighted">traceparent</code>, and nests your own spans under the call.
                </p>
                <button
                  type="button"
                  class="shrink-0 font-mono text-xs text-muted hover:text-primary transition-colors motion-reduce:transition-none cursor-pointer"
                  @click="play"
                >
                  ↺ Replay
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3 border-r border-b border-default bg-muted/15 px-5 py-3">
        <p class="font-mono text-[11px] text-dimmed">
          Works with
          <template
            v-for="(integration, index) in integrations"
            :key="integration"
          >
            <span v-if="index > 0"> · </span>
            <span class="text-toned">{{ integration }}</span>
          </template>
        </p>
        <NuxtLink
          v-if="to"
          :to="to"
          class="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-primary transition-colors motion-reduce:transition-none"
        >
          <span>{{ linkLabel || 'Read the Observability docs' }}</span>
          <UIcon
            name="i-lucide-arrow-right"
            class="size-3.5 text-primary"
          />
        </NuxtLink>
      </div>
    </div>
  </UPageSection>
</template>

<style scoped>
.trace-bar {
  transform-origin: left;
  animation-name: trace-grow;
  animation-timing-function: linear;
  animation-fill-mode: both;
}

.trace-label,
.trace-attributes {
  animation: trace-fade 240ms ease-out both;
}

.trace-idle .trace-bar,
.trace-idle .trace-label,
.trace-idle .trace-attributes {
  animation-play-state: paused;
}

@keyframes trace-grow {
  from { transform: scaleX(0); }
  to { transform: scaleX(1); }
}

@keyframes trace-fade {
  from { opacity: 0; }
  to { opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .trace-bar,
  .trace-label,
  .trace-attributes {
    animation: none;
  }
}
</style>
