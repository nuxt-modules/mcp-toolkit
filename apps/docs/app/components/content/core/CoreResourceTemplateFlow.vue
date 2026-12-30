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
    note: 'Matches docs://guides/{slug}, extracts { slug: "installation" }, and returns a text entry.',
  },
  {
    id: 'caching',
    slug: 'caching',
    typedPrefix: 'ca',
    completions: ['caching'],
    status: 'ok',
    result: '"Cache application work with Nitro cached functions."',
    note: 'Matches docs://guides/{slug}, extracts { slug: "caching" }, and returns a text entry.',
  },
  {
    id: 'unknown',
    slug: 'missing-page',
    typedPrefix: 'mi',
    completions: [],
    status: 'error',
    result: 'Error: Guide not found',
    note: 'Clients can request any matching URI. Validate every variable in the handler and throw when missing.',
  },
]

const activeIndex = ref(0)
const current = computed(() => samples[activeIndex.value]!)
</script>

<template>
  <figure
    class="not-prose my-8 border border-default bg-default"
    aria-label="RFC 6570 resource template matching and completion flow"
  >
    <div class="flex flex-wrap items-center justify-between gap-x-4 border-b border-default px-4">
      <div class="flex items-center gap-2 py-2.5 font-mono text-xs">
        <span class="text-muted">docs://guides/</span><span
          class="-ml-2 font-medium transition-colors"
          :class="current.status === 'ok' ? 'text-primary' : 'text-red-600 dark:text-red-400'"
        >{{ current.slug }}</span>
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
          class="-mb-px cursor-pointer border-b-2 px-3 py-2.5 font-mono text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
          :class="activeIndex === index
            ? 'border-primary text-highlighted'
            : 'border-transparent text-muted hover:text-highlighted'"
          @click="activeIndex = index"
        >
          {{ sample.slug }}
        </button>
      </div>
    </div>

    <div class="grid grid-cols-1 divide-y divide-default md:grid-cols-3 md:divide-x md:divide-y-0">
      <div class="p-5">
        <div class="mb-3 flex items-center justify-between text-xs">
          <span class="font-medium text-default">1. Autocomplete</span>
          <span class="font-mono text-[11px] text-muted">complete()</span>
        </div>
        <div class="space-y-2 font-mono text-xs">
          <div class="text-muted">
            value: <span class="text-highlighted">"{{ current.typedPrefix }}"</span>
          </div>
          <div class="text-muted">
            values:
            <span
              v-if="current.completions.length"
              class="text-primary"
            >["{{ current.completions.join('", "') }}"]</span>
            <span
              v-else
              class="text-muted"
            >[]</span>
          </div>
        </div>
      </div>

      <div class="p-5">
        <div class="mb-3 flex items-center justify-between text-xs">
          <span class="font-medium text-default">2. Extract</span>
          <span class="font-mono text-[11px] text-muted">RFC 6570</span>
        </div>
        <div class="space-y-2 font-mono text-xs">
          <div class="text-muted">
            pattern: <span class="text-default">/{slug}</span>
          </div>
          <div class="text-highlighted">
            { slug: <span :class="current.status === 'ok' ? 'text-primary' : 'text-red-600 dark:text-red-400'">"{{ current.slug }}"</span> }
          </div>
        </div>
      </div>

      <div class="bg-elevated/30 p-5">
        <div class="mb-3 flex items-center justify-between text-xs">
          <span class="font-medium text-default">3. Read</span>
          <span class="flex items-center gap-1.5 font-mono text-[11px]">
            <span
              class="size-1.5 rounded-full"
              :class="current.status === 'ok' ? 'bg-primary' : 'bg-red-500'"
              aria-hidden="true"
            />
            <span :class="current.status === 'ok' ? 'text-primary' : 'text-red-600 dark:text-red-400'">
              {{ current.status === 'ok' ? 'contents' : 'throw' }}
            </span>
          </span>
        </div>
        <div class="grid font-mono text-xs leading-relaxed">
          <span
            v-for="(sample, index) in samples"
            :key="sample.id"
            class="col-start-1 row-start-1"
            :class="[
              sample.status === 'ok' ? 'text-highlighted' : 'text-red-600 dark:text-red-400',
              { invisible: index !== activeIndex },
            ]"
            :aria-hidden="index !== activeIndex"
          >{{ sample.result }}</span>
        </div>
      </div>
    </div>

    <figcaption class="grid border-t border-default px-5 py-3 text-xs leading-relaxed text-muted">
      <span
        v-for="(sample, index) in samples"
        :key="sample.id"
        class="col-start-1 row-start-1"
        :class="{ invisible: index !== activeIndex }"
        :aria-hidden="index !== activeIndex"
      >{{ sample.note }}</span>
    </figcaption>
  </figure>
</template>
