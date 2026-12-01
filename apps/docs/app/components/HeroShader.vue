<script setup lang="ts">
// The WGSL shader compiles into a running GPU loop on mount, so shader edits
// need a page reload to take effect.
import type { McpShaderHandle } from '~/utils/mcp-shader'

const canvas = useTemplateRef('canvas')
const colorMode = useColorMode()
const backend = ref<'webgpu' | 'webgl2'>('webgpu')

let handle: McpShaderHandle | undefined

function mountShader(el: HTMLCanvasElement, kind: 'webgpu' | 'webgl2') {
  handle?.stop()
  handle = undefined

  const shared = {
    dark: colorMode.value === 'dark',
    static: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  }

  if (kind === 'webgpu' && 'gpu' in navigator) {
    handle = startMcpShader(el, {
      ...shared,
      onLost: () => {
        // Switch to a fresh canvas element so WebGL2 can acquire a clean context.
        backend.value = 'webgl2'
      },
    })
    return
  }

  handle = startMcpShaderGl(el, shared)
}

watch(canvas, (el) => {
  handle?.stop()
  handle = undefined
  if (!el) return
  if (backend.value === 'webgpu' && !('gpu' in navigator)) {
    backend.value = 'webgl2'
    return
  }
  mountShader(el, backend.value)
}, { flush: 'post', immediate: true })

watch(() => colorMode.value, mode => handle?.setTheme(mode === 'dark'))

onBeforeUnmount(() => {
  handle?.stop()
  handle = undefined
})
</script>

<template>
  <div
    aria-hidden="true"
    class="overflow-hidden"
  >
    <canvas
      :key="backend"
      ref="canvas"
      class="size-full"
    />
  </div>
</template>
