import type { McpShaderHandle, McpShaderOptions } from './mcp-shader'

const STATIC_TIME = 4.6

const VERTEX_SHADER = `#version 300 es
in vec2 pos;
out vec2 vUv;
void main() {
  vUv = vec2(pos.x * 0.5 + 0.5, 1.0 - (pos.y * 0.5 + 0.5));
  gl_Position = vec4(pos, 0.0, 1.0);
}`

// 1:1 GLSL port of mcp.wgsl so browsers without WebGPU render the identical
// slipstream wind-tunnel shader.
const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform float u_time;
uniform float u_fade;
uniform float u_theme;
uniform float u_aspect;
uniform vec2 u_mouse;
uniform float u_mouseStrength;
uniform vec2 u_res;

vec4 permute(vec4 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod(i, 289.0);
  vec4 p = permute(permute(permute(
             i.z + vec4(0.0, i1.z, i2.z, 1.0))
           + i.y + vec4(0.0, i1.y, i2.y, 1.0))
           + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 1.0 / 7.0;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

float fbmSimplex3d(vec3 p) {
  float v = 0.5 * snoise(p);
  v += 0.25 * snoise(p * 2.17);
  return v / 0.75;
}

vec3 ramp(float t, float theme) {
  vec3 azure = vec3(0.060, 0.440, 0.880);
  vec3 emerald = vec3(0.000, 0.863, 0.510);
  vec3 cyan = vec3(0.180, 0.910, 0.870);
  vec3 mint = vec3(0.680, 1.000, 0.840);
  vec3 c = mix(azure, emerald, smoothstep(0.05, 0.46, t));
  vec3 d = mix(c, cyan, smoothstep(0.46, 0.84, t));
  vec3 col = mix(d, mint, smoothstep(0.84, 1.0, t));
  return col * mix(0.76, 1.0, theme);
}

float streamLayer(vec2 p, float t, float laneFreq, float speed, float seed, float coreW) {
  float lane = p.y * laneFreq;
  float field = fbmSimplex3d(vec3(p.x * 0.22 + seed * 3.1, lane, seed + t * 0.04));
  float core = exp(-field * field * coreW);
  float halo = exp(-field * field * coreW * 0.12);
  float pulse = 0.5 + 0.5 * fbmSimplex3d(vec3(p.x * 1.6 - t * speed, lane * 0.6, seed * 7.7));
  return (core + 0.45 * halo) * (0.25 + 1.6 * pulse * pulse);
}

vec2 mcpLocal(vec2 s, float aspect) {
  vec2 center = vec2(0.24 * aspect, -0.02);
  float scale = 0.46 / 24.0;
  return (s - center) / scale + vec2(12.0, 12.0);
}

vec2 mcpField(vec2 s, float aspect) {
  vec2 g = mcpLocal(s, aspect);
  vec2 pts[56];
  pts[0] = vec2(1.85, 11.19); pts[1] = vec2(11.48, 1.75); pts[2] = vec2(12.00, 1.33);
  pts[3] = vec2(12.59, 1.03); pts[4] = vec2(13.23, 0.84); pts[5] = vec2(13.90, 0.78);
  pts[6] = vec2(14.56, 0.85); pts[7] = vec2(15.19, 1.04); pts[8] = vec2(15.78, 1.35);
  pts[9] = vec2(16.30, 1.77); pts[10] = vec2(16.73, 2.28); pts[11] = vec2(17.05, 2.86);
  pts[12] = vec2(17.25, 3.49); pts[13] = vec2(17.33, 4.15); pts[14] = vec2(17.28, 4.82);
  pts[15] = vec2(17.10, 5.46); pts[16] = vec2(16.81, 6.06); pts[17] = vec2(16.40, 6.58);
  pts[18] = vec2(9.02, 13.60);
  pts[19] = vec2(16.44, 1.92); pts[20] = vec2(17.45, 3.04); pts[21] = vec2(18.55, 4.15);
  pts[22] = vec2(19.75, 5.25); pts[23] = vec2(21.10, 6.47); pts[24] = vec2(21.46, 6.87);
  pts[25] = vec2(21.75, 7.32); pts[26] = vec2(21.97, 7.80); pts[27] = vec2(22.10, 8.32);
  pts[28] = vec2(22.15, 8.85); pts[29] = vec2(22.11, 9.38); pts[30] = vec2(21.99, 9.90);
  pts[31] = vec2(21.78, 10.39); pts[32] = vec2(21.50, 10.85); pts[33] = vec2(21.15, 11.25);
  pts[34] = vec2(12.45, 19.78); pts[35] = vec2(12.55, 20.90); pts[36] = vec2(14.23, 23.11);
  pts[37] = vec2(13.88, 4.11); pts[38] = vec2(6.77, 11.09); pts[39] = vec2(6.35, 11.59);
  pts[40] = vec2(6.03, 12.16); pts[41] = vec2(5.84, 12.79); pts[42] = vec2(5.77, 13.44);
  pts[43] = vec2(5.83, 14.09); pts[44] = vec2(6.02, 14.72); pts[45] = vec2(6.33, 15.30);
  pts[46] = vec2(6.75, 15.80); pts[47] = vec2(7.27, 16.21); pts[48] = vec2(7.85, 16.51);
  pts[49] = vec2(8.48, 16.69); pts[50] = vec2(9.13, 16.74); pts[51] = vec2(9.78, 16.66);
  pts[52] = vec2(10.40, 16.46); pts[53] = vec2(10.97, 16.13); pts[54] = vec2(11.47, 15.70);
  pts[55] = vec2(18.70, 8.84);

  float best = 1e9;
  float sNum = 0.0;
  float sDen = 0.0;
  float cum = 0.0;
  for (int i = 0; i < 55; i++) {
    if (i == 18) {
      cum = 19.017;
      continue;
    }
    if (i == 36) continue;
    vec2 a = pts[i];
    vec2 b = pts[i + 1];
    vec2 ab = b - a;
    float len = length(ab);
    float h = clamp(dot(g - a, ab) / dot(ab, ab), 0.0, 1.0);
    float segD = length(g - a - ab * h);
    float segS = (cum + h * len) / 77.374;
    if (segD < best) {
      best = segD;
    }
    float w = exp(-segD * segD * 14.0);
    sNum += w * segS;
    sDen += w;
    cum += len;
  }
  float bestS = sNum / max(sDen, 1e-6);
  return vec2((best - 0.85) * (0.46 / 24.0), bestS);
}

float bayer2(vec2 a) { a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
float bayer8(vec2 a) { return (bayer2(0.25 * a) * 0.25 + bayer2(0.5 * a)) * 0.25 + bayer2(a); }

float hashNoise(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

void main() {
  float t = u_time * 0.65;
  vec2 uv = vUv;
  vec2 screen = vec2((uv.x - 0.5) * u_aspect, uv.y - 0.5);

  vec2 mcp = mcpField(screen, u_aspect);
  float od = mcp.x;

  float c = cos(-0.22);
  float s = sin(-0.22);
  mat2 rot = mat2(c, s, -s, c);
  vec2 base = rot * screen;

  vec2 bc = rot * vec2(0.24 * u_aspect, -0.02);
  vec2 q = base - bc;
  float hug = 1.0 - exp(-max(od, 0.0) / 0.08);
  float psi = q.y * hug;
  vec2 p = vec2(base.x, bc.y + psi);

  vec2 m = rot * vec2((u_mouse.x - 0.5) * u_aspect, u_mouse.y - 0.5);
  vec2 d = base - m;
  float heat = u_mouseStrength * exp(-(d.x * d.x * 2.0 + d.y * d.y * 6.0));
  p.y += heat * 0.012 * fbmSimplex3d(vec3(base.x * 6.0, base.y * 8.0, t * 2.5));

  float e = 0.0;
  e += 1.00 * streamLayer(p, t, 3.0, 1.0, 11.0, 160.0);
  e += 0.65 * streamLayer(p, t, 5.2, 1.7, 29.0, 260.0);
  e += 0.45 * streamLayer(p, t, 8.5, 2.7, 47.0, 420.0);
  e *= 1.0 + 1.5 * heat;

  float leading = smoothstep(0.08, -0.05, q.x);
  float throb = 0.7 + 0.6 * fbmSimplex3d(vec3(-t * 1.7, screen.y * 3.0, 5.0));
  float impact = leading * exp(-max(od, 0.0) * 18.0) * throb;
  float pileUp = leading * exp(-max(od, 0.0) * 6.5);
  float shadow = 0.55 * smoothstep(-0.04, 0.10, q.x) * exp(-max(q.x, 0.0) * 2.2)
    * exp(-(q.y * q.y) / 0.017);

  float carve = smoothstep(-0.002, 0.004, od);
  e *= carve;
  e *= 1.0 + 2.2 * impact + 0.6 * pileUp;
  e *= 1.0 - shadow;

  float env = exp(-pow(base.y - bc.y, 2.0) * 9.0);
  float glow = e * env;

  float ambient = 0.5 + 0.5 * fbmSimplex3d(vec3(p.x * 0.5, p.y * 1.2, t * 0.05 + 3.0));
  glow += (0.03 + 0.06 * ambient) * env * mix(0.45, 1.0, u_theme) * carve;
  glow += (0.5 * impact + 0.1 * pileUp) * carve;

  float rampT = clamp((uv.x - 0.24) * 1.4 + heat * 0.3, 0.0, 1.0);
  vec3 col = ramp(rampT, u_theme);
  col = mix(col, vec3(1.0), (smoothstep(1.1, 2.1, e) * 0.55 + impact * 0.3) * u_theme);

  float edge = smoothstep(0.24, 0.54, uv.x) * smoothstep(1.0, 0.88, uv.x)
    * smoothstep(0.0, 0.14, uv.y) * smoothstep(1.0, 0.78, uv.y);

  if (u_theme < 0.5) {
    float cellPx = max(2.0, floor(u_res.y / 260.0 + 0.5));
    vec2 cellId = floor(floor(uv * u_res) / cellPx);
    float stream = smoothstep(0.06, 1.0, clamp(glow, 0.0, 1.0) * edge * u_fade) * 0.62;
    float packet = exp(-pow((mcp.y - fract(t * 0.25)) * 7.0, 2.0));
    float body = smoothstep(0.006, -0.006, od);
    float v = clamp(max(stream, body * (0.72 + 0.25 * packet) * u_fade), 0.0, 1.0);
    float hue = clamp((uv.x - 0.3) * 1.6, 0.0, 1.0);
    vec3 ink = mix(vec3(0.0, 0.80, 0.49), vec3(0.13, 0.80, 0.76), hue);
    vec3 dotRgb = mix(mix(ink, vec3(1.0), 0.45), ink, smoothstep(0.15, 0.7, v));
    float dotA = step(bayer8(cellId) + 0.004, v);
    fragColor = vec4(dotRgb * dotA, dotA);
    return;
  }

  float a = clamp(glow, 0.0, 1.0) * edge * u_fade;
  a *= mix(0.76, 1.0, u_theme);
  vec3 rgb = col * a;

  float inside = 1.0 - carve;
  vec2 glPos = mcpLocal(screen, u_aspect);
  vec3 markRamp = ramp(clamp((glPos.x - 3.0) / 20.0, 0.0, 1.0), u_theme);
  float shimmer = 0.6 + 0.4 * fbmSimplex3d(vec3(glPos.x * 0.30, glPos.y * 0.22 - t * 1.6, 9.0));
  float innerRim = exp(min(od, 0.0) / 0.009);
  float packet = exp(-pow((mcp.y - fract(t * 0.25)) * 7.0, 2.0));

  vec3 emissive = markRamp * innerRim * (0.45 + 0.35 * throb) * shimmer;
  emissive += markRamp * packet * (0.12 + 1.15 * innerRim);
  emissive += vec3(1.0) * packet * innerRim * 0.32 * u_theme;
  emissive *= inside * u_fade;

  float glassA = mix(0.24, 0.36, u_theme);
  vec3 glassTint = mix(vec3(0.03, 0.09, 0.08), vec3(0.0), u_theme);
  float emisA = clamp(max(emissive.r, max(emissive.g, emissive.b)), 0.0, 1.0);
  rgb += glassTint * glassA * inside * u_fade + emissive;
  a = clamp(a + (glassA * inside + emisA * 0.85) * u_fade, 0.0, 1.0);

  a = clamp(a + (hashNoise(uv * 8192.0) - 0.5) * 0.006, 0.0, 1.0);
  fragColor = vec4(rgb, a);
}`

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader)
    return null
  }
  return shader
}

export function startMcpShaderGl(
  canvas: HTMLCanvasElement,
  options: McpShaderOptions = {},
): McpShaderHandle {
  let disposed = false
  let rafId = 0
  let dark = options.dark ?? false

  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false })
  if (!gl) {
    return { setTheme() {}, stop() {} }
  }

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER)
  const program = vs && fs ? gl.createProgram() : null
  if (!vs || !fs || !program) {
    return { setTheme() {}, stop() {} }
  }

  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  gl.deleteShader(vs)
  gl.deleteShader(fs)

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program)
    return { setTheme() {}, stop() {} }
  }

  gl.useProgram(program)
  const buffer = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)

  const posLoc = gl.getAttribLocation(program, 'pos')
  gl.enableVertexAttribArray(posLoc)
  gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0)

  const uTime = gl.getUniformLocation(program, 'u_time')
  const uFade = gl.getUniformLocation(program, 'u_fade')
  const uTheme = gl.getUniformLocation(program, 'u_theme')
  const uAspect = gl.getUniformLocation(program, 'u_aspect')
  const uMouse = gl.getUniformLocation(program, 'u_mouse')
  const uMouseStrength = gl.getUniformLocation(program, 'u_mouseStrength')
  const uRes = gl.getUniformLocation(program, 'u_res')

  const syncSize = () => {
    const rect = canvas.getBoundingClientRect()
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
    const width = Math.max(1, Math.round(rect.width * dpr))
    const height = Math.max(1, Math.round(rect.height * dpr))
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    gl.viewport(0, 0, width, height)
    return width / height
  }

  let targetX = 0.5
  let targetY = 0.5
  let targetStrength = 0
  let mouseX = 0.5
  let mouseY = 0.5
  let mouseStrength = 0

  const render = (timeSeconds: number, fade: number) => {
    if (disposed) return
    const aspect = syncSize()
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.uniform1f(uTime, timeSeconds)
    gl.uniform1f(uFade, fade)
    gl.uniform1f(uTheme, dark ? 1 : 0)
    gl.uniform1f(uAspect, aspect)
    gl.uniform2f(uMouse, mouseX, mouseY)
    gl.uniform1f(uMouseStrength, mouseStrength)
    gl.uniform2f(uRes, canvas.width, canvas.height)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  let detachPointer: (() => void) | undefined
  const observer = new ResizeObserver(() => {
    if (options.static) render(STATIC_TIME, 1)
  })
  observer.observe(canvas)

  if (options.static) {
    render(STATIC_TIME, 1)
  }
  else {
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

    const startMs = performance.now()
    let lastMs = startMs
    const tick = (nowMs: number) => {
      if (disposed) return
      const dt = Math.min(0.1, (nowMs - lastMs) / 1000)
      lastMs = nowMs
      const elapsed = (nowMs - startMs) / 1000

      const ease = 1 - Math.exp(-dt * 5)
      mouseX += (targetX - mouseX) * ease
      mouseY += (targetY - mouseY) * ease
      mouseStrength += (targetStrength - mouseStrength) * ease * 0.7

      const fade = Math.min(1, elapsed / 1.1)
      render(elapsed, fade * (2 - fade))
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
  }

  options.onReady?.()

  return {
    setTheme(isDark) {
      dark = isDark
      if (options.static) render(STATIC_TIME, 1)
    },
    stop() {
      disposed = true
      cancelAnimationFrame(rafId)
      observer.disconnect()
      detachPointer?.()
      gl.deleteBuffer(buffer)
      gl.deleteProgram(program)
    },
  }
}
