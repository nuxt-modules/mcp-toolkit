import type { FrameLoopHandle, Gpu } from 'vgpu'
import mcpShader from './mcp.wgsl'

const STATIC_TIME = 4.6

export interface McpShaderOptions {
  dark?: boolean
  /** Render a single frozen frame instead of animating */
  static?: boolean
  /** Called once the first frame is drawn on the canvas */
  onReady?: () => void
  /** Called if the GPU device is lost after startup */
  onLost?: () => void
}

export interface McpShaderHandle {
  setTheme: (dark: boolean) => void
  stop: () => void
}

export function startMcpShader(
  canvas: HTMLCanvasElement,
  options: McpShaderOptions = {},
): McpShaderHandle {
  let disposed = false
  let gpu: Gpu | undefined
  let loop: FrameLoopHandle | undefined
  let detachPointer: (() => void) | undefined
  let applyTheme: ((dark: boolean) => void) | undefined
  let dark = options.dark ?? false

  void (async () => {
    try {
      const { clock, effect, frame, frameLoop, init, surface } = await import('vgpu')

      gpu = await init()
      if (disposed) return gpu.dispose()

      const activeGpu = gpu
      let lost = false
      const handleDeviceFailure = () => {
        if (disposed || lost) return
        lost = true
        loop?.stop()
        loop = undefined
        options.onLost?.()
      }
      activeGpu.onError(handleDeviceFailure)
      void activeGpu.gpu.lost.then(handleDeviceFailure)

      const canvasSurface = surface(activeGpu, canvas, { dpr: [1, 2] })
      const slipstream = effect(activeGpu, mcpShader, {
        label: 'nuxt-mcp-slipstream',
        set: {
          params: {
            time: options.static ? STATIC_TIME : 0,
            fade: options.static ? 1 : 0,
            theme: dark ? 1 : 0,
            aspect: canvasSurface.size[0] / canvasSurface.size[1],
            mouse: [0.5, 0.5],
            mouseStrength: 0,
            resolution: [canvasSurface.size[0], canvasSurface.size[1]],
          },
        },
      })

      const drawStatic = () => {
        if (disposed) return
        try {
          frame(activeGpu, f => f.pass(canvasSurface, slipstream))
        }
        catch {
          options.onLost?.()
        }
      }

      const redraw = () => {
        if (!options.static || disposed) return
        requestAnimationFrame(() => {
          drawStatic()
        })
      }

      canvasSurface.onResize(({ width, height }) => {
        slipstream.set({ params: { aspect: width / height, resolution: [width, height] } })
        redraw()
      })

      applyTheme = (isDark) => {
        slipstream.set({ params: { theme: isDark ? 1 : 0 } })
        redraw()
      }
      applyTheme(dark)

      if (options.static) {
        drawStatic()
      }
      else {
        let targetX = 0.5
        let targetY = 0.5
        let targetStrength = 0
        let mouseX = 0.5
        let mouseY = 0.5
        let mouseStrength = 0

        const onPointerMove = (event: PointerEvent) => {
          const rect = canvas.getBoundingClientRect()
          if (!rect.width || !rect.height) return
          targetX = (event.clientX - rect.left) / rect.width
          targetY = (event.clientY - rect.top) / rect.height
          const inside = targetX > -0.05 && targetX < 1.05 && targetY > -0.05 && targetY < 1.05
          targetStrength = inside ? 1 : 0
        }
        const onPointerLeave = () => {
          targetStrength = 0
        }
        window.addEventListener('pointermove', onPointerMove, { passive: true })
        document.documentElement.addEventListener('mouseleave', onPointerLeave)
        detachPointer = () => {
          window.removeEventListener('pointermove', onPointerMove)
          document.documentElement.removeEventListener('mouseleave', onPointerLeave)
        }

        const time = clock(activeGpu)
        loop = frameLoop(activeGpu, (f) => {
          const ease = 1 - Math.exp(-time.deltaTime * 5)
          mouseX += (targetX - mouseX) * ease
          mouseY += (targetY - mouseY) * ease
          mouseStrength += (targetStrength - mouseStrength) * ease * 0.7

          const fade = Math.min(1, time.time / 1.1)
          slipstream.set({
            params: {
              time: time.time,
              fade: fade * (2 - fade),
              mouse: [mouseX, mouseY],
              mouseStrength,
            },
          })
          f.pass(canvasSurface, slipstream)
        })
      }

      options.onReady?.()
    }
    catch {
      if (!disposed) {
        options.onLost?.()
      }
    }
  })()

  return {
    setTheme(isDark) {
      dark = isDark
      applyTheme?.(isDark)
    },
    stop() {
      disposed = true
      detachPointer?.()
      loop?.stop()
      gpu?.dispose()
    },
  }
}

if (import.meta.hot) {
  import.meta.hot.accept(() => {
    window.location.reload()
  })
}
