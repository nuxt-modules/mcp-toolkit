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

    <div class="space-y-4">
      <UColorModeImage
        v-if="lightImage && darkImage"
        :light="lightImage"
        :dark="darkImage"
        :alt="imageAlt"
        :width="2660"
        :height="1494"
        class="w-full h-auto aspect-[2660/1494] block grayscale"
      />

      <div
        v-if="to"
        class="flex justify-end"
      >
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
