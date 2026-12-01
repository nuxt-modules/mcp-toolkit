import type { Gpu } from 'vgpu'
import mcpShader from './mcp.wgsl'

const STATIC_TIME = 4.6
const FPS = 30
// Dark mode is soft glow, so it renders below CSS resolution and the browser upscales it.
const DARK_SCALE = 0.75
const MAX_DARK_PIXELS = 640_000

/**
 * Sizes the hero canvas for the theme and returns its render size. Light mode renders one pixel per
 * Bayer cell (the grid of the approved dither, `max(2, round(deviceHeight / 260))` device pixels) and
 * is scaled up without smoothing; the canvas overhangs its clipped parent by under one cell.
 */
export function heroCanvasSize(canvas: HTMLCanvasElement, dark: boolean): [number, number] {
  const box = canvas.parentElement
  const cssW = box?.clientWidth ?? 0
  const cssH = box?.clientHeight ?? 0
  if (!cssW || !cssH) return [1, 1]
  if (dark) {
    const scale = Math.min(DARK_SCALE, Math.sqrt(MAX_DARK_PIXELS / (cssW * cssH)))
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.imageRendering = 'auto'
    return [Math.max(1, Math.round(cssW * scale)), Math.max(1, Math.round(cssH * scale))]
  }
  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
  const cell = Math.max(2, Math.round(cssH * dpr / 260))
  const width = Math.ceil(cssW * dpr / cell)
  const height = Math.ceil(cssH * dpr / cell)
  canvas.style.width = `${width * cell / dpr}px`
  canvas.style.height = `${height * cell / dpr}px`
  canvas.style.imageRendering = 'pixelated'
  return [width, height]
}

/**
 * Calls `draw` at up to 30 fps while the canvas is on screen and the tab is visible. Time only
 * advances while it runs, so the animation resumes where it paused.
 */
export function runHeroLoop(canvas: HTMLCanvasElement, draw: (time: number, dt: number) => void): () => void {
  let onScreen = false
  let raf = 0
  let last: number | undefined
  let time = 0

  const tick = (now: number) => {
    raf = requestAnimationFrame(tick)
    if (last !== undefined && now - last < 1000 / FPS - 2) return
    const dt = last === undefined ? 0 : Math.min(0.1, (now - last) / 1000)
    last = now
    time += dt
    draw(time, dt)
  }
  const update = () => {
    const run = onScreen && document.visibilityState === 'visible'
    if (run && !raf) {
      raf = requestAnimationFrame(tick)
    }
    else if (!run && raf) {
      cancelAnimationFrame(raf)
      raf = 0
      last = undefined
    }
  }

  const observer = new IntersectionObserver(([entry]) => {
    onScreen = !!entry?.isIntersecting
    update()
  })
  observer.observe(canvas)
  document.addEventListener('visibilitychange', update)

  return () => {
    cancelAnimationFrame(raf)
    raf = 0
    observer.disconnect()
    document.removeEventListener('visibilitychange', update)
  }
}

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
  let stopLoop: (() => void) | undefined
  let resizeObserver: ResizeObserver | undefined
  let detachPointer: (() => void) | undefined
  let applyTheme: ((dark: boolean) => void) | undefined
  let dark = options.dark ?? false

  void (async () => {
    try {
      const { effect, frame, init, surface } = await import('vgpu')

      gpu = await init()
      if (disposed) return gpu.dispose()

      const activeGpu = gpu
      let lost = false
      const handleDeviceFailure = () => {
        if (disposed || lost) return
        lost = true
        stopLoop?.()
        stopLoop = undefined
        options.onLost?.()
      }
      activeGpu.onError(handleDeviceFailure)
      void activeGpu.gpu.lost.then(handleDeviceFailure)

      const canvasSurface = surface(activeGpu, canvas, { size: heroCanvasSize(canvas, dark) })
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
      const syncSize = () => canvasSurface.resize(heroCanvasSize(canvas, dark))
      resizeObserver = new ResizeObserver(syncSize)
      if (canvas.parentElement) resizeObserver.observe(canvas.parentElement)

      applyTheme = (isDark) => {
        slipstream.set({ params: { theme: isDark ? 1 : 0 } })
        syncSize()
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

        stopLoop = runHeroLoop(canvas, (time, dt) => {
          const ease = 1 - Math.exp(-dt * 5)
          mouseX += (targetX - mouseX) * ease
          mouseY += (targetY - mouseY) * ease
          mouseStrength += (targetStrength - mouseStrength) * ease * 0.7

          const fade = Math.min(1, time / 1.1)
          slipstream.set({
            params: {
              time,
              fade: fade * (2 - fade),
              mouse: [mouseX, mouseY],
              mouseStrength,
            },
          })
          try {
            frame(activeGpu, f => f.pass(canvasSurface, slipstream))
          }
          catch {
            handleDeviceFailure()
          }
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
      stopLoop?.()
      resizeObserver?.disconnect()
      gpu?.dispose()
    },
  }
}

if (import.meta.hot) {
  import.meta.hot.accept(() => {
    window.location.reload()
  })
}
