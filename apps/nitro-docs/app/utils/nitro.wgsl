// Nitro slipstream — hero shader for the Nitro MCP Toolkit docs.
// Soft ribbons of data stream along a diagonal and break around the MCP mark
// like a wind-tunnel test: the flow hugs the glyph, lights its leading edges,
// and leaves a calm wake behind it, while a packet of current rides the wire.
// Colored by the brand gradient (#31B2F3 -> #F27CEC -> #FD6641). Output is
// premultiplied alpha over a transparent canvas so the page background shows
// through.
import { fbmSimplex3d } from "@vgpu/wgsl-std/noise/simplex";
import { pcg2d, unitFloat } from "@vgpu/wgsl-std/hash";

struct Params {
  time: f32,
  fade: f32,          // global intensity 0..1 (entrance + reduced motion)
  theme: f32,         // 0 = light mode, 1 = dark mode
  aspect: f32,        // canvas width / height
  mouse: vec2f,       // pointer position in canvas UV
  mouseStrength: f32, // eased pointer presence 0..1
}
@group(0) @binding(0) var<uniform> params: Params;

fn ramp(t: f32) -> vec3f {
  let blue    = vec3f(0.192, 0.698, 0.953); // #31B2F3
  let magenta = vec3f(0.949, 0.486, 0.925); // #F27CEC
  let orange  = vec3f(0.992, 0.400, 0.255); // #FD6641
  let ember   = vec3f(1.000, 0.760, 0.420); // hot tail
  let c = mix(blue, magenta, smoothstep(0.05, 0.45, t));
  let d = mix(c, orange, smoothstep(0.45, 0.85, t));
  return mix(d, ember, smoothstep(0.85, 1.0, t));
}

// One family of stream lines. The field varies slowly in x so its crests stay
// nearly straight. Each line is a thin bright core wrapped in a soft halo —
// both Gaussian profiles, so they are crease-free and anti-aliased however the
// coordinates bend — which is what keeps the look luminous instead of mushy.
// Packets of light race along each line at `speed`; `coreW` sets thinness.
fn streamLayer(p: vec2f, t: f32, laneFreq: f32, speed: f32, seed: f32, coreW: f32) -> f32 {
  let lane = p.y * laneFreq;
  let field = fbmSimplex3d(vec3f(p.x * 0.22 + seed * 3.1, lane, seed + t * 0.04), 2, 2.17, 0.5);
  let core = exp(-field * field * coreW);
  let halo = exp(-field * field * coreW * 0.12);
  let pulse = 0.5 + 0.5 * fbmSimplex3d(vec3f(p.x * 1.6 - t * speed, lane * 0.6, seed * 7.7), 2, 2.17, 0.5);
  return (core + 0.45 * halo) * (0.25 + 1.6 * pulse * pulse);
}

// Screen-space point -> glyph-local coordinates (24x24 units). The mark sits
// mid-stream (~uv 0.56, 0.48), a bit under half the hero tall.
fn mcpLocal(s: vec2f, aspect: f32) -> vec2f {
  let center = vec2f(0.06 * aspect, -0.02);
  let scale = 0.42 / 24.0;
  return (s - center) / scale + vec2f(12.0, 12.0);
}

// The MCP mark as a capsule-chain SDF: the glyph's three serpentine strokes
// traced from the official 24x24 path, with every U-turn sampled from the
// path's exact arc centers and radii. Returns (signed distance in canvas
// units, arc position 0..1 along the wire) so a packet of current can travel
// through the glyph.
fn mcpField(s: vec2f, aspect: f32) -> vec2f {
  let g = mcpLocal(s, aspect);

  var pts = array<vec2f, 56>(
    // outer left leg -> top U (dense arc) -> middle diagonal down to its cap
    vec2f(1.85, 11.19), vec2f(11.48, 1.75), vec2f(12.00, 1.33),
    vec2f(12.59, 1.03), vec2f(13.23, 0.84), vec2f(13.90, 0.78),
    vec2f(14.56, 0.85), vec2f(15.19, 1.04), vec2f(15.78, 1.35),
    vec2f(16.30, 1.77), vec2f(16.73, 2.28), vec2f(17.05, 2.86),
    vec2f(17.25, 3.49), vec2f(17.33, 4.15), vec2f(17.28, 4.82),
    vec2f(17.10, 5.46), vec2f(16.81, 6.06), vec2f(16.40, 6.58),
    vec2f(9.02, 13.60),
    // shoulder (branching on the top-U circle, so its cap is buried in the
    // stroke) -> right U (dense arc) -> right leg -> kink -> tail
    vec2f(16.44, 1.92), vec2f(17.45, 3.04), vec2f(18.55, 4.15),
    vec2f(19.75, 5.25), vec2f(21.10, 6.47), vec2f(21.46, 6.87),
    vec2f(21.75, 7.32), vec2f(21.97, 7.80), vec2f(22.10, 8.32),
    vec2f(22.15, 8.85), vec2f(22.11, 9.38), vec2f(21.99, 9.90),
    vec2f(21.78, 10.39), vec2f(21.50, 10.85), vec2f(21.15, 11.25),
    vec2f(12.45, 19.78), vec2f(12.55, 20.90), vec2f(14.23, 23.11),
    // inner diagonal -> bottom hairpin (dense arc) -> diagonal up to its cap
    vec2f(13.88, 4.11), vec2f(6.77, 11.09), vec2f(6.35, 11.59),
    vec2f(6.03, 12.16), vec2f(5.84, 12.79), vec2f(5.77, 13.44),
    vec2f(5.83, 14.09), vec2f(6.02, 14.72), vec2f(6.33, 15.30),
    vec2f(6.75, 15.80), vec2f(7.27, 16.21), vec2f(7.85, 16.51),
    vec2f(8.48, 16.69), vec2f(9.13, 16.74), vec2f(9.78, 16.66),
    vec2f(10.40, 16.46), vec2f(10.97, 16.13), vec2f(11.47, 15.70),
    vec2f(18.70, 8.84),
  );

  // plain hard min: the shoulder peels off the top U along its exact
  // tangent, so the union's outline is crease-free by construction
  var best = 1e9;
  var bestS = 0.0;
  var cum = 0.0;
  for (var i = 0; i < 55; i = i + 1) {
    if (i == 18 || i == 36) { continue; } // gaps between the three strokes
    let a = pts[i];
    let b = pts[i + 1];
    let ab = b - a;
    let len = length(ab);
    let h = clamp(dot(g - a, ab) / dot(ab, ab), 0.0, 1.0);
    let segD = length(g - a - ab * h);
    if (segD < best) {
      best = segD;
      bestS = (cum + h * len) / 92.67;
    }
    cum = cum + len;
  }
  return vec2f((best - 0.85) * (0.42 / 24.0), bestS);
}

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let t = params.time;
  let screen = vec2f((uv.x - 0.5) * params.aspect, uv.y - 0.5);

  // the MCP mark is the body in the tunnel; everything downstream of this
  // SDF — flow, carve, impact light, wake, glass — follows its shape
  let mcp = mcpField(screen, params.aspect);
  let od = mcp.x;

  // slight diagonal for the stream
  let c = cos(-0.22);
  let s = sin(-0.22);
  let rot = mat2x2f(c, s, -s, c);
  let base = rot * screen;

  // wind-tunnel flow around the mark itself: a pseudo stream function that
  // vanishes on the glyph's surface, so its level sets — the streamlines —
  // hug the actual strokes and rejoin behind them. The factor is exactly 0
  // inside the strokes, which is the carved region.
  let bc = rot * vec2f(0.06 * params.aspect, -0.02);
  let q = base - bc;
  let hug = 1.0 - exp(-max(od, 0.0) / 0.08);
  let psi = q.y * hug;
  var p = vec2f(base.x, bc.y + psi);

  // pointer in the same rotated stream space
  var m = vec2f((params.mouse.x - 0.5) * params.aspect, params.mouse.y - 0.5);
  m = rot * m;
  let d = base - m;

  // the pointer ignites the stream: a warm zone with a fine heat-haze
  // shimmer; the brightness and hue shift are applied further down
  let heat = params.mouseStrength * exp(-(d.x * d.x * 2.0 + d.y * d.y * 6.0));
  p.y += heat * 0.012 * fbmSimplex3d(vec3f(base.x * 6.0, base.y * 8.0, t * 2.5), 2, 2.17, 0.5);

  // three families of lines: broad and slow up front, finer and faster behind
  var e = 0.0;
  e += 1.00 * streamLayer(p, t, 3.0, 1.0, 11.0, 160.0);
  e += 0.65 * streamLayer(p, t, 5.2, 1.7, 29.0, 260.0);
  e += 0.45 * streamLayer(p, t, 8.5, 2.7, 47.0, 420.0);
  e *= 1.0 + 1.5 * heat;

  // the collision: the mark's leading edges catch the flow and light up,
  // energy piles ahead of it, and a slower dark wake trails behind it
  let leading = smoothstep(0.08, -0.05, q.x);
  // packets arriving at the surface make the impact throb along the edge
  let throb = 0.7 + 0.6 * fbmSimplex3d(vec3f(-t * 1.7, screen.y * 3.0, 5.0), 2, 2.17, 0.5);
  let impact = leading * exp(-max(od, 0.0) * 18.0) * throb;
  let pileUp = leading * exp(-max(od, 0.0) * 6.5);
  let shadow = 0.55 * smoothstep(-0.04, 0.10, q.x) * exp(-max(q.x, 0.0) * 2.2)
    * exp(-(q.y * q.y) / 0.017);

  // carve the mark out of the stream; lines flare where they slam into it
  let carve = smoothstep(-0.002, 0.004, od);
  e *= carve;
  e *= 1.0 + 2.2 * impact + 0.6 * pileUp;
  e *= 1.0 - shadow;

  // stream envelope: a band through the middle, dissolving outwards
  let env = exp(-base.y * base.y * 9.0);
  var glow = e * env;

  // soft ambient wash so the lines sit in a glowing stream, not on nothing —
  // kept low so the gaps stay dark and the cores keep their contrast
  let ambient = 0.5 + 0.5 * fbmSimplex3d(vec3f(p.x * 0.5, p.y * 1.2, t * 0.05 + 3.0), 2, 2.17, 0.5);
  glow += (0.03 + 0.06 * ambient) * env * mix(0.4, 1.0, params.theme) * carve;

  // stagnation glow: the impact energy draws the mark's leading outline
  glow += (0.5 * impact + 0.1 * pileUp) * carve;

  // color travels the brand gradient along the flow direction
  let rampT = clamp(uv.x * 1.15 - 0.08 + heat * 0.3, 0.0, 1.0);
  var col = ramp(rampT);

  // white-hot where packets stack and where the flow hits the mark (dark mode)
  col = mix(col, vec3f(1.0), (smoothstep(1.1, 2.1, e) * 0.55 + impact * 0.3) * params.theme);

  // light mode: deepen the palette so it reads on white
  col *= mix(0.82, 1.0, params.theme);

  // fade the canvas edges so the effect dissolves into the page; the wide
  // left ramp keeps the stream from washing over the hero title
  let edge = smoothstep(0.02, 0.38, uv.x) * smoothstep(1.0, 0.82, uv.x)
    * smoothstep(0.0, 0.16, uv.y) * smoothstep(1.0, 0.84, uv.y);

  var a = clamp(glow, 0.0, 1.0) * edge * params.fade;
  a *= mix(0.7, 1.0, params.theme);
  var rgb = col * a;

  // ---- the mark itself: dark glass charged by the stream ----
  // a brand-gradient rim just inside the strokes, energy shimmering through
  // the glass, and a packet of current riding the wire end to end
  let inside = 1.0 - carve;
  let gl = mcpLocal(screen, params.aspect);
  let markRamp = ramp(clamp((gl.x - 3.0) / 20.0, 0.0, 1.0));
  let shimmer = 0.6 + 0.4 * fbmSimplex3d(vec3f(gl.x * 0.30, gl.y * 0.22 - t * 1.6, 9.0), 2, 2.17, 0.5);
  let innerRim = exp(min(od, 0.0) / 0.009);
  let packet = exp(-pow((mcp.y - fract(t * 0.25)) * 7.0, 2.0));

  var emissive = markRamp * innerRim * (0.4 + 0.32 * throb) * shimmer;
  emissive += markRamp * packet * (0.1 + 1.1 * innerRim);
  emissive += vec3f(1.0) * packet * innerRim * 0.3;
  emissive *= inside * params.fade;

  let glassA = mix(0.10, 0.34, params.theme);
  let emisA = clamp(max(emissive.r, max(emissive.g, emissive.b)), 0.0, 1.0);
  rgb += emissive;
  a = clamp(a + (glassA * inside + emisA * 0.85) * params.fade, 0.0, 1.0);

  // dither the subtle gradients so they do not band on 8-bit surfaces
  let noise = unitFloat(pcg2d(bitcast<vec2u>(vec2i(uv * 8192.0))).x);
  a = clamp(a + (noise - 0.5) * 0.006, 0.0, 1.0);

  return vec4f(rgb, a);
}
