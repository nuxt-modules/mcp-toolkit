<script setup lang="ts">
interface FlowStep {
  id: number
  title: string
  owner: 'toolkit' | 'provider'
  ownerLabel: string
  from: 'client' | 'server' | 'auth'
  to: 'client' | 'server' | 'auth'
  requestLine: string
  responseLine: string
  detail: string
}

const steps: FlowStep[] = [
  {
    id: 1,
    title: 'Unauthenticated call',
    owner: 'toolkit',
    ownerLabel: 'Handled by toolkit',
    from: 'client',
    to: 'server',
    requestLine: 'POST /mcp (no token)',
    responseLine: '401 Unauthorized · WWW-Authenticate: Bearer resource_metadata="…", scope="…"',
    detail: 'The client calls your MCP URL. The toolkit refuses with 401 and points at the protected-resource metadata.',
  },
  {
    id: 2,
    title: 'Discover authorization server',
    owner: 'toolkit',
    ownerLabel: 'Handled by toolkit',
    from: 'client',
    to: 'server',
    requestLine: 'GET /.well-known/oauth-protected-resource/mcp',
    responseLine: '200 OK · { resource, authorization_servers, scopes_supported }',
    detail: 'The client fetches RFC 9728 metadata mounted by the toolkit to learn which authorization server issues tokens.',
  },
  {
    id: 3,
    title: 'Sign in, consent & issue token',
    owner: 'provider',
    ownerLabel: 'Your auth provider',
    from: 'client',
    to: 'auth',
    requestLine: 'Authorize + PKCE at authorization server',
    responseLine: 'Access token (Bearer JWT · aud = resource)',
    detail: 'Your provider (Better Auth, Clerk, Okta, or WorkOS) signs the user in, collects consent, and mints a token bound to your MCP URL.',
  },
  {
    id: 4,
    title: 'Authenticated MCP request',
    owner: 'toolkit',
    ownerLabel: 'Handled by toolkit',
    from: 'client',
    to: 'server',
    requestLine: 'POST /mcp · Authorization: Bearer <token>',
    responseLine: '200 OK · verified claims on event.context.oauth',
    detail: 'The toolkit verifies the token signature, issuer, audience, and expiry, then populates event.context.oauth before any tool runs.',
  },
]

const activeStep = ref(1)
const playing = ref(false)
let timer: ReturnType<typeof setInterval> | undefined

const current = computed(() =>
  steps.find(step => step.id === activeStep.value) ?? steps[0]!,
)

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
  }, 3800)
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
    aria-label="Four-step OAuth 2.1 and RFC 9728 sign-in flow between an MCP client, your Nuxt MCP server, and your authorization server"
    class="not-prose my-6 border border-default bg-default"
  >
    <!-- Header -->
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-elevated/60 px-4 py-2.5">
      <div class="flex items-center gap-2 font-mono text-xs text-muted">
        <UIcon
          name="i-lucide-key-round"
          class="size-3.5 text-primary"
        />
        <span>OAuth 2.1 + RFC 9728 discovery flow</span>
      </div>

      <div class="flex items-center gap-1">
        <button
          v-for="step in steps"
          :key="step.id"
          type="button"
          :aria-pressed="activeStep === step.id"
          :aria-label="`Step ${step.id}: ${step.title}`"
          class="size-6 font-mono text-xs transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          :class="activeStep === step.id
            ? 'bg-primary text-white dark:text-zinc-950 font-semibold'
            : 'border border-default bg-default text-muted hover:text-highlighted'"
          @click="selectStep(step.id)"
        >
          {{ step.id }}
        </button>
        <button
          type="button"
          class="ml-1 inline-flex items-center gap-1 border border-default bg-default px-2 h-6 font-mono text-[11px] text-muted hover:text-highlighted cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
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
    </div>

    <!-- Actor headers -->
    <div class="grid grid-cols-3 border-b border-default text-center text-xs bg-muted/25">
      <div class="px-2 py-2.5 border-r border-default">
        <div class="font-semibold text-highlighted">
          MCP Client
        </div>
        <div class="font-mono text-[10px] text-muted mt-0.5">
          Claude · Cursor · VS Code
        </div>
      </div>
      <div class="px-2 py-2.5 border-r border-default bg-emerald-500/5">
        <div class="font-semibold text-highlighted flex items-center justify-center gap-1.5">
          <span>Nuxt MCP Server</span>
        </div>
        <div class="font-mono text-[10px] text-emerald-700 dark:text-emerald-400 mt-0.5">
          Toolkit (steps 1, 2, 4)
        </div>
      </div>
      <div class="px-2 py-2.5">
        <div class="font-semibold text-highlighted">
          Auth Server
        </div>
        <div class="font-mono text-[10px] text-muted mt-0.5">
          Provider (step 3)
        </div>
      </div>
    </div>

    <!-- Sequence rows -->
    <div class="divide-y divide-default">
      <button
        v-for="step in steps"
        :key="step.id"
        type="button"
        class="w-full text-left px-4 py-2.5 transition-colors duration-200 motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
        :class="activeStep === step.id
          ? step.owner === 'toolkit'
            ? 'bg-emerald-500/8'
            : 'bg-amber-500/8'
          : 'hover:bg-muted/30'"
        @click="selectStep(step.id)"
      >
        <div class="grid grid-cols-12 items-center gap-2">
          <!-- Step index + label -->
          <div class="col-span-12 sm:col-span-5 flex items-center gap-2 min-w-0">
            <span
              class="inline-flex size-5 items-center justify-center font-mono text-[11px] font-semibold shrink-0"
              :class="activeStep === step.id
                ? step.owner === 'toolkit'
                  ? 'bg-emerald-500 text-white dark:text-zinc-950'
                  : 'bg-amber-500 text-white dark:text-zinc-950'
                : 'border border-default bg-default text-muted'"
            >
              {{ step.id }}
            </span>
            <span
              class="text-xs truncate"
              :class="activeStep === step.id ? 'font-semibold text-highlighted' : 'text-default'"
            >
              {{ step.title }}
            </span>
          </div>

          <!-- Directional lane track -->
          <div class="col-span-12 sm:col-span-7">
            <div class="flex items-center gap-2 font-mono text-[11px]">
              <span class="text-muted shrink-0">Client</span>

              <!-- Track from Client to Server (steps 1, 2, 4) or Client to Auth Server (step 3) -->
              <div
                class="relative flex-1 h-4 flex items-center"
                aria-hidden="true"
              >
                <div
                  class="relative flex items-center"
                  :class="step.to === 'auth' ? 'w-full' : 'w-3/5'"
                >
                  <svg
                    class="w-full h-4 overflow-visible"
                    viewBox="0 0 200 16"
                    preserveAspectRatio="none"
                  >
                    <line
                      x1="0"
                      y1="8"
                      x2="200"
                      y2="8"
                      :class="step.owner === 'toolkit' ? 'stroke-emerald-500/30' : 'stroke-amber-500/35'"
                      stroke-width="1.5"
                      vector-effect="non-scaling-stroke"
                    />
                    <line
                      v-if="activeStep === step.id"
                      x1="0"
                      y1="8"
                      x2="200"
                      y2="8"
                      :class="step.owner === 'toolkit' ? 'stroke-emerald-500 oauth-pulse' : 'stroke-amber-500 oauth-pulse'"
                      stroke-width="2"
                      stroke-dasharray="6 14"
                      vector-effect="non-scaling-stroke"
                    />
                  </svg>
                  <span
                    class="size-1.5 shrink-0"
                    :class="activeStep === step.id
                      ? step.owner === 'toolkit'
                        ? 'bg-emerald-500'
                        : 'bg-amber-500'
                      : 'bg-zinc-400 dark:bg-zinc-600'"
                  />
                </div>
              </div>

              <span
                class="shrink-0 text-[10px] px-1.5 py-0.5"
                :class="step.owner === 'toolkit'
                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'"
              >
                {{ step.to === 'auth' ? 'Auth Server' : 'Nuxt MCP' }}
              </span>
            </div>
          </div>
        </div>
      </button>
    </div>

    <!-- Active step HTTP exchange -->
    <div class="border-t border-default bg-muted/35 p-4 space-y-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="grid min-w-0 flex-1 text-xs font-semibold text-highlighted">
          <span
            v-for="step in steps"
            :key="step.id"
            class="col-start-1 row-start-1"
            :class="{ invisible: step.id !== activeStep }"
            :aria-hidden="step.id !== activeStep"
          >Step {{ step.id }}: {{ step.title }}</span>
        </span>
        <span
          class="grid font-mono text-[10px] px-1.5 py-0.5 border"
          :class="current.owner === 'toolkit'
            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
            : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-400'"
        >
          <span
            v-for="step in steps"
            :key="step.id"
            class="col-start-1 row-start-1"
            :class="{ invisible: step.id !== activeStep }"
            :aria-hidden="step.id !== activeStep"
          >{{ step.ownerLabel }}</span>
        </span>
      </div>

      <div class="space-y-1 font-mono text-xs border border-default bg-default p-2.5 overflow-x-auto">
        <div class="text-default whitespace-nowrap">
          <span class="text-muted select-none">→ </span>{{ current.requestLine }}
        </div>
        <div class="text-primary whitespace-nowrap">
          <span class="text-muted select-none">← </span>{{ current.responseLine }}
        </div>
      </div>

      <p class="grid text-xs text-muted">
        <span
          v-for="step in steps"
          :key="step.id"
          class="col-start-1 row-start-1"
          :class="{ invisible: step.id !== activeStep }"
          :aria-hidden="step.id !== activeStep"
        >{{ step.detail }}</span>
      </p>
    </div>
  </figure>
</template>

<style scoped>
@media (prefers-reduced-motion: no-preference) {
  .oauth-pulse {
    animation: oauth-flow 1.4s linear infinite;
  }
}

@keyframes oauth-flow {
  from {
    stroke-dashoffset: 20;
  }
  to {
    stroke-dashoffset: 0;
  }
}
</style>
