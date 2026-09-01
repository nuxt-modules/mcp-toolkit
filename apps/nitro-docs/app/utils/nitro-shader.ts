import type { FrameLoopHandle, Gpu } from 'vgpu'
import nitroShader from './nitro.wgsl'

// A frame that looks good frozen, for prefers-reduced-motion
const STATIC_TIME = 3

export interface NitroShaderOptions {
  dark?: boolean
  /** Render a single frame instead of animating */
  static?: boolean
  /** Called once the first frame is on the canvas */
  onReady?: () => void
}

export interface NitroShaderHandle {
  setTheme: (dark: boolean) => void
  stop: () => void
}

/**
 * Starts the Nitro slipstream shader on `canvas`. Returns synchronously; the
 * GPU context is set up in the background and `onReady` fires once it renders.
 * Throws nothing: if WebGPU is unavailable the canvas simply stays empty.
 */
export function startNitroShader(
  canvas: HTMLCanvasElement,
  options: NitroShaderOptions = {},
): NitroShaderHandle {
  let disposed = false
  let gpu: Gpu | undefined
  let loop: FrameLoopHandle | undefined
  let detachPointer: (() => void) | undefined
  let applyTheme: ((dark: boolean) => void) | undefined
  let dark = options.dark ?? false

  void (async () => {
    try {
      const { clock, effect, frameLoop, init, surface } = await import('vgpu')

      gpu = await init()
      if (disposed) return gpu.dispose()

      const canvasSurface = surface(gpu, canvas, { dpr: [1, 2] })
      const slipstream = effect(gpu, nitroShader, {
        label: 'nitro-slipstream',
        set: {
          params: {
            time: options.static ? STATIC_TIME : 0,
            fade: options.static ? 1 : 0,
            theme: dark ? 1 : 0,
            aspect: canvasSurface.size[0] / canvasSurface.size[1],
            mouse: [0.5, 0.5],
            mouseStrength: 0,
          },
        },
      })

      const redraw = () => {
        // frame() is not allowed from inside onResize callbacks, so defer
        if (!options.static || disposed) return
        requestAnimationFrame(() => {
          if (!disposed) slipstream.draw(canvasSurface)
        })
      }

      canvasSurface.onResize(({ width, height }) => {
        slipstream.set({ params: { aspect: width / height } })
        redraw()
      })

      applyTheme = (isDark) => {
        slipstream.set({ params: { theme: isDark ? 1 : 0 } })
        redraw()
      }
      applyTheme(dark)

      if (options.static) {
        slipstream.draw(canvasSurface)
      }
      else {
        // The pointer ignites the stream — a warm zone that trails the
        // cursor; the uniforms ease toward the raw values so it feels
        // inertial, like heat building and cooling.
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

        const time = clock(gpu)
        loop = frameLoop(gpu, (frame) => {
          const ease = 1 - Math.exp(-time.deltaTime * 5)
          mouseX += (targetX - mouseX) * ease
          mouseY += (targetY - mouseY) * ease
          mouseStrength += (targetStrength - mouseStrength) * ease * 0.7

          const fade = Math.min(1, time.time / 1.8)
          slipstream.set({
            params: {
              time: time.time,
              fade: fade * (2 - fade), // ease-out
              mouse: [mouseX, mouseY],
              mouseStrength,
            },
          })
          frame.pass(canvasSurface, slipstream)
        })
      }

      options.onReady?.()
    }
    catch {
      // No WebGPU adapter — leave the canvas empty, the page works without it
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

// Reload on shader/module hot-updates: the WGSL is compiled into a running
// GPU loop at mount time, so in-place HMR would keep rendering the old code.
if (import.meta.hot) {
  import.meta.hot.accept(() => {
    window.location.reload()
  })
}
