<script setup lang="ts">
type Actor = 'app' | 'server' | 'client'
type Owner = 'toolkit' | 'app' | 'client'

interface FlowStep {
  id: number
  title: string
  message: string
  owner: Owner
  from: Actor
  to: Actor
  requestLine: string
  responseLine: string
  detail: string
}

const actors: { id: Actor, label: string, hint: string, icon: string }[] = [
  { id: 'app', label: 'Your app', hint: 'calls emit()', icon: 'i-lucide-app-window' },
  { id: 'server', label: 'Your MCP server', hint: 'toolkit', icon: 'i-lucide-server' },
  { id: 'client', label: 'MCP client', hint: 'ChatGPT · eve', icon: 'i-lucide-messages-square' },
]

// Centre of each actor's column, as a share of the stage width.
const position: Record<Actor, number> = { app: 100 / 6, server: 50, client: 500 / 6 }

const owners: Record<Owner, { label: string, text: string, bg: string, soft: string, border: string }> = {
  toolkit: {
    label: 'Handled by toolkit',
    text: 'text-emerald-600 dark:text-emerald-400',
    bg: 'bg-emerald-500',
    soft: 'bg-emerald-500/10',
    border: 'border-emerald-500/50',
  },
  app: {
    label: 'Your code',
    text: 'text-amber-600 dark:text-amber-400',
    bg: 'bg-amber-500',
    soft: 'bg-amber-500/10',
    border: 'border-amber-500/50',
  },
  client: {
    label: 'The client',
    text: 'text-sky-600 dark:text-sky-400',
    bg: 'bg-sky-500',
    soft: 'bg-sky-500/10',
    border: 'border-sky-500/50',
  },
}

const steps: FlowStep[] = [
  {
    id: 1,
    title: 'The user asks to be notified',
    message: 'events/subscribe',
    owner: 'toolkit',
    from: 'client',
    to: 'server',
    requestLine: 'events/subscribe { name: "deploy.finished", arguments: { project: "web" }, delivery: { url, secret } }',
    responseLine: '{ id, refreshBefore } · subscription stored',
    detail: '"Tell me when web finishes deploying." The client subscribes once with a callback URL. The toolkit checks auth, scopes and your authorize hook, then stores the subscription.',
  },
  {
    id: 2,
    title: 'The callback is verified',
    message: 'challenge',
    owner: 'toolkit',
    from: 'server',
    to: 'client',
    requestLine: 'POST <callback> { "type": "verification", "challenge": "…" } (signed)',
    responseLine: '200 OK · challenge echoed back',
    detail: 'Before the first delivery, the toolkit proves the URL belongs to the subscriber. Nothing is sent to a URL that fails this check.',
  },
  {
    id: 3,
    title: 'Something happens in your app',
    message: 'emit()',
    owner: 'app',
    from: 'app',
    to: 'server',
    requestLine: 'deployFinished.emit({ eventId: "dpl_42", data: { project: "web", status: "ready" } })',
    responseLine: 'payload validated · match() picks the subscribers',
    detail: 'Call emit() where your app learns about the event: an upstream webhook, a database write, a job finishing. Wrap it in event.waitUntil() on serverless hosts.',
  },
  {
    id: 4,
    title: 'The webhook is delivered',
    message: 'signed POST',
    owner: 'toolkit',
    from: 'server',
    to: 'client',
    requestLine: 'POST <callback> · webhook-id · webhook-signature · X-MCP-Subscription-Id',
    responseLine: '2xx delivered · otherwise retried for 15 minutes',
    detail: 'Each matching subscriber gets a signed Standard Webhooks POST. Failed deliveries are stored and retried by a scheduled task.',
  },
  {
    id: 5,
    title: 'The agent wakes up',
    message: 'agent turn',
    owner: 'client',
    from: 'client',
    to: 'client',
    requestLine: 'Agent runs with the occurrence and the instructions given at subscribe time',
    responseLine: '"Deployment dpl_42 of web is ready."',
    detail: 'Nobody has to ask again: the client starts the agent turn itself. In ChatGPT, the result is posted in the chat that subscribed.',
  },
]

const activeStep = ref(1)
const playing = ref(false)
let timer: ReturnType<typeof setInterval> | undefined

const current = computed(() => steps.find(step => step.id === activeStep.value) ?? steps[0]!)
const travel = computed(() => {
  const from = position[current.value.from]
  const to = position[current.value.to]
  return { from, to, left: Math.min(from, to), width: Math.abs(to - from), reverse: to < from }
})

function isInvolved(actor: Actor) {
  return current.value.from === actor || current.value.to === actor
}

function stopPlayback() {
  playing.value = false
  if (timer) {
    clearInterval(timer)
    timer = undefined
  }
}

function startPlayback() {
  stopPlayback()
  playing.value = true
  timer = setInterval(() => {
    activeStep.value = activeStep.value >= steps.length ? 1 : activeStep.value + 1
  }, 4200)
}

function togglePlayback() {
  if (playing.value) stopPlayback()
  else startPlayback()
}

function selectStep(id: number) {
  stopPlayback()
  activeStep.value = id
}

onMounted(() => {
  if (typeof window !== 'undefined' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    startPlayback()
  }
})

onBeforeUnmount(() => {
  stopPlayback()
})
</script>

<template>
  <figure
    role="figure"
    aria-label="Five-step MCP Events webhook flow between your app, your MCP server, and an MCP client"
    class="not-prose my-6 border border-default bg-default"
  >
    <div class="flex items-center justify-between gap-2 border-b border-default bg-elevated/60 px-4 py-2.5">
      <div class="flex items-center gap-2 font-mono text-xs text-muted">
        <UIcon
          name="i-lucide-radio"
          class="size-3.5 text-primary"
        />
        <span>MCP Events · webhook delivery</span>
      </div>
      <button
        type="button"
        class="inline-flex items-center gap-1 border border-default bg-default px-2 h-6 font-mono text-[11px] text-muted hover:text-highlighted cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
        :aria-label="playing ? 'Pause flow animation' : 'Play flow animation'"
        @click="togglePlayback"
      >
        <UIcon
          :name="playing ? 'i-lucide-pause' : 'i-lucide-play'"
          class="size-3"
        />
        <span>{{ playing ? 'Pause' : 'Play' }}</span>
      </button>
    </div>

    <!-- Stage: the three actors and the message travelling between them -->
    <div class="border-b border-default bg-muted/20 px-2 pt-5 pb-4 sm:px-4">
      <div class="grid grid-cols-3">
        <div
          v-for="actor in actors"
          :key="actor.id"
          class="px-1.5 sm:px-3"
        >
          <div
            class="flex flex-col items-center gap-1.5 border px-2 py-3 text-center transition-colors duration-300 motion-reduce:transition-none"
            :class="isInvolved(actor.id)
              ? [owners[current.owner].border, owners[current.owner].soft]
              : 'border-default bg-default'"
          >
            <UIcon
              :name="actor.icon"
              class="size-5 transition-colors duration-300 motion-reduce:transition-none"
              :class="isInvolved(actor.id) ? owners[current.owner].text : 'text-muted'"
            />
            <div class="text-xs font-semibold text-highlighted leading-tight">
              {{ actor.label }}
            </div>
            <div class="hidden sm:block font-mono text-[10px] text-muted">
              {{ actor.hint }}
            </div>
          </div>
        </div>
      </div>

      <div
        class="relative mt-4 h-12"
        aria-hidden="true"
      >
        <!-- Rail between the outer actors, with a node under each one -->
        <div
          class="absolute top-3 h-px bg-zinc-300 dark:bg-zinc-700"
          :style="{ left: `${position.app}%`, right: `${100 - position.client}%` }"
        />
        <span
          v-for="actor in actors"
          :key="actor.id"
          class="absolute top-3 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 transition-colors duration-300 motion-reduce:transition-none"
          :class="isInvolved(actor.id)
            ? [owners[current.owner].bg, 'border-transparent']
            : 'border-zinc-300 bg-default dark:border-zinc-700'"
          :style="{ left: `${position[actor.id]}%` }"
        />

        <template v-if="travel.width > 0">
          <div
            class="absolute top-3 h-0.5 -translate-y-1/2 events-dash"
            :class="[owners[current.owner].text, travel.reverse ? 'events-dash-reverse' : '']"
            :style="{ left: `${travel.left}%`, width: `${travel.width}%` }"
          />
          <span
            :key="current.id"
            class="events-packet absolute top-3 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-4 ring-default"
            :class="owners[current.owner].bg"
            :style="{ '--from': `${travel.from}%`, '--to': `${travel.to}%`, 'left': `${travel.to}%` }"
          />
        </template>
        <span
          v-else
          :key="current.id"
          class="absolute top-3 size-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 events-ring"
          :class="owners[current.owner].border"
          :style="{ left: `${travel.from}%` }"
        />

        <span
          class="absolute top-7 -translate-x-1/2 whitespace-nowrap border px-1.5 py-0.5 font-mono text-[10px]"
          :class="[owners[current.owner].border, owners[current.owner].soft, owners[current.owner].text]"
          :style="{ left: `${travel.left + travel.width / 2}%` }"
        >
          {{ current.message }}
        </span>
      </div>
    </div>

    <!-- Steps -->
    <ol class="divide-y divide-default">
      <li
        v-for="step in steps"
        :key="step.id"
      >
        <button
          type="button"
          class="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors duration-200 motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          :class="activeStep === step.id ? owners[step.owner].soft : 'hover:bg-muted/30'"
          :aria-expanded="activeStep === step.id"
          @click="selectStep(step.id)"
        >
          <span
            class="inline-flex size-5 shrink-0 items-center justify-center font-mono text-[11px] font-semibold"
            :class="activeStep === step.id ? [owners[step.owner].bg, 'text-white dark:text-zinc-950'] : 'border border-default bg-default text-muted'"
          >
            {{ step.id }}
          </span>
          <span
            class="min-w-0 flex-1 truncate text-xs"
            :class="activeStep === step.id ? 'font-semibold text-highlighted' : 'text-default'"
          >
            {{ step.title }}
          </span>
          <span
            class="hidden shrink-0 font-mono text-[10px] sm:inline"
            :class="activeStep === step.id ? owners[step.owner].text : 'text-muted'"
          >
            {{ owners[step.owner].label }}
          </span>
        </button>

        <div
          v-if="activeStep === step.id"
          class="space-y-2 border-t border-default bg-muted/35 px-4 py-3"
        >
          <div class="space-y-1 overflow-x-auto border border-default bg-default p-2.5 font-mono text-xs">
            <div class="whitespace-nowrap text-default">
              <span class="select-none text-muted">→ </span>{{ step.requestLine }}
            </div>
            <div class="whitespace-nowrap text-primary">
              <span class="select-none text-muted">← </span>{{ step.responseLine }}
            </div>
          </div>
          <p class="text-xs text-muted">
            {{ step.detail }}
          </p>
        </div>
      </li>
    </ol>
  </figure>
</template>

<style scoped>
.events-dash {
  background-image: repeating-linear-gradient(90deg, currentColor 0 6px, transparent 6px 12px);
}

@media (prefers-reduced-motion: no-preference) {
  .events-dash {
    animation: events-dash 0.8s linear infinite;
  }

  .events-dash-reverse {
    animation-direction: reverse;
  }

  .events-packet {
    animation: events-travel 1.6s ease-in-out infinite;
  }

  .events-ring {
    animation: events-ring 1.6s ease-out infinite;
  }
}

@keyframes events-dash {
  from {
    background-position: 0 0;
  }
  to {
    background-position: 12px 0;
  }
}

@keyframes events-travel {
  0% {
    left: var(--from);
    opacity: 0;
  }
  15% {
    opacity: 1;
  }
  80% {
    left: var(--to);
    opacity: 1;
  }
  100% {
    left: var(--to);
    opacity: 0;
  }
}

@keyframes events-ring {
  from {
    scale: 0.6;
    opacity: 1;
  }
  to {
    scale: 1.6;
    opacity: 0;
  }
}
</style>
