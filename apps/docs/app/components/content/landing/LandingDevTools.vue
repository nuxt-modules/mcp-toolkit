<script setup lang="ts">
defineProps<{
  lightImage?: string
  darkImage?: string
  imageAlt?: string
  to?: string
  linkLabel?: string
}>()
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

    <div class="border border-default bg-default">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-default bg-muted/40 px-4 py-2.5 font-mono text-xs text-muted">
        <div class="flex items-center gap-2">
          <span class="size-2 bg-primary" />
          <span class="text-highlighted font-medium">Nuxt DevTools · MCP Inspector</span>
          <span class="hidden sm:inline text-dimmed">http://localhost:3000/mcp</span>
        </div>
        <NuxtLink
          v-if="to"
          :to="to"
          class="inline-flex items-center gap-1 text-primary hover:underline"
        >
          <span>{{ linkLabel || 'Inspector docs' }}</span>
          <UIcon
            name="i-lucide-arrow-right"
            class="size-3.5"
          />
        </NuxtLink>
      </div>

      <UColorModeImage
        v-if="lightImage && darkImage"
        :light="lightImage"
        :dark="darkImage"
        :alt="imageAlt"
        class="w-full h-auto block"
      />
    </div>
  </UPageSection>
</template>
