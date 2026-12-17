import * as THREE from 'three';
import { NOISE, SKY, SKY_UNIFORMS } from './glsl';
import { BUMP, CAUSTIC, PAN_DEPTH, PAN_FIELD, PAN_R, PlantGeo, cliffPlantTexture, coconutPalm, palmMaterials, plantMaterial, plantTextures, plantUniforms, type PlantMaterial } from './sets/kit';

// The island is the bitcoin logo grown out of the sea. The ₿ is jungle on white sand and its two
// counters are shallow turquoise lagoons. A ring of red cliffs holds the lagoon, waterfalls pour
// off its seaward face, and villages along the beaches light up after dark.

export const RING_R = 12;
const TAU = Math.PI * 2;
const BOTTOM = -1.7;
const EXT = 11; // the baked maps cover [-EXT, EXT] in x and z
const MAP_N = 512;
const B_SCALE = 0.1; // ₿ shape units to world units

// ---- small deterministic helpers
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
function hash2(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function noise2(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
function wrapAngle(a: number) {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}

// ---- the cliff ring
export function ringCenter(th: number) {
  return RING_R + 0.55 * Math.sin(2 * th + 1.3) + 0.35 * Math.sin(3 * th + 0.4) + 0.18 * Math.sin(5 * th + 2.1);
}
function ringScale(th: number) {
  return 1 + 0.12 * Math.sin(2 * th + 2.2) + 0.06 * Math.sin(4 * th + 0.7);
}
export function crestHeight(th: number) {
  return 2.05 + 0.4 * Math.sin(th + 0.3) + 0.25 * Math.sin(3 * th + 1.9) + 0.1 * Math.sin(7 * th + 0.5);
}
function hills(th: number) {
  return 0.3 * Math.pow(Math.max(Math.sin(th * 5 + 0.8), 0), 4) + 0.22 * Math.pow(Math.max(Math.sin(th * 3 - 1.1), 0), 6) + 0.1 * Math.sin(th * 23 + 1.7) * Math.sin(th * 9);
}
// Two channels where the sea runs into the lagoon: [angle, half width].
const GAPS: Array<[number, number]> = [[-2.32, 0.16], [-0.3, 0.12]];
function channel(th: number) {
  let g = 0;
  for (const [a, w] of GAPS) g = Math.max(g, 1 - smooth(w * 0.7, w * 1.25, Math.abs(wrapAngle(th - a))));
  return g;
}
// Height across the ring at offset s from its centre line (negative toward the lagoon).
function landProfile(s: number, H: number) {
  if (s > 1.12) return 0.1 + (BOTTOM - 0.1) * smooth(1.12, 1.95, s);
  if (s > 0.84) return H + (0.1 - H) * Math.pow((s - 0.84) / 0.28, 0.62);
  if (s > -0.5) return H;
  if (s > -2.3) {
    const t = (s + 2.3) / 1.8;
    return 0.24 + (H - 0.24) * Math.pow(t * t * (3 - 2 * t), 0.9);
  }
  if (s > -2.95) return -0.3 + 0.54 * ((s + 2.95) / 0.65);
  return BOTTOM + (-0.3 - BOTTOM) * smooth(-4.0, -2.95, s);
}
function reefProfile(s: number) {
  return -0.42 - 1.0 * smooth(1.6, 3.2, Math.abs(s + 0.9));
}
function ringHeightAt(s: number, th: number) {
  const land = landProfile(s, crestHeight(th) + hills(th));
  const g = channel(th);
  return g > 0 ? land + (reefProfile(s) - land) * g : land;
}
export function islandHeight(r: number, th: number) {
  const s = (r - ringCenter(th)) / ringScale(th);
  return { h: ringHeightAt(s, th), crest: s > -0.5 && s < 0.84 ? 1 - channel(th) : 0 };
}

// Where the waterline sits, per angle: [outer radius, inner radius]. Ocean and lagoon shaders
// read this as a texture for shore foam and to hand the channels from lagoon to sea.
function waterline(th: number): [number, number] {
  const rc = ringCenter(th);
  let outer = rc;
  for (let r = rc; r < rc + 8; r += 0.02) {
    if (islandHeight(r, th).h < 0) { outer = r; break; }
  }
  let inner = rc;
  for (let r = rc; r > rc - 8; r -= 0.02) {
    if (islandHeight(r, th).h < 0) { inner = r; break; }
  }
  return [outer, inner];
}

export function makeShoreTexture(): THREE.DataTexture {
  const N = 512;
  const data = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    const th = (i / N) * TAU - Math.PI;
    const [o, inn] = waterline(th);
    data[i * 4] = Math.round(Math.min(Math.max((o - 8) / 12, 0), 1) * 255);
    data[i * 4 + 1] = Math.round(Math.min(Math.max((inn - 4) / 12, 0), 1) * 255);
    data[i * 4 + 2] = 0;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, N, 1, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export const SHORE_GLSL = /* glsl */ `
uniform sampler2D uShore;
vec2 shoreRadii(vec2 xz) {
  float u = atan(xz.y, xz.x) / 6.2831853 + 0.5;
  vec2 s = texture2D(uShore, vec2(u, 0.5)).rg;
  return vec2(8.0 + s.r * 12.0, 4.0 + s.g * 12.0);
}
`;

function ringSamples(): number[] {
  const out: number[] = [];
  for (let s = -4.2; s <= 2.1001; s += 0.07) out.push(s);
  for (let s = 0.78; s <= 1.18; s += 0.02) out.push(s);
  for (let s = -3.0; s <= -2.25; s += 0.035) out.push(s);
  out.sort((a, b) => a - b);
  return out.filter((v, i) => i === 0 || v - out[i - 1] > 0.006);
}

// A point on the ring's surface, with the rock detail the smooth profile leaves out.
function ringPoint(s: number, th: number): [number, number, number] {
  let h = ringHeightAt(s, th);
  let r = ringCenter(th) + s * ringScale(th);
  const face = smooth(0.7, 0.86, s) * (1 - smooth(1.8, 2.1, s));
  r += 0.05 * (noise2(th * 38, h * 2.2) - 0.5) * 2 * face;
  // The cliff line wanders in and out: headlands, coves, fallen blocks.
  r += (0.26 * (noise2(th * 9, 1.7) - 0.5) * 2 + 0.1 * (noise2(th * 31, h * 0.9) - 0.5) * 2) * smooth(0.3, 0.84, s) * (1 - smooth(1.9, 2.1, s));
  if (s < 0.84 && h > 0.3) h += 0.07 * (noise2(Math.cos(th) * r * 1.3, Math.sin(th) * r * 1.3) - 0.5);
  return [Math.cos(th) * r, h, Math.sin(th) * r];
}

function buildRingGeometry(angular: number) {
  const ss = ringSamples();
  const row = ss.length;
  const pos = new Float32Array((angular + 1) * row * 3);
  const across = new Float32Array((angular + 1) * row);
  let k = 0;
  for (let j = 0; j <= angular; j++) {
    const th = (j / angular) * TAU;
    for (let i = 0; i < row; i++) {
      const p = ringPoint(ss[i], th);
      pos[k * 3] = p[0];
      pos[k * 3 + 1] = p[1];
      pos[k * 3 + 2] = p[2];
      across[k] = ss[i];
      k++;
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < angular; j++) {
    for (let i = 0; i < row - 1; i++) {
      const a = j * row + i;
      const b = (j + 1) * row + i;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aS', new THREE.BufferAttribute(across, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Seam: average normals where the ring closes so the join is invisible.
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < row; i++) {
    const a = i;
    const b = angular * row + i;
    const nx = (n.getX(a) + n.getX(b)) / 2, ny = (n.getY(a) + n.getY(b)) / 2, nz = (n.getZ(a) + n.getZ(b)) / 2;
    const l = Math.hypot(nx, ny, nz) || 1;
    n.setXYZ(a, nx / l, ny / l, nz / l);
    n.setXYZ(b, nx / l, ny / l, nz / l);
  }
  return g;
}

// ---- the ₿
export function bitcoinShapes(): THREE.Shape[] {
  const b = new THREE.Shape();
  b.moveTo(0, 0);
  b.lineTo(57, 0);
  b.bezierCurveTo(96, 0, 96, 57, 61, 57);
  b.bezierCurveTo(88, 60, 88, 100, 52, 100);
  b.lineTo(0, 100);
  b.lineTo(0, 0);
  const top = new THREE.Path();
  top.moveTo(26, 66);
  top.lineTo(48, 66);
  top.bezierCurveTo(62, 66, 62, 86, 48, 86);
  top.lineTo(26, 86);
  top.lineTo(26, 66);
  const bottom = new THREE.Path();
  bottom.moveTo(26, 14);
  bottom.lineTo(54, 14);
  bottom.bezierCurveTo(71, 14, 71, 44, 54, 44);
  bottom.lineTo(26, 44);
  bottom.lineTo(26, 14);
  b.holes.push(top, bottom);
  const bar = (x: number, y: number) => {
    const s = new THREE.Shape();
    s.moveTo(x, y);
    s.lineTo(x + 11, y);
    s.lineTo(x + 11, y + 17);
    s.lineTo(x, y + 17);
    s.lineTo(x, y);
    return s;
  };
  // Small overlap with the body so the bars read as one piece.
  return [b, bar(14, 99), bar(37, 99), bar(14, -16), bar(37, -16)];
}

// Felzenszwalb's 1D squared distance transform, used row then column.
function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array) {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}
function edt2d(grid: Float64Array, n: number) {
  const f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) f[y] = grid[y * n + x];
    edt1d(f, n, d, v, z);
    for (let y = 0; y < n; y++) grid[y * n + x] = d[y];
  }
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) f[x] = grid[y * n + x];
    edt1d(f, n, d, v, z);
    for (let x = 0; x < n; x++) grid[y * n + x] = d[x];
  }
}

// Signed distance to the ₿'s shoreline in world units (positive on land), on a MAP_N grid over
// [-EXT, EXT]: row index follows +z.
function bitcoinSdf(): Float32Array {
  const n = MAP_N;
  const shapes = bitcoinShapes();
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const sh of shapes) for (const p of sh.getPoints(16)) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const cvs = document.createElement('canvas');
  cvs.width = cvs.height = n;
  const g = cvs.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, n, n);
  g.fillStyle = '#fff';
  const tex = (p: THREE.Vector2): [number, number] => {
    const x = (p.x - cx) * B_SCALE;
    const z = -(p.y - cy) * B_SCALE + 0.25;
    return [((x + EXT) / (2 * EXT)) * n, ((z + EXT) / (2 * EXT)) * n];
  };
  for (const sh of shapes) {
    const path = new Path2D();
    const add = (pts: THREE.Vector2[]) => {
      pts.forEach((q, i) => {
        const [u, v] = tex(q);
        if (i) path.lineTo(u, v);
        else path.moveTo(u, v);
      });
      path.closePath();
    };
    add(sh.getPoints(40));
    for (const hole of sh.holes) add(hole.getPoints(40));
    g.fill(path, 'evenodd');
  }
  const img = g.getImageData(0, 0, n, n).data;
  const INF = 1e20;
  const inD = new Float64Array(n * n);
  const outD = new Float64Array(n * n);
  for (let i = 0; i < n * n; i++) {
    const inside = img[i * 4] > 127;
    inD[i] = inside ? INF : 0;
    outD[i] = inside ? 0 : INF;
  }
  edt2d(inD, n);
  edt2d(outD, n);
  const texel = (2 * EXT) / n;
  const sdf = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) {
    sdf[i] = inD[i] > 0 ? (Math.sqrt(inD[i]) - 0.5) * texel : -(Math.sqrt(outD[i]) - 0.5) * texel;
  }
  return sdf;
}

export interface Island {
  group: THREE.Group;
  lagoonMul: THREE.ShaderMaterial;
  lagoonAdd: THREE.ShaderMaterial;
  shore: THREE.DataTexture;
  occluder: THREE.Mesh;
  update(s: {
    islandGlow: number;
    lagoonGlow: number;
    caustics: number;
    coin: number;
    time: number;
    electric: number;
    sunUp: number;
    morph?: { rise: number; sink: number; drain: number; pan: number; notes: number };
  }): void;
  /** Opens a clearing in the jungle: trees and palms within r of (x, z) sink by k (0..1). */
  clearing(x: number, z: number, r: number, k: number): void;
}

// ---- terrain shading, shared by the ring and the ₿
// The island becomes a steel pan: the panyard's hero pan scaled up PAN_K times, its rim at PAN_RIM.
export const PAN_K = 43.4;
export const PAN_RIM = 2.6;
export const PAN_RISE = 4.5;
const PAN_DEFS = /* glsl */ `
uniform float uPan;
#define PK ${PAN_K.toFixed(2)}
#define PR (${PAN_R} * PK)
#define PD (${PAN_DEPTH} * PK)
#define PH ${PAN_RIM.toFixed(2)}
`;
const PAN_VERT = /* glsl */ `
${PAN_DEFS}
uniform float uRise;
float panBowlY(float r) { float q = clamp(r / PR, 0.0, 1.0); return PH - PD * pow(max(1.0 - q * q, 0.0), 1.1); }
vec3 panBowlN(float r, vec2 dir) {
  float q = clamp(r / PR, 0.0, 0.995);
  float dy = PD * 2.2 * pow(1.0 - q * q, 0.1) * q / PR;
  return normalize(vec3(-dy * dir.x, 1.0, -dy * dir.y));
}
`;
// Where each ring vertex lands on the pan: the seaward cliffs become the skirt, the clifftop the
// rolled rim, the inner slopes the bowl.
const PAN_RING = /* glsl */ `
attribute float aS;
void panTarget(vec3 p, out vec3 P, out vec3 N) {
  float th = atan(p.z, p.x);
  vec2 dir = vec2(cos(th), sin(th));
  float RR = PR + 0.004 * PK;
  if (aS > 0.84) {
    float f = clamp((aS - 0.84) / 1.1, 0.0, 1.0);
    P = vec3(dir.x * RR, PH + 0.22 - f * 0.17 * PK, dir.y * RR);
    N = vec3(dir.x, 0.0, dir.y);
  } else if (aS > -0.5) {
    float u = smoothstep(-0.5, 0.84, aS);
    float lip = smoothstep(0.78, 1.0, u);
    float r = mix(PR - 0.9, PR, u);
    float rl = mix(r, RR, lip);
    P = vec3(dir.x * rl, mix(panBowlY(r), PH + 0.24, lip), dir.y * rl);
    N = normalize(mix(panBowlN(r, dir), vec3(dir.x * 0.7, 1.0, dir.y * 0.7), lip));
  } else {
    float r = PR - 0.9 + (aS + 0.5) * 0.76;
    P = vec3(dir.x * r, panBowlY(r) - 0.06 * (1.0 - smoothstep(-1.4, -0.5, aS)), dir.y * r);
    N = panBowlN(r, dir);
  }
}
`;
// The ₿ and lagoon floor become the middle of the bowl; the ₿ stands proud, then sinks into it.
const PAN_ISLE = /* glsl */ `
void panTarget(vec3 p, out vec3 P, out vec3 N) {
  float r = length(p.xz);
  vec2 dir = r > 1e-4 ? p.xz / r : vec2(1.0, 0.0);
  float land = smoothstep(-0.04, 0.3, p.y);
  float emb = 0.22 * land * (1.0 - smoothstep(0.55, 0.95, uPan));
  float rr = min(r, 10.9);
  P = vec3(dir.x * rr, panBowlY(rr) + emb - 0.35 * smoothstep(10.6, 11.0, r), dir.y * rr);
  N = panBowlN(rr, dir);
}
`;

const TERRAIN_GLSL = /* glsl */ `
#define FBM_OCTAVES 3
${NOISE}
${CAUSTIC}
${PAN_DEFS}
uniform float uNotes;
uniform float uDrain;
${BUMP}
${PAN_FIELD}

uniform sampler2D uMap;
uniform float uTime;
uniform float uCaust;
uniform float uGlow;
uniform vec3 uGlowColor;
varying vec3 vWPos;
varying vec3 vWNrm;
float mapD(vec2 xz) { return (texture2D(uMap, (xz + ${EXT}.0) / ${2 * EXT}.0).r - 0.5) * 4.0; }
vec3 noteGlow(Pan pn) {
  if (pn.id < 0.0) return vec3(0.0);
  float ph = fract(uTime * 1.7 + pn.id * 0.618);
  float env = exp(-ph * 7.0);
  float fill = (1.0 - smoothstep(0.45, 1.0, pn.e)) * env;
  return vec3(1.0, 0.55, 0.19) * (fill * 1.4 + pn.groove * (0.4 + env * 2.0));
}
`;

const RING_COLOR = /* glsl */ `
  vec3 nW = normalize(vWNrm);
  float slope = 1.0 - clamp(nW.y, 0.0, 1.0);
  float hh = vWPos.y;
  float n1 = vnoise(vWPos.xz * 2.7);
  float n2 = vnoise(vWPos.xz * 9.0 + hh * 2.0);
  float ang = atan(vWPos.z, vWPos.x);
  // Weathered volcanic rock: broad warm and dark patches cut by vertical rain gullies.
  float patchN = vnoise(vec2(ang * 9.0, hh * 0.8)) * 0.6 + vnoise(vec2(ang * 37.0, hh * 2.5)) * 0.4;
  float gully = smoothstep(0.25, 0.85, vnoise(vec2(ang * 70.0, hh * 0.3)));
  float grain = vnoise(vec2(ang * 260.0, hh * 18.0));
  vec3 rock = mix(vec3(0.24, 0.13, 0.09), vec3(0.6, 0.36, 0.24), patchN);
  rock *= 0.62 + 0.38 * gully;
  rock *= 0.85 + 0.15 * grain;
  rock = mix(rock, vec3(0.5, 0.44, 0.38), smoothstep(0.7, 0.95, vnoise(vec2(ang * 18.0, hh * 1.5))) * 0.35);
  // The face is laid down in courses, each stepping back at a narrow ledge where moss and plants
  // take hold (createIsland roots its cliff shrubs and ferns on the same ledges). Detail finer than
  // a pixel fades out rather than shimmer.
  float fine = 1.0 - smoothstep(0.012, 0.03, length(fwidth(vWPos)));
  float course = hh * 2.6 + 0.3 * sin(ang * 5.0 + 1.0) + 0.17 * sin(ang * 11.0 + 2.3) + 0.08 * sin(ang * 23.0 + 0.7) + 0.3 * sin(hh * 1.7 + ang * 3.0) + 0.2 * sin(hh * 4.1 + ang * 7.0 + 0.5) + 0.12 * sin(ang * 41.0 + 1.3) + 0.07 * sin(ang * 97.0 + 0.4);
  float cf = fract(course);
  float ledgeK = smoothstep(0.4, 0.7, vnoise(vec2(ang * 13.0, floor(course) * 3.7)));
  float shelf = (1.0 - smoothstep(0.04, 0.12, cf)) * ledgeK;
  float grain2 = vnoise(vec2(ang * 700.0, hh * 52.0));
  float crack = (1.0 - smoothstep(0.0, 0.07, abs(vnoise(vec2(ang * 55.0, hh * 0.9)) - 0.5))) * fine;
  float rockBump = (0.04 * cf - 0.04 * smoothstep(0.0, 0.1, cf)) * ledgeK + (0.01 * (grain - 0.5) + 0.006 * (grain2 - 0.5)) * fine - 0.008 * crack;
  rock *= (1.0 - 0.28 * crack) * (0.92 + 0.16 * grain2 * fine);
  rock *= 1.0 - 0.2 * smoothstep(0.1, 0.16, cf) * (1.0 - smoothstep(0.16, 0.34, cf)) * ledgeK;
  // The splash zone: dark wet rock at the foot of the face, its upper edge ragged and streaked by
  // spray, a black band of algae at the waterline and a pale bloom of dried salt above.
  float splash = 0.3 + 0.14 * vnoise(vec2(ang * 9.0, 4.0)) + 0.06 * vnoise(vec2(ang * 60.0, 1.0));
  float streak = vnoise(vec2(ang * 170.0, hh * 1.4));
  float wetRock = 1.0 - smoothstep(splash - 0.08, splash + 0.06, hh - 0.14 * streak);
  wetRock = max(wetRock, smoothstep(0.72, 0.92, streak) * (1.0 - smoothstep(splash, splash + 0.5, hh)) * 0.75);
  float algae = (1.0 - smoothstep(0.03, 0.13, hh + 0.05 * vnoise(vec2(ang * 120.0, 2.0)))) * smoothstep(-0.3, -0.05, hh);
  float salt = smoothstep(0.62, 0.86, vnoise(vec2(ang * 320.0, hh * 2.2))) * fine * smoothstep(splash - 0.02, splash + 0.06, hh) * (1.0 - smoothstep(splash + 0.08, splash + 0.42, hh));
  rock = mix(rock, vec3(0.66, 0.63, 0.57), salt * 0.25);
  rock *= 1.0 - 0.4 * wetRock;
  rock = mix(rock, vec3(0.028, 0.032, 0.024), algae * 0.85);
  // Moss mats on the ledges and in the damp gullies, finely broken at their edges, thickest high on
  // the face where the jungle drips; none in the splash zone.
  float mossN = vnoise(vec2(ang * 150.0, hh * 26.0)) * 0.62 + mix(0.19, vnoise(vec2(ang * 480.0, hh * 84.0)) * 0.38, fine);
  float mossWant = shelf * 0.62 + smoothstep(0.62, 0.95, gully) * 0.3 * smoothstep(0.7, 1.6, hh) + smoothstep(0.35, 0.85, nW.y) * 0.4;
  float moss = smoothstep(0.58, 0.66, mossN * 0.5 + mossWant * 0.55) * smoothstep(0.4, 0.8, hh) * (1.0 - wetRock);
  vec3 mossCol = mix(vec3(0.05, 0.11, 0.025), vec3(0.2, 0.3, 0.06), smoothstep(0.3, 0.8, mossN));
  rock = mix(rock, mossCol, moss * 0.92);
  rockBump += moss * 0.008 * mossN;
  vec3 jungle = mix(vec3(0.04, 0.11, 0.03), vec3(0.12, 0.24, 0.06), n1 * 0.6 + n2 * 0.4);
  vec3 sand = mix(vec3(0.96, 0.89, 0.73), vec3(0.88, 0.8, 0.63), n2);
  float isRock = smoothstep(0.4, 0.6, slope + (n2 - 0.5) * 0.22);
  // Under the lagoon the ring's flank is sand.
  isRock *= 1.0 - (1.0 - smoothstep(10.6, 11.4, length(vWPos.xz))) * smoothstep(0.0, -0.15, hh);
  // The seaward foot is rock down to the water, not beach.
  isRock = max(isRock, smoothstep(0.88, 0.96, vS) * smoothstep(-0.06, 0.03, hh));
  float isSand = (1.0 - smoothstep(0.24, 0.5, hh + n1 * 0.12)) * (1.0 - isRock);
  vec3 tcol = mix(jungle, sand, isSand);
  tcol = mix(tcol, rock, isRock);
  float wetK = smoothstep(0.12, -0.02, hh) * (1.0 - isRock);
  tcol = mix(tcol, vec3(0.62, 0.53, 0.4), wetK * 0.8);
  tcol = mix(tcol, tcol * 0.5, smoothstep(0.02, -0.25, hh) * isRock);
  // wet rock takes a sheen
  wetK = max(wetK, wetRock * isRock * 0.85);
  rockBump *= isRock;
  diffuseColor.rgb = tcol;
`;

const ISLE_COLOR = /* glsl */ `
  float hh = vWPos.y;
  float dB = mapD(vWPos.xz);
  float n1 = vnoise(vWPos.xz * 3.1);
  float n2 = vnoise(vWPos.xz * 11.0);
  vec3 jungle = mix(vec3(0.045, 0.13, 0.035), vec3(0.14, 0.27, 0.07), n1 * 0.7 + n2 * 0.3);
  vec3 sand = mix(vec3(0.97, 0.91, 0.76), vec3(0.9, 0.82, 0.65), n2 * 0.6);
  float grass = smoothstep(0.24, 0.4, dB + (n2 - 0.5) * 0.12);
  vec3 tcol = mix(sand, jungle, grass);
  float wetK = smoothstep(0.1, -0.01, hh) * (1.0 - grass);
  tcol = mix(tcol, vec3(0.78, 0.69, 0.53), wetK * 0.7);
  if (hh < -0.02) {
    float rip = 0.5 + 0.5 * sin(dot(vWPos.xz, vec2(5.0, 3.0)) + vnoise(vWPos.xz * 2.0) * 6.0);
    tcol = mix(vec3(0.82, 0.79, 0.69), vec3(0.72, 0.68, 0.58), rip * 0.5);
  }
  float foam = smoothstep(0.045, 0.0, abs(hh + 0.012)) * (0.55 + 0.45 * vnoise(vWPos.xz * 7.0 + uTime * 0.8));
  tcol = mix(tcol, vec3(1.0), foam * 0.75 * (1.0 - uDrain));
  diffuseColor.rgb = tcol;
`;

function terrainMaterial(kind: 'ring' | 'isle', u: Record<string, THREE.IUniform>) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, envMapIntensity: 0.55 });
  m.customProgramCacheKey = () => 'ib-terrain-' + kind;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;\n' + PAN_VERT + (kind === 'ring' ? PAN_RING + 'varying float vS;\n' : PAN_ISLE))
      .replace(
        '#include <beginnormal_vertex>',
        '#include <beginnormal_vertex>\nvec3 panP = position;\nvec3 panN = objectNormal;\nif (uPan > 0.0) panTarget(position, panP, panN);\nobjectNormal = normalize(mix(objectNormal, panN, uPan));',
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = mix(transformed, panP, uPan);')
      .replace(
        '#include <worldpos_vertex>',
        // Colour by height on the island, wherever the island has risen to.
        '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWPos.y -= uRise;\nvWNrm = normalize(mat3(modelMatrix) * objectNormal);' + (kind === 'ring' ? '\nvS = aS;' : ''),
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + TERRAIN_GLSL + (kind === 'ring' ? 'varying float vS;\n' : ''))
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n' +
          (kind === 'ring' ? RING_COLOR : ISLE_COLOR) +
          `
        Pan pn; pn.e = 9.0; pn.id = -1.0; pn.h = 0.0; pn.groove = 0.0;
        if (uPan > 0.001) {
          pn = panField(vWPos.xz / PK);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.9, 0.93), uPan);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.45, wetK);\nroughnessFactor = mix(roughnessFactor, mix(mix(0.15, 0.065, step(pn.e, 1.0)), 0.34, pn.groove), uPan);',
      )
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 1.0, uPan);')
      .replace(
        '#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>\n' +
          (kind === 'ring' ? 'normal = bumpNormal(-vViewPosition, normal, rockBump * (1.0 - uPan), faceDirection);\n' : '') +
          'if (uPan > 0.001) normal = bumpNormal(-vViewPosition, normal, pn.h * PK * uPan, faceDirection);',
      )
      .replace(
        '#include <opaque_fragment>',
        // The new steel already reflects the panyard it is about to become: a dark yard, the lamp
        // overhead, a ring of warm bulbs.
        `if (uPan > 0.001) {
          vec3 Rw = normalize((vec4(reflect(-normalize(vViewPosition), normal), 0.0) * viewMatrix).xyz);
          float el = Rw.y;
          float az = atan(Rw.z, Rw.x);
          vec3 yard = mix(vec3(0.015, 0.012, 0.014), vec3(0.2, 0.12, 0.07), smoothstep(-0.1, 0.7, el));
          yard += vec3(1.0, 0.82, 0.6) * pow(max(el, 0.0), 80.0) * 5.0;
          yard += vec3(1.0, 0.68, 0.38) * exp(-pow((el - 0.3) / 0.07, 2.0)) * (0.25 + 3.5 * pow(0.5 + 0.5 * cos(az * 44.0), 30.0));
          outgoingLight = mix(outgoingLight, yard * diffuseColor.rgb + totalEmissiveRadiance, uPan * 0.9);
        }
        #include <opaque_fragment>`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float under = smoothstep(0.02, -0.14, vWPos.y);
        totalEmissiveRadiance += causticLight(vWPos.xz * 0.9, uTime) * uCaust * 0.2 * under;
        totalEmissiveRadiance += noteGlow(pn) * uNotes;
        ${kind === 'isle' ? 'totalEmissiveRadiance += uGlowColor * uGlow * exp(-abs(dB - 0.03) * 24.0) * 2.4;' : ''}`,
      );
  };
  return m;
}

// ---- vegetation and villages
// A broadleaf jungle tree: a crown of rounded lobes, each a clump of painted leaf cards. Normals
// come from the lobe and the crown, not the cards, so every lobe shades like a cauliflower floret
// while its outline stays leafy; inner and lower cards are darker (ambient occlusion in the colour).
// Unit crown radius about 1, standing on y = 0.
function broadleafGeometry(seed: number, lobes: number, cards: number) {
  const r = rng(seed);
  const geo = new PlantGeo();
  const UP = new THREE.Vector3(0, 1, 0);
  const X = new THREE.Vector3(1, 0, 0);
  const C = new THREE.Vector3(0, 1.3, 0);
  const L: Array<{ c: THREE.Vector3; r: number; u0: number; ph: number }> = [];
  L.push({ c: new THREE.Vector3((r() - 0.5) * 0.16, 1.58 + r() * 0.14, (r() - 0.5) * 0.16), r: 0.6 + r() * 0.08, u0: r() < 0.5 ? 0 : 0.5, ph: r() });
  for (let i = 1; i < lobes; i++) {
    const a = (i / (lobes - 1)) * TAU + r() * 0.7;
    const rr = 0.46 + r() * 0.16;
    L.push({ c: new THREE.Vector3(Math.cos(a) * rr, 1.06 + r() * 0.36, Math.sin(a) * rr), r: 0.4 + r() * 0.16, u0: r() < 0.5 ? 0 : 0.5, ph: r() });
  }
  const col = new THREE.Color();
  const P = new THREE.Vector3();
  const N = new THREE.Vector3();
  const V = new THREE.Vector3();
  // the trunk, from the atlas's strip of bark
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
  // the leaf cards
  const t1 = new THREE.Vector3();
  const t2 = new THREE.Vector3();
  for (const lobe of L) {
    for (let j = 0; j < cards; j++) {
      const yk = 1 - ((j + 0.5) / cards) * 1.65;
      const rk = Math.sqrt(Math.max(0, 1 - yk * yk));
      const ph = j * 2.39996 + lobe.ph * TAU;
      const dir = new THREE.Vector3(Math.cos(ph) * rk, yk, Math.sin(ph) * rk);
      const center = lobe.c.clone().addScaledVector(dir, lobe.r * (0.62 + r() * 0.24));
      const nrm = dir.clone().add(V.set(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(0.55)).normalize();
      t1.crossVectors(nrm, Math.abs(nrm.y) < 0.95 ? UP : X).normalize();
      t2.crossVectors(nrm, t1);
      const roll = r() * TAU;
      const c0 = Math.cos(roll);
      const s0 = Math.sin(roll);
      const a1 = t1.clone().multiplyScalar(c0).addScaledVector(t2, s0);
      const a2 = t2.clone().multiplyScalar(c0).addScaledVector(t1, -s0);
      const size = lobe.r * (1.05 + r() * 0.4);
      const base = geo.count;
      for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        P.copy(center).addScaledVector(a1, (cx * size) / 2).addScaledVector(a2, (cy * size) / 2);
        N.subVectors(P, lobe.c).normalize().multiplyScalar(0.7).add(V.subVectors(P, C).normalize().multiplyScalar(0.3)).normalize();
        const inner = Math.min(1, P.distanceTo(lobe.c) / lobe.r);
        const ao = (0.42 + 0.58 * smooth(0.5, 2.1, P.y)) * (0.68 + 0.32 * inner);
        col.setRGB(ao, ao, ao);
        const u = lobe.u0 + 0.004 + ((cx + 1) / 2) * 0.476;
        geo.vert(P, N, u, 0.01 + ((cy + 1) / 2) * 0.98, col, P.y / 2.2, lobe.ph, Math.min(1, Math.hypot(P.x, P.z) / 1.1), cx > 0 || cy > 0 ? 1 : 0.4);
      }
      geo.quad(base, base + 1, base + 2, base + 3);
    }
  }
  return geo.build();
}

// ---- round 5, cliff builder: plants for the cliff faces (placed in createIsland)
// A cushion shrub for the ledges and the lip: lobes of small leaf cards from the broadleaf atlas's
// fine half, rooted at the origin and growing along +y (each instance tilts it out of the rock).
// Lit like the jungle: normals from the lobes and the cushion, darker inside and underneath.
function cliffShrubGeometry(seed: number, lobes: number, cards: number) {
  const r = rng(seed);
  const geo = new PlantGeo();
  const UP = new THREE.Vector3(0, 1, 0);
  const X = new THREE.Vector3(1, 0, 0);
  const C = new THREE.Vector3(0, 0.18, 0);
  const L: Array<{ c: THREE.Vector3; r: number; ph: number }> = [{ c: new THREE.Vector3(0, 0.42, 0), r: 0.5, ph: r() }];
  for (let i = 1; i < lobes; i++) {
    const a = (i / (lobes - 1)) * TAU + r() * 0.9;
    const rr = 0.36 + r() * 0.22;
    L.push({ c: new THREE.Vector3(Math.cos(a) * rr, 0.22 + r() * 0.2, Math.sin(a) * rr), r: 0.3 + r() * 0.14, ph: r() });
  }
  const col = new THREE.Color();
  const P = new THREE.Vector3();
  const N = new THREE.Vector3();
  const V = new THREE.Vector3();
  const t1 = new THREE.Vector3();
  const t2 = new THREE.Vector3();
  for (const lobe of L) {
    for (let j = 0; j < cards; j++) {
      const yk = 1 - ((j + 0.5) / cards) * 1.55;
      const rk = Math.sqrt(Math.max(0, 1 - yk * yk));
      const ph = j * 2.39996 + lobe.ph * TAU;
      const dir = new THREE.Vector3(Math.cos(ph) * rk, yk, Math.sin(ph) * rk);
      const center = lobe.c.clone().addScaledVector(dir, lobe.r * (0.55 + r() * 0.3));
      const nrm = dir.clone().add(V.set(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(0.6)).normalize();
      t1.crossVectors(nrm, Math.abs(nrm.y) < 0.95 ? UP : X).normalize();
      t2.crossVectors(nrm, t1);
      const roll = r() * TAU;
      const a1 = t1.clone().multiplyScalar(Math.cos(roll)).addScaledVector(t2, Math.sin(roll));
      const a2 = t2.clone().multiplyScalar(Math.cos(roll)).addScaledVector(t1, -Math.sin(roll));
      const size = lobe.r * (1 + r() * 0.4);
      const base = geo.count;
      for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        P.copy(center).addScaledVector(a1, (cx * size) / 2).addScaledVector(a2, (cy * size) / 2);
        N.subVectors(P, lobe.c).normalize().multiplyScalar(0.65).add(V.subVectors(P, C).normalize().multiplyScalar(0.35)).normalize();
        const inner = Math.min(1, P.distanceTo(lobe.c) / lobe.r);
        const ao = (0.45 + 0.55 * smooth(-0.05, 0.8, P.y)) * (0.66 + 0.34 * inner);
        col.setRGB(ao, ao, ao);
        geo.vert(P, N, 0.504 + ((cx + 1) / 2) * 0.468, 0.01 + ((cy + 1) / 2) * 0.98, col, P.y, lobe.ph, Math.min(1, Math.hypot(P.x, P.z)), cx > 0 || cy > 0 ? 1 : 0.4);
      }
      geo.quad(base, base + 1, base + 2, base + 3);
    }
  }
  return geo.build();
}

// A fern: a rosette of arching fronds from the cliff atlas, rooted at the origin and growing along
// +y. Each frond is folded along its rachis so its two halves take the light differently, and its
// normals lean toward the rosette's dome so the fern shades as one plant.
function fernGeometry(seed: number, fronds: number, SEG: number) {
  const r = rng(seed);
  const geo = new PlantGeo();
  const col = new THREE.Color();
  const P = new THREE.Vector3();
  const Q = new THREE.Vector3();
  const D = new THREE.Vector3();
  const F = new THREE.Vector3();
  const N = new THREE.Vector3();
  const V = new THREE.Vector3();
  const side = new THREE.Vector3();
  const C = new THREE.Vector3(0, -0.15, 0);
  for (let f = 0; f < fronds; f++) {
    const az = f * 2.39996 + r() * 0.6;
    side.set(-Math.sin(az), 0, Math.cos(az));
    const rise = 0.45 + r() * 0.7;
    const droop = 1.0 + r() * 0.9;
    const len = 0.72 + r() * 0.36;
    const wid = len * 0.25;
    const fold = wid * (0.18 + r() * 0.14);
    const ph = r();
    const lum = 0.85 + r() * 0.3;
    P.set(0, 0, 0);
    const base = geo.count;
    for (let k = 0; k <= SEG; k++) {
      const t = k / SEG;
      const pitch = rise - droop * Math.pow(t, 1.3);
      D.set(Math.cos(az) * Math.cos(pitch), Math.sin(pitch), Math.sin(az) * Math.cos(pitch));
      F.crossVectors(side, D).normalize(); // the frond's upper face
      const w = wid * (0.35 + 0.65 * smooth(0, 0.18, t));
      for (let e = -1; e <= 1; e++) {
        Q.copy(P).addScaledVector(side, (e * w) / 2).addScaledVector(F, e === 0 ? fold : 0);
        N.copy(F).multiplyScalar(0.5).addScaledVector(side, e * 0.22).add(V.subVectors(Q, C).normalize().multiplyScalar(0.5)).normalize();
        const ao = lum * (0.45 + 0.55 * smooth(0, 0.4, t)) * (e === 0 ? 1 : 0.9);
        col.setRGB(ao, ao, ao);
        geo.vert(Q, N, 0.004 + t * 0.99, e === 0 ? 0.75 : e < 0 ? 0.994 : 0.506, col, Q.y, ph, t, t);
      }
      P.addScaledVector(D, len / SEG);
    }
    for (let k = 0; k < SEG; k++) {
      const a = base + k * 3;
      geo.quad(a, a + 3, a + 4, a + 1);
      geo.quad(a + 1, a + 4, a + 5, a + 2);
    }
  }
  return geo.build();
}

// A curtain of creepers hanging from a cliff lip at the origin: +y up, +z out of the rock, x along
// the cliff. Strands follow the face's profile (it flares out toward its foot) a little proud of
// the rock, each a chain of leafy sprigs from the cliff atlas. Built for a face VINE_D tall whose
// foot stands VINE_O out from its lip; each instance scales it to its own face.
const VINE_D = 2;
const VINE_O = 0.3;
function vineGeometry(seed: number, strands: number, spread: number, reach: number) {
  const r = rng(seed);
  const geo = new PlantGeo();
  const col = new THREE.Color();
  const P = new THREE.Vector3();
  const A1 = new THREE.Vector3();
  const A2 = new THREE.Vector3();
  const N = new THREE.Vector3();
  const V = new THREE.Vector3();
  for (let s = 0; s < strands; s++) {
    const x0 = (r() - 0.5) * spread;
    const len = VINE_D * reach * (0.35 + 0.65 * r());
    const ph = r();
    let cell = Math.floor(r() * 4);
    for (let d = r() * 0.04; d < len; d += 0.05 + r() * 0.03) {
      const t = d / len;
      P.set(x0 + Math.sin(d * 4.5 + ph * TAU) * 0.035, -d, 0.03 + VINE_O * Math.pow(Math.min(1, d / VINE_D), 1.613) + r() * 0.02);
      const size = (0.1 + r() * 0.05) * (1 - 0.3 * t);
      const yaw = (r() - 0.5) * 1.2;
      const tilt = 0.2 + r() * 0.4;
      A1.set(Math.cos(yaw), 0, -Math.sin(yaw));
      A2.set(Math.sin(yaw) * Math.sin(tilt), -Math.cos(tilt), Math.cos(yaw) * Math.sin(tilt));
      N.set((r() - 0.5) * 0.7, 0.3, 1).normalize();
      const ao = (0.6 + 0.4 * smooth(0, 0.3, d)) * (0.78 + 0.22 * r());
      col.setRGB(ao, ao, ao);
      const u0 = cell / 4 + 0.006;
      const u1 = (cell + 1) / 4 - 0.006;
      const w = Math.min(1, d / 1.2) * 0.7;
      const base = geo.count;
      geo.vert(V.copy(P).addScaledVector(A1, -size / 2), N, u0, 0.494, col, 0, ph, w, 0.5);
      geo.vert(V.copy(P).addScaledVector(A1, size / 2), N, u1, 0.494, col, 0, ph, w, 0.5);
      geo.vert(V.copy(P).addScaledVector(A1, size / 2).addScaledVector(A2, size), N, u1, 0.006, col, 0, ph, w, 1);
      geo.vert(V.copy(P).addScaledVector(A1, -size / 2).addScaledVector(A2, size), N, u0, 0.006, col, 0, ph, w, 1);
      geo.quad(base, base + 1, base + 2, base + 3);
      cell = (cell + 1 + Math.floor(r() * 3)) % 4;
    }
  }
  return geo.build();
}

// Palm trunks and their coconuts share one draw.
function mergeWood(a: THREE.BufferGeometry, b: THREE.BufferGeometry) {
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv', 'color', 'aWind']) {
    const A = a.getAttribute(name) as THREE.BufferAttribute;
    const B = b.getAttribute(name) as THREE.BufferAttribute;
    const arr = new Float32Array(A.array.length + B.array.length);
    arr.set(A.array as Float32Array);
    arr.set(B.array as Float32Array, A.array.length);
    out.setAttribute(name, new THREE.BufferAttribute(arr, A.itemSize));
  }
  const ia = a.getIndex()!.array;
  const ib = b.getIndex()!.array;
  const idx = new Uint32Array(ia.length + ib.length);
  idx.set(ia);
  const off = a.getAttribute('position').count;
  for (let i = 0; i < ib.length; i++) idx[ia.length + i] = ib[i] + off;
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

function houseGeometries() {
  const walls = new THREE.BoxGeometry(1, 0.75, 0.8);
  walls.translate(0, 0.375, 0);
  const W = 0.6, D = 0.52, Y0 = 0.71, Y1 = 1.16;
  const quad = (a: number[], b: number[], c: number[], d: number[]) => [...a, ...b, ...c, ...a, ...c, ...d];
  const roofPos = [
    ...quad([-W, Y0, -D], [-W, Y1, 0], [W, Y1, 0], [W, Y0, -D]),
    ...quad([-W, Y0, D], [W, Y0, D], [W, Y1, 0], [-W, Y1, 0]),
    -0.5, 0.75, -0.4, -0.5, 0.75, 0.4, -0.5, Y1 - 0.02, 0,
    0.5, 0.75, -0.4, 0.5, Y1 - 0.02, 0, 0.5, 0.75, 0.4,
  ];
  const roof = new THREE.BufferGeometry();
  roof.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3));
  roof.computeVertexNormals();
  return { walls, roof };
}

const v2tmp = new THREE.Vector2();

export function createIsland(
  sky: Record<string, THREE.IUniform>,
  refl: { tex: THREE.IUniform; matrix: THREE.IUniform; on: THREE.IUniform },
  quality: { octaves: number; tier?: string },
): Island {
  const group = new THREE.Group();
  const shore = makeShoreTexture();
  const tier = quality.tier ?? 'high';
  const Q =
    tier === 'high'
      ? { grid: 300, ang: 720, puff: 1, lobes: 5, cards: 10, kinds: 4, palms: 1, fronds: 16, cliff: 1, shrubCards: 9, fernFronds: 9, fernSeg: 6 }
      : tier === 'medium'
        ? { grid: 220, ang: 560, puff: 0.6, lobes: 4, cards: 9, kinds: 4, palms: 0.7, fronds: 14, cliff: 0.62, shrubCards: 7, fernFronds: 8, fernSeg: 4 }
        : { grid: 160, ang: 420, puff: 0.35, lobes: 4, cards: 7, kinds: 3, palms: 0.45, fronds: 14, cliff: 0.4, shrubCards: 6, fernFronds: 7, fernSeg: 4 };
  const rand = rng(1776);

  // ---- baked maps: R = signed distance to the ₿ shore, G = lagoon depth
  const sdf = bitcoinSdf();
  const sampleD = (x: number, z: number) => {
    const fx = ((x + EXT) / (2 * EXT)) * MAP_N - 0.5;
    const fz = ((z + EXT) / (2 * EXT)) * MAP_N - 0.5;
    const ix = Math.max(0, Math.min(MAP_N - 2, Math.floor(fx)));
    const iz = Math.max(0, Math.min(MAP_N - 2, Math.floor(fz)));
    const tx = Math.min(Math.max(fx - ix, 0), 1), tz = Math.min(Math.max(fz - iz, 0), 1);
    const a = sdf[iz * MAP_N + ix], b = sdf[iz * MAP_N + ix + 1], c = sdf[(iz + 1) * MAP_N + ix], d = sdf[(iz + 1) * MAP_N + ix + 1];
    return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
  };
  const isleHeight = (x: number, z: number) => {
    const d = sampleD(x, z);
    let h: number;
    if (d >= 0) {
      const rise = smooth(0.26, 1.15, d);
      h = -0.05 + 0.3 * smooth(0, 0.3, d) + rise * (0.5 + 0.9 * noise2(x * 0.42 + 3.1, z * 0.42 - 1.7));
      h += 0.05 * (noise2(x * 2.1, z * 2.1) - 0.5) * rise;
    } else {
      const w = -d;
      h = Math.max(-1.12, -0.05 - 0.55 * Math.min(w, 0.6) - 0.3 * Math.max(w - 0.6, 0));
    }
    const r = Math.hypot(x, z);
    if (r > 10) h += (-2.6 - h) * smooth(10, 10.7, r);
    return h;
  };
  const ringH = (x: number, z: number) => islandHeight(Math.hypot(x, z), Math.atan2(z, x)).h;
  const mapData = new Uint8Array(MAP_N * MAP_N * 4);
  for (let iz = 0; iz < MAP_N; iz++) {
    const z = ((iz + 0.5) / MAP_N) * 2 * EXT - EXT;
    for (let ix = 0; ix < MAP_N; ix++) {
      const x = ((ix + 0.5) / MAP_N) * 2 * EXT - EXT;
      const i = iz * MAP_N + ix;
      const r = Math.hypot(x, z);
      let h = r < 10.6 ? isleHeight(x, z) : -3;
      if (r > 7.6) h = Math.max(h, ringH(x, z));
      mapData[i * 4] = Math.round(Math.min(Math.max(sdf[i] / 4 + 0.5, 0), 1) * 255);
      mapData[i * 4 + 1] = Math.round(Math.min(Math.max(-h / 2, 0), 1) * 255);
      mapData[i * 4 + 2] = 0;
      mapData[i * 4 + 3] = 255;
    }
  }
  const map = new THREE.DataTexture(mapData, MAP_N, MAP_N, THREE.RGBAFormat);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;

  const terrainU: Record<string, THREE.IUniform> = {
    uMap: { value: map },
    uTime: { value: 0 },
    uCaust: { value: 0.5 },
    uGlow: { value: 0 },
    uGlowColor: { value: new THREE.Color('#ffb511') },
    uPan: { value: 0 },
    uRise: { value: 0 },
    uNotes: { value: 0 },
    uDrain: { value: 0 },
  };
  // Houses, trees and palms shrink into the ground as the island turns to steel.
  const sinkU = { value: 0 };
  const sinkable = (m: THREE.Material, key: string) => {
    const prev = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      prev.call(m, sh, r);
      sh.uniforms.uSink = sinkU;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uSink;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed *= 1.0 - uSink;');
    };
    m.customProgramCacheKey = () => 'ib-sink-' + key;
  };

  // ---- the ring of cliffs
  const ringGeo = buildRingGeometry(Q.ang);
  const ring = new THREE.Mesh(ringGeo, terrainMaterial('ring', terrainU));
  ring.castShadow = true;
  ring.receiveShadow = true;
  ring.layers.enable(1);
  group.add(ring);

  // ---- the ₿ and the lagoon floor
  const isleGeo = new THREE.PlaneGeometry(21.6, 21.6, Q.grid, Q.grid);
  isleGeo.rotateX(-Math.PI / 2);
  const ip = isleGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < ip.count; i++) ip.setY(i, isleHeight(ip.getX(i), ip.getZ(i)));
  isleGeo.computeVertexNormals();
  const isle = new THREE.Mesh(isleGeo, terrainMaterial('isle', terrainU));
  isle.castShadow = true;
  isle.receiveShadow = true;
  group.add(isle);

  // ---- villages (placed first so the jungle can leave room for them)
  const houses: Array<{ x: number; z: number; y: number; yaw: number; s: number }> = [];
  const free = (x: number, z: number, min: number) => houses.every((h) => (h.x - x) ** 2 + (h.z - z) ** 2 > min * min);
  const villageAt = (cx: number, cz: number, count: number, ok: (x: number, z: number) => number | null) => {
    for (let t = 0, n = 0; t < count * 14 && n < count; t++) {
      const a = rand() * TAU, rr = Math.sqrt(rand()) * 1.05;
      const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
      const y = ok(x, z);
      if (y === null || !free(x, z, 0.3)) continue;
      houses.push({ x, z, y, yaw: rand() * TAU, s: 0.19 + rand() * 0.09 });
      n++;
    }
  };
  const onIsle = (x: number, z: number) => {
    const d = sampleD(x, z);
    return d > 0.24 && d < 1.25 ? isleHeight(x, z) : null;
  };
  const centers: Array<[number, number]> = [];
  for (let t = 0; t < 400 && centers.length < 8; t++) {
    const x = (rand() - 0.5) * 12, z = (rand() - 0.5) * 14;
    const d = sampleD(x, z);
    if (d < 0.35 || d > 0.85) continue;
    if (centers.some(([a, b]) => (a - x) ** 2 + (b - z) ** 2 < 2.6 * 2.6)) continue;
    centers.push([x, z]);
  }
  for (const [x, z] of centers) villageAt(x, z, 10 + Math.floor(rand() * 9), onIsle);
  for (const th of [0.9, 2.75, -1.25]) {
    const rc = ringCenter(th), w = ringScale(th);
    const s0 = -2.05;
    villageAt(Math.cos(th) * (rc + s0 * w), Math.sin(th) * (rc + s0 * w), 11, (x, z) => {
      const r = Math.hypot(x, z), a = Math.atan2(z, x);
      const s = (r - ringCenter(a)) / ringScale(a);
      if (s < -2.3 || s > -1.45) return null;
      const h = islandHeight(r, a).h;
      return h > 0.22 ? h : null;
    });
  }
  const { walls: wallGeo, roof: roofGeo } = houseGeometries();
  const wallMat = new THREE.MeshStandardMaterial({ roughness: 0.75, envMapIntensity: 0.6 });
  const lightsU = { value: 0 };
  wallMat.onBeforeCompile = (sh) => {
    sh.uniforms.uLights = lightsU;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aLit;\nvarying float vLit;\nvarying vec2 vHouseUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLit = aLit;\nvHouseUv = uv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uLights;\nvarying float vLit;\nvarying vec2 vHouseUv;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float win = step(0.22, fract(vHouseUv.x * 2.0)) * step(fract(vHouseUv.x * 2.0), 0.72) * step(0.3, vHouseUv.y) * step(vHouseUv.y, 0.72);
        totalEmissiveRadiance += vec3(1.0, 0.7, 0.36) * uLights * vLit * (win * 3.2 + 0.18);`,
      );
  };
  const roofMat = new THREE.MeshStandardMaterial({ roughness: 0.6, envMapIntensity: 0.7, side: THREE.DoubleSide });
  sinkable(wallMat, 'wall');
  sinkable(roofMat, 'roof');
  const walls = new THREE.InstancedMesh(wallGeo, wallMat, houses.length);
  const roofs = new THREE.InstancedMesh(roofGeo, roofMat, houses.length);
  const wallColors = ['#f7d6a0', '#f28c8c', '#8fd3e8', '#f5f0e6', '#ffd166', '#b8e0a8', '#f4a261', '#e8a0c8', '#fdfdfd'];
  const roofColors = ['#b5412e', '#c8553d', '#8a3b2a', '#e8e4dc', '#2f6f8f', '#d9822b'];
  const lit = new Float32Array(houses.length);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v3 = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const col = new THREE.Color();
  houses.forEach((h, i) => {
    q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, h.yaw);
    m4.compose(v3.set(h.x, h.y - 0.02, h.z), q, sc.set(h.s, h.s, h.s));
    walls.setMatrixAt(i, m4);
    roofs.setMatrixAt(i, m4);
    walls.setColorAt(i, col.set(wallColors[Math.floor(rand() * wallColors.length)]));
    roofs.setColorAt(i, col.set(roofColors[Math.floor(rand() * roofColors.length)]));
    lit[i] = rand() < 0.78 ? 0.6 + rand() * 0.6 : 0;
  });
  wallGeo.setAttribute('aLit', new THREE.InstancedBufferAttribute(lit, 1));
  walls.castShadow = roofs.castShadow = true;
  walls.receiveShadow = roofs.receiveShadow = true;
  group.add(walls, roofs);

  // ---- plants: shared wind, a clearing a later scene can open, and the sink into the pan
  const plantU = plantUniforms(0.7);
  const clearU = { value: new THREE.Vector4(0, 0, 0, 0) };
  const plantMeshes: THREE.InstancedMesh[] = [];
  const wrapped = new Set<THREE.Material>();
  const grow = (pm: PlantMaterial, key: string, geo: THREE.BufferGeometry, count: number) => {
    const CLEAR = `
      #ifdef USE_INSTANCING
      vec3 plantAt = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      #else
      vec3 plantAt = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      #endif
      transformed *= 1.0 - uClear.w * (1.0 - smoothstep(uClear.z * 0.7, uClear.z, distance(plantAt.xz, uClear.xy)));`;
    for (const [m, sink] of [
      [pm.material, true],
      [pm.depth, false],
    ] as const) {
      if (wrapped.has(m)) continue;
      wrapped.add(m);
      const prev = m.onBeforeCompile;
      m.onBeforeCompile = (sh, rr) => {
        prev.call(m, sh, rr);
        sh.uniforms.uClear = clearU;
        if (sink) sh.uniforms.uSink = sinkU;
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nuniform vec4 uClear;' + (sink ? '\nuniform float uSink;' : ''))
          .replace('#include <project_vertex>', CLEAR + (sink ? '\ntransformed *= 1.0 - uSink;' : '') + '\n#include <project_vertex>');
      };
      m.customProgramCacheKey = () => 'ib-isle-' + key + (sink ? '' : '-depth');
    }
    const mesh = new THREE.InstancedMesh(geo, pm.material, count);
    mesh.customDepthMaterial = pm.depth;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    plantMeshes.push(mesh);
    group.add(mesh);
    return mesh;
  };

  // ---- the jungle: clumped broadleaf trees over the ₿ and the ring's top and inner slopes
  type Tree = { x: number; y: number; z: number; r: number; tall: number };
  const trees: Tree[] = [];
  const nearHouse = (x: number, z: number, r = 0.08) => houses.some((h) => (h.x - x) ** 2 + (h.z - z) ** 2 < (0.24 + r) ** 2);
  const stepIsle = 0.24 / Math.sqrt(Q.puff);
  for (let x = -7; x < 7; x += stepIsle) {
    for (let z = -7.5; z < 7.5; z += stepIsle) {
      const px = x + (rand() - 0.5) * stepIsle * 0.9, pz = z + (rand() - 0.5) * stepIsle * 0.9;
      const d = sampleD(px, pz);
      if (d < 0.34 + rand() * 0.16) continue;
      const r = stepIsle * (0.8 + rand() * 0.42) * (0.85 + 0.3 * smooth(0.5, 1.4, d));
      if (nearHouse(px, pz, r * 0.6) || noise2(px * 0.9 + 7.0, pz * 0.9) < 0.12) continue;
      trees.push({ x: px, y: isleHeight(px, pz), z: pz, r, tall: rand() < 0.07 ? 1.3 + rand() * 0.25 : 0.82 + rand() * 0.32 });
    }
  }
  const stepRing = 0.3 / Math.sqrt(Q.puff);
  for (let a = 0; a < TAU; a += stepRing / RING_R) {
    for (let s = -2.25; s < 0.8; s += stepRing / 1.05) {
      const th = a + (rand() - 0.5) * (stepRing / RING_R);
      const ss = s + (rand() - 0.5) * stepRing;
      if (ss > 0.78) continue;
      const [x, h, z] = ringPoint(ss, th);
      const r = stepRing * (0.78 + rand() * 0.42);
      if (h < 0.4 || nearHouse(x, z, r * 0.6) || noise2(x * 0.7, z * 0.7 + 5.0) < 0.1) continue;
      trees.push({ x, y: h, z, r, tall: rand() < 0.06 ? 1.3 + rand() * 0.25 : 0.82 + rand() * 0.32 });
    }
  }
  const tex = plantTextures();
  const leafPM = () => plantMaterial(plantU, { map: tex.broadleaf, cut: true, coverage: tier !== 'low', keepNormals: true, trans: 0.75, roughness: 0.78, env: 0.55 }, 'broadleaf');
  const kinds = Q.kinds;
  const byKind: Tree[][] = Array.from({ length: kinds }, () => []);
  trees.forEach((t) => byKind[Math.floor(rand() * kinds) % kinds].push(t));
  const e = new THREE.Euler();
  byKind.forEach((list, k) => {
    const mesh = grow(leafPM(), 'tree', broadleafGeometry(300 + k * 17, Q.lobes, Q.cards), list.length);
    list.forEach((t, i) => {
      e.set((rand() - 0.5) * 0.12, rand() * TAU, (rand() - 0.5) * 0.12);
      q.setFromEuler(e);
      m4.compose(v3.set(t.x, t.y - 0.04 * t.r, t.z), q, sc.set(t.r, t.r * t.tall, t.r));
      mesh.setMatrixAt(i, m4);
      // patches of forest share a cast: yellow-green, deep green, blue-green; a few trees in flower
      const patch = noise2(t.x * 0.33 + 11, t.z * 0.33 - 4);
      const kk = rand();
      if (kk < 0.012) col.setHSL(0.02 + rand() * 0.025, 0.78, 0.4);
      else if (kk < 0.02) col.setHSL(0.125 + rand() * 0.02, 0.82, 0.44);
      else col.setHSL(0.2 + patch * 0.13 + (rand() - 0.5) * 0.05, 0.48 + rand() * 0.26, 0.33 + rand() * 0.14 + (patch - 0.5) * 0.06);
      mesh.setColorAt(i, col);
    });
  });

  // ---- coconut palms along the beaches, leaning out over the water
  const palmSpots: Array<[number, number, number, number]> = [];
  for (let t = 0; t < 4000 && palmSpots.length < 150 * Q.palms; t++) {
    const x = (rand() - 0.5) * 13, z = (rand() - 0.5) * 15;
    const d = sampleD(x, z);
    if (d < 0.1 || d > 0.42 || nearHouse(x, z, 0.06)) continue;
    if (palmSpots.some(([a, , b]) => (a - x) ** 2 + (b - z) ** 2 < 0.09)) continue;
    const gx = sampleD(x + 0.05, z) - sampleD(x - 0.05, z);
    const gz = sampleD(x, z + 0.05) - sampleD(x, z - 0.05);
    palmSpots.push([x, isleHeight(x, z), z, Math.atan2(-gz, -gx) + (rand() - 0.5) * 0.9]);
  }
  for (let a = 0; a < TAU; a += 0.055 / Q.palms) {
    const th = a + rand() * 0.03;
    if (channel(th) > 0.05) continue;
    const s = -2.3 + rand() * 0.45;
    const rr = ringCenter(th) + s * ringScale(th);
    const x = Math.cos(th) * rr, z = Math.sin(th) * rr;
    const h = islandHeight(rr, th).h;
    if (h < 0.15 || nearHouse(x, z, 0.06)) continue;
    palmSpots.push([x, h, z, th + Math.PI + (rand() - 0.5) * 0.9]);
  }
  const palmPM = palmMaterials(plantU, 'far', tier !== 'low');
  const palmKinds = 3;
  const palmGeo = Array.from({ length: palmKinds }, (_, k) =>
    coconutPalm({ detail: 'far', seed: 70 + k, lean: 0.1 + k * 0.08, fronds: Q.fronds + (k % 2) * 2, girth: 0.028, reach: 0.44 }),
  );
  const palmByKind: Array<Array<[number, number, number, number]>> = Array.from({ length: palmKinds }, () => []);
  palmSpots.forEach((p) => palmByKind[Math.floor(rand() * palmKinds) % palmKinds].push(p));
  palmByKind.forEach((list, k) => {
    // nuts ride with the trunk (one draw for the wood and the coconuts)
    const wood = mergeWood(palmGeo[k].trunk, palmGeo[k].nuts);
    const trunks = grow(palmPM.trunk, 'palm-trunk', wood, list.length);
    const crowns = grow(palmPM.leaf, 'palm-frond', palmGeo[k].fronds, list.length);
    list.forEach(([x, y, z, yaw], i) => {
      const s = 0.5 + rand() * 0.3;
      e.set((rand() - 0.5) * 0.06, -yaw, (rand() - 0.5) * 0.06);
      q.setFromEuler(e);
      m4.compose(v3.set(x, y - 0.02, z), q, sc.set(s, s, s));
      trunks.setMatrixAt(i, m4);
      crowns.setMatrixAt(i, m4);
      crowns.setColorAt(i, col.setRGB(0.88 + rand() * 0.24, 0.88 + rand() * 0.24, 0.85 + rand() * 0.2));
      trunks.setColorAt(i, col.setRGB(1, 1, 1));
    });
  });

  // ---- waterfalls off the seaward cliffs, with mist where they land
  const timeU = terrainU.uTime;
  const sunU = { value: 1 };
  const viewH = { value: 900 };
  const FALLS = [1.13, 1.6, 2.06, 0.42];
  const fallPos: number[] = [];
  const fallUv: number[] = [];
  const fallIdx: number[] = [];
  const mistPos: number[] = [];
  const mistData: number[] = [];
  FALLS.forEach((th, f) => {
    const lip = ringPoint(0.84, th);
    const rLip = Math.hypot(lip[0], lip[2]);
    const top = lip[1] + 0.03;
    const width = 0.42 + 0.14 * (f % 2);
    const rows = 16, cols = 3;
    const base = fallPos.length / 3;
    for (let j = 0; j <= rows; j++) {
      const v = j / rows;
      const y = top + (-0.02 - top) * v;
      const r = rLip + 0.04 + 0.42 * Math.pow(v, 1.6);
      for (let i = 0; i <= cols; i++) {
        const u = i / cols;
        const a = th + ((u - 0.5) * width * (1 + 0.5 * v)) / r;
        fallPos.push(Math.cos(a) * r, y, Math.sin(a) * r);
        fallUv.push(u, v);
      }
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const a = base + j * (cols + 1) + i, b = a + cols + 1;
      fallIdx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    const br = rLip + 0.55;
    for (let m = 0; m < 34; m++) {
      mistPos.push(Math.cos(th) * br, 0.02, Math.sin(th) * br);
      mistData.push(rand() * TAU, rand(), 0.3 + rand() * 0.3, rand());
    }
  });
  const fallGeo = new THREE.BufferGeometry();
  fallGeo.setAttribute('position', new THREE.Float32BufferAttribute(fallPos, 3));
  fallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(fallUv, 2));
  fallGeo.setIndex(fallIdx);
  const fallMat = new THREE.ShaderMaterial({
    uniforms: { uTime: timeU, uSun: sunU },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      #define FBM_OCTAVES 2
      ${NOISE}
      uniform float uTime;
      uniform float uSun;
      varying vec2 vUv;
      void main() {
        float u = vUv.x, v = vUv.y;
        float edge = smoothstep(0.0, 0.28, u) * smoothstep(1.0, 0.72, u);
        float streak = vnoise(vec2(u * 14.0, v * 2.4 - uTime * 2.6)) * 0.6 + vnoise(vec2(u * 33.0, v * 6.0 - uTime * 4.3)) * 0.4;
        float a = edge * (0.3 + 0.7 * smoothstep(0.3, 0.78, streak)) * smoothstep(0.0, 0.05, v);
        float foam = smoothstep(0.72, 1.0, v);
        a = mix(a, edge * 0.85, foam);
        vec3 c = mix(vec3(0.74, 0.86, 0.94), vec3(1.0), streak * 0.6 + foam * 0.4);
        gl_FragColor = vec4(c * (0.08 + 0.95 * uSun * uSun), a * 0.9);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const falls = new THREE.Mesh(fallGeo, fallMat);
  falls.renderOrder = 4;
  group.add(falls);

  const mistGeo = new THREE.BufferGeometry();
  mistGeo.setAttribute('position', new THREE.Float32BufferAttribute(mistPos, 3));
  mistGeo.setAttribute('aMist', new THREE.Float32BufferAttribute(mistData, 4));
  const mistMat = new THREE.ShaderMaterial({
    uniforms: { uTime: timeU, uSun: sunU, uViewH: viewH },
    vertexShader: /* glsl */ `
      attribute vec4 aMist;
      uniform float uTime;
      uniform float uViewH;
      varying float vA;
      void main() {
        float ph = fract(aMist.y + uTime * 0.11 * (0.7 + aMist.w));
        vec3 p = position + vec3(cos(aMist.x) * (0.12 + ph * 0.6), ph * 1.2, sin(aMist.x) * (0.12 + ph * 0.6));
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        vA = sin(ph * 3.14159) * 0.22;
        gl_PointSize = clamp(aMist.z * (0.6 + ph) * projectionMatrix[1][1] * uViewH * 0.5 / -mv.z, 1.0, 180.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uSun;
      varying float vA;
      void main() {
        float a = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5));
        gl_FragColor = vec4(vec3(0.92, 0.96, 1.0) * (0.1 + 0.9 * uSun), a * a * vA * uSun);
      }
    `,
    transparent: true,
    depthWrite: false,
  });
  const mist = new THREE.Points(mistGeo, mistMat);
  mist.renderOrder = 5;
  mist.frustumCulled = false;
  mist.onBeforeRender = (r) => {
    viewH.value = r.getDrawingBufferSize(v2tmp).y;
  };
  group.add(mist);

  // ---- round 5, cliff builder: greenery on the cliff faces. Cushions spill over the lip from the
  // jungle above, shrubs and ferns hold the ledges of the rock's courses (RING_COLOR draws the same
  // courses), creepers hang from the lip toward the water, and the damp rock beside each waterfall
  // is the lushest. The splash zone at the foot stays bare. A random stream of its own, so the
  // jungle, palms and villages grow exactly as before.
  {
    const cr = rng(5150);
    const UPV = new THREE.Vector3(0, 1, 0);
    const Pa = new THREE.Vector3();
    const Ts = new THREE.Vector3();
    const Tt = new THREE.Vector3();
    const Nf = new THREE.Vector3();
    // a point on the face; leaves the face's outward normal in Nf
    const face = (s: number, th: number) => {
      Ts.fromArray(ringPoint(s + 0.006, th)).sub(Pa.fromArray(ringPoint(s - 0.006, th)));
      Tt.fromArray(ringPoint(s, th + 0.003)).sub(Pa.fromArray(ringPoint(s, th - 0.003)));
      Nf.crossVectors(Ts, Tt).normalize();
      if (Nf.x * Math.cos(th) + Nf.z * Math.sin(th) < 0) Nf.negate();
      return new THREE.Vector3().fromArray(ringPoint(s, th));
    };
    // the face's profile (landProfile): where height h sits below a lip at H
    const sAt = (h: number, H: number) => 0.84 + 0.28 * Math.pow(Math.min(Math.max((H - h) / (H - 0.1), 0), 1), 1 / 0.62);
    const course = (h: number, th: number) =>
      h * 2.6 + 0.3 * Math.sin(th * 5 + 1) + 0.17 * Math.sin(th * 11 + 2.3) + 0.08 * Math.sin(th * 23 + 0.7) + 0.3 * Math.sin(h * 1.7 + th * 3) + 0.2 * Math.sin(h * 4.1 + th * 7 + 0.5) + 0.12 * Math.sin(th * 41 + 1.3) + 0.07 * Math.sin(th * 97 + 0.4);
    type Spot = { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3; c: THREE.Color };
    const shrubs: Spot[] = [];
    const ferns: Spot[] = [];
    const vines: Spot[] = [];
    const U = new THREE.Vector3();
    const qa = new THREE.Quaternion();
    const qb = new THREE.Quaternion();
    // root a plant in the face: its axis between straight up and the face normal, turned at random
    const rootAt = (list: Spot[], s: number, th: number, outK: number, size: number, lift = 0.3) => {
      const p = face(s, th).addScaledVector(Nf, lift * size);
      U.copy(Nf).multiplyScalar(outK).add(UPV).normalize();
      qa.setFromUnitVectors(UPV, U);
      qb.setFromAxisAngle(UPV, cr() * TAU);
      list.push({ p, q: qa.clone().multiply(qb), s: new THREE.Vector3(size, size, size), c: col.clone() });
    };
    const leafy = (patch: number) => col.setHSL(0.21 + patch * 0.09 + (cr() - 0.5) * 0.05, 0.46 + cr() * 0.24, 0.36 + cr() * 0.13);
    const ferny = () => col.setHSL(0.2 + cr() * 0.05, 0.58 + cr() * 0.18, 0.42 + cr() * 0.1);
    const mb = new THREE.Matrix4();
    const X = new THREE.Vector3();
    const Z = new THREE.Vector3();
    const step = 0.011 / Q.cliff;
    for (let a = -Math.PI; a < Math.PI; a += step) {
      const th = a + (cr() - 0.5) * step;
      if (channel(th) > 0.02) continue;
      let fd = 9;
      for (const f of FALLS) fd = Math.min(fd, Math.abs(wrapAngle(th - f)));
      if (fd < 0.026) continue;
      const damp = 1 - smooth(0.03, 0.12, fd);
      const patch = noise2(th * 7 + 3.1, 0.7);
      const H = ringPoint(0.84, th)[1];
      // cushions at the lip: a few on the top, most just over the edge
      for (let k = 0; k < 2; k++) {
        if (cr() > 0.36 + 0.38 * patch + 0.3 * damp) continue;
        const drop = cr() * 0.24 - 0.04;
        leafy(patch);
        rootAt(shrubs, drop < 0 ? 0.84 + drop : sAt(H - drop, H), th, 1.5, (0.1 + cr() * 0.1) * (1 + 0.3 * damp), 0.25);
      }
      // shrubs and ferns on the ledges, down to the splash zone
      let prev = Math.floor(course(H - 0.15, th));
      for (let h = H - 0.15; h > 0.5; h -= 0.01) {
        const k = Math.floor(course(h, th));
        if (k === prev) continue;
        prev = k;
        const bare = noise2(th * 17 + k * 3.3, k * 1.7);
        if (cr() > (0.15 + 0.5 * patch + 0.45 * damp) * 1.8 * smooth(0.3, 0.62, bare)) continue;
        const s = sAt(h + 0.012 + (cr() - 0.5) * 0.05, H);
        if (cr() < 0.3 + 0.45 * damp) {
          ferny();
          rootAt(ferns, s, th, 0.9, (0.14 + cr() * 0.12) * (1 + 0.35 * damp), 0.2);
        } else {
          leafy(patch);
          rootAt(shrubs, s, th, 0.9, 0.1 + cr() * 0.09);
        }
      }
      // now and then a plant from a crack between the ledges
      if (cr() < 0.07 + 0.25 * damp) {
        const s = sAt(0.55 + cr() * (H - 0.75), H);
        if (cr() < 0.5) {
          ferny();
          rootAt(ferns, s, th, 1.4, 0.12 + cr() * 0.08, 0.2);
        } else {
          leafy(patch);
          rootAt(shrubs, s, th, 1.4, 0.09 + cr() * 0.06);
        }
      }
      // a curtain of creepers from the lip
      if (cr() < 0.08 + 0.15 * patch + 0.35 * damp) {
        const lip = face(0.8405, th);
        Z.set(Nf.x, 0, Nf.z).normalize();
        X.crossVectors(UPV, Z);
        const foot = ringPoint(1.12, th);
        const k = ((H - 0.1) / VINE_D) * (0.9 + 0.2 * cr());
        const sz = Math.min(Math.max(((Math.hypot(foot[0], foot[2]) - Math.hypot(lip.x, lip.z)) * 1.12) / VINE_O, 0.6 * k), 1.8 * k);
        if (cr() < 0.1) col.setHSL(0.19 + cr() * 0.03, 0.7, 0.5);
        else col.setHSL(0.24 + cr() * 0.07, 0.5 + cr() * 0.22, 0.35 + cr() * 0.1);
        vines.push({ p: lip, q: new THREE.Quaternion().setFromRotationMatrix(mb.makeBasis(X, UPV, Z)), s: new THREE.Vector3(k, k, sz), c: col.clone() });
      }
    }
    // Same options as the jungle's leaves, so every cliff plant runs the jungle's compiled shader.
    const cliffPM = plantMaterial(plantU, { map: cliffPlantTexture(), cut: true, coverage: tier !== 'low', keepNormals: true, trans: 0.75, roughness: 0.78, env: 0.55 }, 'broadleaf');
    const plantAll = (list: Spot[], geos: THREE.BufferGeometry[], pm: PlantMaterial) =>
      geos.forEach((geo, k) => {
        const mine = list.filter((_, i) => i % geos.length === k);
        if (!mine.length) return;
        const mesh = grow(pm, 'tree', geo, mine.length);
        mesh.name = 'cliff-plants';
        mine.forEach((sp, i) => {
          mesh.setMatrixAt(i, m4.compose(sp.p, sp.q, sp.s));
          mesh.setColorAt(i, sp.c);
        });
      });
    plantAll(shrubs, [0, 1, 2].map((k) => cliffShrubGeometry(610 + k * 13, 3, Q.shrubCards)), leafPM());
    plantAll(ferns, [0, 1].map((k) => fernGeometry(640 + k * 7, Q.fernFronds, Q.fernSeg)), cliffPM);
    const curtains: Array<[number, number, number]> = [[3, 0.18, 0.5], [5, 0.3, 0.7], [7, 0.46, 0.75], [4, 0.24, 0.62], [6, 0.38, 0.55]];
    plantAll(vines, curtains.map(([n, w, d], k) => vineGeometry(660 + k * 11, n, w, d)), cliffPM);
  }

  // ---- lamps: village windows and a lantern path along the cliff tops, lit after dark
  const lampPos: number[] = [];
  const lampSeed: number[] = [];
  houses.forEach((h) => {
    if (rand() < 0.6) {
      lampPos.push(h.x + (rand() - 0.5) * 0.2, h.y + 0.16, h.z + (rand() - 0.5) * 0.2);
      lampSeed.push(rand());
    }
  });
  for (let a = 0; a < TAU; a += 0.045) {
    if (channel(a) > 0.02) continue;
    const rr = ringCenter(a) + 0.15 * ringScale(a);
    lampPos.push(Math.cos(a) * rr, islandHeight(rr, a).h + 0.12, Math.sin(a) * rr);
    lampSeed.push(rand());
  }
  const lampGeo = new THREE.BufferGeometry();
  lampGeo.setAttribute('position', new THREE.Float32BufferAttribute(lampPos, 3));
  lampGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(lampSeed, 1));
  const lampMat = new THREE.ShaderMaterial({
    uniforms: { uTime: timeU, uLights: lightsU, uViewH: viewH },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime;
      uniform float uLights;
      uniform float uViewH;
      varying float vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        vA = uLights * (0.8 + 0.2 * sin(uTime * (2.0 + aSeed * 3.0) + aSeed * 40.0));
        gl_PointSize = clamp(0.2 * projectionMatrix[1][1] * uViewH * 0.5 / -mv.z, 1.5, 40.0) * step(0.002, uLights);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        float r2 = dot(q, q) * 4.0;
        float a = exp(-r2 * 5.0) + 0.7 * exp(-r2 * 40.0);
        gl_FragColor = vec4(vec3(1.0, 0.68, 0.34) * a * vA * 2.4, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const lamps = new THREE.Points(lampGeo, lampMat);
  lamps.renderOrder = 6;
  lamps.frustumCulled = false;
  group.add(lamps);

  // ---- lagoon water: a multiply pass (absorption by depth) then an additive pass (reflection, glints)
  const lagoonUniforms: Record<string, THREE.IUniform> = {
    ...sky,
    uShore: { value: shore },
    uMap: { value: map },
    uReflTex: refl.tex,
    uReflMatrix: refl.matrix,
    uReflOn: refl.on,
    uLagoonGlow: { value: 0 },
    uShallow: { value: new THREE.Color('#26c7d2') },
    uElectric: { value: 0 },
    uSunUp: { value: 1 },
  };
  const lagoonVert = /* glsl */ `
    uniform mat4 uReflMatrix;
    varying vec3 vW;
    varying vec4 vRefl;
    void main() {
      vec4 w = modelMatrix * vec4(position, 1.0);
      vW = w.xyz;
      vRefl = uReflMatrix * w;
      gl_Position = projectionMatrix * viewMatrix * w;
    }
  `;
  const lagoonCommon = /* glsl */ `
    #define FBM_OCTAVES ${quality.octaves}
    ${SKY_UNIFORMS}
    ${NOISE}
    ${SKY}
    ${SHORE_GLSL}
    uniform sampler2D uMap;
    uniform sampler2D uReflTex;
    uniform float uReflOn;
    uniform float uLagoonGlow;
    uniform vec3 uShallow;
    uniform float uElectric;
    uniform float uSunUp;
    varying vec3 vW;
    varying vec4 vRefl;
    vec3 lagoonNormal(vec2 p) {
      float t = uTime;
      vec2 g = vec2(0.0);
      g += vec2(0.8, 0.6) * cos(dot(p, vec2(0.8, 0.6)) * 1.7 + t * 1.3) * 0.05;
      g += vec2(-0.5, 0.86) * cos(dot(p, vec2(-0.5, 0.86)) * 2.6 + t * 1.7) * 0.035;
      g += vec2(0.2, -0.98) * cos(dot(p, vec2(0.2, -0.98)) * 4.1 + t * 2.3) * 0.02;
      g += vec2(-0.93, -0.36) * cos(dot(p, vec2(-0.93, -0.36)) * 6.3 + t * 2.9) * 0.012;
      return normalize(vec3(-g.x, 1.0, -g.y));
    }
    // The lagoon hands over to the open sea where the ring opens.
    void lagoonClip() {
      if (length(vW.xz) > shoreRadii(vW.xz).x - 0.6) discard;
    }
    float lagoonDepth() { return texture2D(uMap, (vW.xz + ${EXT}.0) / ${2 * EXT}.0).g * 2.0; }
  `;
  const lagoonMul = new THREE.ShaderMaterial({
    uniforms: lagoonUniforms,
    vertexShader: lagoonVert,
    fragmentShader: /* glsl */ `
      ${lagoonCommon}
      void main() {
        lagoonClip();
        vec3 N = lagoonNormal(vW.xz);
        vec3 V = normalize(cameraPosition - vW);
        float F = 0.02 + 0.98 * pow(clamp(1.0 - dot(N, V), 0.0, 1.0), 5.0);
        // Light that makes it down to the sand and back up through clear tropical water.
        float path = lagoonDepth() * (0.7 + 0.5 / max(V.y, 0.22));
        vec3 trans = exp(-path * vec3(2.4, 0.42, 0.46));
        trans = mix(trans, trans * (uShallow * 1.15 + 0.1), 0.35);
        gl_FragColor = vec4(clamp(trans, 0.0, 1.0) * (1.0 - F), 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.ZeroFactor,
  });
  const lagoonAdd = new THREE.ShaderMaterial({
    uniforms: lagoonUniforms,
    vertexShader: lagoonVert,
    fragmentShader: /* glsl */ `
      ${lagoonCommon}
      void main() {
        lagoonClip();
        vec3 N = lagoonNormal(vW.xz);
        vec3 V = normalize(cameraPosition - vW);
        float F = 0.02 + 0.98 * pow(clamp(1.0 - dot(N, V), 0.0, 1.0), 5.0);
        vec3 R = reflect(-V, N);
        R.y = abs(R.y);
        vec3 refl = skyColor(R, 1.0);
        if (uReflOn > 0.5) {
          vec4 rc = vRefl;
          rc.xy += N.xz * 0.35 * rc.w * 0.12;
          vec4 ro = texture2DProj(uReflTex, rc);
          refl = refl * (1.0 - ro.a) + ro.rgb;
        }
        float sv = sunVisibility();
        float spec = pow(max(dot(R, uSunDir), 0.0), 600.0) * 40.0 * sv;
        float depth = lagoonDepth();
        vec3 scatter = uShallow * (0.03 + 0.09 * uSunUp) * smoothstep(0.0, 0.8, depth);
        // Thin bright ring where the lagoon meets the ring's beach.
        vec2 sr = shoreRadii(vW.xz);
        float rr = length(vW.xz);
        float foam = smoothstep(sr.y - 0.9, sr.y + 0.05, rr) * (0.5 + 0.5 * vnoise(vW.xz * 3.0 + uTime * 0.6));
        vec3 glow = mix(vec3(1.0, 0.72, 0.25), vec3(0.45, 0.85, 1.0), uElectric) * uLagoonGlow * 0.35;
        vec3 col = refl * F + uSunColor * spec + scatter * (1.0 - F) + foam * (0.25 + 0.75 * uSunUp) * 0.5 + glow * (1.0 - F);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const lagoonGeo = new THREE.CircleGeometry(12.6, 160);
  lagoonGeo.rotateX(-Math.PI / 2);
  const lagoon1 = new THREE.Mesh(lagoonGeo, lagoonMul);
  const lagoon2 = new THREE.Mesh(lagoonGeo, lagoonAdd);
  lagoon1.renderOrder = 2;
  lagoon2.renderOrder = 3;
  group.add(lagoon1, lagoon2);

  // A black twin of the ring for the light-shaft occlusion pass.
  const occluder = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0x000000 }));

  const gold = new THREE.Color('#ffb511');
  const electric = new THREE.Color('#8fd8ff');
  return {
    group,
    lagoonMul,
    lagoonAdd,
    shore,
    occluder,
    clearing(x, z, r, k) {
      clearU.value.set(x, z, r, k);
    },
    update(st) {
      const mo = st.morph ?? { rise: 0, sink: 0, drain: 0, pan: 0, notes: 0 };
      timeU.value = st.time;
      terrainU.uCaust.value = st.caustics * (1 - mo.rise);
      // The ₿'s shoreline glows after dark, and in electric blue when the lightning charges it.
      // As the island turns into a pan the outline flares gold, then hands its light to the notes.
      const glow = st.coin * Math.max(1 - 0.85 * st.sunUp, st.electric);
      terrainU.uGlow.value = glow + (1.3 - glow) * smooth(0, 0.5, mo.pan) * (1 - mo.notes);
      (terrainU.uGlowColor.value as THREE.Color).copy(st.electric > 0.5 ? electric : gold).multiplyScalar(1.6);
      lightsU.value = st.islandGlow * (1 - mo.sink);
      sunU.value = (0.15 + 0.85 * st.sunUp) * (1 - mo.sink);
      group.position.y = PAN_RISE * mo.rise;
      terrainU.uRise.value = group.position.y;
      terrainU.uPan.value = mo.pan;
      terrainU.uNotes.value = mo.notes;
      terrainU.uDrain.value = mo.drain;
      sinkU.value = mo.sink;
      plantU.uTime.value = st.time;
      [walls, roofs, ...plantMeshes].forEach((m) => {
        m.visible = mo.sink < 0.999;
        m.castShadow = mo.sink < 0.01;
      });
      falls.visible = mist.visible = mo.sink < 0.6;
      lagoon1.position.y = lagoon2.position.y = -2.6 * mo.drain;
      lagoon1.visible = lagoon2.visible = mo.drain < 0.99;
      ring.castShadow = isle.castShadow = mo.pan < 0.01;
      occluder.visible = mo.pan < 0.01;
      occluder.position.y = group.position.y;
      lagoonUniforms.uLagoonGlow.value = st.lagoonGlow;
      lagoonUniforms.uElectric.value = st.electric;
      lagoonUniforms.uSunUp.value = st.sunUp;
    },
  };
}
