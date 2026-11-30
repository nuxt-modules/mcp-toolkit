<script setup lang="ts">
defineProps<{
  lightImage?: string
  darkImage?: string
  imageAlt?: string
  to?: string
  linkLabel?: string
}>()

const highlights = [
  {
    icon: 'i-lucide-list-tree',
    title: 'Inspect live catalogs',
    description: 'Browse every discovered tool, resource, and prompt across all servers.',
  },
  {
    icon: 'i-lucide-play',
    title: 'Run with generated forms',
    description: 'Invoke handlers with schema-generated inputs straight from Nuxt DevTools.',
  },
  {
    icon: 'i-lucide-code-xml',
    title: 'Verify raw JSON-RPC',
    description: 'Inspect structured payloads, validation errors, and headers in real time.',
  },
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
    <template #headline>
      <span class="font-mono text-xs uppercase tracking-[0.1em] text-primary">
        04 / Developer experience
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
      <UColorModeImage
        v-if="lightImage && darkImage"
        :light="lightImage"
        :dark="darkImage"
        :alt="imageAlt"
        :width="2660"
        :height="1494"
        class="w-full h-auto aspect-[2660/1494] block grayscale"
      />

      <div class="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-default border-t border-default bg-muted/15">
        <div
          v-for="item in highlights"
          :key="item.title"
          class="p-5 flex items-start gap-3"
        >
          <UIcon
            :name="item.icon"
            class="size-4 text-primary shrink-0 mt-0.5"
          />
          <div class="space-y-1">
            <div class="text-sm font-medium text-highlighted">
              {{ item.title }}
            </div>
            <p class="text-xs text-muted leading-relaxed">
              {{ item.description }}
            </p>
          </div>
        </div>
      </div>

      <div
        v-if="to"
        class="flex items-center justify-between gap-3 border-t border-default px-5 py-3 bg-default"
      >
        <span class="font-mono text-[11px] text-dimmed">
          Included in Nuxt DevTools during development
        </span>
        <NuxtLink
          :to="to"
          class="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-primary transition-colors motion-reduce:transition-none"
        >
          <span>{{ linkLabel || 'Read the Inspector docs' }}</span>
          <UIcon
            name="i-lucide-arrow-right"
            class="size-3.5 text-primary"
          />
        </NuxtLink>
      </div>
    </div>
  </UPageSection>
</template>
