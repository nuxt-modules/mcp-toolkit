<script setup lang="ts">
import { usePreferredReducedMotion } from '@vueuse/core'

defineProps<{
  as?: string
}>()

const reducedMotion = usePreferredReducedMotion()
const shouldAnimate = computed(() => reducedMotion.value !== 'reduce')
</script>

<template>
  <Motion
    v-if="shouldAnimate"
    :as="as || 'span'"
    :initial="{ backgroundPositionX: '100%' }"
    :while-in-view="{ backgroundPositionX: '0%' }"
    :in-view-options="{ once: true, amount: 0.2 }"
    :transition="{ duration: 0.9, delay: 0.08, ease: 'easeInOut' }"
    class="chroma-text"
  >
    <slot />
  </Motion>
  <component
    :is="as || 'span'"
    v-else
    class="chroma-text"
  >
    <slot />
  </component>
</template>
