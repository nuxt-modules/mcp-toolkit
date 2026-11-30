<script setup lang="ts">
interface TemplateSample {
  id: string
  slug: string
  typedPrefix: string
  completions: string[]
  status: 'ok' | 'error'
  result: string
  note: string
}

const samples: TemplateSample[] = [
  {
    id: 'installation',
    slug: 'installation',
    typedPrefix: 'in',
    completions: ['installation'],
    status: 'ok',
    result: '"Install the module and add it to nuxt.config.ts."',
    note: 'Matches docs://guides/{slug}, extracts { slug: "installation" }, and returns the text entry.',
  },
  {
    id: 'caching',
    slug: 'caching',
    typedPrefix: 'ca',
    completions: ['caching'],
    status: 'ok',
    result: '"Cache application work with Nitro cached functions."',
    note: 'Matches docs://guides/{slug}, extracts { slug: "caching" }, and returns the text entry.',
  },
  {
    id: 'unknown',
    slug: 'missing-page',
    typedPrefix: 'mi',
    completions: [],
    status: 'error',
    result: 'Error: Guide not found',
    note: 'Clients can request any URI matching the template; validate variables in the handler and throw if missing.',
  },
]

const activeIndex = ref(0)
const current = computed(() => samples[activeIndex.value]!)
</script>

<template>
  <figure
    class="not-prose my-6 border border-default bg-default"
    aria-label="RFC 6570 resource template matching and completion flow"
  >
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-elevated/40 px-4 py-2.5">
      <div class="flex items-center gap-2 font-mono text-xs">
        <span class="text-[11px] uppercase tracking-wider text-muted">Template</span>
        <span class="border border-default bg-default px-2 py-0.5 text-highlighted">
          docs://guides/<span class="text-primary">{slug}</span>
        </span>
      </div>
      <div
        class="flex flex-wrap items-center gap-1"
        role="tablist"
        aria-label="Sample template slugs"
      >
        <button
          v-for="(sample, index) in samples"
          :key="sample.id"
          type="button"
          role="tab"
          :aria-selected="activeIndex === index"
          class="cursor-pointer border px-2.5 py-1 font-mono text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          :class="activeIndex === index
            ? 'border-primary bg-primary/10 text-primary'
            : 'border-transparent text-muted hover:text-highlighted'"
          @click="activeIndex = index"
        >
          {{ sample.slug }}
        </button>
      </div>
    </div>

    <div class="grid grid-cols-1 gap-3 p-5 md:grid-cols-3">
      <div class="border border-default bg-elevated/30 p-3 font-mono text-xs space-y-2">
        <div class="flex items-center justify-between">
          <span class="text-[10px] uppercase tracking-wider text-muted">1. Complete</span>
          <span class="text-[10px] text-primary">complete()</span>
        </div>
        <div class="text-muted">
          typed: <span class="text-highlighted">"{{ current.typedPrefix }}"</span>
        </div>
        <div class="flex flex-wrap gap-1 pt-0.5">
          <span
            v-for="suggestion in current.completions"
            :key="suggestion"
            class="border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary"
          >
            {{ suggestion }}
          </span>
          <span
            v-if="current.completions.length === 0"
            class="border border-default bg-default px-1.5 py-0.5 text-[11px] text-muted"
          >
            no suggestions
          </span>
        </div>
      </div>

      <div class="border border-default bg-elevated/30 p-3 font-mono text-xs space-y-2">
        <div class="flex items-center justify-between">
          <span class="text-[10px] uppercase tracking-wider text-muted">2. Match URI</span>
          <span class="text-[10px] text-primary">RFC 6570</span>
        </div>
        <div class="truncate text-highlighted">
          docs://guides/<span class="text-primary">{{ current.slug }}</span>
        </div>
        <div class="border border-default bg-default px-2 py-1 text-[11px] text-default">
          variables = { slug: "{{ current.slug }}" }
        </div>
      </div>

      <div class="border border-default bg-elevated/30 p-3 font-mono text-xs space-y-2">
        <div class="flex items-center justify-between">
          <span class="text-[10px] uppercase tracking-wider text-muted">3. Read</span>
          <span
            class="border px-1.5 py-0.5 text-[10px]"
            :class="current.status === 'ok'
              ? 'border-primary/40 bg-primary/10 text-primary'
              : 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400'"
          >
            {{ current.status === 'ok' ? 'contents' : 'throw' }}
          </span>
        </div>
        <div
          class="leading-relaxed"
          :class="current.status === 'ok' ? 'text-highlighted' : 'text-red-600 dark:text-red-400'"
        >
          {{ current.result }}
        </div>
      </div>
    </div>

    <figcaption class="border-t border-default bg-elevated/20 px-4 py-2.5 text-xs text-muted">
      {{ current.note }}
    </figcaption>
  </figure>
</template>
