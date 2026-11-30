<script setup lang="ts">
const signedIn = ref(true)
const elicitState = ref<'pending' | 'confirmed' | 'cancelled'>('pending')

const oauthProviders = [
  { label: 'Better Auth', icon: 'i-simple-icons-betterauth' },
  { label: 'Clerk', icon: 'i-simple-icons-clerk' },
  { label: 'Okta', icon: 'i-simple-icons-okta' },
  { label: 'WorkOS', icon: 'i-lucide-key-round' },
] as const

const runtimes = [
  { label: 'Cloudflare Workers', icon: 'i-simple-icons-cloudflare' },
  { label: 'Vercel', icon: 'i-simple-icons-vercel' },
  { label: 'Netlify', icon: 'i-simple-icons-netlify' },
  { label: 'Node.js', icon: 'i-simple-icons-nodedotjs' },
  { label: 'Deno', icon: 'i-simple-icons-deno' },
  { label: 'Bun', icon: 'i-simple-icons-bun' },
] as const

const vitestSnippet = `import { createMcpTestClient } from 'nitro-mcp-toolkit/testing'

const client = createMcpTestClient(handler)
const res = await client.callTool('calculate-total', { values: [12, 30] })

expect(res.structuredContent).toEqual({ total: 42 })`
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
        03 / Production architecture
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

    <div class="grid grid-cols-1 lg:grid-cols-12 border-t border-l border-default">
      <!-- Cell 1: Multi-server isolation & OAuth 2.1 -->
      <div class="lg:col-span-7 border-r border-b border-default bg-default p-6 sm:p-7 flex flex-col justify-between gap-6">
        <div class="space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex items-center gap-2">
              <UIcon
                name="i-lucide-shield-check"
                class="size-4 text-primary shrink-0"
              />
              <h3 class="text-base font-semibold text-highlighted">
                Isolated servers &amp; OAuth 2.1
              </h3>
            </div>

            <button
              type="button"
              role="switch"
              :aria-checked="signedIn"
              class="min-w-[178px] shrink-0 inline-flex items-center justify-center gap-2 border px-3 py-1.5 font-mono text-xs transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
              :class="signedIn
                ? 'border-primary/60 bg-primary/10 text-highlighted'
                : 'border-default bg-muted/30 text-muted hover:text-highlighted'"
              @click="signedIn = !signedIn"
            >
              <span
                class="size-1.5"
                :class="signedIn ? 'bg-primary' : 'bg-muted-foreground/50'"
              />
              <span>{{ signedIn ? 'Signed in (admin:read)' : 'Signed out' }}</span>
            </button>
          </div>

          <p class="text-sm text-muted leading-relaxed">
            Serve open tools at <code class="font-mono text-xs text-highlighted">/mcp</code> and lock internal catalogs at <code class="font-mono text-xs text-highlighted">/mcp/admin</code> with JWT verification and per-tool scopes.
          </p>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="border border-default bg-muted/15 p-4 space-y-3">
              <div class="flex items-center justify-between gap-2 border-b border-default pb-2.5">
                <span class="font-mono text-xs font-semibold text-highlighted">/mcp</span>
                <span class="border border-primary/40 bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] uppercase text-primary">
                  Public
                </span>
              </div>
              <div class="space-y-2 font-mono text-xs">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-muted">list-pages</span>
                  <span class="text-primary">200 OK</span>
                </div>
                <div class="flex items-center justify-between gap-2">
                  <span class="text-muted">get-page</span>
                  <span class="text-primary">200 OK</span>
                </div>
              </div>
            </div>

            <div class="border border-default bg-muted/15 p-4 space-y-3">
              <div class="flex items-center justify-between gap-2 border-b border-default pb-2.5">
                <span class="font-mono text-xs font-semibold text-highlighted">/mcp/admin</span>
                <span class="border border-default bg-default px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted">
                  OAuth 2.1
                </span>
              </div>
              <div class="space-y-2 font-mono text-xs">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-muted">analytics <span class="text-dimmed">(admin:read)</span></span>
                  <span :class="signedIn ? 'text-primary' : 'text-error'">
                    {{ signedIn ? '200 OK' : '401 Auth' }}
                  </span>
                </div>
                <div class="flex items-center justify-between gap-2">
                  <span class="text-muted">purge-cache <span class="text-dimmed">(admin:write)</span></span>
                  <span :class="signedIn ? 'text-warning' : 'text-error'">
                    {{ signedIn ? '403 Scope' : '401 Auth' }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-3 border-t border-default pt-4">
          <div class="flex flex-wrap items-center gap-3">
            <span
              v-for="provider in oauthProviders"
              :key="provider.label"
              class="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted"
            >
              <UIcon
                :name="provider.icon"
                class="size-3.5 shrink-0 opacity-80"
              />
              <span>{{ provider.label }}</span>
            </span>
          </div>
          <NuxtLink
            to="/1.x/examples/admin-mcp-server"
            class="inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-primary transition-colors motion-reduce:transition-none"
          >
            <span>See nuxt.com setup</span>
            <UIcon
              name="i-lucide-arrow-right"
              class="size-3.5 text-primary"
            />
          </NuxtLink>
        </div>
      </div>

      <!-- Cell 2: Interactive Human-in-the-loop Elicitation -->
      <div class="lg:col-span-5 border-r border-b border-default bg-default p-6 sm:p-7 flex flex-col justify-between gap-6">
        <div class="space-y-4">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <UIcon
                name="i-lucide-message-square-plus"
                class="size-4 text-primary shrink-0"
              />
              <h3 class="text-base font-semibold text-highlighted">
                Ask users mid-tool call
              </h3>
            </div>
            <span class="border border-default bg-muted/30 px-2 py-0.5 font-mono text-[10px] text-muted">
              inputRequired
            </span>
          </div>

          <p class="text-sm text-muted leading-relaxed">
            Pause destructive or ambiguous calls to ask for confirmation or missing fields right inside the AI client—no server state held open.
          </p>

          <div class="border border-default bg-muted/20 p-4 space-y-3 min-h-[126px] flex flex-col justify-between">
            <template v-if="elicitState === 'pending'">
              <div class="space-y-1.5">
                <div class="flex items-center justify-between font-mono text-[11px]">
                  <span class="text-primary">elicitation · delete-sessions</span>
                  <span class="text-dimmed">awaiting user</span>
                </div>
                <p class="text-sm text-highlighted">
                  Delete <strong class="font-semibold">3 expired sessions</strong> for <code class="font-mono text-xs">nuxt.com</code>?
                </p>
              </div>
              <div class="flex items-center gap-2">
                <UButton
                  size="xs"
                  label="Confirm"
                  icon="i-lucide-check"
                  @click="elicitState = 'confirmed'"
                />
                <UButton
                  size="xs"
                  color="neutral"
                  variant="outline"
                  label="Cancel"
                  @click="elicitState = 'cancelled'"
                />
              </div>
            </template>

            <template v-else-if="elicitState === 'confirmed'">
              <div class="space-y-1.5">
                <div class="flex items-center justify-between font-mono text-[11px]">
                  <span class="text-primary">resumed · 200 OK</span>
                  <span class="text-dimmed">9 ms</span>
                </div>
                <p class="text-sm text-highlighted">
                  Deleted 3 expired sessions and returned structured JSON to the model.
                </p>
              </div>
              <div>
                <button
                  type="button"
                  class="font-mono text-xs text-muted hover:text-primary transition-colors motion-reduce:transition-none cursor-pointer"
                  @click="elicitState = 'pending'"
                >
                  ↺ Replay prompt
                </button>
              </div>
            </template>

            <template v-else>
              <div class="space-y-1.5">
                <div class="flex items-center justify-between font-mono text-[11px]">
                  <span class="text-muted">declined · user cancelled</span>
                  <span class="text-dimmed">0 writes</span>
                </div>
                <p class="text-sm text-muted">
                  Action aborted cleanly. No sessions were modified.
                </p>
              </div>
              <div>
                <button
                  type="button"
                  class="font-mono text-xs text-muted hover:text-primary transition-colors motion-reduce:transition-none cursor-pointer"
                  @click="elicitState = 'pending'"
                >
                  ↺ Replay prompt
                </button>
              </div>
            </template>
          </div>
        </div>

        <div class="flex justify-end border-t border-default pt-4">
          <NuxtLink
            to="/1.x/advanced/elicitation"
            class="inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-primary transition-colors motion-reduce:transition-none"
          >
            <span>Elicitation guide</span>
            <UIcon
              name="i-lucide-arrow-right"
              class="size-3.5 text-primary"
            />
          </NuxtLink>
        </div>
      </div>

      <!-- Cell 3: In-memory Vitest testing -->
      <div class="lg:col-span-6 border-r border-b border-default bg-default p-6 sm:p-7 flex flex-col justify-between gap-5">
        <div class="space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <UIcon
                name="i-simple-icons-vitest"
                class="size-4 text-primary shrink-0"
              />
              <h3 class="text-base font-semibold text-highlighted">
                Test in memory with Vitest
              </h3>
            </div>
            <span class="inline-flex items-center gap-1.5 border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[11px] text-primary">
              <UIcon
                name="i-lucide-check"
                class="size-3"
              />
              3 passed · 14 ms
            </span>
          </div>

          <p class="text-sm text-muted leading-relaxed">
            Drive a real MCP client directly against your handler’s <code class="font-mono text-xs text-highlighted">fetch</code> during CI—no dev server, tunnel, or LLM call required.
          </p>

          <pre class="border border-default bg-muted/20 p-4 font-mono text-xs leading-relaxed text-highlighted overflow-x-auto"><code>{{ vitestSnippet }}</code></pre>
        </div>

        <div class="flex justify-end border-t border-default pt-4">
          <NuxtLink
            to="/1.x/advanced/testing"
            class="inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-primary transition-colors motion-reduce:transition-none"
          >
            <span>Testing &amp; evals</span>
            <UIcon
              name="i-lucide-arrow-right"
              class="size-3.5 text-primary"
            />
          </NuxtLink>
        </div>
      </div>

      <!-- Cell 4: Nitro 2 & 3 Edge Runtime -->
      <div class="lg:col-span-6 border-r border-b border-default bg-default p-6 sm:p-7 flex flex-col justify-between gap-5">
        <div class="space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <UIcon
                name="i-lucide-cloud"
                class="size-4 text-primary shrink-0"
              />
              <h3 class="text-base font-semibold text-highlighted">
                Deploy anywhere Nitro runs
              </h3>
            </div>
            <span class="border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[11px] text-primary">
              0 Node built-ins
            </span>
          </div>

          <p class="text-sm text-muted leading-relaxed">
            Built on the web-standard <code class="font-mono text-xs text-highlighted">h3-mcp</code> engine for both Nitro 2 and Nitro 3—ready for edge workers without <code class="font-mono text-xs text-highlighted">nodejs_compat</code>.
          </p>

          <div class="grid grid-cols-2 sm:grid-cols-3 border-t border-l border-default">
            <div
              v-for="rt in runtimes"
              :key="rt.label"
              class="flex items-center gap-2.5 border-r border-b border-default bg-muted/15 px-3.5 py-3 text-xs font-medium text-muted hover:text-highlighted hover:bg-muted/35 transition-colors duration-150 motion-reduce:transition-none"
            >
              <UIcon
                :name="rt.icon"
                class="size-4 shrink-0 opacity-85"
              />
              <span class="truncate">{{ rt.label }}</span>
            </div>
          </div>
        </div>

        <div class="flex justify-end border-t border-default pt-4">
          <NuxtLink
            to="/1.x/advanced/protocol-runtimes"
            class="inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-primary transition-colors motion-reduce:transition-none"
          >
            <span>Protocol &amp; runtimes</span>
            <UIcon
              name="i-lucide-arrow-right"
              class="size-3.5 text-primary"
            />
          </NuxtLink>
        </div>
      </div>
    </div>
  </UPageSection>
</template>
