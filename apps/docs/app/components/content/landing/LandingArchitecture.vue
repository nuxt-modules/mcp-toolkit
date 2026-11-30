<script setup lang="ts">
interface AuthStage {
  id: string
  step: string
  label: string
  status: string
  detail: string
  icon: string
}

defineProps<{
  to?: string
  linkLabel?: string
  href?: string
  hrefLabel?: string
}>()

const authStages: readonly AuthStage[] = [
  {
    id: 'challenge',
    step: '01',
    label: 'Discovery challenge',
    status: '401 WWW-Authenticate',
    detail: 'Unauthenticated clients receive RFC 9728 metadata so Claude, Cursor, or VS Code starts sign-in automatically.',
    icon: 'i-lucide-key-round',
  },
  {
    id: 'oauth',
    step: '02',
    label: 'OAuth 2.1 or service token',
    status: 'JWT / Service token',
    detail: 'Verify JWTs with Better Auth, Clerk, Okta, or WorkOS adapters, or accept scoped service tokens for CI and agents.',
    icon: 'i-lucide-shield-check',
  },
  {
    id: 'authorize',
    step: '03',
    label: 'Server policy',
    status: '403 Forbidden',
    detail: 'Run authorize({ sub }) in server/mcp-admin/index.ts on every request so revoked team members lose access immediately.',
    icon: 'i-lucide-user-check',
  },
  {
    id: 'scopes',
    step: '04',
    label: 'Per-tool scopes',
    status: '403 insufficient_scope',
    detail: 'Require scopes such as admin:analytics or admin:chats on each tool and prompt before any handler runs.',
    icon: 'i-lucide-lock',
  },
] as const

const providers = ['Better Auth', 'Clerk', 'Okta', 'WorkOS', 'Service tokens'] as const

const activeStageIndex = ref(1)
const activeStage = computed(() => authStages[activeStageIndex.value] ?? authStages[0]!)
</script>

<template>
  <UPageSection
    :ui="{
      root: 'border-t border-default bg-muted/25 dark:bg-muted/15',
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

    <div class="flex flex-col gap-6">
      <!-- Two isolated server lanes modeled on nuxt.com -->
      <div class="grid grid-cols-1 lg:grid-cols-12 border border-default bg-default">
        <!-- Lane 1: Public /mcp -->
        <div class="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-default p-5 flex flex-col justify-between gap-5">
          <div>
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono text-xs font-semibold text-highlighted">/mcp</span>
              <span class="border border-default bg-muted/50 px-2 py-0.5 font-mono text-[11px] text-muted">
                Public
              </span>
            </div>
            <p class="mt-2 font-mono text-xs text-dimmed">
              server/mcp/
            </p>
            <p class="mt-3 text-sm text-muted leading-relaxed">
              Scans only its own directory. Private admin definitions never enter this catalog or leak their names.
            </p>
          </div>

          <div class="space-y-2 border-t border-default pt-4 font-mono text-xs">
            <div class="flex items-center justify-between border border-default bg-muted/30 px-3 py-2">
              <span class="text-highlighted">tools/search-docs.ts</span>
              <span class="text-primary">200</span>
            </div>
            <div class="flex items-center justify-between border border-default bg-muted/30 px-3 py-2">
              <span class="text-highlighted">tools/get-page.ts</span>
              <span class="text-primary">200</span>
            </div>
          </div>
        </div>

        <!-- Lane 2: Private /mcp/admin with 4-stage OAuth 2.1 gate -->
        <div class="lg:col-span-8 p-5 flex flex-col justify-between gap-5">
          <div>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-2.5">
                <span class="font-mono text-xs font-semibold text-highlighted">/mcp/admin</span>
                <span class="font-mono text-xs text-dimmed">server/mcp-admin/</span>
              </div>
              <span class="inline-flex items-center gap-1.5 border border-primary/40 bg-primary/8 px-2 py-0.5 font-mono text-[11px] text-primary">
                <UIcon
                  name="i-lucide-lock"
                  class="size-3"
                />
                OAuth 2.1 + Scopes
              </span>
            </div>

            <!-- 4-step interactive access control pipeline -->
            <div
              class="mt-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2"
              role="group"
              aria-label="OAuth 2.1 access control layers"
            >
              <button
                v-for="(stage, index) in authStages"
                :key="stage.id"
                type="button"
                :aria-pressed="activeStageIndex === index"
                class="group relative flex flex-col justify-between border p-3 text-left transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                :class="activeStageIndex === index
                  ? 'border-primary bg-primary/8 dark:bg-primary/10'
                  : 'border-default bg-muted/20 hover:border-accented hover:bg-muted/40'"
                @click="activeStageIndex = index"
                @mouseenter="activeStageIndex = index"
              >
                <div class="flex items-center justify-between gap-2">
                  <span class="font-mono text-[11px] text-dimmed">{{ stage.step }}</span>
                  <UIcon
                    :name="stage.icon"
                    class="size-4 transition-colors motion-reduce:transition-none"
                    :class="activeStageIndex === index ? 'text-primary' : 'text-muted group-hover:text-highlighted'"
                  />
                </div>
                <div class="mt-3 text-xs font-semibold text-highlighted">
                  {{ stage.label }}
                </div>
              </button>
            </div>

            <!-- Stage detail readout -->
            <div class="mt-3 border border-default bg-muted/35 p-3.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-xs font-semibold text-highlighted">
                  {{ activeStage.step }}. {{ activeStage.label }}
                </span>
                <span class="font-mono text-[11px] text-primary">
                  {{ activeStage.status }}
                </span>
              </div>
              <p class="mt-1.5 text-sm text-muted leading-relaxed">
                {{ activeStage.detail }}
              </p>
            </div>
          </div>

          <!-- Provider adapters strip -->
          <div class="flex flex-wrap items-center justify-between gap-3 border-t border-default pt-4">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="mr-1 font-mono text-[11px] text-dimmed">Adapters:</span>
              <span
                v-for="provider in providers"
                :key="provider"
                class="border border-default bg-muted/30 px-2 py-0.5 font-mono text-[11px]"
                :class="provider === 'Better Auth' ? 'border-primary/40 text-highlighted' : 'text-muted'"
              >
                {{ provider }}
              </span>
            </div>
            <span class="font-mono text-[11px] text-dimmed">
              defineMcpServer({ oauth, authorize })
            </span>
          </div>
        </div>
      </div>

      <!-- Real-world adoption callout: nuxt.com -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border border-default bg-default px-5 py-4">
        <div class="flex items-start gap-3">
          <UIcon
            name="i-lucide-git-branch"
            class="mt-0.5 size-5 shrink-0 text-primary"
          />
          <div>
            <div class="text-sm font-semibold text-highlighted">
              Adopting 1.0 on nuxt.com
            </div>
            <p class="mt-0.5 text-sm text-muted">
              nuxt.com is adopting the 1.0 beta for its public docs endpoint (<code class="font-mono text-xs text-highlighted">/mcp</code>) and its Better Auth-protected admin server (<code class="font-mono text-xs text-highlighted">/mcp/admin</code>).
            </p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2 shrink-0">
          <UButton
            v-if="to"
            :to="to"
            :label="linkLabel || 'Read the walkthrough'"
            size="sm"
            color="neutral"
            variant="outline"
            trailing-icon="i-lucide-arrow-right"
          />
          <UButton
            v-if="href"
            :to="href"
            :label="hrefLabel || 'nuxt/nuxt.com#2567'"
            target="_blank"
            size="sm"
            color="neutral"
            variant="ghost"
            icon="i-lucide-git-pull-request"
          />
        </div>
      </div>
    </div>
  </UPageSection>
</template>
