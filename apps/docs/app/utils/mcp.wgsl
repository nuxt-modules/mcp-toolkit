// Nuxt MCP slipstream — hero shader for the Nuxt MCP Toolkit docs.
// Soft ribbons of data stream along a diagonal and break around the MCP mark
// like a wind-tunnel test: the flow hugs the glyph, lights its leading edges,
// and leaves a calm wake behind it, while a packet of current rides the wire.
// Colored by a Nuxt-native luminous spectrum (#0F70E0 -> #00DC82 -> #2EE8DE -> #ADFFD6).
// Output is premultiplied alpha over a transparent canvas so the page
// background shows through.
import { fbmSimplex3d } from "@vgpu/wgsl-std/noise/simplex";
import { pcg2d, unitFloat } from "@vgpu/wgsl-std/hash";

struct Params {
  time: f32,
  fade: f32,          // global intensity 0..1 (entrance + reduced motion)
  theme: f32,         // 0 = light mode, 1 = dark mode
  aspect: f32,        // canvas width / height
  mouse: vec2f,       // pointer position in canvas UV
  mouseStrength: f32, // eased pointer presence 0..1
  resolution: vec2f,  // rendered canvas size in pixels (one pixel per dither cell in light mode)
}
@group(0) @binding(0) var<uniform> params: Params;

fn ramp(t: f32, theme: f32) -> vec3f {
  // Electric azure -> Nuxt emerald (#00DC82) -> bright cyan (#2EE8DE) -> hot mint
  let azure   = vec3f(0.060, 0.440, 0.880);
  let emerald = vec3f(0.000, 0.863, 0.510);
  let cyan    = vec3f(0.180, 0.910, 0.870);
  let mint    = vec3f(0.680, 1.000, 0.840);
  let c = mix(azure, emerald, smoothstep(0.05, 0.46, t));
  let d = mix(c, cyan, smoothstep(0.46, 0.84, t));
  let col = mix(d, mint, smoothstep(0.84, 1.0, t));
  // Deepen slightly in light mode so the ribbons read crisply on pure white
  return col * mix(0.76, 1.0, theme);
}

// Ordered 8x8 Bayer threshold in [0, 1) for an integer cell.
fn bayer2(a: vec2f) -> f32 {
  let b = floor(a);
  return fract(b.x / 2.0 + b.y * b.y * 0.75);
}
fn bayer8(a: vec2f) -> f32 {
  return (bayer2(0.25 * a) * 0.25 + bayer2(0.5 * a)) * 0.25 + bayer2(a);
}

// One family of stream lines. Gaussian core + soft halo keep lines luminous
// and crease-free however coordinates bend around the glyph.
fn streamLayer(p: vec2f, t: f32, laneFreq: f32, speed: f32, seed: f32, coreW: f32) -> f32 {
  let lane = p.y * laneFreq;
  let field = fbmSimplex3d(vec3f(p.x * 0.22 + seed * 3.1, lane, seed + t * 0.04), 2, 2.17, 0.5);
  let core = exp(-field * field * coreW);
  let halo = exp(-field * field * coreW * 0.12);
  let pulse = 0.5 + 0.5 * fbmSimplex3d(vec3f(p.x * 1.6 - t * speed, lane * 0.6, seed * 7.7), 2, 2.17, 0.5);
  return (core + 0.45 * halo) * (0.25 + 1.6 * pulse * pulse);
}

// Screen-space point -> glyph-local coordinates (24x24 units).
fn mcpLocal(s: vec2f, aspect: f32) -> vec2f {
  let center = vec2f(0.24 * aspect, -0.02);
  let scale = 0.46 / 24.0;
  return (s - center) / scale + vec2f(12.0, 12.0);
}

const PTS = array<vec2f, 56>(
  // outer left leg -> top U -> middle diagonal
  vec2f(1.85, 11.19), vec2f(11.48, 1.75), vec2f(12.00, 1.33),
  vec2f(12.59, 1.03), vec2f(13.23, 0.84), vec2f(13.90, 0.78),
  vec2f(14.56, 0.85), vec2f(15.19, 1.04), vec2f(15.78, 1.35),
  vec2f(16.30, 1.77), vec2f(16.73, 2.28), vec2f(17.05, 2.86),
  vec2f(17.25, 3.49), vec2f(17.33, 4.15), vec2f(17.28, 4.82),
  vec2f(17.10, 5.46), vec2f(16.81, 6.06), vec2f(16.40, 6.58),
  vec2f(9.02, 13.60),
  // shoulder -> right U -> right leg -> kink -> tail
  vec2f(16.44, 1.92), vec2f(17.45, 3.04), vec2f(18.55, 4.15),
  vec2f(19.75, 5.25), vec2f(21.10, 6.47), vec2f(21.46, 6.87),
  vec2f(21.75, 7.32), vec2f(21.97, 7.80), vec2f(22.10, 8.32),
  vec2f(22.15, 8.85), vec2f(22.11, 9.38), vec2f(21.99, 9.90),
  vec2f(21.78, 10.39), vec2f(21.50, 10.85), vec2f(21.15, 11.25),
  vec2f(12.45, 19.78), vec2f(12.55, 20.90), vec2f(14.23, 23.11),
  // inner diagonal -> bottom hairpin -> diagonal up
  vec2f(13.88, 4.11), vec2f(6.77, 11.09), vec2f(6.35, 11.59),
  vec2f(6.03, 12.16), vec2f(5.84, 12.79), vec2f(5.77, 13.44),
  vec2f(5.83, 14.09), vec2f(6.02, 14.72), vec2f(6.33, 15.30),
  vec2f(6.75, 15.80), vec2f(7.27, 16.21), vec2f(7.85, 16.51),
  vec2f(8.48, 16.69), vec2f(9.13, 16.74), vec2f(9.78, 16.66),
  vec2f(10.40, 16.46), vec2f(10.97, 16.13), vec2f(11.47, 15.70),
  vec2f(18.70, 8.84),
);

// The MCP mark as a capsule-chain SDF: returns (signed distance in canvas
// units, arc position 0..1 along the wire) so a packet of current can travel
// through the glyph. The arc position only feeds the packet inside the mark, so
// its weighted pass runs only next to the strokes.
fn mcpField(s: vec2f, aspect: f32) -> vec2f {
  let g = mcpLocal(s, aspect);

  var best = 1e9;
  for (var i = 0; i < 55; i = i + 1) {
    if (i == 18 || i == 36) { continue; }
    let a = PTS[i];
    let ab = PTS[i + 1] - a;
    let h = clamp(dot(g - a, ab) / dot(ab, ab), 0.0, 1.0);
    let v = g - a - ab * h;
    best = min(best, dot(v, v));
  }
  let dist = sqrt(best);

  var bestS = 0.0;
  if (dist < 1.2) {
    var sNum = 0.0;
    var sDen = 0.0;
    var cum = 0.0;
    for (var i = 0; i < 55; i = i + 1) {
      // Stroke 2 branches from Stroke 1 at (16.44, 1.92) — match its arc length
      // (19.017) so the current packet splits smoothly across the shoulder junction.
      if (i == 18) {
        cum = 19.017;
        continue;
      }
      if (i == 36) { continue; }
      let a = PTS[i];
      let ab = PTS[i + 1] - a;
      let len = length(ab);
      let h = clamp(dot(g - a, ab) / dot(ab, ab), 0.0, 1.0);
      let v = g - a - ab * h;
      let w = exp(-dot(v, v) * 14.0);
      sNum = sNum + w * (cum + h * len) / 77.374;
      sDen = sDen + w;
      cum = cum + len;
    }
    bestS = sNum / max(sDen, 1e-6);
  }
  return vec2f((dist - 0.85) * (0.46 / 24.0), bestS);
}

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  // The edge fade clears everything left of 0.24, and the mark sits right of center at every hero aspect.
  if (uv.x <= 0.24) {
    return vec4f(0.0);
  }

  let t = params.time * 0.65;
  let screen = vec2f((uv.x - 0.5) * params.aspect, uv.y - 0.5);

  let mcp = mcpField(screen, params.aspect);
  let od = mcp.x;

  let c = cos(-0.22);
  let s = sin(-0.22);
  let rot = mat2x2f(c, s, -s, c);
  let base = rot * screen;

  // Wind-tunnel stream function around the MCP mark.
  let bc = rot * vec2f(0.24 * params.aspect, -0.02);
  let q = base - bc;
  let hug = 1.0 - exp(-max(od, 0.0) / 0.08);
  let psi = q.y * hug;
  var p = vec2f(base.x, bc.y + psi);

  // Pointer in rotated stream space ignites the stream with inertial shimmer.
  var m = vec2f((params.mouse.x - 0.5) * params.aspect, params.mouse.y - 0.5);
  m = rot * m;
  let d = base - m;

  let heat = params.mouseStrength * exp(-(d.x * d.x * 2.0 + d.y * d.y * 6.0));
  if (heat > 0.001) {
    p.y += heat * 0.012 * fbmSimplex3d(vec3f(base.x * 6.0, base.y * 8.0, t * 2.5), 2, 2.17, 0.5);
  }

  // Leading-edge collision glow, upstream pile-up, and downstream wake.
  let leading = smoothstep(0.08, -0.05, q.x);
  let near = leading * exp(-max(od, 0.0) * 18.0);
  var throb = 1.0;
  if (near > 0.0005 || od < 0.004) {
    throb = 0.7 + 0.6 * fbmSimplex3d(vec3f(-t * 1.7, screen.y * 3.0, 5.0), 2, 2.17, 0.5);
  }
  let impact = near * throb;
  let pileUp = leading * exp(-max(od, 0.0) * 6.5);
  let shadow = 0.55 * smoothstep(-0.04, 0.10, q.x) * exp(-max(q.x, 0.0) * 2.2)
    * exp(-(q.y * q.y) / 0.017);

  // The stream is carved out of the mark, so it is only evaluated outside it.
  let carve = smoothstep(-0.002, 0.004, od);
  var e = 0.0;
  if (carve > 0.0) {
    e += 1.00 * streamLayer(p, t, 3.0, 1.0, 11.0, 160.0);
    e += 0.65 * streamLayer(p, t, 5.2, 1.7, 29.0, 260.0);
    e += 0.45 * streamLayer(p, t, 8.5, 2.7, 47.0, 420.0);
  }
  e *= 1.0 + 1.5 * heat;
  e *= carve;
  e *= 1.0 + 2.2 * impact + 0.6 * pileUp;
  e *= 1.0 - shadow;

  let dy = base.y - bc.y;
  let env = exp(-dy * dy * 9.0);
  var glow = e * env;

  let ambient = 0.5 + 0.5 * fbmSimplex3d(vec3f(p.x * 0.5, p.y * 1.2, t * 0.05 + 3.0), 2, 2.17, 0.5);
  glow += (0.03 + 0.06 * ambient) * env * mix(0.45, 1.0, params.theme) * carve;
  glow += (0.5 * impact + 0.1 * pileUp) * carve;

  // Fade canvas edges so the stream dissolves cleanly into the hero without clipping text.
  let edge = smoothstep(0.24, 0.54, uv.x) * smoothstep(1.0, 0.88, uv.x)
    * smoothstep(0.0, 0.14, uv.y) * smoothstep(1.0, 0.78, uv.y);

  // Distance to the packet wraps around the wire, so it enters the start as it leaves the end
  // instead of jumping back when the phase restarts.
  let pd = mcp.y - fract(t * 0.25);
  let pk = (pd - floor(pd + 0.5)) * 7.0;
  let packet = exp(-pk * pk);

  // Light mode: stream and mark become one ordered-dither field of light emerald-cyan dots. The
  // canvas renders one pixel per dot and is scaled up without smoothing, so each pixel is a cell.
  // The mark is a denser region of the same dots, so it blends into the flow, and the current
  // packet thickens the dots as it rides the wire.
  if (params.theme < 0.5) {
    let cellId = floor(uv * params.resolution);
    let stream = smoothstep(0.06, 1.0, clamp(glow, 0.0, 1.0) * edge * params.fade) * 0.62;
    let body = smoothstep(0.006, -0.006, od);
    let v = clamp(max(stream, body * (0.72 + 0.25 * packet) * params.fade), 0.0, 1.0);
    let hue = clamp((uv.x - 0.3) * 1.6, 0.0, 1.0);
    let ink = mix(vec3f(0.0, 0.80, 0.49), vec3f(0.13, 0.80, 0.76), hue);
    let dotRgb = mix(mix(ink, vec3f(1.0), 0.45), ink, smoothstep(0.15, 0.7, v));
    let dotA = step(bayer8(cellId) + 0.004, v);
    return vec4f(dotRgb * dotA, dotA);
  }

  let rampT = clamp((uv.x - 0.24) * 1.4 + heat * 0.3, 0.0, 1.0);
  var col = ramp(rampT, params.theme);

  // White-hot cores where packets stack and strike the leading edge in dark mode.
  col = mix(col, vec3f(1.0), (smoothstep(1.1, 2.1, e) * 0.55 + impact * 0.3) * params.theme);

  var a = clamp(glow, 0.0, 1.0) * edge * params.fade;
  a *= mix(0.76, 1.0, params.theme);
  var rgb = col * a;

  // The MCP mark itself: dark glass charged by the stream with an emerald-cyan
  // rim and a current packet riding end-to-end along the strokes.
  let inside = 1.0 - carve;
  if (inside > 0.0) {
    let gl = mcpLocal(screen, params.aspect);
    let markRamp = ramp(clamp((gl.x - 3.0) / 20.0, 0.0, 1.0), params.theme);
    let shimmer = 0.6 + 0.4 * fbmSimplex3d(vec3f(gl.x * 0.30, gl.y * 0.22 - t * 1.6, 9.0), 2, 2.17, 0.5);
    let innerRim = exp(min(od, 0.0) / 0.009);

    var emissive = markRamp * innerRim * (0.45 + 0.35 * throb) * shimmer;
    emissive += markRamp * packet * (0.12 + 1.15 * innerRim);
    emissive += vec3f(1.0) * packet * innerRim * 0.32 * params.theme;
    emissive *= inside * params.fade;

    let glassA = mix(0.24, 0.36, params.theme);
    let glassTint = mix(vec3f(0.03, 0.09, 0.08), vec3f(0.0, 0.0, 0.0), params.theme);
    let emisA = clamp(max(emissive.r, max(emissive.g, emissive.b)), 0.0, 1.0);
    rgb += glassTint * glassA * inside * params.fade + emissive;
    a = clamp(a + (glassA * inside + emisA * 0.85) * params.fade, 0.0, 1.0);
  }

  // Dither subtle gradients to avoid banding on 8-bit displays.
  let noise = unitFloat(pcg2d(bitcast<vec2u>(vec2i(uv * 8192.0))).x);
  a = clamp(a + (noise - 0.5) * 0.006, 0.0, 1.0);

  return vec4f(rgb, a);
}
