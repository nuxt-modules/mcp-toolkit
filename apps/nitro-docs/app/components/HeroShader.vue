<script setup lang="ts">
import type { NitroShaderHandle } from '~/utils/nitro-shader'

const canvas = useTemplateRef('canvas')
const colorMode = useColorMode()
const ready = ref(false)

let handle: NitroShaderHandle | undefined

onMounted(() => {
  if (!canvas.value || !('gpu' in navigator)) return
  handle = startNitroShader(canvas.value, {
    dark: colorMode.value === 'dark',
    static: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    onReady: () => {
      ready.value = true
    },
  })
})

watch(() => colorMode.value, mode => handle?.setTheme(mode === 'dark'))

onBeforeUnmount(() => {
  handle?.stop()
  handle = undefined
})
</script>

<template>
  <Motion
    :initial="{ opacity: 0 }"
    :animate="{ opacity: ready ? 1 : 0 }"
    :transition="{ duration: 2, ease: 'easeOut' }"
  >
    <canvas
      ref="canvas"
      class="size-full"
    />
  </Motion>
</template>
