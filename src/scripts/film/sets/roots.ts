import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { NOISE, SKY, SKY_UNIFORMS } from '../glsl';
import { BUMP, CAUSTIC, PlantGeo, bakeEnv, coconutPalm, frameCamera, gradientRoom, palmMaterials, plantMaterial, plantTextures, plantUniforms, sampleShots, skyDome, skyUniforms, smooth, softbox, toScreen, type FilmSet, type PlantMaterial, type SetQuality, type Shot } from './kit';

// Pillar 4, Foundation: Roots. The island cut open like a museum diorama. Above, a village at golden
// hour; below, earth, rock and the island's freshwater lens, and a network of gold roots under all of
// it. The Infrastructure cable's light runs into the sand and becomes a root tip; the pulse races
// through the network and wherever it arrives, life above answers. Pulses run both ways: shared
// ground, no top and no bottom. Then the cut closes, night falls, the whole island glows as one and
// seeds of light lift toward the next islands. The last frame lines up with the island's finale.

const RX = 66;
const RZ = 58;
const BED = -14;
const CABLE_Z = -20;
const TRUNK_Z = -0.12;
const STREET_Z = -2.6;
const TX0 = 58;
const TX1 = -50;
const PX0 = -200;
const PX1 = 200;
const PROFILE_N = 1024;
/** This island's size over the island world's, so the finale camera can follow the island's own path. */
const ISLE_K = 4.8;
const DEG = Math.PI / 180;

// ---------------------------------------------------------------- shape of the island (CPU side)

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
const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function coastK(a: number) {
  return 1 + 0.06 * Math.sin(3 * a + 0.7) + 0.035 * Math.sin(5 * a + 2.1) + 0.02 * Math.sin(9 * a + 0.3);
}
/** 1 on the waterline, less inland. */
function islandS(x: number, z: number) {
  return Math.hypot(x / RX, z / RZ) / coastK(Math.atan2(z, x));
}
/** Ground height: a beach ring, a plateau that rises to a hill behind the cut, a reef shelf, the seabed. */
function landH(x: number, z: number) {
  const s = islandS(x, z);
  const n = (vnoise(x * 0.045 + 3.1, z * 0.045 + 7.3) - 0.5) * 2;
  if (s < 1) {
    const n2 = vnoise(x * 0.16 + 11.7, z * 0.16 + 5.2) - 0.5;
    const inland = sstep(1, 0.8, s);
    const beach = 2.3 * Math.pow(Math.min(1, (1 - s) / 0.2), 0.85);
    const hx = (x + 6) / 40;
    const hz = (z + 36) / 22;
    const hill = 12 * Math.exp(-(hx * hx + hz * hz));
    // the village sits on a gentle terrace behind the cut
    const vil = sstep(-52, -40, x) * sstep(62, 50, x) * sstep(-42, -30, z) * sstep(28, 18, z);
    return beach + inland * (0.9 + hill + (n * 0.8 + n2 * 0.35) * (1 - 0.65 * vil));
  }
  const t = (s - 1) * 62;
  const h = t < 15 ? -9 * Math.pow(t / 15, 1.15) : Math.max(BED, -9 - (t - 15) * 0.09);
  return h + n * 0.7 * sstep(0, 10, t);
}

// ---------------------------------------------------------------- shader pieces

const WATER_PARS = /* glsl */ `
uniform float uCut;
uniform vec3 uWaterCol;
uniform vec3 uWaterDeep;
uniform float uWaterDens;
// How far a ray from ro to p travels inside the sea: below y = 0 and behind the cut.
float waterPath(vec3 ro, vec3 p) {
  vec3 d = p - ro;
  float t0 = 0.0;
  float t1 = 1.0;
  if (abs(d.y) < 1e-4) { if (ro.y > 0.0) return 0.0; }
  else { float ty = -ro.y / d.y; if (d.y > 0.0) t1 = min(t1, ty); else t0 = max(t0, ty); }
  if (abs(d.z) < 1e-4) { if (ro.z > uCut) return 0.0; }
  else { float tz = (uCut - ro.z) / d.z; if (d.z > 0.0) t1 = min(t1, tz); else t0 = max(t0, tz); }
  return max(t1 - t0, 0.0) * length(d);
}
uniform vec3 uWaterSky;
uniform vec3 uScatter;
uniform vec3 uScatterDir;
vec3 waterTint(vec3 dir) {
  float g = max(dot(dir, uScatterDir), 0.0);
  return mix(uWaterDeep, uWaterCol, smoothstep(-0.45, 0.65, dir.y)) + uWaterSky * smoothstep(0.05, 1.0, dir.y) + uScatter * (0.5 * pow(g, 6.0) + 0.7 * pow(g, 60.0));
}
vec3 waterFog(vec3 col, vec3 p) {
  float L = waterPath(cameraPosition, p);
  if (L <= 0.0) return col;
  col *= exp(-vec3(0.13, 0.045, 0.035) * L);
  return mix(col, waterTint(normalize(p - cameraPosition)), 1.0 - exp(-L * uWaterDens));
}`;

// The network: lit once the front has passed; pulses outward (gold) and inward (paler), each a hot head
// with a fading tail behind it, and a bright head racing at the front while it spreads.
const NET = /* glsl */ `
uniform float uFront;
uniform float uLead;
uniform float uTime;
float band(float d, float period, float width) {
  float s = (fract(d / period) - 0.5) * period;
  return exp(-s * s / (width * width));
}
// s grows in the direction of travel: the head sits at s = 0 and its tail trails behind it (s < 0).
float comet(float s, float period, float head, float tail) {
  float x = (fract(s / period) - 0.5) * period;
  float t = x < 0.0 ? exp(x / tail) * smoothstep(-0.5 * period, tail - 0.5 * period, x) : 0.0;
  return exp(-x * x / (head * head)) + 0.42 * t;
}
vec3 netGlow(float dist, out float lit) {
  lit = clamp((uFront - dist) / 5.0, 0.0, 1.0);
  float outP = comet(dist - uTime * 9.0, 26.0, 1.5, 6.5);
  float inP = comet(-dist - uTime * 6.5, 37.0, 1.2, 5.0);
  float lead = exp(-pow((dist - uFront) / 2.6, 2.0)) * uLead;
  return vec3(1.0, 0.5, 0.14) * (lit * (0.4 + outP * 3.2) + lead * 5.5) + vec3(1.0, 0.76, 0.46) * lit * inP * 2.2;
}`;

const ISLE_GLSL = /* glsl */ `
float coastK(float a) { return 1.0 + 0.06 * sin(3.0 * a + 0.7) + 0.035 * sin(5.0 * a + 2.1) + 0.02 * sin(9.0 * a + 0.3); }
float islandS(vec2 p) { return length(p / vec2(${RX}.0, ${RZ}.0)) / coastK(atan(p.y, p.x)); }`;

const LEAF_MASK = /* glsl */ `
float leafMask(vec2 uv) {
  vec2 p = uv * 2.0 - 1.0;
  float m = -1.0;
  for (int i = 0; i < 5; i++) {
    float a = float(i) * 1.2566 + 0.35;
    vec2 dir = vec2(cos(a), sin(a));
    vec2 d = p - dir * 0.45;
    vec2 r = vec2(dot(d, dir), dot(d, vec2(-dir.y, dir.x)));
    m = max(m, 1.0 - (r.x * r.x) / 0.2 - (r.y * r.y) / 0.045);
  }
  return m;
}`;

interface Inject {
  key: string;
  uniforms?: Record<string, THREE.IUniform>;
  vPars?: string;
  vBegin?: string;
  vNormal?: string;
  fPars?: string;
  fStart?: string;
  color?: string;
  rough?: string;
  metal?: string;
  normal?: string;
  emissive?: string;
  opaque?: string;
}
/** Adds world position (vW) and the given pieces to a built-in material's shader. */
function inject<T extends THREE.Material>(m: T, o: Inject): T {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    if (o.uniforms) Object.assign(sh.uniforms, o.uniforms);
    let v = sh.vertexShader.replace('#include <common>', `#include <common>\nvarying vec3 vW;\n${o.vPars ?? ''}`);
    if (o.vBegin) v = v.replace('#include <begin_vertex>', `#include <begin_vertex>\n${o.vBegin}`);
    if (o.vNormal) v = v.replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>\n${o.vNormal}`);
    v = v.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      vec4 wq = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
      wq = instanceMatrix * wq;
      #endif
      vW = (modelMatrix * wq).xyz;`,
    );
    sh.vertexShader = v;
    let f = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vW;\n${o.fPars ?? ''}`);
    if (o.fStart) f = f.replace('void main() {', `void main() {\n${o.fStart}`);
    if (o.color) f = f.replace('#include <color_fragment>', `#include <color_fragment>\n${o.color}`);
    if (o.rough) f = f.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${o.rough}`);
    if (o.metal) f = f.replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${o.metal}`);
    if (o.normal) f = f.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${o.normal}`);
    if (o.emissive) f = f.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${o.emissive}`);
    if (o.opaque) f = f.replace('#include <opaque_fragment>', `${o.opaque}\n#include <opaque_fragment>`);
    sh.fragmentShader = f;
  };
  m.customProgramCacheKey = () => o.key;
  return m;
}

/** Leaf cards and crops: a cluster of leaves cut out of a square card, in the shadow pass too. */
function cardCut<T extends THREE.Material>(m: T, key: string, extra: Partial<Inject> = {}): T {
  return inject(m, {
    key,
    ...extra,
    vPars: `varying vec2 vCard;\n${extra.vPars ?? ''}`,
    vBegin: `vCard = uv;\n${extra.vBegin ?? ''}`,
    fPars: `varying vec2 vCard;\n${LEAF_MASK}\n${extra.fPars ?? ''}`,
    fStart: `if (leafMask(vCard) < 0.0) discard;\n${extra.fStart ?? ''}`,
  });
}

// ---------------------------------------------------------------- flat-shaded architecture

type Info = [number, number, number, number];
class Builder {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  info: number[] = [];
  private m = new THREE.Matrix4();
  frame(x: number, y: number, z: number, rot: number) {
    this.m.makeRotationY(rot).setPosition(x, y, z);
  }
  poly(pts: number[][], uvs: number[][], c: THREE.Color, info: Info) {
    const P = pts.map((p) => new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(this.m));
    const n = new THREE.Vector3().subVectors(P[1], P[0]).cross(new THREE.Vector3().subVectors(P[2], P[0])).normalize();
    const tris = P.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2];
    for (const k of tris) {
      this.pos.push(P[k].x, P[k].y, P[k].z);
      this.nrm.push(n.x, n.y, n.z);
      this.uv.push(uvs[k][0], uvs[k][1]);
      this.col.push(c.r, c.g, c.b);
      this.info.push(info[0], info[1], info[2], info[3]);
    }
  }
  /** A box standing on (cx, cy, cz); faces +z, +x, -z, -x, top, bottom; walls get uv in metres from their centre. */
  box(cx: number, cy: number, cz: number, w: number, h: number, d: number, c: THREE.Color, info: (face: number, len: number) => Info) {
    const x0 = cx - w / 2;
    const x1 = cx + w / 2;
    const z0 = cz - d / 2;
    const z1 = cz + d / 2;
    const y0 = cy;
    const y1 = cy + h;
    const wu = (L: number) => [[-L / 2, 0], [L / 2, 0], [L / 2, h], [-L / 2, h]];
    this.poly([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], wu(w), c, info(0, w));
    this.poly([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], wu(d), c, info(1, d));
    this.poly([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], wu(w), c, info(2, w));
    this.poly([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], wu(d), c, info(3, d));
    const flat = [[x0, z1], [x1, z1], [x1, z0], [x0, z0]];
    this.poly([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], flat, c, info(4, w));
    this.poly([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], flat, c, info(5, w));
  }
  /** A hipped roof over a w x d plan (w >= d), eaves at height top. */
  hip(w: number, d: number, top: number, o: number, pitch: number, c: THREE.Color, info: Info) {
    const W = w + 2 * o;
    const D = d + 2 * o;
    const rh = (D / 2) * Math.tan(pitch);
    const rx = (W - D) / 2;
    const s = Math.hypot(D / 2, rh);
    const E1 = [-W / 2, top, D / 2];
    const E2 = [W / 2, top, D / 2];
    const E3 = [W / 2, top, -D / 2];
    const E4 = [-W / 2, top, -D / 2];
    const R1 = [-rx, top + rh, 0];
    const R2 = [rx, top + rh, 0];
    this.poly([E1, E2, R2, R1], [[-W / 2, 0], [W / 2, 0], [rx, s], [-rx, s]], c, info);
    this.poly([E3, E4, R1, R2], [[W / 2, 0], [-W / 2, 0], [-rx, s], [rx, s]], c, info);
    this.poly([E2, E3, R2], [[D / 2, 0], [-D / 2, 0], [0, s]], c, info);
    this.poly([E4, E1, R1], [[-D / 2, 0], [D / 2, 0], [0, s]], c, info);
    this.poly([E4, E3, E2, E1], [[0, 0], [1, 0], [1, 1], [0, 1]], c, [3, info[1], 0, 0]);
  }
  /** An open gable roof (both sides drawn). */
  gable(w: number, d: number, top: number, rh: number, c: THREE.Color, info: Info) {
    const s = Math.hypot(d / 2, rh);
    const A = [-w / 2, top, d / 2];
    const B = [w / 2, top, d / 2];
    const C = [w / 2, top + rh, 0];
    const D = [-w / 2, top + rh, 0];
    const E = [w / 2, top, -d / 2];
    const F = [-w / 2, top, -d / 2];
    const uv = [[-w / 2, 0], [w / 2, 0], [w / 2, s], [-w / 2, s]];
    this.poly([A, B, C, D], uv, c, info);
    this.poly([E, F, D, C], uv, c, info);
    this.poly([D, C, B, A], uv, c, [3, info[1], 0, 0]);
    this.poly([C, D, F, E], uv, c, [3, info[1], 0, 0]);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aInfo', new THREE.Float32BufferAttribute(this.info, 4));
    return g;
  }
}

// ---------------------------------------------------------------- the day, from golden hour to night

interface Tod {
  p: number;
  el: number;
  az: number;
  sun: string;
  sunInt: number;
  zen: string;
  hor: string;
  glow: string;
  sea: string;
  clouds: number;
  cdark: number;
  stars: number;
  moon: number;
  lift: number;
  light: number;
  hemi: number;
  hSky: string;
  hGround: string;
  water: string;
  deep: string;
  wsky: string;
  exp: number;
  bloom: number;
  env: number;
  night: number;
  caustic: number;
}
const TOD: Tod[] = [
  { p: -0.6, el: 9, az: 116, sun: '#ffc48c', sunInt: 1, zen: '#2a5694', hor: '#efcfa4', glow: '#ffb46e', sea: '#20496a', clouds: 0.34, cdark: 0.05, stars: 0, moon: 0, lift: 0.3, light: 3.1, hemi: 0.9, hSky: '#a9c0e0', hGround: '#6a5236', water: '#0f6c7c', deep: '#032838', wsky: '#4f8a80', exp: 1.02, bloom: 0.85, env: 1, night: 0, caustic: 1.1 },
  { p: -0.05, el: 4.5, az: 116, sun: '#ffa862', sunInt: 1, zen: '#24477f', hor: '#f2b886', glow: '#ff9a52', sea: '#1b3a5a', clouds: 0.36, cdark: 0.06, stars: 0, moon: 0, lift: 0.3, light: 2.7, hemi: 0.62, hSky: '#9aaed2', hGround: '#5a4430', water: '#0b5466', deep: '#031e2c', wsky: '#2a5650', exp: 1.04, bloom: 0.9, env: 0.9, night: 0.14, caustic: 0.45 },
  { p: 0.18, el: 0.6, az: 116, sun: '#ff8a4c', sunInt: 1, zen: '#1c2f62', hor: '#e8946a', glow: '#ff7a44', sea: '#152a48', clouds: 0.3, cdark: 0.1, stars: 0.05, moon: 0.2, lift: 0.26, light: 1.4, hemi: 0.48, hSky: '#7f88b8', hGround: '#3a2e26', water: '#08384a', deep: '#021622', wsky: '#123234', exp: 1.06, bloom: 0.95, env: 0.7, night: 0.38, caustic: 0.15 },
  { p: 0.34, el: -4.5, az: 118, sun: '#ff6a4a', sunInt: 0.7, zen: '#0d1438', hor: '#5a3e6e', glow: '#d4605a', sea: '#0a1430', clouds: 0.22, cdark: 0.22, stars: 0.45, moon: 0.6, lift: 0.2, light: 0, hemi: 0.3, hSky: '#4a5488', hGround: '#1c1820', water: '#04202c', deep: '#010c14', wsky: '#061416', exp: 1.08, bloom: 1.0, env: 0.45, night: 0.78, caustic: 0 },
  { p: 0.5, el: -26, az: 120, sun: '#9fb4ff', sunInt: 0, zen: '#03040e', hor: '#111a3e', glow: '#22306a', sea: '#010309', clouds: 0.14, cdark: 0.3, stars: 1, moon: 1, lift: 0.16, light: 0, hemi: 0.18, hSky: '#28346a', hGround: '#0c0c14', water: '#020c14', deep: '#01040a', wsky: '#010406', exp: 1.1, bloom: 0.95, env: 0.3, night: 1, caustic: 0 },
];
const TOD_COLORS = ['sun', 'zen', 'hor', 'glow', 'sea', 'hSky', 'hGround', 'water', 'deep', 'wsky'] as const;
type TodColor = (typeof TOD_COLORS)[number];
const TOD_NUMS = ['el', 'az', 'sunInt', 'clouds', 'cdark', 'stars', 'moon', 'lift', 'light', 'hemi', 'exp', 'bloom', 'env', 'night', 'caustic'] as const;
type TodNum = (typeof TOD_NUMS)[number];

// ---------------------------------------------------------------- the village

interface Bld {
  x: number;
  z: number;
  w: number;
  d: number;
  kind: 'home' | 'school' | 'clinic' | 'market';
  /** Facing +z (toward the cut) or -z. */
  faces: 1 | -1;
  door: { x: number; z: number; d: number };
}
const PLAN: Array<[number, number, number, number, Bld['kind'], 1 | -1]> = [
  // the street along the cut
  [29, -10, 11, 8, 'clinic', 1],
  [16.5, -9, 7, 6, 'home', 1],
  [3, -9.5, 14, 7, 'market', 1],
  [-10, -9.25, 7.5, 6.5, 'home', 1],
  [-21, -9, 6.5, 6, 'home', 1],
  [-35, -10, 17, 8, 'school', 1],
  // up the slope
  [34, -20, 7, 6, 'home', 1],
  [21, -21, 6.5, 6, 'home', 1],
  [10, -22, 7, 6, 'home', 1],
  [-6, -21, 7.5, 6, 'home', 1],
  [-18, -21, 6.5, 6, 'home', 1],
  [-30, -20.5, 7, 6, 'home', 1],
  [-42, -19.5, 6, 5.5, 'home', 1],
  [26, -32, 6.5, 6, 'home', 1],
  [13, -33, 7, 6, 'home', 1],
  [0, -33.5, 7.5, 6, 'home', 1],
  [-13, -33, 6.5, 6, 'home', 1],
  [-25, -31.5, 7, 6, 'home', 1],
  // the front half, which the cut gives back at the end
  [40, 9, 7, 6, 'home', -1],
  [26, 9.5, 7.5, 6, 'home', -1],
  [12, 9, 6.5, 6, 'home', -1],
  [-2, 9.5, 8, 6.5, 'home', -1],
  [-16, 9, 7, 6, 'home', -1],
  [-30, 9, 6.5, 6, 'home', -1],
  [-43, 8.5, 6, 5.5, 'home', -1],
  [30, 21, 7, 6, 'home', -1],
  [15, 22, 6.5, 6, 'home', -1],
  [0, 22.5, 7, 6, 'home', -1],
  [-15, 22, 7.5, 6, 'home', -1],
  [-30, 21, 6.5, 6, 'home', -1],
];
const LAMPS_X = [52, 39, 26.5, 14, 1.5, -11, -23.5, -36];
const LAMP_Z = -1.3;
const GARDENS: Array<[number, number, number, number]> = [
  [37, -15, 47, -6.5],
  [-38, -30, -30, -24],
  [-8, 27, 4, 34],
];
const MOORED: Array<[number, number, number]> = [
  [79, -10, 0.3],
  [84, -15.5, -0.4],
];
const BEACHED: Array<[number, number, number]> = [
  [64.5, -7, 0.15],
  [64, -12, -0.1],
  [63, -16.5, 0.25],
  [12, 51, 1.65],
  [-4, 52, 1.5],
  [26, 49, 1.85],
];
const TREES: Array<[number, number, number]> = [
  [3, -15.5, 1.5],
  [22.5, -15, 1],
  [-16, -15, 0.9],
  [-28, -15.5, 1],
  [40, -22, 0.95],
  [15, -27, 1],
  [-1, -27, 1.1],
  [-24, -26.5, 0.9],
  [6, -40, 1],
  [-19, -39, 0.95],
  [33, 16, 1],
  [19, 15.5, 0.9],
  [-9, 16, 1.05],
  [-24, 16, 0.95],
  [-38, 14, 0.9],
  [8, 29, 1],
  [-22, 29, 0.9],
  [22, 30, 1],
];
const WALLS = ['#e9dcc0', '#e2c681', '#d99a7c', '#93bba9', '#bcaecb', '#f0ebe2', '#a3c4d3', '#e5bda6', '#d7d2a2'];
const ROOFS = ['#7d8589', '#8b3e2e', '#4d6352', '#a6a8a3', '#6b4a3a', '#5d7080'];

// ---------------------------------------------------------------- the set

export function createRoots(renderer: THREE.WebGLRenderer, quality: SetQuality): FilmSet {
  const low = quality.tier === 'low';
  const high = quality.tier === 'high';
  const oct = Math.min(quality.octaves, high ? 5 : 4);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.3, 9000);
  scene.background = new THREE.Color(0x000000);
  renderer.localClippingEnabled = true;
  const rand = rng(1216);
  const disposables: Array<{ dispose(): void }> = [];

  // ---- shared state
  const timeU = { value: 0 };
  const cutU = { value: 0 };
  const waterU = {
    uCut: cutU,
    uWaterCol: { value: new THREE.Color('#0f6c7c') },
    uWaterDeep: { value: new THREE.Color('#032838') },
    uWaterDens: { value: 0.03 },
    uWaterSky: { value: new THREE.Color('#3c6e66') },
    uScatter: { value: new THREE.Color(0, 0, 0) },
    uScatterDir: { value: new THREE.Vector3(-1, 0, 0) },
  };
  const netU = { uFront: { value: 0 }, uLead: { value: 1 }, uTime: timeU };
  const nightU = { value: 0 };
  const nightGlowU = { value: 0 };
  const causticU = { value: 0.7 };
  // The diorama's cut: everything in front of it (z > cut) is gone. Roots may stand a little proud.
  const cutPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
  const rootPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0.6);
  const clipped = <T extends THREE.Material>(m: T, plane = cutPlane): T => {
    m.clippingPlanes = [plane];
    m.clipShadows = true;
    return m;
  };

  // ---- sky
  const skyU = skyUniforms({ sunEl: 9, sunAz: 116, sunColor: '#ffc48c', zenith: '#2a5694', horizon: '#efcfa4', glow: '#ffb46e', sea: '#20496a', clouds: 0.34, sunDisk: 10, envLift: 0.3 });
  const dome = skyDome(skyU, quality.octaves, 'dome', 6000);
  scene.add(dome);

  // ---- light: a low sun raking across the village and the cut, sky fill, moonlight later
  const sun = new THREE.DirectionalLight(0xffc48c, 3);
  sun.castShadow = true;
  const sm = low ? 1024 : 2048;
  sun.shadow.mapSize.set(sm, sm);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.05;
  sun.shadow.radius = 3;
  {
    const sc = sun.shadow.camera as THREE.OrthographicCamera;
    sc.left = -85;
    sc.right = 85;
    sc.top = 70;
    sc.bottom = -70;
    sc.near = 10;
    sc.far = 460;
  }
  sun.target.position.set(4, 0, -12);
  const hemi = new THREE.HemisphereLight(0xa9c0e0, 0x6a5236, 0.75);
  const moon = new THREE.DirectionalLight(0x9db0ff, 0);
  moon.position.set(-60, 160, 90);
  scene.add(sun, sun.target, hemi, moon);

  scene.environment = bakeEnv(renderer, (s) => {
    s.add(gradientRoom('#1a140e', '#8a6a4a', '#5a7aa8', 1));
    const key = softbox(30, 9, '#ffd2a2', 6);
    key.position.set(48, 9, 26);
    key.lookAt(0, 0, 0);
    const top = softbox(40, 40, '#b8ccef', 1.2);
    top.position.set(0, 40, 0);
    top.rotation.x = Math.PI / 2;
    s.add(key, top);
  });

  // ---- the ground: one heightfield for land, beach and seabed; a far seabed beyond it
  const seg = low ? 0.5 : high ? 1 : 0.75;
  const terrainGeo = new THREE.PlaneGeometry(320, 260, Math.round(320 * seg), Math.round(260 * seg));
  terrainGeo.rotateX(-Math.PI / 2);
  terrainGeo.translate(0, 0, -20);
  {
    const p = terrainGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setY(i, landH(p.getX(i), p.getZ(i)));
    terrainGeo.computeVertexNormals();
  }
  const plots = GARDENS.map((g) => new THREE.Vector4(g[0], g[1], g[2], g[3]));
  const terrainMat = inject(clipped(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, envMapIntensity: 0.35 })), {
    key: 'ib-roots-terrain',
    uniforms: { ...waterU, uTime: timeU, uPlots: { value: plots }, uCaustic: causticU },
    fPars: `#define FBM_OCTAVES ${oct}\n${NOISE}\n${BUMP}\n${CAUSTIC}\n${WATER_PARS}\nuniform float uTime;\nuniform float uCaustic;\nuniform vec4 uPlots[3];`,
    color: /* glsl */ `
      float n1 = fbm(vW.xz * 0.05);
      float n2 = fbm(vW.xz * 0.31 + 3.0);
      float n3 = vnoise(vW.xz * 2.1);
      float y = vW.y;
      vec3 sandC = mix(vec3(0.66, 0.58, 0.44), vec3(0.83, 0.76, 0.61), n2) * (0.9 + 0.14 * n3);
      vec3 grassC = mix(vec3(0.13, 0.2, 0.06), vec3(0.27, 0.33, 0.1), n2);
      grassC = mix(grassC, vec3(0.36, 0.31, 0.17), smoothstep(0.56, 0.8, n1) * 0.55);
      grassC *= 0.82 + 0.32 * n3;
      float grassW = smoothstep(2.3, 3.3, y + (n2 - 0.5) * 1.4);
      vec3 col = mix(sandC, grassC, grassW);
      float street = (1.0 - smoothstep(1.1, 1.9, abs(vW.z - (${STREET_Z})) + (n3 - 0.5) * 0.4)) * step(-46.0, vW.x) * step(vW.x, 57.0);
      col = mix(col, vec3(0.4, 0.34, 0.26) * (0.85 + 0.25 * n3), street * grassW * 0.92);
      float tilled = 0.0;
      for (int i = 0; i < 3; i++) {
        vec4 r = uPlots[i];
        vec2 a = step(r.xy, vW.xz) * step(vW.xz, r.zw);
        tilled = max(tilled, a.x * a.y);
      }
      float furrow = 0.5 + 0.5 * sin(vW.x * 6.98);
      col = mix(col, vec3(0.19, 0.12, 0.075) * (0.75 + 0.35 * furrow), tilled);
      float wet = smoothstep(0.7, 0.0, y) * step(-0.4, y);
      col = mix(col, sandC * 0.6, wet);
      float under = smoothstep(0.0, -1.0, y);
      float rip = sin(vW.x * 2.4 + fbm(vW.xz * 0.3) * 6.0 + vW.z * 0.5);
      col = mix(col, sandC * (0.88 + 0.08 * rip), under);
      // sunlight reaching the seabed has crossed the water too
      if (y < 0.0) col *= exp(vec3(0.1, 0.035, 0.028) * y);
      diffuseColor.rgb = col;
      float tRough = mix(mix(0.95, 0.55, wet), 0.9, under);
      float tBump = n3 * 0.035 + furrow * tilled * 0.06 + rip * 0.02 * under;`,
    rough: 'roughnessFactor = tRough;',
    normal: 'normal = bumpNormal(-vViewPosition, normal, tBump, faceDirection);',
    emissive: 'totalEmissiveRadiance += causticLight(vW.xz * 0.8, uTime * 0.8) * diffuseColor.rgb * smoothstep(-0.5, -2.5, vW.y) * exp(vW.y * 0.06) * uCaustic;',
    opaque: 'outgoingLight = waterFog(outgoingLight, vW);',
  });
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  terrain.castShadow = true;
  terrain.receiveShadow = true;
  scene.add(terrain);
  const farBed = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000, 1, 1).rotateX(-Math.PI / 2).translate(0, -16, 0), terrainMat);
  scene.add(farBed);

  // ---- the cut face: strata, stones, fine roots and the freshwater lens; the sea shows through it
  const profData = new Float32Array(PROFILE_N);
  const profileTex = new THREE.DataTexture(profData, PROFILE_N, 1, THREE.RedFormat, THREE.FloatType);
  profileTex.minFilter = THREE.NearestFilter;
  profileTex.magFilter = THREE.NearestFilter;
  disposables.push(profileTex);
  let profileZ = NaN;
  const setProfile = (z: number) => {
    if (Math.abs(z - profileZ) < 0.05) return;
    profileZ = z;
    for (let i = 0; i < PROFILE_N; i++) profData[i] = landH(PX0 + ((PX1 - PX0) * i) / (PROFILE_N - 1), z);
    profileTex.needsUpdate = true;
  };
  setProfile(0);
  const profileH = (x: number) => {
    const u = Math.min(1, Math.max(0, (x - PX0) / (PX1 - PX0))) * (PROFILE_N - 1);
    const i = Math.floor(u);
    return profData[i] + (profData[Math.min(PROFILE_N - 1, i + 1)] - profData[i]) * (u - i);
  };
  const faceMat = inject(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.45 }), {
    key: 'ib-roots-face',
    uniforms: { ...waterU, uProfile: { value: profileTex }, uProfX: { value: new THREE.Vector2(PX0, PX1) } },
    fPars: /* glsl */ `
      #define FBM_OCTAVES ${oct}
      ${NOISE}
      ${BUMP}
      ${WATER_PARS}
      uniform sampler2D uProfile;
      uniform vec2 uProfX;
      float profileH(float x) {
        float u = clamp((x - uProfX.x) / (uProfX.y - uProfX.x), 0.0, 1.0) * ${PROFILE_N - 1}.0;
        float i0 = floor(u);
        float a = texelFetch(uProfile, ivec2(int(i0), 0), 0).r;
        float b = texelFetch(uProfile, ivec2(int(min(i0 + 1.0, ${PROFILE_N - 1}.0)), 0), 0).r;
        return mix(a, b, u - i0);
      }
      vec3 cell2(vec2 p) {
        vec2 n = floor(p);
        vec2 f = fract(p);
        float f1 = 8.0;
        float f2 = 8.0;
        float id = 0.0;
        for (int j = -1; j <= 1; j++)
        for (int i = -1; i <= 1; i++) {
          vec2 g = vec2(float(i), float(j));
          vec2 o = vec2(hash12(n + g), hash12(n + g + 17.31));
          vec2 r = g + o - f;
          float d = dot(r, r);
          if (d < f1) { f2 = f1; f1 = d; id = hash12(n + g + 41.7); }
          else if (d < f2) { f2 = d; }
        }
        return vec3(sqrt(f1), id, sqrt(f2) - sqrt(f1));
      }`,
    color: /* glsl */ `
      float hTop = profileH(vW.x);
      float fBack = 0.0;
      if (vW.y > hTop + (hTop > 0.0 ? 0.3 : 0.0)) {
        if (gl_FrontFacing || vW.y > 0.0) discard;
        fBack = 1.0;
      }
      vec2 q = vW.xy;
      float d = hTop - vW.y;
      float land = smoothstep(-0.6, 0.6, hTop);
      float beach = smoothstep(3.0, 2.1, hTop) * land;
      // layer boundaries wander, the way real horizons do
      float w1 = fbm(vec2(q.x * 0.11, q.y * 0.05) + 1.7);
      float w2 = fbm(vec2(q.x * 0.045, q.y * 0.03) + 9.1);
      float w3 = fbm(q * vec2(0.03, 0.06) + 4.4);
      float gr = vnoise(q * 9.0) * 0.5 + vnoise(q * 23.0) * 0.3 + vnoise(q * 57.0) * 0.2;
      float topT = 0.3 + 0.35 * w1;
      float subT = 1.8 + 2.4 * w2;
      float epiT = subT + 2.5 + 3.5 * w3;
      vec3 cTop = vec3(0.07, 0.047, 0.03);
      vec3 cSub = mix(vec3(0.34, 0.12, 0.055), vec3(0.5, 0.21, 0.085), w1);
      vec3 cEpi = mix(vec3(0.6, 0.5, 0.38), vec3(0.73, 0.63, 0.48), w3);
      float bands = sin(vW.y * 1.7 + w2 * 6.0) * 0.5 + 0.5;
      float bands2 = sin(vW.y * 5.3 + w1 * 4.0) * 0.5 + 0.5;
      vec3 cRock = mix(vec3(0.55, 0.51, 0.44), vec3(0.7, 0.64, 0.53), bands) * (0.9 + 0.1 * bands2);
      vec3 cSand = mix(vec3(0.64, 0.55, 0.4), vec3(0.79, 0.7, 0.54), gr);
      float wTop = (1.0 - smoothstep(topT - 0.05, topT + 0.05, d)) * land * (1.0 - beach);
      float wSub = (1.0 - smoothstep(subT - 0.3, subT + 0.3, d)) * land * (1.0 - beach * 0.9);
      float wEpi = (1.0 - smoothstep(epiT - 0.7, epiT + 0.7, d)) * land;
      float sandT = mix(0.9 + 0.8 * w1, 3.4 + 1.6 * w2, beach);
      float wSand = (1.0 - smoothstep(sandT - 0.2, sandT + 0.2, d)) * max(1.0 - land, beach);
      // red earth that has run down into the cracks of the upper rock
      float pdep = clamp((d - subT) / 4.0, 0.0, 1.0);
      float pw = q.x * 0.42 + (vnoise(q * vec2(0.5, 0.9)) - 0.5) * 1.6;
      float pipe = smoothstep(0.64 + 0.08 * pdep, 0.7 + 0.08 * pdep, fbm(vec2(pw, q.y * 0.1) + 13.0)) * (1.0 - smoothstep(subT, subT + 4.5, d)) * land;
      vec3 col = cRock;
      col = mix(col, cEpi, wEpi);
      col = mix(col, cSub * 0.85, pipe * 0.85);
      col = mix(col, cSub, wSub);
      // under the sea floor and the beach: porous reef rock with coral fingers and shell
      float rf = max((1.0 - land) * (1.0 - smoothstep(-0.5, 0.5, hTop)), beach) * (1.0 - wSand);
      vec3 cReef = mix(vec3(0.58, 0.52, 0.46), vec3(0.78, 0.69, 0.6), fbm(q * 0.55 + 3.0)) * (0.85 + 0.25 * gr);
      float finger = smoothstep(0.55, 0.62, fbm(vec2(q.x * 0.9, q.y * 0.35) + 21.0));
      cReef = mix(cReef, cReef * vec3(1.06, 0.92, 0.86), finger);
      float pores = smoothstep(0.6, 0.76, vnoise(q * 4.2 + 11.0)) * 0.55 + smoothstep(0.66, 0.82, vnoise(q * 11.0 + 4.0)) * 0.45;
      col = mix(col, cReef * (1.0 - 0.55 * pores), rf);
      float lam = sin(vW.y * 26.0 + w1 * 9.0 + sin(vW.x * 0.7) * 1.5);
      float shell = step(0.965, vnoise(q * 38.0));
      col = mix(col, cSand * (0.88 + 0.12 * lam) + shell * 0.12, wSand);
      col = mix(col, cTop * (0.8 + 0.4 * gr), wTop);
      col *= 0.9 + 0.18 * gr;
      // cobbles in the red earth and loose blocks in the upper rock: few, of many sizes
      vec3 c1 = cell2(q * 0.85 + (vec2(vnoise(q * 2.3), vnoise(q * 2.3 + 9.0)) - 0.5) * 0.4);
      float rad = 0.1 + 0.32 * fract(c1.y * 3.7);
      float inStones = clamp(wSub * (1.0 - wTop) + wEpi * (1.0 - wSub) * 0.7, 0.0, 1.0);
      float stone = (1.0 - smoothstep(rad - 0.03, rad, c1.x)) * step(0.7, fract(c1.y * 7.31)) * inStones;
      float dome = sqrt(max(0.0, 1.0 - c1.x * c1.x / (rad * rad)));
      vec3 cStone = mix(mix(vec3(0.5, 0.47, 0.42), vec3(0.8, 0.74, 0.62), fract(c1.y * 13.1)), vec3(0.52, 0.3, 0.18), step(0.8, fract(c1.y * 5.7))) * (0.8 + 0.3 * gr);
      float rim = max(0.0, (1.0 - smoothstep(rad, rad + 0.07, c1.x)) - (1.0 - smoothstep(rad - 0.03, rad, c1.x))) * step(0.7, fract(c1.y * 7.31)) * inStones;
      col *= 1.0 - 0.4 * rim;
      col = mix(col, cStone * (0.62 + 0.38 * dome), stone);
      float peb = 0.0;
      #if FBM_OCTAVES > 3
      vec3 c2 = cell2(q * 3.1 + 7.0);
      peb = (1.0 - smoothstep(0.07, 0.11, c2.x)) * step(0.82, fract(c2.y * 5.3)) * clamp(wSub + wTop, 0.0, 1.0) * (1.0 - stone);
      col = mix(col, vec3(0.6, 0.56, 0.48) * (0.75 + 0.35 * fract(c2.y * 9.0)), peb);
      #endif
      // joints, bedding planes and solution pores in the limestone
      float rockW = (1.0 - wSub) * (1.0 - wSand) * land;
      float bedding = (smoothstep(0.93, 1.0, sin(vW.y * 2.2 + w3 * 7.0)) + 0.6 * smoothstep(0.96, 1.0, sin(vW.y * 4.7 + w1 * 5.0))) * rockW;
      float vug = (smoothstep(0.86, 0.96, vnoise(q * 1.1 + 5.0)) + 0.2 * smoothstep(0.94, 0.99, vnoise(q * 4.0 + 2.0))) * rockW * smoothstep(epiT, epiT + 3.0, d);
      col *= (1.0 - 0.22 * bedding) * (1.0 - 0.3 * vug);
      // fine roots hanging down from the topsoil
      float rx = vW.x * 1.3 + fbm(q * vec2(0.6, 0.9)) * 2.5;
      float fiber = smoothstep(0.07, 0.0, abs(fract(rx) - 0.5)) * step(0.5, hash12(vec2(floor(rx), 3.0)));
      fiber *= (1.0 - smoothstep(0.2, subT * (0.35 + 0.65 * hash12(vec2(floor(rx), 7.0))), d)) * land * (1.0 - beach);
      col = mix(col, vec3(0.15, 0.095, 0.055), fiber * 0.6);
      // the island's water: a lens of fresh water floating on the sea water that fills the rock below
      float shape = clamp(1.0 - pow((vW.x - 5.0) / 58.0, 2.0), 0.0, 1.0);
      float wt = 0.25 + 0.35 * shape;
      float lb = -18.0 * pow(shape, 0.6) + 2.0 * (w2 - 0.5);
      float sat = smoothstep(wt + 0.3, wt - 0.3, vW.y);
      float fresh = sat * smoothstep(lb - 3.0, lb + 2.0, vW.y) * smoothstep(0.0, 0.15, shape);
      float salt = sat * (1.0 - fresh);
      float fringe = smoothstep(wt + 1.6, wt, vW.y) * (1.0 - sat);
      col *= 1.0 - 0.28 * fringe;
      col = mix(col, col * vec3(0.34, 0.54, 0.8), fresh);
      col += vec3(0.035, 0.06, 0.07) * exp(-pow((vW.y - wt) / 0.14, 2.0)) * smoothstep(0.0, 0.2, shape) * land;
      col = mix(col, col * vec3(0.3, 0.36, 0.46), salt);
      col *= mix(0.035, 1.0, smoothstep(-46.0, -14.0, vW.y));
      diffuseColor.rgb = col;
      float fRough = mix(0.93, 0.32, sat) - stone * 0.12;
      float fBump = -pores * rf * 0.03 + lam * wSand * 0.004 + stone * dome * 0.07 + peb * 0.02 + gr * 0.016 - vug * 0.05 - bedding * 0.01 + fiber * 0.006;`,
    rough: 'roughnessFactor = fRough;',
    normal: 'normal = bumpNormal(-vViewPosition, normal, fBump, faceDirection);',
    // From inside the sea the cut is not there: more water.
    opaque: 'if (fBack > 0.5) outgoingLight = waterTint(normalize(vW - cameraPosition));',
  });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2400, 700, 1, 1).translate(0, -330, 0), faceMat);
  face.receiveShadow = true;
  face.frustumCulled = false;
  scene.add(face);

  // ---- the sea: sky in the surface, the reef's colour in the shallows; seen from below while under it
  const seaMat = new THREE.ShaderMaterial({
    uniforms: { ...skyU, ...waterU, uShallow: { value: 1 } },
    vertexShader: /* glsl */ `varying vec3 vW; void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */ `
      #define FBM_OCTAVES ${Math.min(oct, 4)}
      ${SKY_UNIFORMS}
      ${NOISE}
      ${SKY}
      ${WATER_PARS}
      ${ISLE_GLSL}
      uniform float uShallow;
      varying vec3 vW;
      void main() {
        if (vW.z > uCut) discard;
        vec3 V = normalize(cameraPosition - vW);
        if (cameraPosition.y < 0.0) {
          float rip = fbm(vW.xz * 0.35 + uTime * 0.2);
          vec3 c = mix(uWaterCol * 1.7, vec3(0.75, 0.92, 0.95), 0.2 + 0.3 * rip) * (0.45 + 0.55 * uSunInt);
          gl_FragColor = vec4(waterFog(c, vW), 1.0);
          return;
        }
        vec2 p = vW.xz;
        float t = uTime;
        float dist = length(vW - cameraPosition);
        vec2 g = vec2(fbm(p * 0.09 + t * 0.05) - fbm(p * 0.09 + vec2(3.1, 1.7) - t * 0.04), fbm(p * 0.13 + vec2(5.2, 9.1) + t * 0.03) - fbm(p * 0.13 + vec2(1.3, 4.4) - t * 0.035));
        vec2 g2 = (vec2(vnoise(p * 0.9 + t * 0.3), vnoise(p * 0.9 + 7.0 - t * 0.25)) - 0.5) * exp(-dist * 0.01);
        vec3 N = normalize(vec3(g.x * 0.45 + g2.x * 0.12, 1.0, g.y * 0.45 + g2.y * 0.12));
        vec3 R = reflect(-V, N);
        R.y = abs(R.y) + 0.01;
        vec3 sky = skyColor(normalize(R), 1.0);
        float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        float s = islandS(p);
        float shallow = 1.0 - smoothstep(1.0, 1.32, s + (fbm(p * 0.05) - 0.5) * 0.08);
        vec3 body = mix(uWaterDeep * 0.7, uWaterCol * 1.15 + vec3(0.0, 0.05, 0.035), shallow * uShallow);
        vec3 col = mix(body, sky, fres);
        float foam = smoothstep(0.55, 0.85, fbm(p * 0.6 + t * 0.2)) * (1.0 - smoothstep(0.0, 0.03, abs(s - 1.004)));
        col = mix(col, vec3(0.9, 0.88, 0.84) * (0.25 + 0.75 * uSunInt), foam * 0.7);
        col = mix(col, uHorizon, 1.0 - exp(-dist * 0.00028));
        gl_FragColor = vec4(col, 1.0);
      }`,
    side: THREE.DoubleSide,
  });
  // A skirt of water where the far seabed meets the sea's far edge, so no sky shows through at the horizon.
  const skirt = new THREE.Mesh(
    new THREE.CylinderGeometry(4300, 4300, 17, 96, 1, true).translate(0, -7.9, 0),
    new THREE.ShaderMaterial({
      uniforms: { ...waterU },
      vertexShader: /* glsl */ `varying vec3 vW; void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: /* glsl */ `${WATER_PARS}\nvarying vec3 vW;\nvoid main() { if (vW.z > uCut) discard; gl_FragColor = vec4(waterTint(normalize(vW - cameraPosition)), 1.0); }`,
      side: THREE.DoubleSide,
    }),
  );
  skirt.frustumCulled = false;
  scene.add(skirt);
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000, 1, 1).rotateX(-Math.PI / 2), seaMat);
  sea.frustumCulled = false;
  scene.add(sea);

  // ---------------------------------------------------------------- the network

  interface Branch {
    pts: THREE.Vector3[];
    r0: number;
    r1: number;
    d0: number;
    /** Lies along the cut, so the face shows it and its light. */
    face: boolean;
    curve?: THREE.CatmullRomCurve3;
    len?: number;
  }
  const branches: Branch[] = [];
  const addBranch = (b: Branch) => {
    b.curve = new THREE.CatmullRomCurve3(b.pts, false, 'centripetal');
    b.len = b.curve.getLength();
    branches.push(b);
    return b;
  };
  const zFor = (r: number) => -0.35 * r;

  // landfall: the cable ends in the sand at the foot of the reef; the root runs under the sea floor to the
  // cut, then climbs the beach in plain view of the section, so the slope reads as the island's own flank
  const LF = new THREE.Vector3(86, landH(86, CABLE_Z), CABLE_Z);
  const main = addBranch({
    pts: [
      new THREE.Vector3(LF.x, LF.y - 0.5, CABLE_Z),
      new THREE.Vector3(85, landH(85, -12) - 1.2, -12),
      new THREE.Vector3(82.5, landH(82.5, -2.5) - 1.3, -2.5),
      new THREE.Vector3(79, landH(79, 0) - 1.3, zFor(0.3)),
      new THREE.Vector3(69, landH(69, 0) - 1.9, zFor(0.3)),
      new THREE.Vector3(TX0, landH(TX0, 0) - 2.6, TRUNK_Z),
    ],
    r0: 0.26,
    r1: 0.32,
    d0: 0,
    face: false,
  });
  const D_T0 = main.len!;
  // the trunk: under the street, along the cut
  const trunkY = (x: number) => profileH(x) - (2.6 + 0.7 * Math.sin(x * 0.13) + (vnoise(x * 0.2, 3.3) - 0.5));
  const trunkPts: THREE.Vector3[] = [];
  for (let x = TX0; x >= TX1 - 0.01; x -= 3) trunkPts.push(new THREE.Vector3(x, trunkY(x), TRUNK_Z + (hash(x, 1) - 0.5) * 0.06));
  const trunk = addBranch({ pts: trunkPts, r0: 0.46, r1: 0.3, d0: D_T0, face: true });
  trunk.pts.forEach((p) => (p.z = zFor(0.3)));
  trunk.curve = new THREE.CatmullRomCurve3(trunk.pts, false, 'centripetal');
  trunk.len = trunk.curve.getLength();
  const trunkDist = (x: number) => D_T0 + (trunk.len! * (TX0 - x)) / (TX0 - TX1);
  const trunkAt = (x: number) => new THREE.Vector3(x, trunkY(x), zFor(0.3));

  // taproots up to the street lamps: they light one by one as the front passes
  const lampDist: number[] = [];
  LAMPS_X.forEach((lx, i) => {
    const jx = lx + (i % 2 ? 2.2 : -2.4);
    const top = profileH(lx);
    const start = trunkAt(jx);
    const b = addBranch({
      pts: [start, new THREE.Vector3((jx + lx) / 2 + (hash(i, 4) - 0.5), (start.y + top) / 2, zFor(0.13)), new THREE.Vector3(lx, top - 0.9, zFor(0.1)), new THREE.Vector3(lx, top - 0.3, -0.9)],
      r0: 0.19,
      r1: 0.09,
      d0: trunkDist(jx),
      face: true,
    });
    lampDist.push(b.d0 + b.len!);
    // a fan of fine roots just under the surface
    for (let k = 0; k < 3; k++) {
      const a = (k - 1) * 1.1 + (hash(i, k) - 0.5) * 0.5;
      addBranch({
        pts: [new THREE.Vector3(lx, top - 0.8, zFor(0.06)), new THREE.Vector3(lx + Math.sin(a) * 1.4, top - 0.55 - hash(k, i) * 0.4, zFor(0.04)), new THREE.Vector3(lx + Math.sin(a) * 2.6, top - 0.35, zFor(0.03))],
        r0: 0.05,
        r1: 0.015,
        d0: b.d0 + b.len! * 0.85,
        face: true,
      });
    }
  });
  // down to the lens, where the island keeps its fresh water
  const descenders: Branch[] = [];
  [44, 27, 8, -9, -26, -40].forEach((x0, i) => {
    const top = trunkAt(x0);
    const shape = Math.max(0, 1 - ((x0 - 5) / 58) ** 2);
    const bottom = -20 * Math.pow(shape, 0.6) * 0.62 - 3;
    const pts = [top];
    const n = 5;
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      pts.push(new THREE.Vector3(x0 + Math.sin(t * 2.6 + i) * 2.2 + (hash(i, k) - 0.5) * 0.5, top.y + (bottom - top.y) * t, zFor(0.16 - t * 0.08)));
    }
    const b = addBranch({ pts, r0: 0.24, r1: 0.08, d0: trunkDist(x0), face: true });
    descenders.push(b);
    for (let k = 0; k < 4; k++) {
      const a = -Math.PI / 2 + (k - 1.5) * 0.75;
      const s = 2 + hash(k, i + 9) * 2.5;
      addBranch({
        pts: [new THREE.Vector3(pts[n].x, pts[n].y + 0.6, zFor(0.05)), new THREE.Vector3(pts[n].x + Math.cos(a) * s * 0.5, pts[n].y + Math.sin(a) * s * 0.4, zFor(0.04)), new THREE.Vector3(pts[n].x + Math.cos(a) * s, pts[n].y + Math.sin(a) * s * 0.7 - 0.5, zFor(0.03))],
        r0: 0.05,
        r1: 0.012,
        d0: b.d0 + b.len! * 0.9,
        face: true,
      });
    }
  });
  // links between them: a network with loops, not a tree
  [
    [0, 1],
    [2, 3],
    [4, 5],
  ].forEach(([a, b], i) => {
    const A = descenders[a];
    const B = descenders[b];
    const pa = A.curve!.getPointAt(0.5);
    const pb = B.curve!.getPointAt(0.45);
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      pts.push(new THREE.Vector3(pa.x + (pb.x - pa.x) * t, pa.y + (pb.y - pa.y) * t + Math.sin(t * Math.PI) * -1.2 + (hash(i, k) - 0.5) * 0.6, zFor(0.1)));
    }
    addBranch({ pts, r0: 0.13, r1: 0.12, d0: A.d0 + A.len! * 0.5, face: true });
  });
  // roots heading back into the earth toward the homes behind the cut
  PLAN.slice(0, 6).forEach(([bx], i) => {
    const jx = bx + (hash(i, 31) - 0.5) * 3;
    const s = trunkAt(jx);
    const top = profileH(bx);
    addBranch({
      pts: [s, new THREE.Vector3(jx * 0.6 + bx * 0.4, (s.y + top) / 2 - 0.3, zFor(0.12)), new THREE.Vector3(bx, top - 1.1, -1.2), new THREE.Vector3(bx, top - 0.7, -3.5)],
      r0: 0.12,
      r1: 0.08,
      d0: trunkDist(jx),
      face: true,
    });
  });
  // fine side roots on everything that runs along the face
  [...branches].forEach((b, bi) => {
    if ((!b.face && b !== main) || b.r0 < 0.09) return;
    const count = Math.floor(b.len! / 2.4);
    for (let k = 0; k < count; k++) {
      const u = (k + 0.5 + (hash(bi, k) - 0.5) * 0.6) / count;
      const o = b.curve!.getPointAt(u);
      // the main root's run under the sea floor is out of sight; only its climb up the face grows them
      if (o.z < -0.8) continue;
      const a = hash(k, bi + 7) * Math.PI * 2;
      const L = 1.1 + hash(bi + 3, k) * 2.2;
      const p1 = new THREE.Vector3(o.x + Math.cos(a) * L * 0.5, o.y + Math.sin(a) * L * 0.5 - 0.2, zFor(0.035));
      const p2 = new THREE.Vector3(o.x + Math.cos(a + 0.5) * L, o.y + Math.sin(a + 0.5) * L - 0.5, zFor(0.02));
      if (Math.max(p1.y, p2.y) > profileH(p2.x) - 0.25) continue;
      addBranch({ pts: [new THREE.Vector3(o.x, o.y, zFor(0.04)), p1, p2], r0: 0.045, r1: 0.012, d0: b.d0 + u * b.len!, face: true });
    }
  });
  // the cable's end frays into strands that dig into the sand: the cable becoming a root
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + 0.4;
    addBranch({
      pts: [new THREE.Vector3(LF.x + 0.6, LF.y + 0.05, CABLE_Z), new THREE.Vector3(LF.x - 0.3 + Math.cos(a) * 0.5, LF.y + 0.12, CABLE_Z + Math.sin(a) * 0.6), new THREE.Vector3(LF.x - 1.0 + Math.cos(a) * 1.1, LF.y - 0.4, CABLE_Z + Math.sin(a) * 1.2)],
      r0: 0.05,
      r1: 0.02,
      d0: 0,
      face: false,
    });
  }

  // tubes, tapered, with the network distance in every vertex
  const tubeGeos = branches.map((b, bi) => {
    const radial = b.r0 > 0.2 ? 12 : b.r0 > 0.09 ? 8 : 5;
    const segs = Math.max(4, Math.ceil(b.len! * (b.r0 > 0.09 ? 1.8 : 1.2)));
    const g = new THREE.TubeGeometry(b.curve!, segs, b.r0, radial, false);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const dist = new Float32Array(pos.count);
    const c = new THREE.Vector3();
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      b.curve!.getPointAt(u, c);
      const k = (THREE.MathUtils.lerp(b.r0, b.r1, Math.pow(u, 0.8)) / b.r0) * (1 + 0.13 * Math.sin(u * b.len! * 0.7 + bi) + 0.07 * Math.sin(u * b.len! * 2.3 + bi * 3));
      for (let j = 0; j <= radial; j++) {
        const vi = i * (radial + 1) + j;
        pos.setXYZ(vi, c.x + (pos.getX(vi) - c.x) * k, c.y + (pos.getY(vi) - c.y) * k, c.z + (pos.getZ(vi) - c.z) * k);
        dist[vi] = b.d0 + u * b.len!;
      }
    }
    g.setAttribute('aDist', new THREE.BufferAttribute(dist, 1));
    return g;
  });
  const netMat = (kind: 'root' | 'cable') =>
    inject(clipped(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.3, envMapIntensity: 1.3 }), kind === 'root' ? rootPlane : cutPlane), {
      key: 'ib-roots-net-' + kind,
      uniforms: { ...netU, ...waterU },
      vPars: 'attribute float aDist;\nvarying float vDist;\nvarying vec2 vNetUv;',
      vBegin: 'vDist = aDist;\nvNetUv = uv;',
      fPars: `#define FBM_OCTAVES 2\n${NOISE}\n${BUMP}\n${NET}\n${WATER_PARS}\nvarying float vDist;\nvarying vec2 vNetUv;`,
      color:
        kind === 'root'
          ? /* glsl */ `
        float rLit;
        vec3 rGlow = netGlow(vDist, rLit);
        float fib = vnoise(vec2(vNetUv.y * 26.0, vDist * 1.7)) * 0.65 + vnoise(vec2(vNetUv.y * 60.0, vDist * 5.0)) * 0.35;
        float bark = 0.62 + 0.42 * fib;
        diffuseColor.rgb = mix(vec3(0.13, 0.085, 0.05), vec3(0.44, 0.25, 0.09), rLit) * bark;
        rGlow *= 0.75 + 0.5 * fib;`
          : /* glsl */ `
        float rLit = 0.0;
        vec3 rGlow = vec3(1.0, 0.55, 0.18) * (band(vDist - uTime * 9.0, 26.0, 1.6) * 4.0 + 0.05);
        float stripe = smoothstep(0.9, 1.0, cos((vNetUv.y - 0.25) * 6.2831));
        rGlow *= 1.0 + stripe * 2.0;
        diffuseColor.rgb = vec3(0.17, 0.19, 0.2);
        rLit = 0.0;`,
      rough: kind === 'root' ? 'roughnessFactor = mix(0.88, 0.58, rLit);' : 'roughnessFactor = 0.32;',
      normal: kind === 'root' ? 'normal = bumpNormal(-vViewPosition, normal, fib * 0.006, faceDirection);' : undefined,
      metal: kind === 'root' ? 'metalnessFactor = mix(0.0, 0.12, rLit);' : 'metalnessFactor = 0.8;',
      // Light gathers in the thick of each root: a hot core along its middle, cooler toward the rim,
      // bright enough to bloom; the pulses run through the core.
      emissive:
        kind === 'root'
          ? /* glsl */ `
        float rCore = pow(abs(dot(normalize(normal), normalize(vViewPosition))), 6.0);
        vec3 rE = rGlow * vec3(1.0, 0.84, 0.6) * (0.75 + 2.4 * rCore) + vec3(1.0, 0.6, 0.22) * rLit * rCore * 0.3;
        // the racing head and the pulses stay molten gold in close-up rather than burning white
        totalEmissiveRadiance += rE / (1.0 + 0.07 * rE.r);`
          : 'totalEmissiveRadiance += rGlow;',
      opaque: 'outgoingLight = waterFog(outgoingLight, vW);',
    });
  const roots = new THREE.Mesh(mergeGeometries(tubeGeos, false)!, netMat('root'));
  tubeGeos.forEach((g) => g.dispose());
  roots.castShadow = true;
  roots.receiveShadow = true;
  roots.frustumCulled = false;
  scene.add(roots);

  // the two cables of the Infrastructure world, coming in across the seabed to the same landfall
  const cableMat = netMat('cable');
  const cableGeos = [0, 1].map((k) => {
    const zOf = (x: number) => (k === 0 ? CABLE_Z + Math.sin(x * 0.05) * 0.8 : CABLE_Z - 4.2 * sstep(LF.x + 2, LF.x + 60, x) + Math.sin(x * 0.04 + 1) * 0.6 * sstep(LF.x, LF.x + 30, x));
    const pts: THREE.Vector3[] = [];
    for (let x = 330; x >= LF.x + 2; x -= 6) pts.push(new THREE.Vector3(x, landH(x, zOf(x)) + 0.1, zOf(x)));
    pts.push(new THREE.Vector3(LF.x + 0.6, LF.y + 0.05, CABLE_Z - k * 0.35));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const len = curve.getLength();
    const g = new THREE.TubeGeometry(curve, 500, 0.11, 14, false);
    const n = (g.attributes.position as THREE.BufferAttribute).count;
    const dist = new Float32Array(n);
    for (let i = 0; i <= 500; i++) for (let j = 0; j <= 14; j++) dist[i * 15 + j] = -len * (1 - i / 500) - k * 9;
    g.setAttribute('aDist', new THREE.BufferAttribute(dist, 1));
    return g;
  });
  const cable = new THREE.Mesh(mergeGeometries(cableGeos, false)!, cableMat);
  cableGeos.forEach((g) => g.dispose());
  cable.frustumCulled = false;
  scene.add(cable);

  // ---- the plan of the network: light under the ground, seen from above at night
  interface PNode {
    x: number;
    z: number;
    d: number;
  }
  const edges: Array<{ a: PNode; b: PNode; amp: number; loop: boolean; w?: number }> = [];
  const link = (a: PNode, b: PNode, amp = 0.7, loop = false) => {
    if (!loop) b.d = a.d + Math.hypot(b.x - a.x, b.z - a.z) * 1.06;
    edges.push({ a, b, amp, loop });
    return b;
  };
  const mainNodes: PNode[] = main.pts.map((p, i) => ({ x: p.x, z: p.z, d: (D_T0 * i) / (main.pts.length - 1) }));
  for (let i = 0; i < mainNodes.length - 1; i++) edges.push({ a: mainNodes[i], b: mainNodes[i + 1], amp: 0.5, loop: false });
  const streetNode = (x: number): PNode => ({ x, z: STREET_Z, d: trunkDist(x) + 2.5 });
  const streetNodes: PNode[] = [];
  for (let x = TX0; x >= TX1 - 0.01; x -= 6) streetNodes.push(streetNode(x));
  edges.push({ a: mainNodes[mainNodes.length - 1], b: streetNodes[0], amp: 0.4, loop: false });
  for (let i = 0; i < streetNodes.length - 1; i++) edges.push({ a: streetNodes[i], b: streetNodes[i + 1], amp: 1.1, loop: false, w: 2.2 });
  const blds: Bld[] = PLAN.map(([x0, z0, w, d, kind, faces], i) => {
    const x = x0 + (i < 6 ? 0 : (hash(i, 41) - 0.5) * 2.2);
    const z = z0 + (i < 6 ? 0 : (hash(i, 43) - 0.5) * 2.4);
    return { x, z, w, d, kind, faces, door: { x, z: z + faces * (d / 2 + 0.6), d: 0 } };
  });
  const bNodes: PNode[] = blds.map((b) => ({ x: b.door.x, z: b.door.z, d: 0 }));
  blds.forEach((b, i) => {
    const front = Math.abs(b.z) < 13;
    if (front) link(streetNode(b.x + (hash(i, 2) - 0.5) * 3), bNodes[i], 0.6);
    else {
      // from the nearest home nearer the street
      let best = -1;
      let bd = 1e9;
      blds.forEach((o, j) => {
        if (j === i || Math.sign(o.z) !== Math.sign(b.z) || Math.abs(o.z) >= Math.abs(b.z) - 4) return;
        const dd = Math.abs(o.x - b.x) + Math.abs(o.z - b.z) * 0.5;
        if (dd < bd) {
          bd = dd;
          best = j;
        }
      });
      link(best >= 0 ? bNodes[best] : streetNode(b.x), bNodes[i], 0.9);
    }
    b.door.d = bNodes[i].d;
  });
  // neighbours along each row share roots too
  for (let i = 0; i < blds.length - 1; i++) {
    const a = blds[i];
    const b = blds[i + 1];
    if (Math.abs(a.z - b.z) < 3 && Math.abs(a.x - b.x) < 16) edges.push({ a: bNodes[i], b: bNodes[i + 1], amp: 0.8, loop: true });
  }
  const gardenNodes = GARDENS.map((g) => {
    const c: PNode = { x: (g[0] + g[2]) / 2, z: (g[1] + g[3]) / 2, d: 0 };
    let best = 0;
    let bd = 1e9;
    bNodes.forEach((n, j) => {
      const dd = Math.hypot(n.x - c.x, n.z - c.z);
      if (dd < bd) {
        bd = dd;
        best = j;
      }
    });
    return link(Math.abs(c.z) < 13 ? streetNode(c.x) : bNodes[best], c, 0.8);
  });
  const shore: PNode = { x: 65.5, z: -8, d: 0 };
  link(mainNodes[3], shore, 0.4);
  const nearestHome = (x: number, z: number) => {
    let best = 0;
    let bd = 1e9;
    bNodes.forEach((n, j) => {
      const dd = Math.hypot(n.x - x, n.z - z);
      if (dd < bd) {
        bd = dd;
        best = j;
      }
    });
    return bNodes[best];
  };
  const beachedNodes = BEACHED.map(([x, z], i) => link(i < 3 ? shore : nearestHome(x, z), { x: x - 1.5, z, d: 0 }, 1.4));
  // fine roots off every home and garden: a living mat, not a wiring diagram
  [...bNodes, ...gardenNodes].forEach((n, i) => {
    const k = i < bNodes.length ? 3 : 5;
    for (let j = 0; j < k; j++) {
      const a = hash(i, j + 50) * Math.PI * 2;
      const L = 2.5 + hash(j, i + 60) * 5;
      link(n, { x: n.x + Math.cos(a) * L, z: n.z + Math.sin(a) * L, d: 0 }, 0.5);
    }
  });
  const mooredDist = MOORED.map(([x, z]) => shore.d + Math.hypot(x - shore.x, z - shore.z));
  const maxDist = Math.max(...bNodes.map((n) => n.d), ...lampDist, ...gardenNodes.map((n) => n.d), ...beachedNodes.map((n) => n.d), ...branches.map((b) => b.d0 + b.len!));

  // ribbons of light: on the ground for the plan, on the face for what runs along the cut
  const ribbonGeo = (paths: Array<{ pts: THREE.Vector3[]; dist: number[]; width: number }>, plane: 'xz' | 'xy') => {
    const pos: number[] = [];
    const dist: number[] = [];
    const side: number[] = [];
    const idx: number[] = [];
    paths.forEach(({ pts, dist: ds, width }) => {
      const base = pos.length / 3;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[Math.max(0, i - 1)];
        const b = pts[Math.min(pts.length - 1, i + 1)];
        let nx: number;
        let ny: number;
        if (plane === 'xz') {
          nx = -(b.z - a.z);
          ny = b.x - a.x;
        } else {
          nx = -(b.y - a.y);
          ny = b.x - a.x;
        }
        const l = Math.hypot(nx, ny) || 1;
        nx = (nx / l) * (width / 2);
        ny = (ny / l) * (width / 2);
        const p = pts[i];
        if (plane === 'xz') pos.push(p.x - nx, p.y, p.z - ny, p.x + nx, p.y, p.z + ny);
        else pos.push(p.x - nx, p.y - ny, p.z, p.x + nx, p.y + ny, p.z);
        dist.push(ds[i], ds[i]);
        side.push(-1, 1);
        if (i < pts.length - 1) {
          const v = base + i * 2;
          idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
        }
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aDist', new THREE.Float32BufferAttribute(dist, 1));
    g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
    g.setIndex(idx);
    return g;
  };
  const planPaths = edges.map((e, ei) => {
    const L = Math.hypot(e.b.x - e.a.x, e.b.z - e.a.z);
    const n = Math.max(2, Math.ceil(L / 0.8));
    const px = -(e.b.z - e.a.z) / (L || 1);
    const pz = (e.b.x - e.a.x) / (L || 1);
    const ph = hash(ei, 5) * 6.28;
    const pts: THREE.Vector3[] = [];
    const ds: number[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const w = Math.sin(t * Math.PI) * (Math.sin(t * (3 + L * 0.12) + ph) * 0.6 + Math.sin(t * (9 + L * 0.3) + ph * 2.0) * 0.4) * e.amp * (1 + Math.min(L, 30) / 14);
      const x = e.a.x + (e.b.x - e.a.x) * t + px * w;
      const z = e.a.z + (e.b.z - e.a.z) * t + pz * w;
      pts.push(new THREE.Vector3(x, Math.max(landH(x, z), -20) + 0.2, z));
      ds.push(e.loop ? Math.min(e.a.d + t * L, e.b.d + (1 - t) * L) : e.a.d + (e.b.d - e.a.d) * t);
    }
    return { pts, dist: ds, width: e.w ?? 3.4 };
  });
  const facePaths = branches
    .filter((b) => (b.face || b === main) && b.r0 >= 0.09)
    .map((b) => {
      const n = Math.max(3, Math.ceil(b.len! / 0.6));
      const pts: THREE.Vector3[] = [];
      const ds: number[] = [];
      for (let i = 0; i <= n; i++) {
        const p = b.curve!.getPointAt(i / n);
        if (p.z < -0.8) {
          // the main root reaches the face only after its run under the sea floor
          if (pts.length || b !== main) break;
          continue;
        }
        pts.push(p);
        ds.push(b.d0 + (i / n) * b.len!);
      }
      return { pts, dist: ds, width: b.r0 > 0.3 ? 5.2 : 3.0 };
    })
    .filter((p) => p.pts.length > 1);
  const ribbonMat = (face: boolean) =>
    new THREE.ShaderMaterial({
      uniforms: {
        ...netU,
        ...waterU,
        uAmt: { value: 1 },
        uFaceZ: { value: face ? 0.03 : -1e4 },
        uNightGlow: face ? { value: 0 } : nightGlowU,
        uProfile: { value: profileTex },
        uProfX: { value: new THREE.Vector2(PX0, PX1) },
      },
      vertexShader: /* glsl */ `
        attribute float aDist;
        attribute float aSide;
        uniform float uFaceZ;
        varying float vDist;
        varying float vSide;
        varying vec3 vW;
        void main() {
          vDist = aDist;
          vSide = aSide;
          vec3 p = position;
          if (uFaceZ > -1000.0) p.z = uFaceZ;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vW = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */ `
        ${NET}
        ${WATER_PARS}
        uniform float uAmt;
        uniform float uFaceZ;
        uniform float uNightGlow;
        uniform sampler2D uProfile;
        uniform vec2 uProfX;
        varying float vDist;
        varying float vSide;
        varying vec3 vW;
        float profileTop(float x) {
          float u = clamp((x - uProfX.x) / (uProfX.y - uProfX.x), 0.0, 1.0) * ${PROFILE_N - 1}.0;
          float i0 = floor(u);
          float a = texelFetch(uProfile, ivec2(int(i0), 0), 0).r;
          float b = texelFetch(uProfile, ivec2(int(min(i0 + 1.0, ${PROFILE_N - 1}.0)), 0), 0).r;
          return mix(a, b, u - i0);
        }
        void main() {
          if (uFaceZ < -1000.0 && vW.z > uCut) discard;
          float lit;
          vec3 g = netGlow(vDist, lit);
          float s2 = vSide * vSide;
          float across = exp(-s2 * 6.0) * 0.5 + exp(-s2 * 60.0) * 0.7;
          // on the cut face: a tight line and a wide soft halo of light in the earth around each root,
          // kept under the ground line so none of it hangs in the air in front of the village
          if (uFaceZ > -1000.0)
            across = (exp(-s2 * 30.0) * 0.5 + exp(-s2 * 6.0) * 0.45 + exp(-s2 * 2.2) * 0.25 * (1.0 - s2)) * smoothstep(0.1, -0.7, vW.y - profileTop(vW.x));
          // on the ground at night the pulses' tails add light; hold the plan near its old level among the homes
          else g *= 0.72;
          float L = waterPath(cameraPosition, vW);
          gl_FragColor = vec4((g + vec3(1.0, 0.5, 0.14) * lit * uNightGlow) * across * uAmt * exp(-L * uWaterDens * 0.9), 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });
  const planRibbons = new THREE.Mesh(ribbonGeo(planPaths, 'xz'), ribbonMat(false));
  planRibbons.frustumCulled = false;
  planRibbons.renderOrder = 2;
  const faceRibbons = new THREE.Mesh(ribbonGeo(facePaths, 'xy'), ribbonMat(true));
  faceRibbons.frustumCulled = false;
  faceRibbons.renderOrder = 2;
  scene.add(planRibbons, faceRibbons);
  const planAmt = (planRibbons.material as THREE.ShaderMaterial).uniforms.uAmt;
  const faceAmt = (faceRibbons.material as THREE.ShaderMaterial).uniforms.uAmt;
  const faceZ = (faceRibbons.material as THREE.ShaderMaterial).uniforms.uFaceZ;

  // the glow where the cable meets the sand: the root tip the pulse becomes
  const glowTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.18, 'rgba(255,255,255,0.45)');
    gr.addColorStop(0.5, 'rgba(255,255,255,0.08)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    disposables.push(t);
    return t;
  })();
  const tipMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true });
  const tip = new THREE.Sprite(tipMat);
  tip.position.set(LF.x, LF.y + 0.4, CABLE_Z);
  tip.scale.set(7, 7, 1);
  scene.add(tip);

  // ---------------------------------------------------------------- the village

  const NB = blds.length;
  const litArr = new Float32Array(32);
  const bMat = inject(clipped(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, envMapIntensity: 0.6 })), {
    key: 'ib-roots-village',
    uniforms: { uLit: { value: litArr }, uNight: nightU },
    vPars: 'attribute vec4 aInfo;\nvarying vec4 vInfo;\nvarying vec2 vWall;',
    vBegin: 'vInfo = aInfo;\nvWall = uv;',
    fPars: `#define FBM_OCTAVES 3\n${NOISE}\n${BUMP}\nuniform float uLit[32];\nuniform float uNight;\nvarying vec4 vInfo;\nvarying vec2 vWall;`,
    color: /* glsl */ `
      float part = vInfo.x;
      int bid = int(vInfo.y + 0.5);
      float bLit = uLit[bid];
      float glass = 0.0;
      float frameM = 0.0;
      float doorM = 0.0;
      float shutter = 0.0;
      float winV = 0.0;
      float winId = 0.0;
      float roofM = step(0.5, part) * step(part, 1.5);
      if (part < 0.5) {
        float L = vInfo.z;
        float u = vWall.x + L * 0.5;
        float v = vWall.y;
        float n = max(1.0, floor((L - 0.8) / 2.7));
        float sp = L / n;
        float k = floor(u / sp);
        float cu = u - (k + 0.5) * sp;
        bool isDoor = vInfo.w > 0.5 && abs(k - floor(n * 0.5)) < 0.5;
        float hw = isDoor ? 0.5 : 0.52;
        float v0 = isDoor ? 0.0 : 0.95;
        float v1 = isDoor ? 2.15 : 2.2;
        float inW = step(abs(cu), hw) * step(v0, v) * step(v, v1);
        float inF = step(abs(cu), hw + 0.08) * step(v0 - 0.08, v) * step(v, v1 + 0.1);
        frameM = (inF - inW) * (isDoor ? 0.6 : 1.0);
        glass = isDoor ? 0.0 : inW;
        doorM = isDoor ? inW : 0.0;
        shutter = isDoor ? 0.0 : step(hw + 0.1, abs(cu)) * step(abs(cu), hw + 0.6) * step(v0, v) * step(v, v1);
        winV = clamp((v - v0) / (v1 - v0), 0.0, 1.0);
        winId = hash12(vec2(vInfo.y * 7.0 + k, L * 3.1 + vInfo.w));
        diffuseColor.rgb *= 0.8 + 0.2 * smoothstep(0.0, 0.9, v);
        diffuseColor.rgb *= 0.92 + 0.08 * fbm(vW.xy * 1.3 + vW.zz * 0.7);
      }
      vec3 trim = mix(vec3(0.92, 0.91, 0.87), vec3(0.17, 0.34, 0.31), step(0.5, hash12(vec2(vInfo.y, 3.0))));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.94, 0.93, 0.89), frameM);
      diffuseColor.rgb = mix(diffuseColor.rgb, trim * 0.8, shutter);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.035, 0.04), glass);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.12, 0.07), doorM);
      float rust = smoothstep(0.55, 0.85, fbm(vW.xz * 0.6 + vWall.y * 0.8)) * roofM;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.34, 0.17, 0.09), rust * 0.6);
      float bRough = mix(mix(0.85, 0.42, roofM), 0.06, glass);
      float bMetal = roofM * 0.55 * (1.0 - rust);
      float bBump = roofM * sin(vWall.x * 78.5) * 0.006 * (1.0 - smoothstep(25.0, 110.0, length(vViewPosition)));`,
    rough: 'roughnessFactor = bRough;',
    metal: 'metalnessFactor = bMetal;',
    normal: 'normal = bumpNormal(-vViewPosition, normal, bBump, faceDirection);',
    emissive: /* glsl */ `
      float on = bLit * step(0.16, winId);
      vec3 warm = mix(vec3(1.0, 0.62, 0.3), vec3(1.0, 0.82, 0.56), winId);
      totalEmissiveRadiance += warm * glass * on * (1.3 + 1.8 * winId) * (0.72 + 0.28 * winV);
      totalEmissiveRadiance += vec3(1.0, 0.64, 0.32) * doorM * bLit * 0.5 * uNight;`,
  });
  const bb = new Builder();
  const concrete = new THREE.Color('#9a958c');
  const wood = new THREE.Color('#5a4030');
  const produce = ['#e8a53a', '#d9542c', '#7ea83a', '#f2d04a', '#b8392a', '#5f8a2e'].map((h) => new THREE.Color(h));
  const marketBulbs: THREE.Vector3[] = [];
  const groundY = (b: Bld) => {
    const c = [landH(b.x - b.w / 2, b.z - b.d / 2), landH(b.x + b.w / 2, b.z - b.d / 2), landH(b.x - b.w / 2, b.z + b.d / 2), landH(b.x + b.w / 2, b.z + b.d / 2)];
    return { hi: Math.max(...c), lo: Math.min(...c) };
  };
  blds.forEach((b, id) => {
    const rot = (b.faces > 0 ? 0 : Math.PI) + (id < 6 ? 0 : (hash(id, 47) - 0.5) * 0.22);
    const g = groundY(b);
    const y0 = g.lo + (g.hi - g.lo) * 0.7 + 0.3;
    bb.frame(b.x, y0, b.z, rot);
    const wallC = new THREE.Color(b.kind === 'clinic' ? '#f2efe8' : b.kind === 'school' ? '#e8dcbc' : WALLS[id % WALLS.length]);
    const roofC = new THREE.Color(b.kind === 'clinic' ? '#c9ccc8' : b.kind === 'school' ? '#4d6352' : ROOFS[(id * 7) % ROOFS.length]);
    const pl: Info = [2, id, 0, 0];
    bb.box(0, -(g.hi - g.lo) - 0.9, 0, b.w + 0.3, g.hi - g.lo + 0.9 + 0.2, b.d + 0.3, concrete, () => pl);
    if (b.kind === 'market') {
      bb.box(0, 0, 0, b.w, 0.16, b.d, concrete, () => pl);
      for (const px of [-b.w / 2 + 0.4, -b.w / 6, b.w / 6, b.w / 2 - 0.4]) for (const pz of [-b.d / 2 + 0.4, b.d / 2 - 0.4]) bb.box(px, 0.16, pz, 0.2, 3.1, 0.2, wood, () => [2, id, 0, 0]);
      bb.gable(b.w + 0.8, b.d + 1.2, 3.25, 1.5, roofC, [1, id, 0, 0]);
      for (let t = 0; t < 4; t++) {
        const tx = -b.w / 2 + 1.9 + t * ((b.w - 3.8) / 3);
        bb.box(tx, 0.16, 0.4, 2.3, 0.85, 1.0, wood, () => [2, id, 0, 0]);
        for (let k = 0; k < 8; k++) bb.box(tx - 0.9 + (k % 4) * 0.6, 1.01, 0.15 + Math.floor(k / 4) * 0.5, 0.42, 0.14 + hash(t, k) * 0.12, 0.36, produce[(t * 3 + k) % produce.length], () => [4, id, 0, 0]);
        marketBulbs.push(new THREE.Vector3(b.x + tx, y0 + 2.7, b.z + 0.4 * b.faces));
      }
      return;
    }
    const H = b.kind === 'school' ? 3.4 : 2.9 + hash(id, 9) * 0.3;
    bb.box(0, 0, 0, b.w, H, b.d, wallC, (f, len) => (f < 4 ? [0, id, len, f === 0 ? 1 : 0] : [2, id, 0, 0]));
    bb.hip(b.w, b.d, H, 0.5, (22 + hash(id, 3) * 8) * DEG, roofC, [1, id, 0, 0]);
    if (b.kind === 'school') {
      // a verandah along the front, on posts
      for (let k = 0; k <= 6; k++) bb.box(-b.w / 2 + 0.3 + (k * (b.w - 0.6)) / 6, 0, b.d / 2 + 2.3, 0.18, H - 0.45, 0.18, new THREE.Color('#e9e4d8'), () => [2, id, 0, 0]);
      bb.poly([[-b.w / 2 - 0.4, H, b.d / 2 + 0.5], [b.w / 2 + 0.4, H, b.d / 2 + 0.5], [b.w / 2 + 0.4, H - 0.5, b.d / 2 + 2.6], [-b.w / 2 - 0.4, H - 0.5, b.d / 2 + 2.6]].reverse(), [[0, 0], [1, 0], [1, 1], [0, 1]], roofC, [1, id, 0, 0]);
      bb.poly([[-b.w / 2 - 0.4, H, b.d / 2 + 0.5], [b.w / 2 + 0.4, H, b.d / 2 + 0.5], [b.w / 2 + 0.4, H - 0.5, b.d / 2 + 2.6], [-b.w / 2 - 0.4, H - 0.5, b.d / 2 + 2.6]], [[0, 0], [1, 0], [1, 1], [0, 1]], roofC, [3, id, 0, 0]);
    }
  });
  // street lamps
  const metal = new THREE.Color('#3a3d40');
  LAMPS_X.forEach((x, i) => {
    const y0 = landH(x, LAMP_Z);
    bb.frame(x, y0, LAMP_Z, 0);
    bb.box(0, -0.4, 0, 0.12, 4.9, 0.12, metal, () => [2, 40 + i, 0, 0]);
    bb.box(0, 4.35, -0.45, 0.08, 0.08, 1.0, metal, () => [2, 40 + i, 0, 0]);
    bb.box(0, 4.2, -0.9, 0.32, 0.16, 0.42, metal, () => [2, 40 + i, 0, 0]);
  });
  const village = new THREE.Mesh(bb.geometry(), bMat);
  village.castShadow = true;
  village.receiveShadow = true;
  scene.add(village);

  // bulbs: lamps, the market, the moored boats; each lights when its root does
  const bulbPos: THREE.Vector3[] = [...LAMPS_X.map((x) => new THREE.Vector3(x, landH(x, LAMP_Z) + 4.08, LAMP_Z - 0.9)), ...marketBulbs, ...MOORED.map(([x, z]) => new THREE.Vector3(x, 2.3, z))];
  const bulbDist = [...lampDist, ...marketBulbs.map(() => blds[2].door.d), ...mooredDist];
  const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.13, 10, 8), clipped(new THREE.MeshBasicMaterial({ color: 0xffffff })), bulbPos.length);
  bulbPos.forEach((p, i) => bulbs.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)));
  bulbs.frustumCulled = false;
  scene.add(bulbs);
  const bulbC = new THREE.Color();

  // pools of warm light on the ground at night
  const pools: Array<{ x: number; z: number; r: number; d: number; k: number }> = [
    ...blds.map((b) => ({ x: b.door.x, z: b.door.z + b.faces * 1.2, r: b.kind === 'market' ? 12 : b.kind === 'school' ? 11 : 7, d: b.door.d, k: b.kind === 'market' ? 1.2 : 0.8 })),
    ...LAMPS_X.map((x, i) => ({ x, z: LAMP_Z - 1.2, r: 7, d: lampDist[i], k: 1 })),
  ];
  const poolK = new THREE.InstancedBufferAttribute(new Float32Array(pools.length), 1);
  const poolGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  poolGeo.setAttribute('aK', poolK);
  const poolMesh = new THREE.InstancedMesh(
    poolGeo,
    new THREE.ShaderMaterial({
      uniforms: { uCut: cutU },
      vertexShader: /* glsl */ `
        attribute float aK; varying float vK; varying vec2 vUv; varying vec3 vW;
        void main() { vK = aK; vUv = uv; vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: /* glsl */ `
        uniform float uCut; varying float vK; varying vec2 vUv; varying vec3 vW;
        void main() {
          if (vW.z > uCut) discard;
          float r = length(vUv - 0.5) * 2.0;
          float g = exp(-r * r * 3.5) * (1.0 - smoothstep(0.75, 1.0, r));
          gl_FragColor = vec4(vec3(1.0, 0.64, 0.32) * g * vK, 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    }),
    pools.length,
  );
  pools.forEach((p, i) => poolMesh.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(p.x, landH(p.x, p.z) + 0.3, p.z), new THREE.Quaternion(), new THREE.Vector3(p.r * 2, 1, p.r * 2))));
  poolMesh.frustumCulled = false;
  poolMesh.renderOrder = 3;
  scene.add(poolMesh);

  // ---- boats: wooden pirogues, painted, pulled up on the sand or riding at a mooring
  const hullGeo = (L: number, W: number, D: number, hull: string, stripe: string, bottom: string) => {
    const NU = 22;
    const NV = 10;
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const ch = new THREE.Color(hull);
    const cs = new THREE.Color(stripe);
    const cb = new THREE.Color(bottom);
    for (let i = 0; i <= NU; i++) {
      const t = i / NU;
      const b = (W / 2) * Math.pow(Math.sin(Math.PI * t), 0.55);
      const dd = D * (0.35 + 0.65 * Math.pow(Math.sin(Math.PI * t), 0.4));
      const sheer = 0.28 * Math.pow(2 * t - 1, 4) * 1.6;
      for (let j = 0; j <= NV; j++) {
        const ph = (j / NV) * Math.PI;
        const sy = Math.pow(Math.sin(ph), 0.8);
        pos.push((t - 0.5) * L, sheer - dd * sy, b * Math.cos(ph));
        const c = sy < 0.22 ? cs : sy > 0.62 ? cb : ch;
        col.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < NU; i++)
      for (let j = 0; j < NV; j++) {
        const a = i * (NV + 1) + j;
        idx.push(a, a + NV + 1, a + 1, a + 1, a + NV + 1, a + NV + 2);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  const boatMat = inject(clipped(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.6 })), {
    key: 'ib-roots-boat',
    uniforms: { ...waterU },
    fPars: WATER_PARS,
    opaque: 'outgoingLight = waterFog(outgoingLight, vW);',
  });
  const paints: Array<[string, string, string]> = [
    ['#f1efe8', '#2b64a8', '#a83a2a'],
    ['#2f6fb0', '#f2d04a', '#f1efe8'],
    ['#e9e2cf', '#c4402c', '#2a4f7a'],
    ['#3c8a6a', '#f1efe8', '#7a2e22'],
  ];
  const boatGeos = paints.map(([h, s, b]) => hullGeo(6.8, 1.55, 0.72, h, s, b));
  const boats = new THREE.Group();
  [...BEACHED, ...MOORED].forEach(([x, z, r], i) => {
    const m = new THREE.Mesh(boatGeos[i % boatGeos.length], boatMat);
    const moored = i >= BEACHED.length;
    m.position.set(x, moored ? 0.42 : landH(x, z) + 0.62, z);
    m.rotation.set(moored ? 0 : 0.08 * (i % 2 ? 1 : -1), r, 0);
    m.castShadow = true;
    m.receiveShadow = true;
    boats.add(m);
    if (moored) {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 2.1, 6), clipped(new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 0.8 })));
      mast.position.set(x, 1.25, z);
      boats.add(mast);
    }
  });
  scene.add(boats);

  // ---- palms and broadleaf trees from the kit's plants: painted leaves, wind, light through the blades
  const plantU = plantUniforms(0.8, [-0.55, -0.84]);
  const plantTex = plantTextures();
  const palmPM = palmMaterials(plantU, 'far', !low);
  [palmPM.trunk, palmPM.leaf, palmPM.nut].forEach((pm) => clipped(pm.material));
  const grow = (geo: THREE.BufferGeometry, pm: PlantMaterial, n: number) => {
    const m = new THREE.InstancedMesh(geo, pm.material, n);
    m.customDepthMaterial = pm.depth;
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    scene.add(m);
    return m;
  };
  const palms: Array<{ x: number; z: number; h: number; lean: number }> = [];
  {
    let tries = 0;
    while (palms.length < (low ? 34 : 46) && tries++ < 2000) {
      const a = rand() * Math.PI * 2;
      const s = 0.82 + rand() * 0.1;
      const r = s * coastK(a);
      const x = Math.cos(a) * r * RX;
      const z = Math.sin(a) * r * RZ;
      if (z > -6 && z < 6) continue;
      if (palms.some((p) => Math.hypot(p.x - x, p.z - z) < 6)) continue;
      if (BEACHED.some(([bx, bz]) => Math.hypot(bx - x, bz - z) < 4)) continue;
      palms.push({ x, z, h: 8 + rand() * 4.5, lean: a + (rand() - 0.5) * 0.8 });
    }
    [
      [55, -10],
      [51, -19],
      [-47, -9],
      [-50, -17],
      [46, 13],
      [-48, 14],
      [42, -29],
    ].forEach(([x, z]) => palms.push({ x, z, h: 9 + rand() * 3, lean: rand() * Math.PI * 2 }));
  }
  {
    const KINDS = 3;
    const geos = Array.from({ length: KINDS }, (_, k) => coconutPalm({ detail: 'far', seed: 120 + k, lean: 0.07 + k * 0.06, fronds: (low ? 14 : 17) + (k % 2) * 2, girth: 0.019, reach: 0.42 }));
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const c = new THREE.Color();
    for (let k = 0; k < KINDS; k++) {
      const list = palms.filter((_, i) => i % KINDS === k);
      const parts = [grow(geos[k].trunk, palmPM.trunk, list.length), grow(geos[k].fronds, palmPM.leaf, list.length), grow(geos[k].nuts, palmPM.nut, list.length)];
      list.forEach((p, i) => {
        // the kit's palm leans along +x: turn it to lean out over the sand
        e.set((rand() - 0.5) * 0.05, -p.lean, (rand() - 0.5) * 0.05);
        q.setFromEuler(e);
        m.compose(new THREE.Vector3(p.x, landH(p.x, p.z) - 0.15, p.z), q, new THREE.Vector3(p.h, p.h, p.h));
        parts.forEach((mesh) => mesh.setMatrixAt(i, m));
        parts[1].setColorAt(i, c.setRGB(0.88 + rand() * 0.24, 0.88 + rand() * 0.24, 0.85 + rand() * 0.2));
      });
    }
  }

  // Broadleaf trees and bushes: lobes of painted leaf cards whose normals come from the lobe and the
  // crown, so each lobe shades like a floret while its outline stays leafy (as in the island world).
  const treeGeometry = (seed: number, lobes: number, perLobe: number, bush: boolean) => {
    const r = rng(seed);
    const geo = new PlantGeo();
    const TAU = Math.PI * 2;
    const UP = new THREE.Vector3(0, 1, 0);
    const X = new THREE.Vector3(1, 0, 0);
    const lift = bush ? -0.95 : 0;
    const C = new THREE.Vector3(0, 1.3 + lift, 0);
    const L: Array<{ c: THREE.Vector3; r: number; u0: number; ph: number }> = [];
    L.push({ c: new THREE.Vector3((r() - 0.5) * 0.16, 1.58 + lift + r() * 0.14, (r() - 0.5) * 0.16), r: 0.6 + r() * 0.08, u0: r() < 0.5 ? 0 : 0.5, ph: r() });
    for (let i = 1; i < lobes; i++) {
      const a = (i / (lobes - 1)) * TAU + r() * 0.7;
      const rr = 0.46 + r() * 0.16;
      L.push({ c: new THREE.Vector3(Math.cos(a) * rr, 1.06 + lift + r() * 0.36, Math.sin(a) * rr), r: 0.4 + r() * 0.16, u0: r() < 0.5 ? 0 : 0.5, ph: r() });
    }
    const col = new THREE.Color();
    const P = new THREE.Vector3();
    const N = new THREE.Vector3();
    const V = new THREE.Vector3();
    if (!bush) {
      const sides = 5;
      const tb = geo.count;
      for (let j = 0; j <= 1; j++) {
        const y = j * 1.18;
        const rad = j ? 0.05 : 0.085;
        col.setRGB(0.5, 0.46, 0.42).multiplyScalar(j ? 0.55 : 0.9);
        for (let i = 0; i <= sides; i++) {
          const a = (i / sides) * TAU;
          N.set(Math.cos(a), 0, Math.sin(a));
          geo.vert(P.set(N.x * rad, y, N.z * rad), N, 0.979 + (i / sides) * 0.018, j, col, y / 2.2, 0, 0, 0);
        }
      }
      for (let i = 0; i < sides; i++) geo.quad(tb + i, tb + i + sides + 1, tb + i + sides + 2, tb + i + 1);
    }
    const t1 = new THREE.Vector3();
    const t2 = new THREE.Vector3();
    for (const lobe of L) {
      for (let j = 0; j < perLobe; j++) {
        const yk = 1 - ((j + 0.5) / perLobe) * 1.65;
        const rk = Math.sqrt(Math.max(0, 1 - yk * yk));
        const ph = j * 2.39996 + lobe.ph * TAU;
        const dir = new THREE.Vector3(Math.cos(ph) * rk, yk, Math.sin(ph) * rk);
        const center = lobe.c.clone().addScaledVector(dir, lobe.r * (0.62 + r() * 0.24));
        const nrm = dir.clone().add(V.set(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(0.55)).normalize();
        t1.crossVectors(nrm, Math.abs(nrm.y) < 0.95 ? UP : X).normalize();
        t2.crossVectors(nrm, t1);
        const roll = r() * TAU;
        const a1 = t1.clone().multiplyScalar(Math.cos(roll)).addScaledVector(t2, Math.sin(roll));
        const a2 = t2.clone().multiplyScalar(Math.cos(roll)).addScaledVector(t1, -Math.sin(roll));
        const size = lobe.r * (1.05 + r() * 0.4);
        const base = geo.count;
        for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          P.copy(center).addScaledVector(a1, (cx * size) / 2).addScaledVector(a2, (cy * size) / 2);
          N.subVectors(P, lobe.c).normalize().multiplyScalar(0.7).add(V.subVectors(P, C).normalize().multiplyScalar(0.3)).normalize();
          const inner = Math.min(1, P.distanceTo(lobe.c) / lobe.r);
          const ao = (0.42 + 0.58 * smooth(0.5 + lift, 2.1 + lift, P.y)) * (0.68 + 0.32 * inner);
          col.setRGB(ao, ao, ao);
          geo.vert(P, N, lobe.u0 + 0.004 + ((cx + 1) / 2) * 0.476, 0.01 + ((cy + 1) / 2) * 0.98, col, Math.max(0, P.y) / 2.2, lobe.ph, Math.min(1, Math.hypot(P.x, P.z) / 1.1), cx > 0 || cy > 0 ? 1 : 0.4);
        }
        geo.quad(base, base + 1, base + 2, base + 3);
      }
    }
    return geo.build();
  };
  const leafPM = plantMaterial(plantU, { map: plantTex.broadleaf, cut: true, coverage: !low, keepNormals: true, trans: 0.75, roughness: 0.78, env: 0.55 }, 'roots-broadleaf');
  clipped(leafPM.material);
  const leafGreens = ['#2f4a1c', '#3d5a22', '#4a6a2a', '#2a3f18', '#55702c'].map((h) => new THREE.Color(h));
  {
    const perLobe = low ? 10 : 16;
    const kinds = [treeGeometry(301, 7, perLobe, false), treeGeometry(318, 6, perLobe, false), treeGeometry(335, 8, perLobe, false), treeGeometry(352, 4, low ? 8 : 12, true), treeGeometry(369, 5, low ? 8 : 12, true)];
    const spots: Array<Array<[number, number, number, number]>> = kinds.map(() => []);
    TREES.forEach(([x, z, k], i) => spots[i % 3].push([x, z, (i === 0 ? 5.4 : 3.3 + hash(i, 1) * 0.6) * k, rand() * Math.PI * 2]));
    for (let i = 0, tries = 0; i < (low ? 24 : 44) && tries < 400; tries++) {
      const a = rand() * Math.PI * 2;
      const s = 0.2 + rand() * 0.62;
      const x = Math.cos(a) * s * RX * coastK(a);
      const z = Math.sin(a) * s * RZ * coastK(a);
      if (z > -4 && z < 4) continue;
      if (blds.some((b) => Math.abs(b.x - x) < b.w / 2 + 2 && Math.abs(b.z - z) < b.d / 2 + 2.5)) continue;
      if (GARDENS.some((g) => x > g[0] - 1 && x < g[2] + 1 && z > g[1] - 1 && z < g[3] + 1)) continue;
      spots[3 + (i % 2)].push([x, z, 1.1 + rand() * 0.9, rand() * Math.PI * 2]);
      i++;
    }
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const c = new THREE.Color();
    kinds.forEach((g, k) => {
      const mesh = grow(g, leafPM, spots[k].length);
      spots[k].forEach(([x, z, s, yaw], i) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
        const flat = k < 3 ? 0.74 + hash(i, k) * 0.14 : 0.9;
        m.compose(new THREE.Vector3(x, landH(x, z) - 0.1, z), q, new THREE.Vector3(s * (k < 3 ? 1.12 : 1), s * flat, s * (k < 3 ? 1.12 : 1)));
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, c.setRGB(0.85 + rand() * 0.3, 0.88 + rand() * 0.24, 0.8 + rand() * 0.2));
      });
    });
  }

  // ---- gardens: rows of crops, dry until the root reaches them, then green
  const gardenLit = [0, 0, 0];
  const crops: Array<{ x: number; z: number; g: number }> = [];
  GARDENS.forEach(([x0, z0, x1, z1], g) => {
    for (let x = x0 + 0.5; x < x1; x += 0.9) for (let z = z0 + 0.4; z < z1; z += 0.62) crops.push({ x: x + (hash(x, z) - 0.5) * 0.12, z, g });
  });
  const cropGeo = (() => {
    const a = new THREE.PlaneGeometry(0.75, 0.75).translate(0, 0.37, 0);
    const b = a.clone().rotateY(Math.PI / 3);
    const c = a.clone().rotateY((2 * Math.PI) / 3);
    const m = mergeGeometries([a, b, c], false)!;
    [a, b, c].forEach((x) => x.dispose());
    return m;
  })();
  const cropG = new THREE.InstancedBufferAttribute(new Float32Array(crops.length), 1);
  cropGeo.setAttribute('aGarden', cropG);
  const cropMat = cardCut(clipped(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, side: THREE.DoubleSide })), 'ib-roots-crop', {
    uniforms: { uGarden: { value: gardenLit } },
    vPars: 'attribute float aGarden;\nuniform float uGarden[3];\nvarying float vGreen;',
    vBegin: 'vGreen = uGarden[int(aGarden + 0.5)];\ntransformed *= 0.62 + 0.38 * vGreen;',
    fPars: 'varying float vGreen;',
    color: 'diffuseColor.rgb = mix(vec3(0.36, 0.31, 0.16), vec3(0.11, 0.38, 0.07), vGreen) * (0.8 + 0.35 * vCard.y);',
  });
  const cropMesh = new THREE.InstancedMesh(cropGeo, cropMat, crops.length);
  {
    const m = new THREE.Matrix4();
    crops.forEach((c, i) => {
      m.makeRotationY(hash(c.x, c.z) * 6.28).setPosition(c.x, landH(c.x, c.z) - 0.05, c.z);
      cropMesh.setMatrixAt(i, m);
      cropG.setX(i, c.g);
    });
  }
  cropMesh.castShadow = true;
  scene.add(cropMesh);

  // ---- grass hanging over the edge of the cut
  const grassN = low ? 700 : 1500;
  const grass = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.06, 0.5).translate(0, 0.25, 0),
    clipped(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, side: THREE.DoubleSide }), rootPlane),
    grassN,
  );
  {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    let n = 0;
    for (let t = 0; t < grassN * 3 && n < grassN; t++) {
      const x = -60 + rand() * 120;
      const h = profileH(x);
      if (h < 2.9) continue;
      e.set(0.35 + rand() * 0.9, (rand() - 0.5) * 1.2, (rand() - 0.5) * 0.5, 'YXZ');
      q.setFromEuler(e);
      const s = 0.6 + rand() * 0.9;
      m.compose(new THREE.Vector3(x, h - 0.06, -rand() * 0.45), q, new THREE.Vector3(s, s, s));
      grass.setMatrixAt(n, m);
      grass.setColorAt(n, leafGreens[n % leafGreens.length].clone().lerp(new THREE.Color('#8a8a46'), rand() * 0.5));
      n++;
    }
    grass.count = n;
  }
  grass.castShadow = true;
  scene.add(grass);

  // ---- the next islands on the horizon, and seeds of light lifting toward them
  const farMat = new THREE.MeshBasicMaterial({ color: 0x334455 });
  const farIslands = new THREE.Group();
  const FAR: Array<[number, number, number, number]> = [
    [-900, -2600, 420, 70],
    [700, -3400, 620, 115],
    [2300, -2200, 300, 45],
    [-2700, -3800, 700, 140],
  ];
  FAR.forEach(([x, z, r, h], i) => {
    const g = new THREE.SphereGeometry(1, 48, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < p.count; k++) {
      const a = Math.atan2(p.getZ(k), p.getX(k));
      const y = p.getY(k);
      const n = 1 + 0.18 * Math.sin(a * 3 + i) + 0.1 * Math.sin(a * 7 + i * 2);
      p.setXYZ(k, p.getX(k) * r * n, Math.pow(y, 1.6) * h * (0.8 + 0.4 * vnoise(a * 3 + i, y * 4)), p.getZ(k) * r * 0.6 * n);
    }
    const m = new THREE.Mesh(g, farMat);
    m.position.set(x, 0, z);
    farIslands.add(m);
  });
  scene.add(farIslands);
  const farLightsGeo = new THREE.BufferGeometry();
  {
    const pts: number[] = [];
    FAR.forEach(([x, z, r]) => {
      for (let k = 0; k < 14; k++) pts.push(x + (rand() - 0.5) * r * 1.2, 2 + rand() * 6, z + (rand() - 0.5) * r * 0.5 + r * 0.25);
    });
    farLightsGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  }
  const farLightsMat = new THREE.PointsMaterial({ color: new THREE.Color(1, 0.7, 0.4), size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  const farLights = new THREE.Points(farLightsGeo, farLightsMat);
  scene.add(farLights);
  const answer = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  answer.position.set(-900, 30, -2560);
  answer.scale.set(260, 260, 1);
  scene.add(answer);

  const SEEDS = low ? 140 : 300;
  const seedGeo = new THREE.BufferGeometry();
  {
    const start: number[] = [];
    const r4: number[] = [];
    for (let i = 0; i < SEEDS; i++) {
      const a = rand() * Math.PI * 2;
      const s = Math.sqrt(rand()) * 0.85;
      const x = Math.cos(a) * s * RX;
      const z = Math.sin(a) * s * RZ;
      start.push(x, landH(x, z) + 1 + rand() * 6, z);
      r4.push(rand(), rand(), rand(), rand());
    }
    seedGeo.setAttribute('position', new THREE.Float32BufferAttribute(start, 3));
    seedGeo.setAttribute('aR', new THREE.Float32BufferAttribute(r4, 4));
  }
  const seedU = { uT: { value: 0 }, uTime: timeU, uPx: { value: 800 }, uCut: cutU };
  const seeds = new THREE.Points(
    seedGeo,
    new THREE.ShaderMaterial({
      uniforms: seedU,
      vertexShader: /* glsl */ `
        attribute vec4 aR;
        uniform float uT;
        uniform float uTime;
        uniform float uPx;
        varying float vA;
        void main() {
          float a = clamp(uT * 1.6 - aR.w * 0.6, 0.0, 1.0);
          vec3 p = position;
          p.x += sin(aR.w * 40.0 + uTime * 0.6) * 1.5 * a + a * a * (-30.0 + 60.0 * aR.x);
          p.y += a * (28.0 + 46.0 * aR.y) + a * a * 30.0;
          p.z -= a * a * (300.0 + 260.0 * aR.z) + a * 20.0;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float tw = 0.7 + 0.3 * sin(uTime * (2.0 + aR.x * 3.0) + aR.y * 40.0);
          vA = smoothstep(0.0, 0.06, a) * (1.0 - smoothstep(0.7, 1.0, a)) * tw;
          gl_PointSize = clamp((0.5 + 0.45 * aR.z) * uPx / -mv.z, 1.5, 26.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float g = exp(-d * d * 5.0);
          gl_FragColor = vec4(vec3(1.0, 0.7, 0.34) * g * vA * 3.6, 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  seeds.frustumCulled = false;
  scene.add(seeds);

  // ---------------------------------------------------------------- camera

  // The finale follows the island world's own pull-back (index.ts, panMatch), scaled to this island.
  const finaleShot = (p: number): Shot => {
    const f = 0.62 + 0.38 * smooth(10.4, 11, 10 + p);
    const k = ISLE_K;
    const L: [number, number, number] = [0, -2 * k, 2 * k];
    return { p, cam: [L[0] + k * f * 0.01, L[1] + k * f * 76, L[2] + k * f * 28], look: L, fov: 40, focus: k * f * 81, aperture: 0.02, shift: 0, tall: -0.24 };
  };
  const SHOTS: Shot[] = [
    // Along the cable to where it goes into the sand, as the Infrastructure world's last shot looks down its cable.
    { p: -0.66, cam: [140, -10.6, -18.9], look: [86, -9.4, -20], fov: 34, focus: 54, aperture: 0.05, shift: 0, tall: 0 },
    { p: -0.5, cam: [124, -10.8, -19.0], look: [84, -9.4, -20], fov: 34, focus: 38, aperture: 0.07, shift: 0, tall: 0 },
    { p: -0.4, cam: [102, -8.2, -10], look: [80, -7.4, -19], fov: 36, focus: 24, aperture: 0.08, shift: 0.03, tall: 0.02 },
    // Follow the light up the slope and surface facing the beach and the village: the first frame above
    // water is the island. The view stays more than 40 degrees off the cut, so nothing beyond it shows.
    // Then step back through the cut, the way you step back from a diorama's glass: the section rises into
    // the frame under the village, with the root climbing through it.
    { p: -0.35, cam: [90, -1.4, -5.5], look: [66, -2.5, -22], fov: 37, focus: 22, aperture: 0.07, shift: 0.04, tall: 0.03 },
    { p: -0.315, cam: [82, 2.6, 4], look: [62, 0.6, -22], fov: 38, focus: 26, aperture: 0.06, shift: 0.06, tall: 0.05 },
    { p: -0.27, cam: [72, 3.4, 22], look: [52, -2.6, -8], fov: 38, focus: 30, aperture: 0.055, shift: 0.1, tall: 0.07 },
    { p: -0.2, cam: [62, 3.9, 46], look: [34, -4.2, -4], fov: 38, focus: 50, aperture: 0.05, shift: 0.16, tall: 0.11 },
    { p: -0.11, cam: [46, 5.2, 86], look: [12, -5, 0], fov: 36, focus: 90, aperture: 0.045, shift: 0.26, tall: 0.17 },
    // The whole cut-away island: the village above, the network below.
    { p: 0.02, cam: [22, 7, 122], look: [0, -6, 0], fov: 34, focus: 124, aperture: 0.04, shift: 0.3, tall: 0.2 },
    { p: 0.2, cam: [2, 11, 124], look: [-2, -4, 0], fov: 34, focus: 124, aperture: 0.04, shift: 0.3, tall: 0.2 },
    // Up and back: the cut closes, the island is whole, the seeds go out to the next islands.
    { p: 0.33, cam: [-4, 56, 176], look: [0, 2, -40], fov: 38, focus: 200, aperture: 0.02, shift: 0.12, tall: 0.12 },
    finaleShot(0.44),
    finaleShot(0.5),
    finaleShot(0.56),
    finaleShot(0.62),
  ];

  // ---------------------------------------------------------------- the day, per frame

  const todC: Record<TodColor, THREE.Color[]> = {} as Record<TodColor, THREE.Color[]>;
  TOD_COLORS.forEach((k) => (todC[k] = TOD.map((t) => new THREE.Color(t[k]))));
  const cur: Record<TodColor, THREE.Color> = {} as Record<TodColor, THREE.Color>;
  TOD_COLORS.forEach((k) => (cur[k] = new THREE.Color()));
  const num: Record<TodNum, number> = {} as Record<TodNum, number>;
  const sunDir = new THREE.Vector3();
  const todAt = (p: number) => {
    let i = 0;
    while (i < TOD.length - 2 && p > TOD[i + 1].p) i++;
    const a = TOD[i];
    const b = TOD[i + 1];
    const t = smooth(a.p, b.p, p);
    TOD_NUMS.forEach((k) => (num[k] = a[k] + (b[k] - a[k]) * t));
    TOD_COLORS.forEach((k) => cur[k].lerpColors(todC[k][i], todC[k][i + 1], t));
  };
  const dirFrom = (el: number, az: number, out: THREE.Vector3) =>
    out.set(Math.cos(el * DEG) * Math.sin(az * DEG), Math.sin(el * DEG), -Math.cos(el * DEG) * Math.cos(az * DEG)).normalize();

  let renderH = 800;
  const islandCentre = new THREE.Vector3(0, 0, 0);
  return {
    name: 'Foundation',
    scene,
    camera,
    update(p, time, _dt, aspect) {
      timeU.value = time;
      (skyU.uTime as THREE.IUniform).value = time;
      plantU.uTime.value = time;
      todAt(p);
      dirFrom(num.el, num.az, sunDir);
      (skyU.uSunDir.value as THREE.Vector3).copy(sunDir);
      (skyU.uSunColor.value as THREE.Color).copy(cur.sun);
      (skyU.uZenith.value as THREE.Color).copy(cur.zen);
      (skyU.uHorizon.value as THREE.Color).copy(cur.hor);
      (skyU.uGlow.value as THREE.Color).copy(cur.glow);
      (skyU.uSea.value as THREE.Color).copy(cur.sea);
      skyU.uSunInt.value = num.sunInt;
      skyU.uClouds.value = num.clouds;
      skyU.uCloudDark.value = num.cdark;
      skyU.uStars.value = num.stars;
      skyU.uMoon.value = num.moon;
      skyU.uEnvLift.value = num.lift;
      sun.position.copy(sunDir).multiplyScalar(220).add(sun.target.position);
      sun.color.copy(cur.sun);
      sun.intensity = num.light * smooth(-1.5, 2, num.el);
      sun.visible = sun.intensity > 0.01;
      hemi.color.copy(cur.hSky);
      hemi.groundColor.copy(cur.hGround);
      hemi.intensity = num.hemi;
      moon.intensity = 0.4 * smooth(0.25, 0.5, p);
      scene.environmentIntensity = num.env;
      waterU.uWaterCol.value.copy(cur.water);
      waterU.uWaterDeep.value.copy(cur.deep);
      waterU.uWaterSky.value.copy(cur.wsky);
      causticU.value = num.caustic;
      nightU.value = num.night;
      farMat.color.copy(cur.hor).lerp(cur.zen, 0.45).multiplyScalar(0.62);

      // the network: the front spreads from the landfall; its racing head fades once all is lit
      const front = (maxDist + 14) * Math.pow(smooth(-0.5, 0.2, p), 1.15);
      netU.uFront.value = front;
      netU.uLead.value = 1 - smooth(0.12, 0.22, p);
      const litOf = (d: number) => Math.min(1, Math.max(0, (front - d) / 5));
      for (let i = 0; i < NB; i++) litArr[i] = litOf(blds[i].door.d);
      gardenNodes.forEach((n, i) => (gardenLit[i] = litOf(n.d)));
      bulbPos.forEach((_, i) => bulbs.setColorAt(i, bulbC.setRGB(1, 0.66, 0.34).multiplyScalar(0.06 + 13 * litOf(bulbDist[i]))));
      if (bulbs.instanceColor) bulbs.instanceColor.needsUpdate = true;
      pools.forEach((pl, i) => poolK.setX(i, litOf(pl.d) * pl.k * (0.15 + 0.85 * num.night)));
      poolK.needsUpdate = true;
      planAmt.value = 0.1 + 1.6 * num.night;
      nightGlowU.value = 0.9 * smooth(0.6, 1, num.night);

      // the cut: at the island's middle while we look into it, then it sweeps forward and the island is whole
      const cut = 80 * smooth(0.22, 0.28, p) + 900 * Math.pow(smooth(0.27, 0.33, p), 2);
      cutU.value = cut;
      cutPlane.constant = cut;
      rootPlane.constant = cut + 0.6;
      face.position.z = cut;
      setProfile(cut);
      faceZ.value = cut + 0.03;
      faceAmt.value = 1.0 * (1 - smooth(0.2, 0.24, p));
      faceRibbons.visible = faceAmt.value > 0.01;
      grass.visible = cut < 0.4;

      // the root tip at the landfall glows brightest as the pulse arrives
      const tipK = (1 - smooth(-0.42, -0.3, p)) * Math.exp(-camera.position.distanceTo(tip.position) * 0.018);
      tipMat.color.setRGB(1, 0.66, 0.32).multiplyScalar(2.6 * tipK + 0.0001);
      tip.scale.setScalar(7 + 11 * (1 - smooth(-0.56, -0.4, p)));
      tip.visible = tipK > 0.01;

      // the far islands answer at night
      farLightsMat.opacity = smooth(0.18, 0.36, p);
      farIslands.visible = farLights.visible = camera.position.y > 0;
      (answer.material as THREE.SpriteMaterial).color.setRGB(1, 0.66, 0.3).multiplyScalar(0.9 * smooth(0.36, 0.46, p) * (1 - smooth(0.5, 0.6, p)) + 0.0001);
      seedU.uT.value = smooth(0.16, 0.5, p);
      seeds.visible = p > 0.12 && p < 0.58;

      const s0 = p >= 0.44 ? finaleShot(p) : sampleShots(SHOTS, p);
      const near = aspect < 1 ? 0.22 * smooth(-0.3, -0.16, p) * (1 - smooth(0.2, 0.33, p)) : 0;
      const s: Shot = near > 0 ? { ...s0, cam: [0, 1, 2].map((k) => s0.look[k] + (s0.cam[k] - s0.look[k]) * (1 - near)) as [number, number, number], focus: s0.focus * (1 - near) } : s0;
      frameCamera(camera, s, aspect);
      dome.position.copy(camera.position);
      waterU.uScatterDir.value.subVectors(tip.position, camera.position).normalize();
      waterU.uScatter.value.setRGB(0.95, 0.86, 0.68).multiplyScalar(1.15 * (1 - smooth(-0.48, -0.34, p)));
      seedU.uPx.value = renderH / (2 * Math.tan((camera.fov * DEG) / 2));

      const at = p < -0.2 ? tip.position : islandCentre;
      const hand = toScreen(camera, at.x, at.y, at.z);
      return {
        exposure: num.exp,
        bloom: num.bloom,
        sat: 1.08,
        grain: 0.04,
        focus: s.focus,
        aperture: s.aperture,
        hand: [Math.min(0.9, Math.max(0.1, hand[0])), Math.min(0.9, Math.max(0.1, hand[1]))],
        handColor: [1, 0.72, 0.38],
      };
    },
    resize(_w, h) {
      renderH = h;
    },
    dispose() {
      (scene.environment as THREE.Texture | null)?.dispose();
      disposables.forEach((d) => d.dispose());
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh || (o as THREE.Points).isPoints || (o as THREE.Sprite).isSprite) {
          m.geometry?.dispose();
          (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x?.dispose());
          m.customDepthMaterial?.dispose();
        }
      });
    },
  };
}
