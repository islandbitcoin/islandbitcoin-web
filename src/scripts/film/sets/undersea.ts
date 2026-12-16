import * as THREE from 'three';
import { NOISE } from '../glsl';
import { BUMP, CAUSTIC, bakeEnv, frameCamera, gradientRoom, lerp, sampleShots, smooth, toScreen, type FilmSet, type SetQuality, type Shot } from './kit';

// Pillar 3, Infrastructure: two cables run like rails across a sunlit seabed, out toward the open
// ocean. Gold pulses race along them both ways; each lights the sand it passes over. After the fish,
// a humpback comes in out of the open water and passes overhead: its shadow sweeps the line and the
// shafts of light break on its body.

const BED = -12;
const PULSES = 5;
const FISH = 160;
const WATER = new THREE.Color('#0a5f78');
const DEEP = new THREE.Color('#021c2e');

// A small value noise for shaping the seabed on the CPU.
function hash(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x: number, y: number) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy);
  const b = hash(ix + 1, iy);
  const c = hash(ix, iy + 1);
  const d = hash(ix + 1, iy + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function bedHeight(x: number, z: number) {
  let h = 0;
  let amp = 1.3;
  let f = 0.018;
  for (let i = 0; i < 4; i++) {
    h += (vnoise(x * f + 11, z * f + 3) - 0.5) * amp;
    amp *= 0.5;
    f *= 2.1;
  }
  // a shallow trench where the cables run
  const trench = Math.exp(-((x * x) / 18)) * 0.35;
  return BED + h - trench;
}

// Water: everything fades into the sea by distance, lighter looking up, darker looking down.
const WATER_FOG = /* glsl */ `
uniform vec3 uWater;
uniform vec3 uDeep;
uniform float uDensity;
uniform vec3 uGlowAt;
uniform float uGlow;
vec3 seaFog(vec3 col, vec3 wp) {
  vec3 ray = wp - cameraPosition;
  float d = length(ray);
  float up = clamp(ray.y / max(d, 1e-3) * 0.5 + 0.5, 0.0, 1.0);
  vec3 fogC = mix(uDeep, uWater, smoothstep(0.1, 0.8, up)) * mix(0.8, 1.1, smoothstep(${BED}.0, 0.0, cameraPosition.y));
  float g = max(dot(ray / max(d, 1e-3), normalize(uGlowAt - cameraPosition)), 0.0);
  fogC += vec3(1.0, 0.68, 0.34) * (pow(g, 90.0) * 1.1 + pow(g, 14.0) * 0.22) * uGlow;
  float k = 1.0 - exp(-d * uDensity);
  // red goes first under water
  col *= exp(-vec3(0.11, 0.035, 0.028) * d);
  return mix(col, fogC, k);
}`;

// ---- the whale's shadow. The body is a chain of tapered capsules seen along the light (the sun in
// the surface), so the sand, the cables and the shafts of light can each ask how much of it is overhead.
const SUN = new THREE.Vector3(0.16, 0.94, -0.3).normalize();
const SUN_E1 = new THREE.Vector3().crossVectors(SUN, new THREE.Vector3(1, 0, 0)).normalize();
const SUN_E2 = new THREE.Vector3().crossVectors(SUN, SUN_E1).normalize();
const glv = (v: THREE.Vector3) => `vec3(${v.x.toFixed(5)}, ${v.y.toFixed(5)}, ${v.z.toFixed(5)})`;
const CAPS = 14;
const WHALE_SHADOW = /* glsl */ `
uniform vec4 uWhA[${CAPS}];
uniform vec4 uWhR[${CAPS}];
uniform vec4 uWhBox;
float whaleShadow(vec3 p) {
  if (uWhBox.w <= 0.0) return 0.0;
  vec2 q = vec2(dot(p, ${glv(SUN_E1)}), dot(p, ${glv(SUN_E2)}));
  vec2 dq = q - uWhBox.xy;
  if (dot(dq, dq) > uWhBox.z * uWhBox.z) return 0.0;
  float hp = dot(p, ${glv(SUN)});
  float sh = 0.0;
  for (int i = 0; i < ${CAPS}; i++) {
    vec2 a = uWhA[i].xy;
    vec2 ba = uWhA[i].zw - a;
    vec2 pa = q - a;
    float k = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0);
    float d = length(pa - ba * k);
    vec4 r = uWhR[i];
    float t = mix(r.z, r.w, k) - hp;
    float rad = mix(r.x, r.y, k);
    float pw = 0.1 + 0.085 * max(t, 0.0);
    sh = max(sh, (1.0 - smoothstep(rad - pw, rad + pw, d)) * smoothstep(0.0, 0.7, t));
  }
  return sh * uWhBox.w;
}`;

/** Sea fog for a standard material, and (unless it is the whale itself) the whale's shadow on it. */
function shaderFog(sh: THREE.WebGLProgramParametersWithUniforms, u: Record<string, THREE.IUniform>, shade = true) {
  Object.assign(sh.uniforms, u);
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vSea;\nvarying vec3 vSeaW;')
    .replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      vSea = (modelMatrix * vec4(transformed, 1.0)).xyz;
      #ifdef USE_INSTANCING
        vSeaW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
      #else
        vSeaW = vSea;
      #endif`,
    );
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>\nvarying vec3 vSea;\nvarying vec3 vSeaW;\n${WATER_FOG}\n${shade ? WHALE_SHADOW : ''}`)
    .replace(
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>
      float whaleOcc = ${shade ? 'whaleShadow(vSeaW)' : '0.0'};
      float whaleShade = 1.0 - 0.62 * whaleOcc;`,
    )
    .replace(
      '#include <opaque_fragment>',
      'outgoingLight = (outgoingLight - totalEmissiveRadiance) * whaleShade + totalEmissiveRadiance;\noutgoingLight = seaFog(outgoingLight, vSea);\n#include <opaque_fragment>',
    );
}

// ---------------------------------------------------------------- the whale

// A humpback, 14 m from snout to fluke notch. The body is lofted along its spine through true cross
// sections (broad and full under the pleated throat, keeled along the tail stock), with flippers a
// third of its length, knobbed down the leading edge, and serrated flukes. It swims with a wave that
// runs down the spine and grows toward the tail, worked out in the vertex shader.
const WL = 14;
const FIN_S = 0.305;
const FLUKE_S = 0.955;
const FIN_LEN = 4.3;
const SWIM_T = 4.4;
const K_WAVE = Math.PI * 2 * 0.72;
// Its pass: where its middle crosses over the line, which way it swims, how far it goes per unit of
// scroll, where in the scroll its middle is overhead, and how fast it keeps gliding while the reader rests.
const WHALE_X = new THREE.Vector3(-0.5, -5.0, -8.0);
const WHALE_DIR = new THREE.Vector3(-0.42, 0.03, 1).normalize();
const WHALE_K = 39;
const WHALE_P0 = 0.2;
const WHALE_DRIFT = 3.2;
const WHALE_NODES = [0.03, 0.11, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.97];

/** A smooth curve through [x, y] points that never overshoots them (monotone cubic). */
function profile(pts: Array<[number, number]>) {
  const n = pts.length;
  const x = pts.map((p) => p[0]);
  const y = pts.map((p) => p[1]);
  const d = x.slice(0, -1).map((_, i) => (y[i + 1] - y[i]) / (x[i + 1] - x[i]));
  const m = y.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return (v: number) => {
    if (v <= x[0]) return y[0];
    if (v >= x[n - 1]) return y[n - 1];
    let i = 0;
    while (v > x[i + 1]) i++;
    const h = x[i + 1] - x[i];
    const t = (v - x[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * y[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

// Half-width, height above the spine and depth below it, in metres, from snout (0) to flukes (1).
const bodyW = profile([[0, 0.44], [0.02, 0.56], [0.06, 0.76], [0.12, 0.98], [0.2, 1.18], [0.28, 1.36], [0.36, 1.48], [0.44, 1.52], [0.52, 1.46], [0.6, 1.3], [0.68, 1.04], [0.76, 0.74], [0.83, 0.49], [0.89, 0.32], [0.935, 0.23], [0.965, 0.29], [0.985, 0.33]]);
const bodyT = profile([[0, 0.2], [0.03, 0.32], [0.08, 0.52], [0.14, 0.73], [0.2, 0.94], [0.26, 1.12], [0.32, 1.23], [0.42, 1.3], [0.52, 1.32], [0.6, 1.3], [0.66, 1.25], [0.72, 1.1], [0.79, 0.9], [0.86, 0.7], [0.91, 0.53], [0.945, 0.38], [0.97, 0.22], [0.985, 0.17]]);
const bodyB = profile([[0, 0.24], [0.03, 0.42], [0.08, 0.72], [0.14, 1.02], [0.2, 1.28], [0.27, 1.52], [0.34, 1.67], [0.42, 1.68], [0.5, 1.55], [0.58, 1.33], [0.66, 1.1], [0.74, 0.88], [0.81, 0.7], [0.87, 0.58], [0.91, 0.49], [0.945, 0.36], [0.97, 0.22], [0.985, 0.17]]);
const bodyY = profile([[0, -0.1], [0.12, -0.06], [0.3, 0], [1, 0]]);
// Superellipse powers for the upper and lower halves: a flat broad rostrum and throat, a keel behind.
const expT = profile([[0, 2.4], [0.18, 2.5], [0.3, 2.2], [0.6, 2.15], [0.78, 1.9], [0.88, 1.65], [0.93, 1.7], [0.97, 2.3], [1, 2.4]]);
const expB = profile([[0, 2.2], [0.1, 2.5], [0.35, 2.55], [0.5, 2.3], [0.65, 2.1], [0.8, 1.8], [0.88, 1.6], [0.93, 1.7], [0.97, 2.3], [1, 2.4]]);
const nose = (s: number) => {
  const t = Math.min(1, s / 0.03);
  return Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t)));
};
const naca = (u: number) => 0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u * u * u - 0.1036 * u * u * u * u;

function bodyPoint(s: number, th: number, out: THREE.Vector3) {
  const c = Math.cos(th);
  const si = Math.sin(th);
  const k = nose(s);
  const e = c >= 0 ? expT(s) : expB(s);
  const y = (c >= 0 ? bodyT(s) : bodyB(s)) * k * Math.sign(c) * Math.pow(Math.abs(c), 2 / e);
  const z = bodyW(s) * k * Math.sign(si) * Math.pow(Math.abs(si), 2 / e);
  // the small hooked dorsal fin on its hump, and the knuckles along the ridge of the tail stock
  const ridge = Math.pow(Math.max(0, 1 - Math.abs(Math.atan2(si, c)) / 0.32), 2);
  const fin = 0.3 * Math.exp(-(((s - 0.665) / 0.024) ** 2)) * ridge;
  const knuckles = s > 0.72 && s < 0.9 ? 0.04 * Math.max(0, Math.sin((s - 0.72) * Math.PI * 33)) * ridge : 0;
  return out.set(-s * WL, bodyY(s) + y + fin + knuckles, z);
}

// The swimming wave, the same on the CPU (for its shadow) as in the vertex shader.
const swimAmp = (s: number) => 0.04 + 0.62 * Math.pow(smooth(0.32, 1, s), 1.7);
const swimH = (s: number, ph: number) => swimAmp(s) * Math.sin(ph - K_WAVE * s) + Math.max(s - FLUKE_S, 0) * WL * 0.3 * Math.cos(ph - K_WAVE * FLUKE_S);
function bend(p: THREE.Vector3, s: number, ph: number) {
  const h = swimH(s, ph);
  const a = Math.atan(-(swimH(s + 0.004, ph) - swimH(s - 0.004, ph)) / (0.008 * WL));
  const xs = -s * WL;
  const ox = p.x - xs;
  const oy = p.y;
  return p.set(xs + ox * Math.cos(a) - oy * Math.sin(a), h + ox * Math.sin(a) + oy * Math.cos(a), p.z);
}

function whaleGeometry(tier: SetQuality['tier']) {
  const NS = tier === 'low' ? 120 : tier === 'medium' ? 160 : 200;
  const NR = tier === 'low' ? 48 : tier === 'medium' ? 64 : 80;
  const NF = tier === 'low' ? 40 : 60;
  const NC = tier === 'low' ? 20 : 28;
  const P: number[] = [];
  const S: number[] = [];
  const UV: number[] = [];
  const Q: number[] = [];
  const PT: number[] = [];
  const I: number[] = [];
  const add = (v: THREE.Vector3, s: number, u0: number, u1: number, q0: number, q1: number, p0: number, p1: number) => {
    P.push(v.x, v.y, v.z);
    S.push(s);
    UV.push(u0, u1);
    Q.push(q0, q1);
    PT.push(p0, p1);
    return S.length - 1;
  };
  // rings of `per` points, each closed on itself, joined one to the next
  const join = (base: number, rings: number, per: number) => {
    for (let i = 0; i < rings - 1; i++)
      for (let j = 0; j < per; j++) {
        const a = base + i * per + j;
        const b = base + i * per + ((j + 1) % per);
        I.push(a, a + per, b, b, a + per, b + per);
      }
  };
  // a closed part faces outward when its signed volume is positive; turn its triangles over if not
  const orient = (from: number) => {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let t = from; t < I.length; t++) {
      cx += P[I[t] * 3];
      cy += P[I[t] * 3 + 1];
      cz += P[I[t] * 3 + 2];
    }
    const n = I.length - from;
    cx /= n;
    cy /= n;
    cz /= n;
    let vol = 0;
    for (let t = from; t < I.length; t += 3) {
      const a = I[t] * 3;
      const b = I[t + 1] * 3;
      const c = I[t + 2] * 3;
      const ax = P[a] - cx, ay = P[a + 1] - cy, az = P[a + 2] - cz;
      const bx = P[b] - cx, by = P[b + 1] - cy, bz = P[b + 2] - cz;
      const qx = P[c] - cx, qy = P[c + 1] - cy, qz = P[c + 2] - cz;
      vol += ax * (by * qz - bz * qy) - ay * (bx * qz - bz * qx) + az * (bx * qy - by * qx);
    }
    if (vol < 0)
      for (let t = from; t < I.length; t += 3) {
        const k = I[t + 1];
        I[t + 1] = I[t + 2];
        I[t + 2] = k;
      }
  };
  const v = new THREE.Vector3();

  // ---- the body, ring by ring, closer together at the head and the tail
  let from = I.length;
  const body0 = S.length;
  for (let i = 0; i < NS; i++) {
    const t = i / (NS - 1);
    const s = 0.0015 + 0.9835 * (t * 0.6 + (0.5 - 0.5 * Math.cos(Math.PI * t)) * 0.4);
    const R = 0.5 * nose(s) * (bodyW(s) + 0.5 * (bodyT(s) + bodyB(s)));
    for (let j = 0; j < NR; j++) {
      const th = (j / NR) * Math.PI * 2;
      add(bodyPoint(s, th, v), s, Math.cos(th), Math.sin(th), R, 0, 0, 0);
    }
  }
  join(body0, NS, NR);
  const tip = add(v.set(0, bodyY(0), 0), 0, -1, 0, 0.05, 0, 0, 0);
  for (let j = 0; j < NR; j++) I.push(tip, body0 + j, body0 + ((j + 1) % NR));
  const last = body0 + (NS - 1) * NR;
  const end = add(v.set(-0.99 * WL, bodyY(0.99), 0), 0.99, -1, 0, 0.1, 0, 0, 0);
  for (let j = 0; j < NR; j++) I.push(end, last + ((j + 1) % NR), last + j);
  orient(from);

  // ---- the flippers: set low behind the head, swept back and drooping, knobs down the leading edge
  const root = new THREE.Vector3();
  bodyPoint(FIN_S, 2.02, root);
  root.addScaledVector(new THREE.Vector3(0, bodyY(FIN_S) - root.y, -root.z).normalize(), 0.22);
  const sweep = 0.5;
  const droop = 0.36;
  const span = new THREE.Vector3(-Math.sin(sweep) * Math.cos(droop), -Math.sin(droop), Math.cos(sweep) * Math.cos(droop));
  const chordDir = new THREE.Vector3(-1, 0, 0).addScaledVector(span, span.x).normalize();
  for (const side of [1, -1]) {
    const r0 = new THREE.Vector3(root.x, root.y, root.z * side);
    const as = new THREE.Vector3(span.x, span.y, span.z * side);
    const ac = new THREE.Vector3(chordDir.x, chordDir.y, chordDir.z * side);
    const an = new THREE.Vector3().crossVectors(ac, as).normalize();
    if (an.y < 0) an.negate();
    from = I.length;
    const f0 = S.length;
    for (let i = 0; i < NF; i++) {
      const r = -0.08 + 1.08 * (i / (NF - 1));
      const rr = Math.max(r, 0);
      const chord = 1.02 * (1 - 0.5 * rr) * Math.sqrt(Math.max(0, 1 - Math.pow(rr, 6))) + 0.004;
      const knob = 0.065 * Math.pow(Math.max(0, Math.sin(Math.PI * rr * 10.5 + 0.5)), 1.5) * smooth(0.06, 0.25, rr) * (1 - smooth(0.82, 0.97, rr));
      const lead = 0.3 * Math.pow(rr, 2.2) - knob;
      const tc = 0.24 - 0.08 * rr;
      for (let k = 0; k < NC; k++) {
        const phi = (k / NC) * Math.PI * 2;
        const u = 0.5 + 0.5 * Math.cos(phi);
        const face = Math.sin(phi) >= 0 ? 1 : -1;
        const yt = naca(u) * 5 * tc * chord * (1 + knob * 5 * (1 - u));
        v.copy(r0).addScaledVector(as, r * FIN_LEN).addScaledVector(ac, lead + u * chord).addScaledVector(an, face * yt);
        add(v, FIN_S, r, u, r * FIN_LEN, u * chord, side > 0 ? 2 : 1, face);
      }
    }
    join(f0, NF, NC);
    orient(from);
  }

  // ---- the flukes: swept back to pointed tips, a notch in the middle, the trailing edge scalloped
  from = I.length;
  const k0 = S.length;
  const NK = NF + 12;
  for (let i = 0; i < NK; i++) {
    const t = (i / (NK - 1)) * 2 - 1;
    const r = t * (0.55 + 0.45 * Math.abs(t));
    const ar = Math.abs(r);
    const lead = -0.943 * WL - 1.1 * Math.pow(ar, 1.5);
    let chord = (0.95 - 0.12 * ar) * Math.pow(Math.max(0, 1 - ar), 0.5) * (1 + 0.35 * ar);
    chord -= 0.16 * Math.exp(-((r / 0.05) ** 2));
    chord += (0.022 * (1 - Math.pow(Math.abs(Math.sin(ar * 23 + 0.6 * Math.sin(ar * 9))), 0.6)) - 0.008) * (0.6 + 0.4 * Math.sin(ar * 7.3)) * smooth(0.12, 0.3, ar) * (1 - smooth(0.75, 0.92, ar));
    chord = Math.max(chord, 0.004);
    const tc = 0.13 - 0.05 * ar;
    const stock = 0.2 * (1 - smooth(0, 0.16, ar));
    for (let k = 0; k < NC; k++) {
      const phi = (k / NC) * Math.PI * 2;
      const u = 0.5 + 0.5 * Math.cos(phi);
      const face = Math.sin(phi) >= 0 ? 1 : -1;
      const yt = Math.max(naca(u) * 5 * tc * chord, stock * 4 * u * (1 - u));
      const x = lead - u * chord;
      v.set(x, bodyY(1) + face * yt, r * 2.2);
      add(v, -x / WL, r, u, r * 2.2, u * chord, 3, face);
    }
  }
  join(k0, NK, NC);
  orient(from);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('aS', new THREE.Float32BufferAttribute(S, 1));
  geo.setAttribute('aUV', new THREE.Float32BufferAttribute(UV, 2));
  geo.setAttribute('aQ', new THREE.Float32BufferAttribute(Q, 2));
  geo.setAttribute('aP', new THREE.Float32BufferAttribute(PT, 2));
  geo.setIndex(I);
  geo.computeVertexNormals();
  return { geo, root, span, chordDir };
}

// Vertex shader: the flippers turn slowly about their roots, then the body bends with the wave.
const WHALE_VERT = /* glsl */ `
attribute float aS;
attribute vec2 aUV;
attribute vec2 aQ;
attribute vec2 aP;
uniform float uPhase;
uniform float uFlap;
uniform vec3 uRoot;
varying float vS;
varying vec2 vUV;
varying vec2 vQ;
varying vec2 vP;
varying vec3 vRest;
float wAmp(float s) { return 0.04 + 0.62 * pow(smoothstep(0.32, 1.0, s), 1.7); }
float wH(float s) {
  return wAmp(s) * sin(uPhase - ${K_WAVE.toFixed(6)} * s) + max(s - ${FLUKE_S}, 0.0) * ${WL}.0 * 0.3 * cos(uPhase - ${(K_WAVE * FLUKE_S).toFixed(6)});
}`;
const WHALE_NORMAL = /* glsl */ `
float wSide = aP.x < 1.5 ? -1.0 : 1.0;
float wFl = (aP.x > 0.5 && aP.x < 2.5) ? -wSide * uFlap : 0.0;
float wFc = cos(wFl);
float wFs = sin(wFl);
objectNormal = vec3(objectNormal.x, objectNormal.y * wFc - objectNormal.z * wFs, objectNormal.y * wFs + objectNormal.z * wFc);
float wH0 = wH(aS);
float wAng = atan(-(wH(aS + 0.004) - wH(aS - 0.004)) / (0.008 * ${WL}.0));
float wC = cos(wAng);
float wSn = sin(wAng);
objectNormal.xy = vec2(objectNormal.x * wC - objectNormal.y * wSn, objectNormal.x * wSn + objectNormal.y * wC);`;
const WHALE_MOVE = /* glsl */ `
vS = aS;
vUV = aUV;
vQ = aQ;
vP = aP;
vRest = position;
if (wFl != 0.0) {
  vec3 wRoot = vec3(uRoot.x, uRoot.y, uRoot.z * wSide);
  vec3 wq = transformed - wRoot;
  transformed = wRoot + vec3(wq.x, wq.y * wFc - wq.z * wFs, wq.y * wFs + wq.z * wFc);
}
float wXs = -aS * ${WL}.0;
vec2 wO = vec2(transformed.x - wXs, transformed.y);
transformed.xy = vec2(wXs + wO.x * wC - wO.y * wSn, wH0 + wO.x * wSn + wO.y * wC);`;

// Fragment shader: the skin. Dark slate above, the throat white and pleated, white flippers with
// knobbed leading edges, a black-edged white underside to the flukes, knobs on the jaw and chin,
// barnacles where humpbacks carry them, and old scars.
const WHALE_FRAG = /* glsl */ `
#define FBM_OCTAVES 3
${NOISE}
${BUMP}
${CAUSTIC}
uniform float uTime;
varying float vS;
varying vec2 vUV;
varying vec2 vQ;
varying vec2 vP;
varying vec3 vRest;
vec2 wCells(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float id = 0.0;
  for (int j = -1; j <= 1; j++)
  for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 r = g + cHash(n + g) * 0.8 + 0.1 - f;
    float d = dot(r, r);
    if (d < d1) { d1 = d; id = hash12(n + g); }
  }
  return vec2(sqrt(d1), id);
}
float wKnobs(vec2 p, float keep) {
  vec2 n = floor(p);
  vec2 f = fract(p) - 0.5;
  vec2 o = (cHash(n) - 0.5) * 0.36;
  float r = 0.28 + 0.12 * hash12(n + 7.0);
  float d = length(f - o) / r;
  return step(hash12(n + 3.1), keep) * sqrt(max(1.0 - d * d, 0.0));
}`;
const WHALE_SKIN = /* glsl */ `
float wPart = vP.x;
float wFace = vP.y;
vec3 wr = vRest;
float wBump = 0.0;
float wWhite = 0.0;
float wCrust = 0.0;
float wDark = 0.0;
float wRough = 0.44;
float wCrustZone = 0.0;
vec2 wc = vec2(0.0);
float wm = fbm(vec2(wr.x * 0.55 + wr.z * 0.9, wr.y * 1.1 - wr.z * 0.5));
float wm2 = fbm(vec2(wr.x * 2.6 - wr.z * 1.7, wr.y * 2.9 + wr.x * 0.3) + 7.3);
float wFar = length(vViewPosition);
if (wPart < 0.5) {
  float s = vS;
  float cth = vUV.x;
  float th = atan(vUV.y, vUV.x);
  float R = vQ.x;
  float arc = th * R;
  wc = vec2(wr.x, arc);
  float under = smoothstep(-0.15, -0.7, cth);
  // the pleats, chin to navel, ending one by one
  float a = sign(th) * (3.14159265 - abs(th));
  float q = a * 7.0 + 0.4 * sin(a * 2.3 + s * 6.0) + 0.7 * (vnoise(vec2(a * 2.4, s * 7.0)) - 0.5) + 0.25 * sin(s * 23.0 + a * 5.0);
  float qi = floor(q + 0.5);
  float pend = 0.47 + 0.07 * hash12(vec2(qi, 3.7)) - abs(a) * 0.06;
  float zone = smoothstep(0.03, 0.065, s) * (1.0 - smoothstep(pend - 0.06, pend, s)) * (1.0 - smoothstep(1.12, 1.32, abs(a)));
  zone *= 1.0 - smoothstep(18.0, 40.0, wFar);
  float qe = abs(fract(q + 0.5 + 0.1 * sin(s * 29.0 + qi * 1.9)) - 0.5);
  float groove = (1.0 - smoothstep(0.01, 0.06 + 0.05 * hash12(vec2(qi, 9.1)), qe)) * zone * (0.55 + 0.45 * hash12(vec2(qi, 5.3)));
  wBump += (qe * qe * 0.07 - groove * 0.014) * zone;
  // a white throat with a broken edge; darker belly behind it, blotched white
  float throat = smoothstep(0.02, 0.05, s) * (1.0 - smoothstep(0.5, 0.66, s + (wm - 0.5) * 0.3));
  float band = mix(-0.25, -0.75, smoothstep(0.1, 0.6, s));
  float streak = vnoise(vec2(a * 11.0, s * 4.0)) - 0.5;
  float keel = smoothstep(band + 0.08, band - 0.12, cth + streak * 0.35 + (wm - 0.5) * 0.5);
  float fleck = smoothstep(0.7, 0.8, vnoise(vec2(a * 26.0, s * 70.0)) * 0.6 + wm2 * 0.5);
  wWhite = throat * keel * (1.0 - fleck * 0.85);
  wWhite = max(wWhite, under * (1.0 - throat) * smoothstep(0.64, 0.74, wm * 0.7 + wm2 * 0.5));
  wWhite *= 1.0 - groove * 0.75;
  // old scars: pale streaks on the flanks
  float scar = smoothstep(0.93, 0.99, sin(wr.x * 7.0 + arc * 9.0 + wm * 6.0)) * smoothstep(0.62, 0.7, wm2) * smoothstep(0.35, 0.5, s);
  wWhite = max(wWhite, scar * 0.55);
  // the mouth line, snout tip back to the gape, and the eye above its corner
  float thm = 1.66 + 0.5 * smoothstep(0.12, 0.235, s);
  float mouth = exp(-pow((abs(th) - thm) * R / 0.025, 2.0)) * (1.0 - smoothstep(0.228, 0.242, s));
  wBump -= mouth * 0.02;
  wDark = mouth;
  float eye = 1.0 - smoothstep(0.035, 0.06, length(vec2((s - 0.238) * ${WL}.0, (abs(th) - 1.88) * R)));
  wDark = max(wDark, eye);
  wBump += eye * 0.02;
  // knobs: rows over the rostrum, one along each lip, a cluster on the chin
  float rows = max(1.0 - smoothstep(0.05, 0.09, abs(arc)), 1.0 - smoothstep(0.05, 0.09, abs(abs(arc) - 0.36)));
  rows *= smoothstep(0.012, 0.03, s) * (1.0 - smoothstep(0.15, 0.19, s)) * step(0.0, cth);
  float lip = (1.0 - smoothstep(0.04, 0.08, abs((abs(th) - thm - 0.13) * R))) * smoothstep(0.008, 0.03, s) * (1.0 - smoothstep(0.17, 0.22, s));
  float chin = (1.0 - smoothstep(0.035, 0.065, s)) * smoothstep(-0.1, -0.5, cth);
  float kz = max(max(rows, lip), chin);
  if (kz > 0.0) {
    float kn = wKnobs(wc / 0.16, 0.75) * kz;
    wBump += kn * 0.035;
    wWhite = mix(wWhite, 0.3, kn * 0.3);
  }
  wCrustZone = chin * 1.2 + lip * 0.5 * (1.0 - smoothstep(0.06, 0.12, s)) + under * smoothstep(0.6, 0.62, s) * (1.0 - smoothstep(0.68, 0.7, s)) * 0.8;
} else if (wPart < 2.5) {
  // flippers: white beneath, dark above with white margins
  float r = vUV.x;
  float u = vUV.y;
  wc = vQ;
  float margin = max(1.0 - smoothstep(0.05, 0.14, u), smoothstep(0.88, 0.96, u));
  margin = max(margin, smoothstep(0.8, 0.9, r));
  wWhite = wFace < 0.0 ? 0.92 - 0.3 * smoothstep(0.6, 0.75, wm2) : max(margin * 0.95, smoothstep(0.6, 0.72, wm) * 0.6);
  wCrustZone = (1.0 - smoothstep(0.03, 0.12, u)) * smoothstep(0.15, 0.35, r) * 0.9 + smoothstep(0.9, 0.98, r);
} else {
  // flukes: black above; white beneath with a black trailing margin and the animal's own marks
  float r = abs(vUV.x);
  float u = vUV.y;
  wc = vQ;
  float margin = clamp(smoothstep(0.74, 0.9, u) + smoothstep(0.86, 0.96, r) + (1.0 - smoothstep(0.1, 0.2, r)), 0.0, 1.0);
  float marks = smoothstep(0.56, 0.64, fbm(vec2(vUV.x * 2.4, u * 1.6) + 4.0));
  wWhite = wFace < 0.0 ? (1.0 - margin) * (1.0 - marks) : 0.0;
  wCrustZone = smoothstep(0.82, 0.95, r) * 0.9;
}
// barnacles: crusted patches of little volcano shells
if (wCrustZone > 0.0) {
  float wPatch = smoothstep(0.42, 0.62, fbm(wc * 1.7 + 3.0) * wCrustZone);
  if (wPatch > 0.0) {
    vec2 b = wCells(wc / 0.05);
    float shell = 1.0 - smoothstep(0.25, 0.45, b.x);
    float hole = 1.0 - smoothstep(0.06, 0.14, b.x);
    float live = step(0.25, b.y);
    wCrust = wPatch * shell * live;
    wBump += wCrust * 0.012 - hole * wPatch * live * 0.008;
    wDark = max(wDark, hole * wPatch * live * 0.8);
    wRough = mix(wRough, 0.85, wCrust);
  }
}
vec3 wSkin = mix(vec3(0.016, 0.02, 0.024), vec3(0.045, 0.05, 0.056), smoothstep(0.25, 0.8, wm2 * 0.6 + wm * 0.5));
vec3 wPale = vec3(0.6, 0.63, 0.62) * (0.86 + 0.2 * wm2);
vec3 wAlb = mix(wSkin, wPale, clamp(wWhite, 0.0, 1.0));
wAlb = mix(wAlb, vec3(0.5, 0.49, 0.45) * (0.75 + 0.4 * wm2), clamp(wCrust, 0.0, 1.0));
wAlb *= 1.0 - clamp(wDark, 0.0, 1.0) * 0.8;
diffuseColor.rgb = wAlb;`;
// Light it gets besides the sun: caustics dancing over its back, and sand-light thrown up under its belly.
const WHALE_LIGHT = /* glsl */ `
vec3 wN = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
float wUp = smoothstep(0.0, 0.75, wN.y);
if (wUp > 0.001) totalEmissiveRadiance += vec3(0.7, 1.0, 0.95) * caustics(vSea.xz * 0.9, uTime * 0.8) * wUp * (diffuseColor.rgb * 1.2 + 0.05);
float wDn = max(-wN.y, 0.0);
totalEmissiveRadiance += vec3(0.42, 0.68, 0.64) * wDn * (0.35 + 0.65 * wDn) * 0.95 * diffuseColor.rgb;
totalEmissiveRadiance += vec3(0.07, 0.17, 0.18) * diffuseColor.rgb;`;

// A close look at the model for checking it (?whalecam=1 under the head, 2 alongside, 3 the flukes, 4 from below, 5 its shadow).
const WHALE_CAM = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('whalecam') : null;
const WHALE_VIEWS: Record<string, [[number, number, number], [number, number, number]]> = {
  '1': [[-1.6, -3.9, -3.4], [-3.8, -0.9, -0.5]],
  '2': [[-5.5, -2.2, -17], [-6.8, -0.3, 0]],
  '3': [[-17.5, -4.2, -2.6], [-13.8, -0.2, 0]],
  '4': [[-6.5, -5.8, -1.5], [-6.5, 0, 0]],
  '5': [[-4, 5, -13], [-6, -7.6, 1]],
};

export function createUndersea(_renderer: THREE.WebGLRenderer, quality: SetQuality): FilmSet {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 600);
  scene.background = DEEP.clone();
  const whaleU = {
    uWhA: { value: Array.from({ length: CAPS }, () => new THREE.Vector4()) },
    uWhR: { value: Array.from({ length: CAPS }, () => new THREE.Vector4()) },
    uWhBox: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
  const fogU = { uWater: { value: WATER.clone() }, uDeep: { value: DEEP.clone() }, uDensity: { value: 0.022 }, uGlowAt: { value: new THREE.Vector3(0.6, -10.5, -240) }, uGlow: { value: 1 }, ...whaleU };
  const timeU = { value: 0 };

  // ---- the far water: the fog colour itself, so the distance has no edge
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(500, 32, 16),
    new THREE.ShaderMaterial({
      uniforms: { ...fogU },
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: /* glsl */ `varying vec3 vW; void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: /* glsl */ `${WATER_FOG}
        varying vec3 vW;
        void main() { gl_FragColor = vec4(seaFog(vec3(0.0), cameraPosition + normalize(vW - cameraPosition) * 1e4), 1.0); }`,
    }),
  );
  dome.renderOrder = -10;
  scene.add(dome);

  // ---- the surface seen from below: Snell's window overhead, the sea's own blue beyond it
  const surfaceMat = new THREE.ShaderMaterial({
    uniforms: { ...fogU, uTime: timeU },
    side: THREE.DoubleSide,
    depthWrite: false,
    vertexShader: /* glsl */ `varying vec3 vW; void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */ `
      #define FBM_OCTAVES 3
      ${NOISE}
      ${WATER_FOG}
      uniform float uTime;
      varying vec3 vW;
      void main() {
        vec3 ray = normalize(vW - cameraPosition);
        vec3 sunW = normalize(vec3(0.16, 0.94, -0.3));
        vec2 w = vec2(fbm(vW.xz * 0.12 + uTime * 0.12), fbm(vW.xz * 0.12 + 5.0 - uTime * 0.1)) - 0.5;
        float cosZ = ray.y + (w.x + w.y) * 0.12;
        float window = smoothstep(0.645, 0.67, cosZ);
        float ring = exp(-pow((cosZ - 0.655) / 0.012, 2.0));
        vec3 sky = mix(vec3(0.42, 0.78, 0.95), vec3(0.85, 0.97, 1.0), smoothstep(0.7, 1.0, cosZ));
        float rip = fbm(vW.xz * 0.9 + vec2(uTime * 0.25, -uTime * 0.2));
        float lines = smoothstep(0.035, 0.0, abs(rip - 0.5)) * 0.5;
        vec3 col = mix(uWater * 0.55, sky * (0.85 + 0.3 * rip + lines), window) + vec3(0.7, 0.95, 1.0) * ring * 0.5;
        vec3 rr = normalize(ray + vec3(w.x, 0.0, w.y) * 0.04);
        float sd = max(dot(rr, sunW), 0.0);
        col += vec3(1.0, 0.95, 0.85) * (pow(sd, 2400.0) * 40.0 + pow(sd, 200.0) * 2.0 + pow(sd, 20.0) * 0.25) * window;
        gl_FragColor = vec4(seaFog(col, vW), 1.0);
      }`,
  });
  const surface = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400, 1, 1), surfaceMat);
  surface.renderOrder = -5;
  surface.rotation.x = Math.PI / 2;
  surface.position.y = 0;
  scene.add(surface);

  // ---- the seabed: rippled sand under moving caustics, lit by the pulses that pass over it
  const bedGeo = new THREE.PlaneGeometry(320, 420, 220, 280);
  bedGeo.rotateX(-Math.PI / 2);
  bedGeo.translate(0, 0, -150);
  {
    const p = bedGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setY(i, bedHeight(p.getX(i), p.getZ(i)));
    bedGeo.computeVertexNormals();
  }
  const pulseU = {
    uPulse: { value: Array.from({ length: PULSES * 2 }, () => new THREE.Vector3(0, -100, 0)) },
    uTime: timeU,
  };
  const bedMat = new THREE.MeshStandardMaterial({ color: 0xd9ccaa, roughness: 0.95, metalness: 0 });
  bedMat.onBeforeCompile = (sh) => {
    shaderFog(sh, { ...fogU, ...pulseU });
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        #define FBM_OCTAVES 4
        ${NOISE}
        ${BUMP}
        ${CAUSTIC}
        uniform vec3 uPulse[${PULSES * 2}];
        uniform float uTime;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float g1 = fbm(vSea.xz * 0.4);
        diffuseColor.rgb *= 0.78 + 0.3 * g1;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float rip = sin(vSea.x * 2.6 + fbm(vSea.xz * 0.35) * 7.0 + vSea.z * 0.4) * 0.025 + fbm(vSea.xz * 3.0) * 0.012;
        normal = bumpNormal(-vViewPosition, normal, rip, faceDirection);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        vec3 ca = causticLight(vSea.xz * 0.9, uTime * 0.8);
        totalEmissiveRadiance += vec3(0.8, 1.0, 0.95) * ca * 0.75 * diffuseColor.rgb * (1.0 - 0.92 * whaleOcc);
        vec3 pl = vec3(0.0);
        for (int i = 0; i < ${PULSES * 2}; i++) {
          vec3 d = vSea - uPulse[i];
          pl += vec3(1.0, 0.62, 0.22) * exp(-dot(d, d) * 0.55) * 2.2 + vec3(1.0, 0.7, 0.3) * exp(-dot(d, d) * 0.04) * 0.12;
        }
        totalEmissiveRadiance += pl * diffuseColor.rgb;`,
      );
  };
  const bed = new THREE.Mesh(bedGeo, bedMat);
  scene.add(bed);

  // ---- rocks and seagrass give it scale
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x8a8a78, roughness: 0.85 });
  rockMat.onBeforeCompile = (sh) => {
    shaderFog(sh, { ...fogU, uTime: timeU });
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n#define FBM_OCTAVES 3\n${NOISE}\n${CAUSTIC}\nuniform float uTime;`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float top = clamp(dot(normalize(vNormal), normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)), 0.0, 1.0);
        diffuseColor.rgb *= 0.7 + 0.5 * fbm(vSea.xz * 2.0 + vSea.y);
        totalEmissiveRadiance += causticLight(vSea.xz * 0.9, uTime * 0.8) * top * 0.5 * diffuseColor.rgb * (1.0 - 0.92 * whaleOcc);`,
      );
  };
  for (let i = 0; i < 14; i++) {
    const g = new THREE.IcosahedronGeometry(1, 3);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < p.count; k++) {
      const v = new THREE.Vector3(p.getX(k), p.getY(k), p.getZ(k));
      const n = 0.75 + 0.45 * vnoise(v.x * 1.7 + i * 3.1, v.y * 1.7 + v.z * 1.3);
      v.multiplyScalar(n);
      p.setXYZ(k, v.x, v.y * 0.62, v.z);
    }
    g.computeVertexNormals();
    const rock = new THREE.Mesh(g, rockMat);
    const side = i % 2 ? 1 : -1;
    const x = side * (5 + hash(i, 2) * 16);
    const z = 8 - hash(i, 5) * 190;
    const s = 0.7 + hash(i, 9) * 2.3;
    rock.scale.setScalar(s);
    rock.position.set(x, bedHeight(x, z) + s * 0.15, z);
    rock.rotation.y = hash(i, 7) * 6;
    scene.add(rock);
  }

  const bladeGeo = new THREE.PlaneGeometry(0.075, 1, 1, 6);
  bladeGeo.translate(0, 0.5, 0);
  const grassCount = quality.tier === 'low' ? 2200 : 6000;
  const grassMat = new THREE.MeshStandardMaterial({ color: 0x6f9a3c, roughness: 0.7, side: THREE.DoubleSide, emissive: new THREE.Color('#1d3a12'), emissiveIntensity: 1 });
  grassMat.onBeforeCompile = (sh) => {
    shaderFog(sh, { ...fogU, uTime: timeU });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 ip = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float sway = sin(uTime * 1.3 + ip.x * 0.7 + ip.z * 0.4) * 0.28 + sin(uTime * 2.1 + ip.z) * 0.08;
        transformed.x += sway * position.y * position.y;
        transformed.z += sway * 0.4 * position.y * position.y;`,
      );
  };
  const grass = new THREE.InstancedMesh(bladeGeo, grassMat, grassCount);
  {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    const pos = new THREE.Vector3();
    let n = 0;
    for (let i = 0; n < grassCount && i < grassCount * 6; i++) {
      const x = (hash(i, 1) - 0.5) * 50;
      const z = 6 - hash(i, 3) * 140;
      const patch = vnoise(x * 0.09 + 4, z * 0.09 + 9);
      if (patch < 0.6 || Math.abs(x) < 2.2) continue;
      pos.set(x, bedHeight(x, z) - 0.05, z);
      q.setFromEuler(new THREE.Euler((hash(i, 4) - 0.5) * 0.4, hash(i, 6) * 6.28, (hash(i, 8) - 0.5) * 0.4));
      const h = (0.3 + hash(i, 10) * 0.5) * (0.6 + (patch - 0.6) * 2.5);
      sc.set(1, h, 1);
      grass.setMatrixAt(n++, m.compose(pos, q, sc));
    }
    grass.count = n;
  }
  scene.add(grass);

  // ---- the rails: two armoured cables, wound wire, with gold pulses running along them
  const cables: Array<{ curve: THREE.CatmullRomCurve3; length: number; u: { value: number[] }; dir: number }> = [];
  const cableMats: THREE.Material[] = [];
  [-0.58, 0.58].forEach((ox, ci) => {
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 40; k++) {
      const z = 14 - k * 6;
      const x = ox + Math.sin(k * 0.23) * 0.9 + Math.sin(k * 0.071) * 2.2;
      pts.push(new THREE.Vector3(x, bedHeight(x, z) + 0.07, z));
    }
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const length = curve.getLength();
    const tube = new THREE.TubeGeometry(curve, 900, 0.11, 16, false);
    const u = { value: new Array(PULSES).fill(-1) };
    const m = new THREE.MeshStandardMaterial({ color: 0x2b3034, roughness: 0.32, metalness: 0.8, envMapIntensity: 1.4 });
    m.onBeforeCompile = (sh) => {
      shaderFog(sh, { ...fogU, uPulseU: u, uLen: { value: length }, uTime: timeU });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vCable;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCable = uv;');
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          ${BUMP}
          varying vec2 vCable;
          uniform float uPulseU[${PULSES}];
          uniform float uLen;
          uniform float uTime;`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          float wind = fract(vCable.x * uLen * 9.0 + vCable.y * 7.0);
          normal = bumpNormal(-vViewPosition, normal, smoothstep(0.0, 0.5, wind) * smoothstep(1.0, 0.5, wind) * 0.004, faceDirection);`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          float glow = 0.0;
          for (int i = 0; i < ${PULSES}; i++) {
            float d = (vCable.x - uPulseU[i]) * uLen;
            glow += exp(-d * d * 3.0) * 10.0 + exp(-abs(d) * 0.3) * 1.3 * step(0.0, -d * ${ci === 0 ? '1.0' : '-1.0'});
          }
          float stripe = smoothstep(0.9, 1.0, cos((vCable.y - 0.25) * 6.2831));
          float seam = 0.5 + 0.5 * sin(vCable.x * uLen * 0.9 - uTime * 4.0 * ${ci === 0 ? '1.0' : '-1.0'});
          totalEmissiveRadiance += vec3(1.0, 0.6, 0.2) * (glow + stripe * (0.35 + seam * 0.5));`,
        );
    };
    m.customProgramCacheKey = () => 'ib-cable-' + ci;
    cableMats.push(m);
    scene.add(new THREE.Mesh(tube, m));
    cables.push({ curve, length, u, dir: ci === 0 ? 1 : -1 });
  });

  // the station: a chrome repeater on each line, banded in gold
  const chrome = new THREE.MeshPhysicalMaterial({ color: 0xeef2f4, metalness: 1, roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.6 });
  const bandMats: THREE.MeshPhysicalMaterial[] = [];
  const repeaters = cables.map((cb, ci) => {
    const u = 0.075 + ci * 0.012;
    const at = cb.curve.getPointAt(u);
    const tan = cb.curve.getTangentAt(u);
    const g = new THREE.Group();
    g.position.copy(at).add(new THREE.Vector3(0, 0.2, 0));
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tan);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1.9, 12, 40), chrome);
    g.add(body);
    const band = new THREE.MeshPhysicalMaterial({ color: 0xffc160, metalness: 1, roughness: 0.18, emissive: new THREE.Color('#ff9a2e'), emissiveIntensity: 0, envMapIntensity: 1.4 });
    bandMats.push(band);
    [-0.62, 0, 0.62].forEach((y) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.035, 12, 64), band);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = y;
      g.add(ring);
    });
    scene.add(g);
    return { u, group: g };
  });

  // a school of silver fish turning over the line
  const fishGeo = (() => {
    const g = new THREE.SphereGeometry(0.5, 12, 8);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const t = 0.5 - x;
      p.setXYZ(i, x * 0.34, p.getY(i) * 0.1 * (0.4 + t), p.getZ(i) * 0.035 * (0.3 + t));
    }
    g.computeVertexNormals();
    return g;
  })();
  const fishMat = new THREE.MeshPhysicalMaterial({ color: 0xdfe8ec, metalness: 1, roughness: 0.18, envMapIntensity: 1.8 });
  fishMat.onBeforeCompile = (sh) => shaderFog(sh, fogU);
  const fish = new THREE.InstancedMesh(fishGeo, fishMat, FISH);
  fish.frustumCulled = false;
  scene.add(fish);
  const fishM = new THREE.Matrix4();
  const fishQ = new THREE.Quaternion();
  const fishP = new THREE.Vector3();
  const fishN = new THREE.Vector3();
  const fishS = new THREE.Vector3();
  const fishUp = new THREE.Vector3(0, 1, 0);
  const fishLook = new THREE.Matrix4();
  const SCHOOL = new THREE.Vector3(0.6, -8.6, -6);
  // the school drops toward the sand as the big shadow crosses it
  const school = SCHOOL.clone();
  const fishAt = (k: number, t: number, out: THREE.Vector3) => {
    const a = t * (0.32 + hash(k, 31) * 0.05) + hash(k, 32) * 6.283;
    const r = 2.1 + hash(k, 33) * 1.6 + Math.sin(t * 0.6 + k) * 0.25;
    out.set(school.x + Math.cos(a) * r, school.y + (hash(k, 34) - 0.5) * 1.6 + Math.sin(a * 2 + k) * 0.3, school.z + Math.sin(a) * r * 1.5);
    return out;
  };

  // beads of light that ride the pulses (they bloom into stars)
  const beadTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.25, 'rgba(255,214,150,0.6)');
    gr.addColorStop(1, 'rgba(255,160,60,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const beads: THREE.Sprite[] = [];
  for (let i = 0; i < PULSES * 2; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: beadTex, color: new THREE.Color(6, 4.2, 2.2), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    s.scale.setScalar(0.55);
    scene.add(s);
    beads.push(s);
  }

  // where the rails lead: a warm glow out in the open water
  const far = { position: fogU.uGlowAt.value };


  // ---- light shafts from the surface: soft ribbons that turn to face the camera around their own axis
  const shaftMat = new THREE.ShaderMaterial({
    uniforms: { uTime: timeU, ...whaleU },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vS;
      varying float vD;
      varying float vSeed;
      varying vec3 vW;
      void main() {
        vec3 c = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec3 axis = (instanceMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
        float w = length((instanceMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
        vec3 side = normalize(cross(normalize(axis), cameraPosition - c));
        float wide = mix(1.0, 2.2, 0.5 - position.y);
        vec3 wp = c + axis * position.y + side * position.x * w * wide;
        vS = position.xy;
        vD = length(cameraPosition - wp);
        vSeed = c.x * 0.37 + c.z * 0.11;
        vW = wp;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${WHALE_SHADOW}
      uniform float uTime;
      varying vec2 vS;
      varying float vD;
      varying float vSeed;
      varying vec3 vW;
      void main() {
        float across = exp(-vS.x * vS.x * 14.0);
        float along = smoothstep(-0.32, 0.4, vS.y) * smoothstep(0.5, 0.42, vS.y);
        float flicker = 0.55 + 0.45 * sin(uTime * 0.7 + vSeed * 6.0);
        float near = smoothstep(1.5, 6.0, vD) * exp(-vD * 0.03);
        gl_FragColor = vec4(vec3(0.6, 0.95, 1.0) * across * along * flicker * near * 0.14 * (1.0 - whaleShadow(vW)), 1.0);
      }`,
  });
  const shaftCount = 16;
  const shafts = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1, 1, 1), shaftMat, shaftCount);
  {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.12, 0, 0.2));
    for (let i = 0; i < shaftCount; i++) {
      const w = 0.8 + hash(i, 12) * 2.2;
      m.compose(new THREE.Vector3((hash(i, 13) - 0.5) * 46, -5.6, 12 - hash(i, 14) * 120), q, new THREE.Vector3(w, 22, 1));
      shafts.setMatrixAt(i, m);
    }
  }
  shafts.frustumCulled = false;
  scene.add(shafts);

  // ---- the whale's rays: a denser stand of shafts where it passes, aimed down from the sun in the
  // surface, brightest looking up into them, cut dark wherever its body is overhead
  const rayK = { value: 0 };
  const rayMat = new THREE.ShaderMaterial({
    uniforms: { uTime: timeU, uRays: rayK, ...whaleU },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vS;
      varying vec3 vW;
      varying float vSeed;
      void main() {
        vec3 c = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec3 axis = (instanceMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
        float w = length((instanceMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
        vec3 side = normalize(cross(normalize(axis), cameraPosition - c));
        vec3 wp = c + axis * position.y + side * position.x * w;
        vS = position.xy;
        vW = wp;
        vSeed = c.x * 0.53 + c.z * 0.29;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${WHALE_SHADOW}
      uniform float uTime;
      uniform float uRays;
      varying vec2 vS;
      varying vec3 vW;
      varying float vSeed;
      void main() {
        float across = exp(-vS.x * vS.x * 9.0) * (1.0 - vS.x * vS.x * 3.0);
        float along = smoothstep(-0.5, -0.08, vS.y) * smoothstep(0.5, 0.36, vS.y);
        float flicker = 0.6 + 0.4 * sin(uTime * 0.9 + vSeed * 7.0);
        vec3 view = vW - cameraPosition;
        float d = length(view);
        float near = smoothstep(1.0, 5.0, d) * exp(-d * 0.035);
        float fwd = max(dot(view / max(d, 1e-3), ${glv(SUN)}), 0.0);
        float phase = 0.35 + 1.4 * pow(fwd, 5.0);
        float lit = 1.0 - whaleShadow(vW);
        gl_FragColor = vec4(vec3(0.62, 0.95, 1.0) * across * along * flicker * near * phase * lit * uRays, 1.0);
      }`,
  });
  const rayCount = quality.tier === 'low' ? 22 : quality.tier === 'medium' ? 40 : 60;
  const rays = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1, 1, 1), rayMat, rayCount);
  {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), SUN);
    for (let i = 0; i < rayCount; i++) {
      const w = 0.6 + hash(i, 43) ** 2 * 1.6;
      m.compose(new THREE.Vector3(-10 + 18 * hash(i, 41), -6, 12 - 56 * hash(i, 42)), q, new THREE.Vector3(w, 13.5, 1));
      rays.setMatrixAt(i, m);
    }
  }
  rays.frustumCulled = false;
  rays.renderOrder = 2;
  scene.add(rays);

  // ---- marine snow drifting in the light
  const snowCount = quality.tier === 'low' ? 900 : 2400;
  const snowPos = new Float32Array(snowCount * 3);
  for (let i = 0; i < snowCount; i++) {
    snowPos[i * 3] = (hash(i, 21) - 0.5) * 40;
    snowPos[i * 3 + 1] = BED + hash(i, 22) * 12;
    snowPos[i * 3 + 2] = 12 - hash(i, 23) * 90;
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
  const snow = new THREE.Points(
    snowGeo,
    new THREE.ShaderMaterial({
      uniforms: { uTime: timeU },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        uniform float uTime; varying float vA;
        void main() {
          vec3 p = position;
          p.y += mod(-uTime * 0.12 + position.x * 3.1, 12.0) - 6.0;
          p.x += sin(uTime * 0.3 + position.z) * 0.3;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp(26.0 / -mv.z, 1.0, 7.0);
          vA = exp(-(-mv.z) * 0.05);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          gl_FragColor = vec4(vec3(0.75, 0.95, 0.9) * smoothstep(0.5, 0.0, d) * vA * 0.6, 1.0);
        }`,
    }),
  );
  scene.add(snow);

  // ---- the humpback
  const built = whaleGeometry(quality.tier);
  const motion = { uPhase: { value: 0 }, uFlap: { value: 0 }, uRoot: { value: built.root.clone() } };
  const whaleMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.44, metalness: 0, envMapIntensity: 0.85 });
  whaleMat.onBeforeCompile = (sh) => {
    shaderFog(sh, { ...fogU, uTime: timeU, ...motion }, false);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${WHALE_VERT}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${WHALE_NORMAL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${WHALE_MOVE}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${WHALE_FRAG}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${WHALE_SKIN}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = wRough;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = bumpNormal(-vViewPosition, normal, wBump, faceDirection);')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${WHALE_LIGHT}`)
      .replace(
        'outgoingLight = seaFog(outgoingLight, vSea);',
        'outgoingLight = seaFog(outgoingLight, vSea);\noutgoingLight = mix(outgoingLight, seaFog(vec3(0.0), cameraPosition + normalize(vSea - cameraPosition) * 1e4), smoothstep(20.0, 38.0, length(vSea - cameraPosition)) * 0.85);',
      );
  };
  whaleMat.customProgramCacheKey = () => 'ib-whale';
  const whale = new THREE.Mesh(built.geo, whaleMat);
  whale.frustumCulled = false;
  whale.visible = false;
  scene.add(whale);

  scene.environment = bakeEnv(_renderer, (s) => {
    s.add(gradientRoom('#02141a', '#0a4f5e', '#a9f0f2', 1.2));
  });

  // ---- light
  const sunU = new THREE.DirectionalLight(0xbff6ff, 2.1);
  sunU.position.set(6, 30, 8);
  scene.add(sunU, new THREE.HemisphereLight(0x4fb7c7, 0x0b2a2c, 0.9));

  const SHOTS: Shot[] = [
    // Looking straight up at the sun through the surface, where the jewel's white light just was.
    { p: -0.66, cam: [0, -9.6, 16], look: [1.6, -0.2, 13], fov: 50, focus: 11, aperture: 0.02, shift: 0, tall: 0 },
    { p: -0.46, cam: [0.3, -9.4, 15.2], look: [1.8, -0.4, 12.1], fov: 48, focus: 11, aperture: 0.03, shift: 0, tall: 0 },
    { p: -0.26, cam: [2.2, -7.4, 8.2], look: [0.3, -10.4, -4], fov: 38, focus: 11, aperture: 0.16, shift: 0.26, tall: 0.1 },
    { p: 0.02, cam: [2.4, -10.3, 3.2], look: [0.2, -10.9, -8], fov: 36, focus: 7.5, aperture: 0.34, shift: 0.3, tall: 0.12 },
    { p: 0.3, cam: [0.8, -10.9, -14], look: [0, -10.8, -40], fov: 36, focus: 9, aperture: 0.3, shift: 0.28, tall: 0.1 },
    { p: 0.62, cam: [0.4, -9.8, -26], look: [0.4, -10, -90], fov: 34, focus: 60, aperture: 0.08, shift: 0, tall: 0 },
  ];

  // ---- the whale's pose and the shadow it throws, each frame
  const capA = whaleU.uWhA.value;
  const capR = whaleU.uWhR.value;
  const box = whaleU.uWhBox.value;
  const wv = new THREE.Vector3();
  const wMid = new THREE.Vector3();
  const wUp = new THREE.Vector3();
  const wSide = new THREE.Vector3();
  const wBasis = new THREE.Matrix4();
  const wRoll = new THREE.Quaternion();
  const nodeW = WHALE_NODES.map(() => new THREE.Vector3());
  const ends = [new THREE.Vector3(), new THREE.Vector3()];
  const setCap = (i: number, a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number) => {
    capA[i].set(a.dot(SUN_E1), a.dot(SUN_E2), b.dot(SUN_E1), b.dot(SUN_E2));
    capR[i].set(ra, rb, a.dot(SUN), b.dot(SUN));
  };
  /** The flipper's root or tip (side 1 or -1), turned by the flap, bent with the body, in the world. */
  const finPoint = (side: number, along: number, back: number, ph: number, out: THREE.Vector3) => {
    const r = built.root;
    out.set(r.x + built.span.x * along + built.chordDir.x * back, r.y + built.span.y * along + built.chordDir.y * back, side * (r.z + built.span.z * along + built.chordDir.z * back));
    const a = -side * motion.uFlap.value;
    const qy = out.y - r.y;
    const qz = out.z - side * r.z;
    out.set(out.x, r.y + qy * Math.cos(a) - qz * Math.sin(a), side * r.z + qy * Math.sin(a) + qz * Math.cos(a));
    return whale.localToWorld(bend(out, FIN_S, ph));
  };
  function poseWhale(u: number, time: number) {
    const ph = (time / SWIM_T) * Math.PI * 2;
    motion.uPhase.value = ph;
    motion.uFlap.value = 0.1 * Math.sin(ph * 0.5 + 0.7);
    wMid.copy(WHALE_X).addScaledVector(WHALE_DIR, u);
    whale.position.copy(wMid).addScaledVector(WHALE_DIR, 0.42 * WL);
    // banked a little, its belly turned toward the line
    wRoll.setFromAxisAngle(WHALE_DIR, 0.12 + 0.05 * Math.sin(time * 0.31));
    wUp.set(0, 1, 0).applyQuaternion(wRoll);
    wUp.addScaledVector(WHALE_DIR, -wUp.dot(WHALE_DIR)).normalize();
    wSide.crossVectors(WHALE_DIR, wUp);
    wBasis.makeBasis(WHALE_DIR, wUp, wSide);
    whale.quaternion.setFromRotationMatrix(wBasis);
    whale.updateMatrixWorld(true);
    let n = 0;
    WHALE_NODES.forEach((s, i) => whale.localToWorld(bend(nodeW[i].set(-s * WL, bodyY(s), 0), s, ph)));
    for (let i = 0; i < WHALE_NODES.length - 1; i++) {
      const s0 = WHALE_NODES[i];
      const s1 = WHALE_NODES[i + 1];
      setCap(n++, nodeW[i], nodeW[i + 1], bodyW(s0) * nose(s0), bodyW(s1) * nose(s1));
    }
    for (const side of [1, -1]) {
      setCap(n++, finPoint(side, 0.2, 0.5, ph, ends[0]), finPoint(side, FIN_LEN, 0.35, ph, ends[1]), 0.5, 0.12);
    }
    const sT = 0.943 + 1.1 / WL;
    for (const side of [1, -1]) {
      whale.localToWorld(bend(ends[0].set(-0.97 * WL, bodyY(1), 0), 0.97, ph));
      whale.localToWorld(bend(ends[1].set(-sT * WL, bodyY(1), side * 2.15), sT, ph));
      setCap(n++, ends[0], ends[1], 0.42, 0.06);
    }
    // bounds of the shadow, so everything else can skip it cheaply
    const cx = wMid.dot(SUN_E1);
    const cy = wMid.dot(SUN_E2);
    let rad = 0;
    for (let i = 0; i < CAPS; i++) {
      rad = Math.max(rad, Math.hypot(capA[i].x - cx, capA[i].y - cy) + capR[i].x, Math.hypot(capA[i].z - cx, capA[i].w - cy) + capR[i].y);
    }
    box.set(cx, cy, rad + 1.6, 1);
  }
  /** How much of the whale a point sees between it and the sun (the same sum as the shader). */
  function occAt(p: THREE.Vector3) {
    if (box.w <= 0) return 0;
    const qx = p.dot(SUN_E1);
    const qy = p.dot(SUN_E2);
    if ((qx - box.x) ** 2 + (qy - box.y) ** 2 > box.z * box.z) return 0;
    const hp = p.dot(SUN);
    let sh = 0;
    for (let i = 0; i < CAPS; i++) {
      const A = capA[i];
      const R = capR[i];
      const bax = A.z - A.x;
      const bay = A.w - A.y;
      const pax = qx - A.x;
      const pay = qy - A.y;
      const k = Math.min(1, Math.max(0, (pax * bax + pay * bay) / Math.max(bax * bax + bay * bay, 1e-4)));
      const d = Math.hypot(pax - bax * k, pay - bay * k);
      const t = lerp(R.z, R.w, k) - hp;
      const rad = lerp(R.x, R.y, k);
      const pw = 0.1 + 0.085 * Math.max(t, 0);
      sh = Math.max(sh, (1 - smooth(rad - pw, rad + pw, d)) * smooth(0, 0.7, t));
    }
    return sh * box.w;
  }
  let whaleLast = -1e9;
  let whaleDrift = 0;
  const camP = new THREE.Vector3();
  const d0 = new THREE.Vector3();
  const dW = new THREE.Vector3();
  const fwdH = new THREE.Vector3();

  const tmp = new THREE.Vector3();
  return {
    name: 'Infrastructure',
    scene,
    camera,
    update(p, time, _dt, aspect) {
      timeU.value = time;
      cables.forEach((cb, ci) => {
        for (let k = 0; k < PULSES; k++) {
          const speed = 9 / cb.length;
          let u = (time * speed + k / PULSES + ci * 0.11) % 1;
          if (cb.dir < 0) u = 1 - u;
          cb.u.value[k] = u;
          cb.curve.getPointAt(Math.min(0.999, Math.max(0.001, u)), tmp);
          pulseU.uPulse.value[ci * PULSES + k].copy(tmp);
          beads[ci * PULSES + k].position.copy(tmp).add(new THREE.Vector3(0, 0.12, 0));
        }
      });
      repeaters.forEach((r, ri) => {
        let g = 0;
        const cb = cables[ri];
        for (let k = 0; k < PULSES; k++) g += Math.exp(-(((cb.u.value[k] - r.u) * cb.length) ** 2) * 0.35);
        bandMats[ri].emissiveIntensity = 0.4 + g * 14;
      });

      // The whale: carried by the scroll, and gliding on by itself while the reader rests (a new
      // visit starts its pass again). It is only in the water between the world's opening and its last shot.
      const step = time - whaleLast;
      whaleLast = time;
      if (step < 0 || step > 1 || p < -0.35) whaleDrift = 0;
      else if (p > -0.12 && p < 0.45) whaleDrift += step * WHALE_DRIFT;
      const wu = WHALE_CAM ? 0 : WHALE_K * (p - WHALE_P0) + whaleDrift;
      const whaleOn = !!WHALE_CAM || (p > -0.4 && p < 0.415 && wu > -70 && wu < 40);
      whale.visible = whaleOn;
      if (whaleOn) poseWhale(wu, time);
      else box.w = 0;
      rayK.value = 0.13 * smooth(-0.35, -0.22, p) * (1 - smooth(0.32, 0.41, p));
      rays.visible = rayK.value > 0.001;
      school.set(SCHOOL.x, SCHOOL.y - occAt(SCHOOL) * 1.1, SCHOOL.z);

      for (let k = 0; k < FISH; k++) {
        fishAt(k, time, fishP);
        fishAt(k, time + 0.05, fishN);
        fishLook.lookAt(fishN, fishP, fishUp);
        fishQ.setFromRotationMatrix(fishLook).multiply(new THREE.Quaternion().setFromAxisAngle(fishUp, Math.PI / 2));
        const sc = 0.75 + hash(k, 35) * 0.5;
        fishS.set(sc, sc, sc);
        fish.setMatrixAt(k, fishM.compose(fishP, fishQ, fishS));
      }
      fish.instanceMatrix.needsUpdate = true;

      const s = sampleShots(SHOTS, p);
      let shot: Shot = s;
      camP.set(s.cam[0], s.cam[1], s.cam[2]);
      // The camera looks up to follow it over, the head first and the flukes last, then lets it go.
      const gate = whaleOn && !WHALE_CAM ? smooth(-0.22, -0.06, p) * (1 - smooth(0.24, 0.33, p)) : 0;
      if (gate > 0) {
        d0.set(s.look[0] - s.cam[0], s.look[1] - s.cam[1], s.look[2] - s.cam[2]).normalize();
        fwdH.set(d0.x, 0, d0.z).normalize();
        const along = Math.max(0.2, -WHALE_DIR.dot(fwdH));
        const snoutAhead = tmp.copy(whale.position).sub(camP).dot(fwdH);
        const tailAhead = snoutAhead + WL * along;
        const sIn = Math.min(1, Math.max(0.08, (4 - snoutAhead) / (WL * along)));
        whale.localToWorld(bend(wv.set(-sIn * WL, bodyY(sIn), 0), sIn, motion.uPhase.value));
        dW.copy(wv).sub(camP);
        const dist = dW.length();
        dW.divideScalar(dist);
        const w = gate * (0.4 * smooth(32, 12, snoutAhead) + 0.48 * smooth(9, -3, snoutAhead)) * smooth(-2.5, 3, tailAhead);
        d0.multiplyScalar(1 - w).addScaledVector(dW, w).normalize();
        const maxEl = Math.sin(0.9);
        if (d0.y > maxEl) {
          const hk = Math.sqrt(1 - maxEl * maxEl) / Math.max(1e-4, Math.hypot(d0.x, d0.z));
          d0.set(d0.x * hk, maxEl, d0.z * hk);
        }
        shot = {
          ...s,
          look: [camP.x + d0.x * 12, camP.y + d0.y * 12, camP.z + d0.z * 12],
          focus: lerp(s.focus, dist, Math.min(1, w / 0.22)),
          aperture: lerp(s.aperture, 0.12, Math.min(1, w / 0.4)),
          shift: (s.shift ?? 0) * (1 - 0.6 * w),
          tall: (s.tall ?? 0) * (1 - 0.6 * w),
        };
      }
      if (WHALE_CAM && WHALE_VIEWS[WHALE_CAM]) {
        const [c, l] = WHALE_VIEWS[WHALE_CAM];
        whale.localToWorld(camP.set(c[0], c[1], c[2]));
        whale.localToWorld(wv.set(l[0], l[1], l[2]));
        shot = { p, cam: [camP.x, camP.y, camP.z], look: [wv.x, wv.y, wv.z], fov: 40, focus: camP.distanceTo(wv), aperture: 0.05, shift: 0, tall: 0 };
      }
      // its shadow passing over the lens dims the whole frame a little
      const camOcc = occAt(camP);
      frameCamera(camera, shot, aspect);
      const hand = toScreen(camera, far.position.x, far.position.y, far.position.z);
      return {
        exposure: 1.04 * (1 - 0.14 * camOcc),
        bloom: 1.0,
        sat: 1.16,
        grain: 0.045,
        focus: shot.focus,
        aperture: shot.aperture,
        hand: [Math.min(0.9, Math.max(0.1, hand[0])), Math.min(0.9, Math.max(0.1, hand[1]))],
        handColor: [1, 0.78, 0.45],
      };
    },
    dispose() {
      beadTex.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh || (o as THREE.Points).isPoints) {
          m.geometry.dispose();
          (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
        }
      });
    },
  };
}
