import * as THREE from 'three';
import { music, TRACK_WINDOWS } from '../../music';
import { KEYS, ORBIT_HANDOFF, mixSampled, sampleKey, type Sampled, type V3 } from '../timeline';
import { clamp01, lerp, smooth, type SetLook, type SetQuality } from './kit';

// Round 4: the island becomes the world, the world becomes One Love Bitcoin, then back down.
// The camera pulls up from the island at sunset like Google Earth zooming out, rises through a
// cloud deck into space with the sun on the Earth's limb, pulls back to the whole globe, which
// becomes the One Love Bitcoin logo: round 5 plays the real logo footage from the show's own intro
// over the Earth's disk (a match dissolve), then dives back through the clouds onto the island.
//
// The Earth is ray traced in one full-screen pass (exact sphere at any altitude, single-scattering
// atmosphere, NASA day and night maps, clouds drawn by a shader into two maps at load), so the
// same shader works 3 km above the sea and 22,000 km out. Units: one Earth radius.

const DEG = Math.PI / 180;
const RKM = 6371;
/** The island: open Caribbean Sea south of Hispaniola. */
const P_LAT = 16.0;
const P_LON = -74.0;
/** The sun at the island's sunset, as a geographic azimuth (the island world's az 92 maps here). */
const SUN_AZ = 250;

/** Orbit renders between these keys; at each edge it dissolves with the island world. */
export const ORBIT_IN: [number, number] = [4.555, 4.615];
export const ORBIT_OUT: [number, number] = [5.44, 5.5];

export interface OrbitLook extends SetLook {
  letterbox: number;
  streak: number;
}

/** Which worlds show at c: null outside the orbit window; m runs 0 (island) to 1 (orbit). */
export function orbitWindow(c: number): { m: number } | null {
  if (c <= ORBIT_IN[0] || c >= ORBIT_OUT[1]) return null;
  const k = (a: number, b: number) => {
    const t = clamp01((c - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  if (c < ORBIT_IN[1]) return { m: k(ORBIT_IN[0], ORBIT_IN[1]) };
  if (c > ORBIT_OUT[0]) return { m: 1 - k(ORBIT_OUT[0], ORBIT_OUT[1]) };
  return { m: 1 };
}

// ------------------------------------------------------------------ the island world's part

type IslandKey = [number, V3, V3, number];
// The rise: from the sunset shot, up and back, looking down toward the sun, into the cloud deck.
const RISE: IslandKey[] = [
  [4.47, [-48, 9, 16], [6, 2.5, 0], 24],
  [4.52, [-62, 46, 30], [10, 0, 2], 32],
  [4.57, [-52, 150, 40], [26, 0, 4], 40],
  [4.62, [-40, 235, 44], [40, 0, 6], 40],
];
// The end of the dive: out of the cloud base, down onto the hand-off frame.
const LAND: IslandKey[] = [
  [5.42, [-10, 300, 225], [0, 0, 12], 40],
  [5.5, [-4, 185, 190], [0, 0, 5], 40],
  [ORBIT_HANDOFF.c, ORBIT_HANDOFF.cam, ORBIT_HANDOFF.look, ORBIT_HANDOFF.fov],
];
const crs = (a: number, b: number, c: number, d: number, t: number) =>
  0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
function islandPath(keys: IslandKey[], c: number): { cam: V3; look: V3; fov: number } {
  const n = keys.length;
  let i = 0;
  while (i < n - 2 && c >= keys[i + 1][0]) i++;
  const t = clamp01((c - keys[i][0]) / (keys[i + 1][0] - keys[i][0]));
  const K = (j: number) => keys[Math.min(n - 1, Math.max(0, j))];
  const v = (f: 1 | 2): V3 => [0, 1, 2].map((x) => crs(K(i - 1)[f][x], K(i)[f][x], K(i + 1)[f][x], K(i + 2)[f][x], t)) as V3;
  const e = t * t * (3 - 2 * t);
  return { cam: v(1), look: v(2), fov: lerp(K(i)[3], K(i + 1)[3], e) };
}
const sunsetKey = sampleKey(KEYS[5]);

/** The island world's camera and light while the orbit sequence owns it (the rise, the landing). */
export function orbitIsland(c: number, s: Sampled): Sampled {
  driveFootage(c); // round 5: the logo footage loads as the film nears it and plays inside its window
  if (c > 4.2 && c <= 5.0) {
    // The storm has cleared: full sunset light (and clock) from before the camera leaves the
    // island until the emblem, so the header's time never runs backwards.
    const lit = { ...s, ...pickLight(mixSampled(s, sunsetKey, smooth(4.2, 4.45, c))) };
    if (c < 4.36 || c >= 4.65) return lit;
    const p = islandPath(RISE, Math.max(c, RISE[0][0]));
    const w = smooth(4.36, 4.47, c);
    const L = (a: V3, b: V3): V3 => [lerp(a[0], b[0], w), lerp(a[1], b[1], w), lerp(a[2], b[2], w)];
    return { ...lit, cam: L(s.cam, p.cam), look: L(s.look, p.look), fov: lerp(s.fov, p.fov, w), shift: s.shift * (1 - w) };
  }
  if (c > 5.4 && c <= ORBIT_HANDOFF.c) {
    const p = islandPath(LAND, c);
    return { ...s, cam: p.cam, look: p.look, fov: p.fov, shift: 0 };
  }
  return s;
}
function pickLight(s: Sampled): Partial<Sampled> {
  // the build's descend() owns the stack for c 4.5 to 5.6: keep its values
  const { cam: _c, look: _l, fov: _f, shift: _s, tall: _t, stack: _k, explode: _e, ...rest } = s;
  return rest;
}

// ------------------------------------------------------------------ geography

const v3 = () => new THREE.Vector3();
function unitLL(lat: number, lon: number, out = v3()) {
  const p = lat * DEG;
  const l = lon * DEG;
  return out.set(Math.cos(p) * Math.sin(l), Math.sin(p), Math.cos(p) * Math.cos(l));
}
function frameLL(lat: number, lon: number) {
  const p = lat * DEG;
  const l = lon * DEG;
  return {
    U: unitLL(lat, lon),
    E: new THREE.Vector3(Math.cos(l), 0, -Math.sin(l)),
    N: new THREE.Vector3(-Math.sin(p) * Math.sin(l), Math.cos(p), -Math.sin(p) * Math.cos(l)),
  };
}
/** The point distDeg away from (lat, lon) along a bearing. */
function dest(lat: number, lon: number, bearing: number, distDeg: number): [number, number] {
  const p1 = lat * DEG;
  const l1 = lon * DEG;
  const b = bearing * DEG;
  const d = distDeg * DEG;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [p2 / DEG, l2 / DEG];
}
const PF = frameLL(P_LAT, P_LON);

// Camera keys: [c, lat, lon, altitude km, heading deg, pitch deg, fov (16:9 vertical), roll deg].
type GeoKey = [number, number, number, number, number, number, number, number];
const rel = (b: number, d: number) => dest(P_LAT, P_LON, b, d);
const key = (c: number, ll: [number, number], alt: number, hd: number, pt: number, fov: number, roll = 0): GeoKey => [c, ll[0], ll[1], alt, hd, pt, fov, roll];
const AWAY = SUN_AZ - 180; // back along the sun's bearing: up and away from the sunset
const GEO: GeoKey[] = [
  // the island's rise, matched for the dissolve, inside the gap the cloud deck leaves over the island
  key(4.53, rel(30, 0.0095), 2.0, 225, -55, 40),
  key(4.555, rel(30, 0.009), 2.4, 223, -60, 40),
  key(4.585, rel(30, 0.0088), 2.9, 223, -64, 40),
  key(4.615, rel(30, 0.0088), 3.6, 224, -63, 40),
  // up out of the gap, tilting up to the deck and the sunset
  key(4.645, rel(40, 0.02), 6.2, 234, -36, 44),
  key(4.67, rel(70, 0.08), 9, 246, -12, 46),
  // over the deck toward the sunset, then the horizon curves and the sky goes black;
  // the camera drifts back so the sun stays on the limb
  key(4.7, rel(AWAY, 0.15), 15, 250, -8, 48),
  key(4.725, rel(AWAY, 0.9), 45, 253, -9, 48),
  key(4.75, rel(AWAY, 4.2), 165, 254, -13, 48),
  key(4.775, rel(AWAY, 14), 720, 255, -24, 48),
  key(4.805, rel(AWAY, 23.5), 1700, 256, -33, 46),
  key(4.835, rel(AWAY, 32), 3300, 258, -40, 44),
  // pull back and swing round to the day side: the whole globe
  key(4.88, [22, -63], 7400, 292, -72, 40),
  key(4.935, [16, -88], 20000, 340, -86, 32),
  // far out and long lens: the emblem reads flat, as in his artwork
  key(5.0, [13.5, -107], 108000, 360, -90.35, 14.4, -8),
  key(5.07, [13.5, -106.5], 100000, 360, -90.35, 14.6, -8),
  // the dive
  key(5.135, [14.6, -98], 16000, 376, -90, 30, -4),
  key(5.215, [15.5, -84], 3600, 402, -88, 36),
  key(5.285, [15.9, -76.4], 720, 442, -82, 40),
  key(5.34, rel(338, 0.12), 80, 485, -72, 42),
  key(5.395, rel(338, 0.05), 12, 508, -62, 42),
  // matched to the island world's landing for the dissolve (LAND)
  key(5.44, rel(340, 0.029), 4.05, 519.5, -52.7, 40),
  key(5.5, rel(339, 0.0256), 2.78, 519.2, -45, 40),
];

function sampleGeo(c: number) {
  const n = GEO.length;
  const x = Math.min(Math.max(c, GEO[0][0]), GEO[n - 1][0]);
  let i = 0;
  while (i < n - 2 && x >= GEO[i + 1][0]) i++;
  const t = clamp01((x - GEO[i][0]) / (GEO[i + 1][0] - GEO[i][0]));
  const K = (j: number) => GEO[Math.min(n - 1, Math.max(0, j))];
  const f = (j: number, map = (v: number) => v) => crs(map(K(i - 1)[j]), map(K(i)[j]), map(K(i + 1)[j]), map(K(i + 2)[j]), t);
  return { lat: f(1), lon: f(2), alt: Math.exp(f(3, Math.log)), hd: f(4), pt: Math.max(-100, f(5)), fov: f(6), roll: f(7) };
}

/** Sun elevation at the island: sunset for the rise and the emblem, twilight by the landing. */
const sunElAt = (c: number) => lerp(0.3, -1.2, smooth(5.2, 5.44, c));
function sunDir(el: number, out: THREE.Vector3) {
  const a = SUN_AZ * DEG;
  const e = el * DEG;
  return out
    .copy(PF.N)
    .multiplyScalar(Math.cos(e) * Math.cos(a))
    .addScaledVector(PF.E, Math.cos(e) * Math.sin(a))
    .addScaledVector(PF.U, Math.sin(e))
    .normalize();
}

// ------------------------------------------------------------------ shaders

const NOISE3 = /* glsl */ `
float h3(vec3 p) {
  uvec3 v = uvec3(ivec3(floor(p)) + ivec3(65536));
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z;
  return float(v.x) * (1.0 / 4294967296.0);
}
float n3(vec3 p) {
  vec3 i = floor(p); vec3 f = fract(p); vec3 u = f * f * (3.0 - 2.0 * f);
  float a = h3(i), b = h3(i + vec3(1, 0, 0)), c = h3(i + vec3(0, 1, 0)), d = h3(i + vec3(1, 1, 0));
  float e = h3(i + vec3(0, 0, 1)), g = h3(i + vec3(1, 0, 1)), k = h3(i + vec3(0, 1, 1)), l = h3(i + vec3(1, 1, 1));
  return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y), mix(mix(e, g, u.x), mix(k, l, u.x), u.y), u.z);
}
float fbm3(vec3 p, int oct) {
  float s = 0.0, a = 0.5, nrm = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= oct) break;
    s += a * n3(p); nrm += a; a *= 0.5; p = p * 2.03 + vec3(1.7, 9.2, 3.4);
  }
  return s / nrm;
}
`;

// Clouds for the whole Earth (equirectangular) and a sharper patch around the island, drawn once.
const CLOUD_FRAG = /* glsl */ `
precision highp float;
#define PI 3.14159265
${NOISE3}
uniform int uMode;
uniform vec3 uPE; uniform vec3 uPN; uniform vec3 uPU;
uniform float uExtent;
varying vec2 vUv;
float towers(vec3 dir) {
  vec3 q = dir * 6371.0 / 9.0;
  float s = 0.0, a = 0.5, nrm = 0.0;
  for (int i = 0; i < 4; i++) { float n = 1.0 - abs(2.0 * n3(q) - 1.0); s += a * n; nrm += a; a *= 0.55; q = q * 2.07 + 4.1; }
  return pow(s / nrm, 1.6);
}
float field(vec3 dir, int oct) {
  vec3 p = dir * 2.0;
  vec3 w = vec3(fbm3(p * 1.7 + vec3(1.7, 9.2, 3.1), 4), fbm3(p * 1.7 + vec3(8.3, 2.8, 5.6), 4), fbm3(p * 1.7 + vec3(4.4, 6.6, 0.9), 4)) - 0.5;
  vec3 q = (p + w * 0.95) * 4.2;
  float s = 0.0, a = 0.5, nrm = 0.0;
  for (int i = 0; i < 12; i++) {
    if (i >= oct) break;
    float n = n3(q);
    if (i >= 4) n = 1.0 - abs(2.0 * n - 1.0);
    s += a * n; nrm += a; a *= 0.58; q = q * 2.03 + vec3(3.1, 1.3, 7.7);
  }
  s /= nrm;
  float lat = dir.y;
  float cov = 0.46 + 0.17 * exp(-pow((lat - 0.1) / 0.1, 2.0)) - 0.12 * exp(-pow((abs(lat) - 0.42) / 0.14, 2.0)) + 0.14 * smoothstep(0.5, 0.85, abs(lat));
  // A sunset deck of cumulus over the island, thinning out with distance.
  float dk = acos(clamp(dot(dir, uPU), -1.0, 1.0)) * 6371.0;
  cov += 0.1 * exp(-dk * dk / (140.0 * 140.0)) + 0.06 * exp(-dk * dk / (700.0 * 700.0));
  // the gap over the island the camera rises out of and dives back into
  float hole = 1.0 - smoothstep(1.6, 4.2, dk + (fbm3(dir * 6371.0 / 2.0, 3) - 0.5) * 2.6);
  return smoothstep(1.0 - cov - 0.02, 1.0 - cov + 0.3, s) * (1.0 - hole);
}
void main() {
  vec3 dir;
  if (uMode == 0) {
    float lon = (vUv.x - 0.5) * 2.0 * PI;
    float lat = (vUv.y - 0.5) * PI;
    dir = vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
  } else {
    vec2 l = (vUv - 0.5) * uExtent;
    dir = normalize(uPU + (uPE * l.x + uPN * l.y) / 6371.0);
  }
  gl_FragColor = vec4(field(dir, uMode == 0 ? 7 : uMode == 1 ? 11 : 10), uMode == 1 ? towers(dir) : 0.5, 0.0, 1.0);
}
`;

const QUAD_VERT = /* glsl */ `
varying vec2 vNdc;
varying vec2 vUv;
void main() { vNdc = position.xy; vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const planetFrag = (atm: number, sunSteps: number, march: number, detail: number) => /* glsl */ `
precision highp float;
#define PI 3.14159265
#define RKM 6371.0
#define ATM_STEPS ${atm}
#define SUN_STEPS ${sunSteps}
#define MARCH ${march}
#define DETAIL ${detail}
${NOISE3}
uniform vec3 uCam; uniform float uAlt;
uniform mat4 uProjInv; uniform mat4 uCamWorld; uniform mat4 uViewProj;
uniform vec3 uSun; uniform float uSunI;
uniform sampler2D uDay; uniform sampler2D uNight; uniform sampler2D uCDay; uniform sampler2D uCNight;
uniform vec4 uHas;
uniform sampler2D uCloudG; uniform sampler2D uCloudL; uniform sampler2D uCloudR;
uniform vec3 uPE; uniform vec3 uPN; uniform vec3 uPU;
uniform vec3 uSeaZ; uniform vec3 uSeaH; uniform vec3 uSeaS; uniform vec3 uSeaG; uniform float uSeaMix;
uniform float uHero;
uniform float uLights; uniform float uTime; uniform float uStars; uniform float uLow; uniform float uHole; uniform float uCloudW; uniform float uBase; uniform float uFlare;
varying vec2 vNdc;

const float RA = 1.02;
const float HR = 0.0034;
const float HM = 0.0009;
const vec3 BR = vec3(13.5, 31.5, 77.0);
const float BM = 21.0;
#define BASE uBase // round 5: km; 2.6 on the dive, lower on the climb so it rises out over the cumulus
const float TOPMAX = 6.6;
const float EXT = 360.0;
const float EXTR = 3200.0;
const vec4 CBOX = vec4(-100.0, 0.0, -50.0, 35.0);

vec2 sph(vec3 o, vec3 d, float r) {
  float b = dot(o, d); float c = dot(o, o) - r * r; float h = b * b - c;
  if (h < 0.0) return vec2(1e9, -1e9);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}
vec2 sunDepth(vec3 x) {
  float b = dot(x, uSun); float c = dot(x, x) - 1.0;
  if (b < 0.0 && b * b - c > 0.0) return vec2(1e3);
  float L = max(sph(x, uSun, RA).y, 0.0);
  float ds = L / float(SUN_STEPS);
  vec2 od = vec2(0.0);
  for (int i = 0; i < SUN_STEPS; i++) {
    vec3 p = x + uSun * ds * (float(i) + 0.5);
    od += exp(-max(length(p) - 1.0, 0.0) / vec2(HR, HM));
  }
  return od * ds;
}
vec3 sunTrans(vec3 x) { vec2 od = sunDepth(x); return exp(-(BR * od.x + BM * 1.1 * od.y)); }
vec3 scatter(vec3 o, vec3 d, float tMax, out vec3 trans) {
  trans = vec3(1.0);
  vec2 a = sph(o, d, RA);
  float t0 = max(a.x, 0.0); float t1 = min(a.y, tMax);
  if (t1 <= t0) return vec3(0.0);
  float ds = (t1 - t0) / float(ATM_STEPS);
  vec2 odV = vec2(0.0); vec3 sR = vec3(0.0); vec3 sM = vec3(0.0);
  for (int i = 0; i < ATM_STEPS; i++) {
    vec3 x = o + d * (t0 + ds * (float(i) + 0.5));
    vec2 dn = exp(-max(length(x) - 1.0, 0.0) / vec2(HR, HM)) * ds;
    odV += dn * 0.5;
    vec2 odS = sunDepth(x);
    vec3 att = exp(-(BR * (odV.x + odS.x) + BM * 1.1 * (odV.y + odS.y)));
    odV += dn * 0.5;
    sR += att * dn.x; sM += att * dn.y;
  }
  trans = exp(-(BR * odV.x + BM * 1.1 * odV.y));
  float mu = dot(d, uSun);
  float g = 0.76, g2 = g * g;
  float pR = 0.0597 * (1.0 + mu * mu);
  float pM = 0.1194 * ((1.0 - g2) * (1.0 + mu * mu)) / ((2.0 + g2) * pow(1.0 + g2 - 2.0 * g * mu, 1.5));
  return uSunI * (sR * BR * pR + sM * BM * pM);
}
vec2 llOf(vec3 q) { return vec2(atan(q.x, q.z), asin(clamp(q.y, -1.0, 1.0))); }
vec2 localKm(vec3 q) { return vec2(dot(q, uPE), dot(q, uPN)) * RKM; }
float localW(vec3 q, vec2 l) { return (1.0 - smoothstep(EXT * 0.4, EXT * 0.5, max(abs(l.x), abs(l.y)))) * step(0.0, dot(q, uPU)); }
float regionW(vec3 q, vec2 l) { return (1.0 - smoothstep(EXTR * 0.38, EXTR * 0.5, max(abs(l.x), abs(l.y)))) * step(0.3, dot(q, uPU)); }
float gTow = 0.5;
float gFair = 0.0; // round 5: weight of the fair-weather cumulus round the island, set with the cover
float gFairTop = 0.0; // and the top of that cumulus, km
// round 5: fair-weather cumulus seen from high on the dive: separate round puffs, one in each jittered cell of
// two offset grids. .x is 0..1 across a puff (1 at its centre), .y the height of its dome above the base, km.
float hiPuff() { return smoothstep(22.0, 32.0, uAlt * RKM) * uHole; }
vec2 puffLayer(vec2 l, float g, float r0, float r1, float pr, float seed) {
  vec2 id = floor(l / g);
  vec2 f = l - (id + 0.5) * g;
  float r = mix(r0, r1, h3(vec3(id, seed + 2.0)));
  vec2 j = vec2(h3(vec3(id, seed)), h3(vec3(id, seed + 1.0))) - 0.5;
  float dd = length(f - j * max(g - 2.0 * r - 0.3, 0.0)) / r;
  dd *= 1.0 + (n3(vec3(l * 2.4, seed)) - 0.5) * 0.3 * (1.0 - smoothstep(60.0, 300.0, uAlt * RKM));
  float k = max(1.0 - dd * dd, 0.0) * step(h3(vec3(id, seed + 3.0)), pr);
  return vec2(k, 1.1 * r * sqrt(k));
}
vec2 puffs(vec2 l) {
  float pr = 0.3 + 0.4 * n3(vec3(l * 0.02, 9.0)) + 0.25 * (n3(vec3(l * 0.07, 4.0)) - 0.5);
  vec2 a = puffLayer(l, 4.5, 0.7, 1.6, pr, 11.0);
  vec2 b = puffLayer(mat2(0.8, -0.6, 0.6, 0.8) * l + 13.7, 3.1, 0.45, 1.05, pr * 0.85, 23.0);
  return a.y > b.y ? a : b;
}
// distance from p to the segment a-b (round 5: the clear paths of the climb and the dive)
float segD(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }
// Cloud cover at a direction from the Earth's centre, for the march (no derivatives).
float coverLod(vec3 q, float near) {
  vec2 ll = llOf(q);
  float g = textureLod(uCloudG, vec2(ll.x / (2.0 * PI) + 0.5, ll.y / PI + 0.5), 0.0).r;
  vec2 l = localKm(q);
  float w = localW(q, l);
  g = mix(g, textureLod(uCloudR, l / EXTR + 0.5, 0.0).r, regionW(q, l));
  vec2 lc = textureLod(uCloudL, l / EXT + 0.5, 0.0).rg;
  float c = mix(g, lc.r, w);
  #if DETAIL > 0
  // round 5: fair-weather cumulus round the island, so the climb and the dive pass real clouds:
  // rounded cells a few kilometres across with gaps down to the sea, flat bases and domed tops,
  // a small clear hole over the island and narrow clear paths for the climb and the dive (so the
  // camera passes between clouds, never through one), merging into a thin band far off.
  vec3 qb = vec3(l, 0.0);
  float cell = n3(qb * 0.45) * 0.62 + n3(qb * 1.1 + vec3(5.1, 1.7, 3.0)) * 0.28 + (n3(qb * 2.7 + vec3(2.3, 7.1, 1.0)) - 0.5) * 0.1 * (1.0 - smoothstep(40.0, 200.0, uAlt * RKM)) + 0.05;
  cell = cell * 0.6 + n3(qb * 0.09 + vec3(3.3, 8.1, 5.0)) * 0.4; // cells gather in clusters ten km or so across
  float patchy = n3(vec3(l * 0.02, 9.0)); // fields and clearings some tens of km across
  float dome = smoothstep(0.44 + 0.16 * patchy, 0.7 + 0.12 * patchy, cell);
  // the climb rises up a tight shaft, so cloud walls pass close by; the dive keeps a wider lane to the island
  float dS = segD(l, vec2(0.5, 0.87), vec2(1.43, 1.7));
  dome *= smoothstep(0.0, 0.5, dS - 0.22); // straight below the climb, open water (it mirrors the low sky)
  // the shaft is a hole in a cloud: its walls stay close round the climb, so sunlit cloud passes by
  dome = max(dome, smoothstep(0.3, 0.55, dS) * (1.0 - smoothstep(0.8, 1.5, dS)) * smoothstep(0.32, 0.58, cell) * (1.0 - uHole));
  float lane = mix(1.0, smoothstep(0.0, 0.9, min(length(l) - 0.8, segD(l, vec2(-1.02, 2.66), vec2(-2.08, 5.15)) - 0.7)), uHole);
  dome *= lane;
  // from high on the dive the cumulus are separate round puffs with soft edges
  float hiP = hiPuff();
  float topP = BASE;
  if (hiP > 0.001) {
    vec2 pf = puffs(l);
    dome = mix(dome, pf.x * lane, hiP);
    topP = BASE - 0.1 + pf.y;
  }
  gFair = 1.0 - smoothstep(0.0, 1.0, (length(l) - 240.0) / 260.0 + (n3(vec3(l * 0.008, 2.0)) - 0.5) * 0.9);
  gFairTop = mix(mix(BASE + 0.5, BASE - 0.15 + (1.3 + 1.6 * mix(0.5, lc.g, w)) * sqrt(dome), near), topP, hiP);
  c = mix(c, mix(0.08, dome * 0.7, near), gFair);
  #endif
  gTow = mix(0.5, lc.g, w);
  return c;
}
float topOf(float c) { return mix(BASE + 0.3 + (0.6 + 3.4 * gTow) * pow(clamp(c, 0.0, 1.0), 0.7), gFairTop, gFair); }
float occAt(vec3 x, float near) {
  float a = (length(x) - 1.0) * RKM;
  if (a < BASE - 0.2 || a > TOPMAX) return 0.0;
  float c = coverLod(normalize(x), near);
  return smoothstep(0.0, 0.45, topOf(c) - a) * smoothstep(0.0, 0.35, a - BASE + 0.2) * smoothstep(0.04, 0.16, c);
}

void main() {
  vec4 vv = uProjInv * vec4(vNdc, 1.0, 1.0);
  vec3 d = normalize(mat3(uCamWorld) * normalize(vv.xyz / vv.w));
  vec3 o = uCam;
  float b = dot(o, d);
  float disc = b * b - uAlt * (2.0 + uAlt);
  float tG = -b - sqrt(max(disc, 0.0));
  bool hit = disc > 0.0 && tG > 0.0;
  // A point on the sphere for every pixel, so texture derivatives exist everywhere.
  vec3 p = hit ? o + d * tG : normalize(o + d * max(-b, 0.0));
  vec2 ll = llOf(p);
  vec2 uv = vec2(ll.x / (2.0 * PI) + 0.5, ll.y / PI + 0.5);
  vec2 uv2 = vec2(fract(uv.x + 0.5) - 0.5, uv.y);
  vec2 dx1 = dFdx(uv), dy1 = dFdy(uv), dx2 = dFdx(uv2), dy2 = dFdy(uv2);
  bool seam = abs(dx2.x) + abs(dy2.x) < abs(dx1.x) + abs(dy1.x) - 1e-7;
  vec2 gx = seam ? dx2 : dx1; vec2 gy = seam ? dy2 : dy1;
  vec2 deg = ll / (PI / 180.0);
  vec2 uvc = vec2((deg.x - CBOX.x) / (CBOX.z - CBOX.x), (deg.y - CBOX.y) / (CBOX.w - CBOX.y));
  float inC = uHas.z * smoothstep(0.0, 0.03, uvc.x) * smoothstep(1.0, 0.97, uvc.x) * smoothstep(0.0, 0.04, uvc.y) * smoothstep(1.0, 0.96, uvc.y);
  vec2 cgx = dFdx(uvc), cgy = dFdy(uvc);
  vec3 alb = uHas.x > 0.5 ? textureGrad(uDay, uv, gx, gy).rgb : vec3(0.004, 0.012, 0.04);
  vec3 albC = textureGrad(uCDay, uvc, cgx, cgy).rgb;
  alb = mix(alb, albC, inC);
  float ngt = uHas.y > 0.5 ? textureGrad(uNight, uv, gx, gy).r : 0.0;
  ngt = mix(ngt, textureGrad(uCNight, uvc, cgx, cgy).r, inC * uHas.w);
  // clouds seen from above: cover, relief and the shadow they throw
  vec2 lk = localKm(p);
  float wl = localW(p, lk);
  float cg = textureGrad(uCloudG, uv, gx, gy).r;
  cg = mix(cg, texture2D(uCloudR, lk / EXTR + 0.5).r, regionW(p, lk));
  float cl = texture2D(uCloudL, lk / EXT + 0.5).r;
  float cov = mix(cg, cl, wl);
  float foot = length(fwidth(p)) * RKM;
  cov += ((n3(p * 260.0) - 0.5) * 0.22 + (n3(p * 700.0 + 3.0) - 0.5) * 0.12) * (1.0 - smoothstep(4.0, 30.0, foot));
  float hgt = cov * 6.0 / RKM * 2.5;
  vec3 dpx = dFdx(p), dpy = dFdy(p);
  vec3 r1 = cross(dpy, p), r2 = cross(p, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (dFdx(hgt) * r1 + dFdy(hgt) * r2);
  vec3 nb = normalize(abs(det) * p - grad);
  vec3 sT = uSun - p * dot(uSun, p);
  vec3 ps = normalize(p + sT * min(5.0 / RKM / max(dot(uSun, p), 0.07), 0.006));
  vec2 lls = llOf(ps);
  float csh = textureGrad(uCloudG, vec2(lls.x / (2.0 * PI) + 0.5, lls.y / PI + 0.5), gx, gy).r;
  vec2 lks = localKm(ps);
  csh = mix(csh, texture2D(uCloudR, lks / EXTR + 0.5).r, regionW(ps, lks));
  csh = mix(csh, texture2D(uCloudL, lks / EXT + 0.5).r, localW(ps, lks));

  vec3 T;
  vec3 col;
  vec3 ins = scatter(o, d, hit ? tG : 1e9, T);
  float altKm = uAlt * RKM;
  float depth = 1.0;
  if (hit) {
    vec3 V = -d;
    float mu = dot(p, uSun);
    float water = smoothstep(1.3, 2.0, alb.b / max(alb.r, 0.0004)) * (1.0 - smoothstep(0.04, 0.1, alb.g));
    alb = mix(alb * 1.15, alb * vec3(0.9, 1.0, 1.15), water);
    vec3 Ts = sunTrans(p * (1.0 + 0.05 / RKM));
    vec3 E = uSunI * Ts * max(mu, 0.0);
    float shade = 1.0 - 0.72 * smoothstep(0.1, 0.6, csh) * (1.0 - uLow * 0.5);
    col = alb * E * shade / PI;
    // sun glint on the sea, rougher from orbit, finer from low down
    vec3 Hh = normalize(uSun + V);
    vec3 nw = p;
    if (uLow > 0.01) {
      // round 5: swell, chop and ripples, each fading out before it gets too fine for the pixel
      float fw = max(length(dFdx(lk)) + length(dFdy(lk)), 1e-5);
      // crests run long across the wind (from the east-north-east), so the noise is stretched along them
      vec2 ax = vec2(0.8, 0.6), ac = vec2(-0.6, 0.8);
      vec2 wl = vec2(dot(lk, ax) * 0.6, dot(lk, ac));
      vec3 w3 = vec3(wl * 2.2, uTime * 0.3);
      vec2 sl = (ac * (n3(w3) - 0.5) + ax * (n3(w3 + 7.3) - 0.5) * 0.35) * 0.2;
      w3 = vec3(wl * 9.0 + 17.0, uTime * 0.55);
      sl += (ac * (n3(w3) - 0.5) + ax * (n3(w3 + 7.3) - 0.5) * 0.35) * 0.3 * (1.0 - smoothstep(0.08, 0.35, fw * 9.0));
      w3 = vec3(wl * 34.0 + 31.0, uTime * 0.8);
      sl += (ac * (n3(w3) - 0.5) + ax * (n3(w3 + 7.3) - 0.5) * 0.35) * 0.26 * (1.0 - smoothstep(0.08, 0.35, fw * 34.0));
      nw = normalize(p + (uPE * sl.x + uPN * sl.y) * uLow);
    }
    float nh = max(dot(nw, Hh), 0.0);
    float a2 = mix(0.03, 0.008, uLow);
    float Dg = a2 / (PI * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0));
    float F = 0.02 + 0.98 * pow(1.0 - max(dot(V, Hh), 0.0), 5.0);
    col += water * Dg * F * 0.9 / max(dot(p, V), 0.08) * E * shade;
    col += alb * uSunI * 0.04 * vec3(0.5, 0.7, 1.0) * smoothstep(-0.1, 0.4, mu);
    // the sea mirrors the sky: orange toward the low sun's horizon, violet overhead
    vec3 rd = reflect(d, nw);
    float Fv = 0.02 + 0.98 * pow(1.0 - max(dot(nw, V), 0.0), 5.0);
    col += water * Fv * uSunI * 0.07 * mix(vec3(0.2, 0.26, 0.5), vec3(1.0, 0.46, 0.2), pow(1.0 - abs(dot(rd, p)), 4.0) * (0.5 + 0.5 * max(dot(rd, uSun), 0.0))) * smoothstep(-0.15, 0.12, mu) * shade;
    // low down, the sea takes the island world's sky so the two worlds meet in the dissolves
    // round 5: under the climb the water mirrors mostly the bright low sky, so straight down is no dark zenith blot
    vec3 seaSky = mix(uSeaZ, uSeaH, min(mix(0.3, 0.7, step(uBase, 1.0)) + 0.7 * pow(1.0 - abs(dot(rd, p)), 2.0), 1.0)) + uSeaG * pow(max(dot(rd, uSun), 0.0), 2.0) * 0.9;
    // round 5: a facet that mirrors lower sky is brighter, one that mirrors the zenith darker, so the waves read;
    // the sun glints on them when the view looks into the light
    float qa = pow(1.0 - abs(dot(rd, p)), 1.5), q0 = pow(1.0 - abs(dot(reflect(d, p), p)), 1.5);
    seaSky *= clamp(1.0 + 2.4 * (qa - q0), 0.45, 1.7);
    seaSky += uSeaS * pow(max(dot(rd, uSun), 0.0), 500.0) * 5.0 * smoothstep(-0.02, 0.03, dot(p, uSun));
    col = mix(col, seaSky * (0.55 + 0.45 * shade) * (1.0 - 0.3 * step(uBase, 1.0) * uLow), water * uSeaMix); // a darker sea under the climb's clouds
    // round 5: from high on the dive each puff throws its shadow on the sea, away from the low sun, and the
    // open water between them keeps a warm sheen toward the sun
    float hiPs = hiPuff() * uCloudW;
    if (hiPs > 0.001) {
      vec2 sdir = normalize(vec2(dot(uSun, uPE), dot(uSun, uPN)) + 1e-5);
      float shd = smoothstep(0.0, 0.45, max(puffs(lk + sdir * 1.3).x, puffs(lk + sdir * 2.6).x * 0.8)) * water;
      float sheen = smoothstep(-0.1, 0.7, dot(reflect(d, nw), uSun));
      col += water * mix(uSeaG, vec3(1.0, 0.92, 0.85), 0.4) * 0.1 * sheen * hiPs * (1.0 - shd);
      col *= 1.0 - 0.6 * shd * hiPs;
    }
    // the lights come on along the night side
    float nightSide = 1.0 - smoothstep(-0.14, 0.02, mu);
    float lit = max(ngt - 0.03, 0.0) * 2.2;
    float flick = step(h3(vec3(floor(uv * vec2(4096.0, 2048.0)), 3.0)), uLights * 1.25 - 0.15 + nightSide * 0.1);
    vec3 cityCol = vec3(1.0, 0.6, 0.27) * lit * nightSide * flick * (1.0 - 0.75 * smoothstep(0.1, 0.6, cov));
    // clouds as a lit layer from orbit
    float ca = smoothstep(0.08, 0.8, cov) * 0.94 * (1.0 - uCloudW);
    vec3 Tc = sunTrans(p * (1.0 + 5.0 / RKM));
    float lam = max(dot(nb, uSun), 0.0);
    vec3 cloudCol = vec3(0.92) * uSunI * Tc * (0.1 + 0.9 * lam) / PI + vec3(0.3, 0.42, 0.7) * uSunI * 0.035 * smoothstep(-0.2, 0.3, mu);
    col = mix(col, cloudCol, ca) + cityCol;
    // the logo's globe: vivid and lit all round, as in his artwork
    vec3 vivid = mix(pow(alb, vec3(0.8)) * 2.4, vec3(0.012, 0.07, 0.42) * (0.75 + 12.0 * alb.b), water);
    vivid = mix(vivid, vec3(1.1), smoothstep(0.08, 0.8, cov) * 0.95);
    col = mix(col, vivid, uHero * 0.85);
    vec4 cp = uViewProj * vec4(p, 1.0);
    depth = clamp(cp.z / cp.w * 0.5 + 0.5, 0.0, 1.0);
    col = col * mix(T, vec3(1.0), uHero * 0.7) + ins * (1.0 - 0.6 * uHero);
  } else {
    col = ins;
    float ca = dot(d, uSun);
    float disk = smoothstep(0.999905, 0.99993, ca);
    col += T * uSunI * 22.0 * disk;
    col += T * uSunI * (0.25 * pow(max(ca, 0.0), 5000.0) + 0.012 * pow(max(ca, 0.0), 300.0)) * uFlare;
    // a starburst when the sun sits on the limb
    vec3 sx = normalize(cross(uSun, vec3(0.0, 1.0, 0.0)));
    vec3 sy = cross(sx, uSun);
    vec2 sp = vec2(dot(d, sx), dot(d, sy));
    float ang = atan(sp.y, sp.x);
    float rad = length(sp);
    float spikes = pow(abs(cos(ang * 3.0)), 90.0) + 0.6 * pow(abs(cos(ang * 3.0 + 0.52)), 160.0);
    col += T * uSunI * spikes * 0.05 * exp(-rad * 40.0) * step(0.0, ca) * uFlare;
    // stars, above the air
    vec3 sd = d * 430.0;
    vec3 cell = floor(sd);
    float hs = h3(cell);
    vec3 cen = cell + 0.5 + (vec3(h3(cell + 3.1), h3(cell + 5.7), h3(cell + 9.3)) - 0.5) * 0.6;
    float st = step(0.984, hs) * smoothstep(0.36, 0.0, length(sd - cen)) * (0.25 + 3.0 * pow(h3(cell + 1.9), 8.0));
    float sky = dot(ins, vec3(0.3, 0.5, 0.2));
    col += st * vec3(0.85, 0.9, 1.0) * uStars * (1.0 - smoothstep(0.02, 0.15, sky));
  }

  // the cloud deck from inside and just above it: a height-field march
  if (uCloudW > 0.01) {
    float tEnd = hit ? tG : 1e9;
    vec2 it = sph(o, d, 1.0 + TOPMAX / RKM);
    vec2 ib = sph(o, d, 1.0 + (BASE - 0.2) / RKM);
    float t0, t1;
    if (altKm > TOPMAX) { t0 = it.x; t1 = ib.x > 0.0 ? ib.x : it.y; }
    else if (altKm > BASE - 0.2) { t0 = 0.0; t1 = ib.x > 0.0 ? ib.x : it.y; }
    else { t0 = ib.y; t1 = it.y; }
    t0 = max(t0, 0.0);
    t1 = min(min(t1, tEnd), t0 + 300.0 / RKM);
    if (t1 > t0 && t1 > 0.0) {
      float jit = h3(vec3(gl_FragCoord.xy, floor(uTime * 30.0)));
      vec3 acc = vec3(0.0);
      float tr = 1.0;
      float tHit = -1.0;
      vec3 x0 = o + d * t0;
      vec3 sunC = sunTrans(normalize(x0) * (1.0 + (BASE + 2.0) / RKM)) * uSunI / PI;
      vec3 amb = mix(vec3(0.3, 0.38, 0.62) * uSunI * 0.035, (uSeaZ + uSeaH) * 0.55, uSeaMix) + sunC * 0.05;
      float prev = t0;
      float hiS = smoothstep(30.0, 250.0, uAlt * RKM); // from high up the cloud edges are soft and thin
      float hiP = hiPuff();
      for (int i = 1; i <= MARCH; i++) {
        float f = (float(i) - 1.0 + jit) / float(MARCH);
        float t = mix(t0, t1, f * f);
        vec3 x = o + d * t;
        float distKm = (t - t0) * RKM + min(t0 * RKM, 12.0); // air distance: from high up only the last few km are thick air
        float near = 1.0 - smoothstep(8.0, 90.0, distKm);
        float a = (length(x) - 1.0) * RKM;
        vec3 q = normalize(x);
        float c = coverLod(q, near);
        float top = topOf(c);
        // round 5: firm tops and a denser body near the camera, so each cloud has a surface
        float occ = smoothstep(0.0, mix(0.18, 0.45, hiP), top - a) * smoothstep(0.0, 0.3, a - BASE + 0.2) * smoothstep(0.03, mix(0.12, 0.45, max(hiS, hiP)), c);
        // round 5: close by, a cloud breaks into puffs and wisps with sunlit edges instead of a smooth wall
        if (near > 0.4 && occ > 0.001 && hiP < 0.5) {
          vec3 xk = vec3(localKm(q), a);
          float er = n3(xk * 5.0) * 0.6 + n3(xk * 14.0 + 3.1) * 0.4;
          occ *= smoothstep(0.25, 0.65, er + occ * 0.35);
        }
        float dt = (t - prev) * RKM;
        prev = t;
        if (occ > 0.001) {
          float alpha = 1.0 - exp(-occ * mix(9.0, 2.2, smoothstep(5.0, 70.0, distKm)) * mix(1.0, 0.45, hiS) * mix(1.0, 0.35, hiP) * dt); // puffs: soft, translucent edges
          float hf = clamp((a - BASE) / max(top - BASE, 0.3), 0.0, 1.0);
          float vis = 1.0 - 0.82 * occAt(x + uSun * (0.7 / RKM) + q * (0.08 / RKM), near);
          float fwd = 1.0 + 1.6 * pow(max(dot(d, uSun), 0.0), 8.0);
          // the sunset sky lights the sides that face it, so the deck keeps its shape after sundown
          vec3 glow = uSeaG * (0.35 + 0.55 * step(BASE, 1.0)) * vis; // the climb's low cumulus catch more of the glow
          // the shaded sides keep skylight and light scattered through the cloud, as real cumulus do
          vec3 lc = sunC * (0.05 + 0.95 * vis) * mix(0.3 + 0.7 * hf, 0.1 + 0.9 * hf * hf, hiP) * fwd * 1.1 + (amb * mix(0.5 + 0.5 * hf, 0.35 + 0.65 * hf, hiP) * 1.5 + glow) * (0.7 + 0.3 * vis)
            + uSeaH * 0.3 * step(BASE, 1.0) * (1.0 - 0.5 * vis); // the climb's shaded cloud keeps a warm fill from the sunset sky
          float haze = 1.0 - exp(-distKm / 110.0);
          lc = mix(lc, ins / max(1.0 - dot(T, vec3(0.333)), 0.25) * 0.6, haze * 0.7);
          acc += tr * alpha * lc;
          if (tHit < 0.0 && alpha > 0.2) tHit = t;
          tr *= 1.0 - alpha;
          if (tr < 0.02) break;
        }
      }
      col = mix(col, acc / max(1.0 - tr, 1e-3), (1.0 - tr) * uCloudW);
      if (tHit > 0.0 && uCloudW > 0.5) {
        vec4 cp = uViewProj * vec4(o + d * tHit, 1.0);
        depth = clamp(cp.z / cp.w * 0.5 + 0.5, 0.0, 1.0);
      }
    }
  }
  gl_FragColor = vec4(max(col, 0.0), 1.0);
  gl_FragDepth = depth;
}
`;

// ------------------------------------------------------------------ the One Love Bitcoin footage

// Round 5: the real logo, from the intro of the show's S4 E1 on its YouTube channel. One turn of the
// spin (225 frames at 30 fps; the 0.6 s the intro hides under a glitch is bridged), enhanced to 2x
// with Apple's on-device super resolution, then keyed over space here. The file starts where the
// theme's top falls in the turn, so footage and theme start together and keep the intro's timing.
const OLB_TURN = 7.5;
/** The footage frame and its globe (centre and radius), in pixels of the 672 x 580 source crop. */
const OLB_SRC = { w: 672, h: 580, x: 336, y: 293, r: 215 };
/** A frame with the ₿ facing front, for stills. */
const OLB_STILL_T = 5.77;
/** How much of the footage shows: it dissolves in over the Earth, then out again for the dive. */
const footageOn = (c: number) => smooth(4.952, 4.99, c) * (1 - smooth(5.068, 5.1, c));

let vid: HTMLVideoElement | null = null;
let vidFrame = false;
let vidSmall = false;
let wasIn = false;
let playHold = 0;
const isStill = () => /[?&]shot=/.test(location.search);

/** The video element, created (and fetched) the first time the film nears the orbit. */
function footage(): HTMLVideoElement {
  if (vid) return vid;
  const v = document.createElement('video');
  v.muted = true;
  v.defaultMuted = true;
  v.playsInline = true;
  v.loop = true;
  v.preload = 'auto';
  v.setAttribute('muted', '');
  v.setAttribute('playsinline', '');
  const phone = Math.min(window.screen.width, window.screen.height) < 700;
  const src = vidSmall || phone ? 'video/olb-720.mp4' : 'video/olb-1080.mp4';
  v.addEventListener('loadeddata', () => (vidFrame = true));
  if (isStill()) v.addEventListener('loadedmetadata', () => (v.currentTime = OLB_STILL_T), { once: true });
  // fetched whole into a blob, so seeking (the theme sync, stills) works on any server
  const use = (u: string) => {
    v.src = u;
    v.load();
  };
  fetch(src)
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
    .then((b) => use(URL.createObjectURL(b)))
    .catch(() => use(src));
  vid = v;
  if (isStill() || location.search.includes('debug')) (window as unknown as { __olbVid?: HTMLVideoElement }).__olbVid = v;
  return v;
}

function driveFootage(c: number) {
  if (c > 3.9 && c < 5.7) footage();
  if (!vid || isStill()) return;
  const [a, , , b] = TRACK_WINDOWS.olb;
  const inside = c > a && c < b;
  // from its top each time the film enters the theme's window, so the two start together
  if (inside && !wasIn && vid.readyState >= 1) vid.currentTime = 0;
  wasIn = inside;
  if (!inside) {
    if (!vid.paused) vid.pause();
    return;
  }
  const now = performance.now();
  if (vid.paused && now > playHold) {
    playHold = now + 1500;
    void vid.play().catch(() => undefined);
  }
  // while the theme plays, keep the turn on its beat (read the clock, never write it)
  const tr = music.get('olb');
  if (tr && tr.playing() && !vid.seeking && vid.readyState >= 2) {
    const want = tr.time() % OLB_TURN;
    let d = vid.currentTime - want;
    if (d > OLB_TURN / 2) d -= OLB_TURN;
    if (d < -OLB_TURN / 2) d += OLB_TURN;
    if (Math.abs(d) > 0.25) vid.currentTime = want;
  }
}

/** Stills: resolves once the footage's still frame is decoded (or after a few seconds). */
export function orbitStillReady(c: number): Promise<void> {
  if (footageOn(c) <= 0) return Promise.resolve();
  const v = footage();
  return new Promise((res) => {
    const give = window.setTimeout(res, 6000);
    const check = () => {
      if (v.readyState >= 2 && !v.seeking && Math.abs(v.currentTime - OLB_STILL_T) < 0.05) {
        window.clearTimeout(give);
        window.setTimeout(res, 150); // a frame or two for the texture upload
      } else window.setTimeout(check, 50);
    };
    check();
  });
}

// A billboard on the Earth's centre, sized so the footage's globe lies on the Earth's disk.
const FOOT_VERT = /* glsl */ `
uniform float uLimb; uniform vec4 uRect;
varying vec2 vUv; varying vec2 vP;
void main() {
  vUv = uv;
  vP = vec2(mix(uRect.x, uRect.y, uv.x), mix(uRect.z, uRect.w, uv.y));
  vec4 mv = viewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mv.xy += vP * uLimb;
  gl_Position = projectionMatrix * mv;
}
`;
// The key: the footage was drawn over black, so its colour is already premultiplied; alpha comes
// from its brightness, solid over the globe, and the frame's edges feather away to nothing.
const FOOT_FRAG = /* glsl */ `
uniform sampler2D uVid; uniform float uOn; uniform float uGain; uniform float uSat;
varying vec2 vUv; varying vec2 vP;
void main() {
  vec3 c = texture2D(uVid, vUv).rgb;
  float l = max(c.r, max(c.g, c.b));
  float a = smoothstep(0.002, 0.06, l);
  a = max(a, 1.0 - smoothstep(0.95, 0.995, length(vP)));
  vec2 e2 = smoothstep(vec2(0.0), vec2(0.06), vUv) * smoothstep(vec2(1.0), vec2(0.94), vUv);
  float e = e2.x * e2.y * uOn;
  vec3 g = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, uSat) * uGain;
  gl_FragColor = vec4(max(g, 0.0) * e, a * e);
}
`;

export interface OrbitSet {
  readonly name: string;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  update(c: number, time: number, dt: number, aspect: number, s: Sampled): OrbitLook;
  prepare(renderer: THREE.WebGLRenderer): void;
  /** Uploads one loaded Earth texture to the GPU; false when none is waiting. */
  uploadNext(renderer: THREE.WebGLRenderer): boolean;
  /** Every Earth texture has arrived (or failed) and none waits for its upload. */
  texturesReady(): boolean;
  /** Starts fetching the One Love footage ahead of its scene. */
  preloadFootage(): void;
  resize(w: number, h: number): void;
  dispose(): void;
}

export function createOrbit(renderer: THREE.WebGLRenderer, quality: SetQuality): OrbitSet {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.002, 80);
  scene.add(camera);
  const tier = quality.tier;
  const big = tier === 'high';

  // ---- textures (load in the background; the shader has a plain fallback)
  const loader = new THREE.TextureLoader();
  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blank.needsUpdate = true;
  const has = new THREE.Vector4(0, 0, 0, 0);
  const U: Record<string, THREE.IUniform> = {
    uCam: { value: new THREE.Vector3() },
    uAlt: { value: 0.001 },
    uProjInv: { value: new THREE.Matrix4() },
    uCamWorld: { value: new THREE.Matrix4() },
    uViewProj: { value: new THREE.Matrix4() },
    uSun: { value: new THREE.Vector3(0, 0, 1) },
    uSunI: { value: 4.2 },
    uDay: { value: blank },
    uNight: { value: blank },
    uCDay: { value: blank },
    uCNight: { value: blank },
    uHas: { value: has },
    uCloudG: { value: blank },
    uCloudL: { value: blank },
    uCloudR: { value: blank },
    uPE: { value: PF.E.clone() },
    uPN: { value: PF.N.clone() },
    uPU: { value: PF.U.clone() },
    uSeaZ: { value: new THREE.Vector3() },
    uSeaH: { value: new THREE.Vector3() },
    uSeaS: { value: new THREE.Vector3() },
    uSeaG: { value: new THREE.Vector3() },
    uSeaMix: { value: 0 },
    uHero: { value: 0 },
    uLights: { value: 0 },
    uTime: { value: 0 },
    uStars: { value: 0 },
    uLow: { value: 1 },
    uHole: { value: 0 }, // round 5: 1 on the dive, which keeps a clear lane to the island
    uCloudW: { value: 0 }, // round 5: weight of the cloud march (the dive shows it from higher up)
    uBase: { value: 2.6 }, // round 5: cloud base, km
    uFlare: { value: 1 },
  };
  const textures: THREE.Texture[] = [];
  const pending: THREE.Texture[] = [];
  let settled = 0;
  const load = (file: string, slot: string, flag: 'x' | 'y' | 'z' | 'w', srgb = true) =>
    loader.load(
      file,
      (t) => {
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = big ? 8 : 4;
      t.wrapS = slot === 'uDay' || slot === 'uNight' ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      U[slot].value = t;
      has[flag] = 1;
      textures.push(t);
      // The film uploads it while the picture holds still (uploadNext), so neither the first
      // look at the globe nor a move waits on the GPU. Safari has no idle callback, and a timed
      // upload there landed mid-move on his iPhone (round 6).
      pending.push(t);
      settled++;
      },
      undefined,
      () => settled++,
    );
  load(big ? 'textures/earth-day-4k.jpg' : 'textures/earth-day-2k.jpg', 'uDay', 'x');
  load(big ? 'textures/earth-night-4k.jpg' : 'textures/earth-night-2k.jpg', 'uNight', 'y');
  load(big ? 'textures/carib-day.jpg' : 'textures/carib-day-2k.jpg', 'uCDay', 'z');
  load('textures/carib-night.jpg', 'uCNight', 'w');

  // ---- the Earth, ray traced in one pass that also writes depth for the emblem
  const steps = tier === 'high' ? [12, 4, 40, 1] : tier === 'medium' ? [8, 3, 24, 1] : [6, 2, 14, 0];
  const planet = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({ uniforms: U, vertexShader: QUAD_VERT, fragmentShader: planetFrag(steps[0], steps[1], steps[2], steps[3]), depthWrite: true, depthTest: true, depthFunc: THREE.AlwaysDepth }),
  );
  planet.frustumCulled = false;
  planet.renderOrder = -100;
  scene.add(planet);

  // ---- clouds drawn once into two maps
  const gW = big ? 2048 : 1024;
  const cloudG = new THREE.WebGLRenderTarget(gW, gW / 2, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, depthBuffer: false });
  const lW = tier === 'low' ? 512 : 1024;
  const mip = { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false } as const;
  const cloudL = new THREE.WebGLRenderTarget(lW, lW, mip);
  const cloudR = new THREE.WebGLRenderTarget(tier === 'low' ? 768 : 1024, tier === 'low' ? 768 : 1024, mip);
  const cloudU = { uMode: { value: 0 }, uPE: U.uPE, uPN: U.uPN, uPU: U.uPU, uExtent: { value: 360 } };
  const cloudScene = new THREE.Scene();
  const cloudQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: cloudU, vertexShader: QUAD_VERT, fragmentShader: CLOUD_FRAG, depthTest: false, depthWrite: false }));
  cloudQuad.frustumCulled = false;
  cloudScene.add(cloudQuad);
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  let cloudsReady = false;

  // ---- the logo footage (round 5): a video texture on a billboard over the Earth, made on first use
  const fU = {
    uVid: { value: blank as THREE.Texture },
    uOn: { value: 0 },
    uGain: { value: 1.12 },
    uSat: { value: 1.22 },
    uLimb: { value: 1 },
    uRect: { value: new THREE.Vector4(-OLB_SRC.x / OLB_SRC.r, (OLB_SRC.w - OLB_SRC.x) / OLB_SRC.r, -(OLB_SRC.h - OLB_SRC.y) / OLB_SRC.r, OLB_SRC.y / OLB_SRC.r) },
  };
  const footMat = new THREE.ShaderMaterial({
    uniforms: fU,
    vertexShader: FOOT_VERT,
    fragmentShader: FOOT_FRAG,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  const foot = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), footMat);
  foot.frustumCulled = false;
  foot.renderOrder = 20;
  foot.visible = false;
  scene.add(foot);
  let vtex: THREE.VideoTexture | null = null;
  let poster: THREE.Texture | null = null;
  vidSmall = tier === 'low';

  // ---- per-frame state
  const pos = v3();
  const sun = v3();
  const F = v3();
  const R = v3();
  const Up = v3();
  const tmp = v3();
  const m4 = new THREE.Matrix4();
  const toCam = v3();

  function placeCamera(c: number, aspect: number) {
    const g = sampleGeo(c);
    const f = frameLL(g.lat, g.lon);
    pos.copy(f.U).multiplyScalar(1 + g.alt / RKM);
    const h = g.hd * DEG;
    const p = g.pt * DEG;
    const hv = tmp.copy(f.N).multiplyScalar(Math.cos(h)).addScaledVector(f.E, Math.sin(h));
    R.copy(f.E).multiplyScalar(Math.cos(h)).addScaledVector(f.N, -Math.sin(h));
    F.copy(hv).multiplyScalar(Math.cos(p)).addScaledVector(f.U, Math.sin(p)).normalize();
    Up.crossVectors(R, F).normalize();
    if (g.roll) {
      const r = g.roll * DEG;
      const rx = R.clone().multiplyScalar(Math.cos(r)).addScaledVector(Up, Math.sin(r));
      Up.multiplyScalar(Math.cos(r)).addScaledVector(R, -Math.sin(r));
      R.copy(rx);
    }
    m4.makeBasis(R, Up, toCam.copy(F).negate());
    camera.position.copy(pos);
    camera.quaternion.setFromRotationMatrix(m4);
    // composed for 16:9; taller screens keep the subject's width (as the island does)
    const vf = g.fov * DEG;
    const hf = 2 * Math.atan(Math.tan(vf / 2) * (16 / 9));
    let fov = vf;
    if (aspect < 16 / 9) {
      const keep = aspect >= 1 ? 1 : 0.8; // as the island world frames, so the dissolves match
      fov = Math.min(2 * Math.atan(Math.tan((hf * keep) / 2) / aspect), 82 * DEG);
      if (aspect >= 1) fov = Math.max(vf, fov);
    }
    // phones: the logo and its lettering fit the width, the globe a little over half of it
    const hero = aspect < 1 ? smooth(4.9, 4.97, c) * (1 - smooth(5.1, 5.2, c)) : 0;
    if (hero > 0) {
      const d = 1 + g.alt / RKM;
      const fit = 2 * Math.atan(1 / Math.sqrt(d * d - 1) / 0.6 / aspect);
      fov = lerp(fov, Math.min(fit, 84 * DEG), hero);
    }
    camera.fov = fov / DEG;
    camera.aspect = aspect;
    const dist = pos.length();
    camera.near = Math.max(1e-5, Math.min(0.02, (dist - 1) * 0.5));
    camera.far = dist + 4;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    return g;
  }

  return {
    name: 'One Love Bitcoin',
    scene,
    camera,
    uploadNext(r: THREE.WebGLRenderer) {
      const t = pending.shift();
      if (!t) return false;
      r.initTexture(t);
      return true;
    },
    texturesReady() {
      return settled >= 4 && pending.length === 0;
    },
    preloadFootage() {
      if (!isStill()) footage();
    },
    prepare(r: THREE.WebGLRenderer) {
      if (cloudsReady) return;
      cloudsReady = true;
      const prev = r.getRenderTarget();
      cloudU.uMode.value = 0;
      r.setRenderTarget(cloudG);
      r.render(cloudScene, ortho);
      cloudU.uMode.value = 1;
      cloudU.uExtent.value = 360;
      r.setRenderTarget(cloudL);
      r.render(cloudScene, ortho);
      cloudU.uMode.value = 2;
      cloudU.uExtent.value = 3200;
      r.setRenderTarget(cloudR);
      r.render(cloudScene, ortho);
      r.setRenderTarget(prev);
      U.uCloudG.value = cloudG.texture;
      U.uCloudL.value = cloudL.texture;
      U.uCloudR.value = cloudR.texture;
    },
    update(c: number, time: number, dt: number, aspect: number, s: Sampled): OrbitLook {
      const g = placeCamera(c, aspect);
      // round 5: the sun lingers a few degrees up through the dive, so the sea and the clouds stay lit by the
      // sunset, and reaches the island world's dusk by the end of the hand-off
      sunDir(lerp(lerp(sunElAt(c), 4.5, smooth(5.2, 5.3, c)), s.sunEl, smooth(5.38, 5.5, c)), sun);
      U.uCam.value.copy(camera.position);
      U.uAlt.value = g.alt / RKM;
      U.uProjInv.value.copy(camera.projectionMatrixInverse);
      U.uCamWorld.value.copy(camera.matrixWorld);
      U.uViewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      U.uSun.value.copy(sun);
      U.uTime.value = time;
      U.uLow.value = 1 - smooth(18, 50, g.alt);
      U.uHole.value = c > 5 ? 1 : 0; // the climb rises among the clouds, the dive comes down a clear lane
      U.uCloudW.value = Math.max(U.uLow.value, smooth(5.26, 5.33, c)); // the dive drops into sunlit cumulus from a few hundred km
      U.uBase.value = c < 5 ? 0.7 : 2.6; // the climb rises out over low cumulus; the dive comes down through higher ones
      U.uSeaZ.value.fromArray(s.zenith);
      U.uSeaH.value.fromArray(s.horizon);
      U.uSeaS.value.fromArray(s.sunColor);
      U.uSeaG.value.fromArray(s.glow);
      U.uSeaMix.value = 0.85 * (1 - smooth(8, 40, g.alt));
      U.uStars.value = smooth(60, 400, g.alt);
      U.uHero.value = smooth(4.93, 4.99, c) * (1 - smooth(5.08, 5.16, c));
      U.uLights.value = smooth(4.74, 4.84, c) * (1 - smooth(5.34, 5.42, c) * 0.3);
      U.uFlare.value = 1 - smooth(4.9, 4.98, c) * 0.85;

      // ---- the logo footage: on the Earth's disk, dissolving in and out over the photoreal globe
      if (vid && !vtex) {
        vtex = new THREE.VideoTexture(vid);
        vtex.colorSpace = THREE.SRGBColorSpace;
        vtex.minFilter = THREE.LinearFilter;
        vtex.magFilter = THREE.LinearFilter;
        vtex.generateMipmaps = false;
        fU.uVid.value = vtex;
        // A still of the footage's first frame shows until the video has frames of its own, and
        // stays when a browser holds the video back (Low Power Mode on an iPhone, data savers).
        new THREE.TextureLoader().load('video/olb-poster.jpg', (t) => {
          t.colorSpace = THREE.SRGBColorSpace;
          t.minFilter = THREE.LinearFilter;
          t.magFilter = THREE.LinearFilter;
          t.generateMipmaps = false;
          poster = t;
        });
      }
      if (vtex && isStill() && vid && vid.readyState >= 2) vtex.needsUpdate = true;
      const fOn = footageOn(c);
      const shown = vidFrame ? vtex : poster;
      if (shown && fU.uVid.value !== shown) fU.uVid.value = shown;
      const on = fOn * (shown ? 1 : 0);
      foot.visible = fOn > 0.001;
      fU.uOn.value = on;
      const dist = camera.position.length();
      fU.uLimb.value = 1 / Math.sqrt(Math.max(1e-4, 1 - 1 / (dist * dist)));

      // ---- grade
      const space = smooth(60, 1500, g.alt);
      return {
        // the dive crosses the Caribbean at dusk: lift it so the sea and the sunset clouds read
        exposure: lerp(0.86, 1.02, space) * (1 + 0.7 * smooth(5.13, 5.2, c) * (1 - smooth(5.36, 5.44, c))),
        bloom: lerp(lerp(0.9, 1.15, space), 0.28, on),
        sat: 1.12 + 0.3 * U.uHero.value,
        grain: 0.04,
        focus: 10,
        aperture: 0,
        hand: [0.5, 0.5],
        handColor: [1, 0.62, 0.3],
        letterbox: s.letterbox,
        streak: 0,
      };
    },
    resize() {
      /* the pass is resolution independent */
    },
    dispose() {
      [cloudG, cloudL, cloudR].forEach((t) => t.dispose());
      textures.forEach((t) => t.dispose());
      planet.geometry.dispose();
      (planet.material as THREE.Material).dispose();
      foot.geometry.dispose();
      footMat.dispose();
      vtex?.dispose();
      vid?.pause();
      cloudQuad.geometry.dispose();
      (cloudQuad.material as THREE.Material).dispose();
      blank.dispose();
    },
  };
}
