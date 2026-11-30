<script setup lang="ts">
defineProps<{
  to?: string
  linkLabel?: string
}>()

const signedIn = ref(true)
const activePulse = ref<string | null>(null)
const pulseTick = ref(0)
let pulseTimer: ReturnType<typeof setTimeout> | undefined

function ping(toolId: string) {
  clearTimeout(pulseTimer)
  activePulse.value = toolId
  pulseTick.value += 1
  pulseTimer = setTimeout(() => {
    activePulse.value = null
  }, 650)
}

function toggleAuth() {
  signedIn.value = !signedIn.value
  ping('query-analytics')
}

const adminReadResult = computed(() =>
  signedIn.value
    ? { label: '200 · admin:read', tone: 'text-primary' }
    : { label: '401 · sign in', tone: 'text-amber-500' },
)

const adminWriteResult = computed(() =>
  signedIn.value
    ? { label: '403 · needs admin:write', tone: 'text-amber-500' }
    : { label: '401 · sign in', tone: 'text-amber-500' },
)

onBeforeUnmount(() => {
  clearTimeout(pulseTimer)
})
</script>

<template>
  <UPageSection
    :ui="{
      root: 'border-t border-default bg-default',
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

    <div class="mx-auto w-full max-w-4xl">
      <div class="grid grid-cols-1 md:grid-cols-2 border border-default divide-y md:divide-y-0 md:divide-x divide-default">
        <div class="flex flex-col justify-between gap-6 bg-default p-6">
          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono text-sm font-semibold text-highlighted">/mcp</span>
              <span class="border border-default px-2 py-0.5 font-mono text-xs text-muted">
                Public
              </span>
            </div>
            <p class="font-mono text-xs text-dimmed">
              server/mcp/
            </p>
            <p class="pt-1 text-sm text-muted">
              Open to any AI client. Only scans files in its own folder.
            </p>
          </div>

          <div class="space-y-2 font-mono text-xs">
            <button
              v-for="tool in ['search-docs', 'get-page']"
              :key="tool"
              type="button"
              class="relative flex w-full items-center justify-between overflow-hidden border border-default px-3 py-2 text-left hover:border-primary/50 transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
              @click="ping(tool)"
            >
              <span
                v-if="activePulse === tool"
                :key="pulseTick"
                aria-hidden="true"
                class="pointer-events-none absolute top-0 left-0 h-px w-1/2 bg-gradient-to-r from-transparent via-primary to-transparent lp-packet-sweep"
              />
              <span class="text-highlighted">{{ tool }}</span>
              <span
                class="transition-colors motion-reduce:transition-none"
                :class="activePulse === tool ? 'text-primary' : 'text-muted'"
              >
                {{ activePulse === tool ? '200 OK' : 'open' }}
              </span>
            </button>
          </div>
        </div>

        <div class="flex flex-col justify-between gap-6 bg-default p-6">
          <div class="space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="font-mono text-sm font-semibold text-highlighted">/mcp/admin</span>
              <button
                type="button"
                class="inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-xs transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                :class="signedIn
                  ? 'border-primary/40 bg-primary/10 text-primary hover:border-primary'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-500 hover:border-amber-500'"
                @click="toggleAuth"
              >
                <UIcon
                  :name="signedIn ? 'i-lucide-lock-open' : 'i-lucide-lock'"
                  class="size-3"
                />
                <span>{{ signedIn ? 'Signed in (admin:read)' : 'Signed out' }}</span>
              </button>
            </div>
            <p class="font-mono text-xs text-dimmed">
              server/mcp-admin/
            </p>
            <p class="pt-1 text-sm text-muted">
              Checks OAuth 2.1 sign-in and per-tool scopes before any handler runs.
            </p>
          </div>

          <div class="space-y-2 font-mono text-xs">
            <button
              type="button"
              class="relative flex w-full items-center justify-between overflow-hidden border border-default px-3 py-2 text-left hover:border-primary/50 transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
              @click="ping('query-analytics')"
            >
              <span
                v-if="activePulse === 'query-analytics'"
                :key="pulseTick"
                aria-hidden="true"
                class="pointer-events-none absolute top-0 left-0 h-px w-1/2 bg-gradient-to-r from-transparent via-primary to-transparent lp-packet-sweep"
              />
              <span class="text-highlighted">query-analytics</span>
              <span :class="adminReadResult.tone">{{ adminReadResult.label }}</span>
            </button>

            <button
              type="button"
              class="relative flex w-full items-center justify-between overflow-hidden border border-default px-3 py-2 text-left hover:border-amber-500/50 transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
              @click="ping('manage-users')"
            >
              <span
                v-if="activePulse === 'manage-users'"
                :key="pulseTick"
                aria-hidden="true"
                class="pointer-events-none absolute top-0 left-0 h-px w-1/2 bg-gradient-to-r from-transparent via-amber-500 to-transparent lp-packet-sweep"
              />
              <span class="text-highlighted">manage-users</span>
              <span :class="adminWriteResult.tone">{{ adminWriteResult.label }}</span>
            </button>
          </div>
        </div>
      </div>

      <div class="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
        <span>Works with Better Auth, Clerk, Okta, WorkOS, or service tokens. Toggle sign-in above to test access.</span>
        <NuxtLink
          v-if="to"
          :to="to"
          class="inline-flex items-center gap-1 font-medium text-highlighted hover:text-primary transition-colors motion-reduce:transition-none"
        >
          <span>{{ linkLabel || 'See the multi-server example' }}</span>
          <UIcon
            name="i-lucide-arrow-right"
            class="size-3.5 text-primary"
          />
        </NuxtLink>
      </div>
    </div>
  </UPageSection>
</template>
