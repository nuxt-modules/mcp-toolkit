// Nitro slipstream — hero shader for the Nitro MCP Toolkit docs.
// Soft ribbons of data stream along the bolt's diagonal and break around the
// Nitro bolt like a wind-tunnel obstacle. Colored by the brand gradient
// (#31B2F3 -> #F27CEC -> #FD6641). Output is premultiplied alpha over a
// transparent canvas so the page background shows through.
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

// Signed distance to the Nitro bolt, in 40x40 logo units. One vertex per
// corner — the sharp intersections of the logo path's straight edges — so the
// rounding in boltDist turns every corner into a single clean arc.
fn boltSdf(sp: vec2f) -> f32 {
  // vertices are the logo's sharp corners inset by the rounding radius, so
  // the (sdf - r) rounding lands exactly on the true outline — slim strokes,
  // not a dilated fat version
  var v = array<vec2f, 8>(
    vec2f(25.80, 18.22), // bar tip
    vec2f(17.85, 31.30), // tail bottom right
    vec2f(17.01, 31.30), // tail bottom left
    vec2f(19.63, 21.19), // notch under the bar
    vec2f(13.90, 21.19), // bar left end
    vec2f(17.13, 8.70),  // head top left
    vec2f(20.97, 8.70),  // head top right
    vec2f(19.34, 18.22), // underarm above the bar
  );
  var d = dot(sp - v[0], sp - v[0]);
  var sgn = 1.0;
  var j = 7;
  for (var i = 0; i < 8; i = i + 1) {
    let e = v[j] - v[i];
    let w = sp - v[i];
    let b = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    d = min(d, dot(b, b));
    let c1 = sp.y >= v[i].y;
    let c2 = sp.y < v[j].y;
    let c3 = e.x * w.y > e.y * w.x;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) { sgn = -sgn; }
    j = i;
  }
  return sgn * sqrt(d);
}

// Distance from a screen-space point to the bolt, in canvas-height units.
// The bolt sits mid-stream (~uv 0.56, 0.48), about a third of the hero tall.
// Screen-space point -> bolt-local logo coordinates (40x40 units)
fn boltLocal(s: vec2f, aspect: f32) -> vec2f {
  let center = vec2f(0.06 * aspect, -0.02);
  let scale = 0.32 / 24.0;
  return (s - center) / scale + vec2f(19.85, 20.0);
}

fn boltDist(s: vec2f, aspect: f32) -> f32 {
  // subtracting the radius rounds every corner into an arc, like the logo
  return (boltSdf(boltLocal(s, aspect)) - 0.7) * (0.32 / 24.0);
}

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let t = params.time;
  let screen = vec2f((uv.x - 0.5) * params.aspect, uv.y - 0.5);

  // exact bolt distance, used for the silhouette and the impact light
  let bd = boltDist(screen, params.aspect);

  // slight diagonal, like the bolt
  let c = cos(-0.22);
  let s = sin(-0.22);
  let rot = mat2x2f(c, s, -s, c);
  let base = rot * screen;

  // wind-tunnel flow around the bolt itself: a pseudo stream function that
  // vanishes on the bolt's surface, so its level sets — the streamlines —
  // hug the actual silhouette and rejoin behind it. No proxy body, no bubble;
  // the factor is exactly 0 inside the bolt, which is the carved region.
  let bc = rot * vec2f(0.06 * params.aspect, -0.02);
  let q = base - bc;
  let hug = 1.0 - exp(-max(bd, 0.0) / 0.08);
  let psi = q.y * hug;
  var p = vec2f(base.x, bc.y + psi);

  // pointer in the same rotated stream space
  var m = vec2f((params.mouse.x - 0.5) * params.aspect, params.mouse.y - 0.5);
  m = rot * m;
  let d = base - m;

  // bow-wave around the pointer: lines bend away and energize slightly
  let wake = params.mouseStrength * exp(-(d.x * d.x * 3.0 + d.y * d.y * 14.0));
  p.y += d.y * wake * 0.3;

  // three families of lines: broad and slow up front, finer and faster behind
  var e = 0.0;
  e += 1.00 * streamLayer(p, t, 3.0, 1.0, 11.0, 160.0);
  e += 0.65 * streamLayer(p, t, 5.2, 1.7, 29.0, 260.0);
  e += 0.45 * streamLayer(p, t, 8.5, 2.7, 47.0, 420.0);
  e *= 1.0 + 0.7 * wake;

  // the collision: the bolt's leading edges catch the flow and light up,
  // energy piles ahead of the body, and a slower dark wake trails behind it
  let leading = smoothstep(0.08, -0.05, q.x);
  // packets arriving at the surface make the impact throb along the edge
  let throb = 0.7 + 0.6 * fbmSimplex3d(vec3f(-t * 1.7, screen.y * 3.0, 5.0), 2, 2.17, 0.5);
  let impact = leading * exp(-max(bd, 0.0) * 18.0) * throb;
  let pileUp = leading * exp(-max(bd, 0.0) * 6.5);
  let shadow = 0.55 * smoothstep(-0.04, 0.10, q.x) * exp(-max(q.x, 0.0) * 2.2)
    * exp(-(q.y * q.y) / 0.017);

  // carve the bolt out of the stream; lines flare where they slam into it
  let carve = smoothstep(-0.002, 0.004, bd);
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

  // stagnation glow: the impact energy draws the bolt's leading outline
  glow += (0.5 * impact + 0.1 * pileUp) * carve;

  // color travels the bolt gradient along the flow direction
  let rampT = clamp(uv.x * 1.15 - 0.08, 0.0, 1.0);
  var col = ramp(rampT);

  // white-hot where packets stack and where the flow hits the bolt (dark mode)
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

  // ---- the bolt itself: dark glass charged by the stream ----
  let inside = 1.0 - carve;
  let bl = boltLocal(screen, params.aspect);
  // the bolt carries its own brand gradient, like the logo mark
  let boltRamp = ramp(clamp((bl.x - 13.0) / 14.0, 0.0, 1.0));
  // energy streaming down through the glass
  let shimmer = 0.6 + 0.4 * fbmSimplex3d(vec3f(bl.x * 0.30, bl.y * 0.22 - t * 1.6, 9.0), 2, 2.17, 0.5);
  // a lit edge just inside the silhouette, throbbing with the impacts
  let innerRim = exp(min(bd, 0.0) / 0.009);
  // and every few seconds a discharge rides down the bolt
  let axisV = (bl.y - 8.0) / 24.0;
  let crest = fract(t * 0.35) * 1.6 - 0.3;
  let discharge = exp(-pow((axisV - crest) * 4.5, 2.0));

  var emissive = boltRamp * innerRim * (0.4 + 0.32 * throb) * shimmer;
  emissive += boltRamp * discharge * (0.1 + 1.1 * innerRim);
  emissive += vec3f(1.0) * discharge * innerRim * 0.3;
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
