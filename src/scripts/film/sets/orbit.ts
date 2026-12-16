import * as THREE from 'three';
import { KEYS, ORBIT_HANDOFF, mixSampled, sampleKey, type Sampled, type V3 } from '../timeline';
import { bakeEnv, clamp01, gradientRoom, lerp, smooth, softbox, type SetLook, type SetQuality } from './kit';

// Round 4: the island becomes the world, the world becomes One Love Bitcoin, then back down.
// The camera pulls up from the island at sunset like Google Earth zooming out, rises through a
// cloud deck into space with the sun on the Earth's limb, pulls back to the whole globe, which
// turns into the One Love Bitcoin emblem (the ₿ and the lettering traced from his artwork, ringed
// by the white-hot fire of the show's intro), then dives back through the clouds onto the island.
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
uniform float uLights; uniform float uTime; uniform float uStars; uniform float uLow; uniform float uFlare;
varying vec2 vNdc;

const float RA = 1.02;
const float HR = 0.0034;
const float HM = 0.0009;
const vec3 BR = vec3(13.5, 31.5, 77.0);
const float BM = 21.0;
const float BASE = 2.6;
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
  c += ((n3(vec3(l * 1.4, 0.0)) - 0.5) * 0.3 + (n3(vec3(l * 4.1, 3.0)) - 0.5) * 0.14) * near * smoothstep(0.03, 0.25, c);
  #endif
  gTow = mix(0.5, lc.g, w);
  return c;
}
float topOf(float c) { return BASE + 0.3 + (0.6 + 3.4 * gTow) * pow(clamp(c, 0.0, 1.0), 0.7); }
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
      vec3 w3 = vec3(lk * 2.2, uTime * 0.3);
      nw = normalize(p + (uPE * (n3(w3) - 0.5) + uPN * (n3(w3 + 7.3) - 0.5)) * 0.18 * uLow);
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
    vec3 seaSky = mix(uSeaZ, uSeaH, 0.3 + 0.7 * pow(1.0 - abs(dot(rd, p)), 2.0)) + uSeaG * pow(max(dot(rd, uSun), 0.0), 2.0) * 0.9;
    col = mix(col, seaSky * (0.55 + 0.45 * shade), water * uSeaMix);
    // the lights come on along the night side
    float nightSide = 1.0 - smoothstep(-0.14, 0.02, mu);
    float lit = max(ngt - 0.03, 0.0) * 2.2;
    float flick = step(h3(vec3(floor(uv * vec2(4096.0, 2048.0)), 3.0)), uLights * 1.25 - 0.15 + nightSide * 0.1);
    vec3 cityCol = vec3(1.0, 0.6, 0.27) * lit * nightSide * flick * (1.0 - 0.75 * smoothstep(0.1, 0.6, cov));
    // clouds as a lit layer from orbit
    float ca = smoothstep(0.08, 0.8, cov) * 0.94 * (1.0 - uLow);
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
  if (uLow > 0.01) {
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
      for (int i = 1; i <= MARCH; i++) {
        float f = (float(i) - 1.0 + jit) / float(MARCH);
        float t = mix(t0, t1, f * f);
        vec3 x = o + d * t;
        float distKm = t * RKM;
        float near = 1.0 - smoothstep(8.0, 90.0, distKm);
        float a = (length(x) - 1.0) * RKM;
        vec3 q = normalize(x);
        float c = coverLod(q, near);
        float top = topOf(c);
        float occ = smoothstep(0.0, 0.45, top - a) * smoothstep(0.0, 0.35, a - BASE + 0.2) * smoothstep(0.04, 0.16, c);
        float dt = (t - prev) * RKM;
        prev = t;
        if (occ > 0.001) {
          float alpha = 1.0 - exp(-occ * 2.2 * dt);
          float hf = clamp((a - BASE) / max(top - BASE, 0.3), 0.0, 1.0);
          float vis = 1.0 - 0.85 * occAt(x + uSun * (0.9 / RKM), near);
          float fwd = 1.0 + 1.6 * pow(max(dot(d, uSun), 0.0), 8.0);
          vec3 lc = sunC * (0.1 + 0.9 * vis) * (0.18 + 0.82 * pow(hf, 1.4)) * fwd + amb * (0.4 + 0.6 * hf);
          float haze = 1.0 - exp(-distKm / 110.0);
          lc = mix(lc, ins / max(1.0 - dot(T, vec3(0.333)), 0.25) * 0.6, haze * 0.7);
          acc += tr * alpha * lc;
          if (tHit < 0.0 && alpha > 0.2) tHit = t;
          tr *= 1.0 - alpha;
          if (tr < 0.02) break;
        }
      }
      col = mix(col, acc / max(1.0 - tr, 1e-3), (1.0 - tr) * uLow);
      if (tHit > 0.0 && uLow > 0.5) {
        vec4 cp = uViewProj * vec4(o + d * tHit, 1.0);
        depth = clamp(cp.z / cp.w * 0.5 + 0.5, 0.0, 1.0);
      }
    }
  }
  gl_FragColor = vec4(max(col, 0.0), 1.0);
  gl_FragDepth = depth;
}
`;

// The heat: white-hot fire hugging the globe's limb, and the ring of fire that bursts outward.
const FIRE_VERT = /* glsl */ `
uniform float uLimb; uniform float uExt; uniform float uPush;
varying vec2 vP;
void main() {
  vP = position.xy * uExt;
  vec4 mv = viewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float k = (-mv.z - uPush) / -mv.z;
  mv.z += uPush;
  mv.xy += position.xy * uExt * uLimb * k;
  gl_Position = projectionMatrix * mv;
}
`;
const FIRE_FRAG = /* glsl */ `
${NOISE3}
uniform float uTime; uniform float uOn; uniform float uBurst;
varying vec2 vP;
void main() {
  float r = length(vP);
  vec2 dir = vP / max(r, 1e-4);
  float x = r - 1.0;
  float t = uTime;
  float n1 = fbm3(vec3(dir * 2.3, x * 2.6 - t * 0.5), 4);
  float n2 = fbm3(vec3(dir * 6.8 + 3.0, x * 8.5 - t * 1.5), 3);
  float len = 0.025 + 0.15 * pow(n1, 2.2) + 0.04 * n2;
  float flame = smoothstep(len, 0.0, x) * smoothstep(-0.03, 0.003, x);
  float fil = 0.9 * pow(1.0 - abs(2.0 * fbm3(vec3(dir * 4.2, x * 5.5 - t * 0.8), 3) - 1.0), 10.0) * smoothstep(0.26, 0.0, x) * smoothstep(-0.02, 0.01, x);
  float core = exp(-pow((x - 0.002) / 0.007, 2.0));
  float heat = flame * (0.55 + 0.9 * n2);
  vec3 c = mix(vec3(1.0, 0.36, 0.06), vec3(1.0, 0.72, 0.3), smoothstep(0.1, 0.5, heat));
  c = mix(c, vec3(1.0, 0.97, 0.9), smoothstep(0.45, 1.0, heat));
  vec3 col = c * heat * 5.0 + vec3(1.0, 0.92, 0.75) * (core * 2.0 + fil * 5.0);
  // the burst: a ring of fire racing outward
  if (uBurst > 0.0) {
    float rb = 1.0 + uBurst * 2.6;
    float wdt = 0.04 + 0.18 * uBurst;
    float nb = fbm3(vec3(dir * 3.0, uBurst * 4.0 - t * 0.6), 4);
    float ring = exp(-pow((r - rb + (nb - 0.5) * wdt * 1.6) / wdt, 2.0));
    float fade = pow(1.0 - uBurst, 1.4) * smoothstep(0.0, 0.05, uBurst);
    vec3 rc = mix(vec3(1.0, 0.35, 0.05), vec3(1.0, 0.9, 0.7), smoothstep(0.4, 1.0, ring * nb * 1.6));
    col += rc * ring * (0.6 + 1.2 * nb) * fade * 4.0;
    col += vec3(1.0, 0.7, 0.4) * smoothstep(rb, 0.0, r) * fade * 0.35 * (1.0 - smoothstep(0.0, 0.5, uBurst));
  }
  gl_FragColor = vec4(col * uOn, 1.0);
}
`;

// ------------------------------------------------------------------ the emblem

interface Outline {
  o: number[][];
  h: number[][][];
}
function shapes(list: Outline[]) {
  return list.map((s) => {
    const sh = new THREE.Shape(s.o.map(([x, y]) => new THREE.Vector2(x, y)));
    s.h.forEach((h) => sh.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y)))));
    return sh;
  });
}
/** The lettering, flat (x = arc length in band radii), wrapped onto the band: face outward. */
function bendOntoBand(g: THREE.BufferGeometry, depth: number) {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const nor = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const f = pos.getX(i);
    const r = 1 + pos.getZ(i) - depth;
    const cs = Math.cos(f);
    const sn = Math.sin(f);
    pos.setXYZ(i, r * sn, pos.getY(i), r * cs);
    const nx = nor.getX(i);
    const nz = nor.getZ(i);
    nor.setXYZ(i, nx * cs + nz * sn, nor.getY(i), -nx * sn + nz * cs);
  }
  pos.needsUpdate = true;
  nor.needsUpdate = true;
  g.computeBoundingSphere();
}

// Proportions measured from his recording (band radius and height, ₿ height, in globe radii).
const BAND_R = 1.5;
const BAND_Y = -0.99;
const BTC_H = 1.95;
const BTC_R = 1.14;
const BTC_Y = 0.12;
/** One turn of the emblem: a dwell facing front, then an eased sweep round the back (as the intro's loop). */
const TURN_S = 7.5;
const DWELL = 0.5;
function turnAngle(f: number) {
  if (f < DWELL) return 0;
  const u = (f - DWELL) / (1 - DWELL);
  return (u * u * u * (u * (u * 6 - 15) + 10)) * Math.PI * 2;
}

export interface OrbitSet {
  readonly name: string;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  update(c: number, time: number, dt: number, aspect: number, s: Sampled): OrbitLook;
  prepare(renderer: THREE.WebGLRenderer): void;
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
    uFlare: { value: 1 },
  };
  const textures: THREE.Texture[] = [];
  const load = (file: string, slot: string, flag: 'x' | 'y' | 'z' | 'w', srgb = true) =>
    loader.load(file, (t) => {
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = big ? 8 : 4;
      t.wrapS = slot === 'uDay' || slot === 'uNight' ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      U[slot].value = t;
      has[flag] = 1;
      textures.push(t);
      // Upload now, in idle time, so the first look at the globe never waits on the GPU.
      const up = () => renderer.initTexture(t);
      if ('requestIdleCallback' in window) window.requestIdleCallback(up, { timeout: 1500 });
      else window.setTimeout(up, 60);
    });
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

  // ---- the emblem
  const logo = new THREE.Group();
  logo.visible = false;
  scene.add(logo);
  const btcTurn = new THREE.Group();
  const bandTurn = new THREE.Group();
  logo.add(btcTurn, bandTurn);
  const gold = new THREE.MeshPhysicalMaterial({ color: '#ffad14', metalness: 0.25, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.05, emissive: '#ff8a00', emissiveIntensity: 0.4, envMapIntensity: 1.4 });
  const goldSide = new THREE.MeshPhysicalMaterial({ color: '#c25a00', metalness: 0.4, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.15, emissive: '#7a2600', emissiveIntensity: 0.2, envMapIntensity: 1.1 });
  const chrome = new THREE.MeshPhysicalMaterial({ color: '#ffffff', metalness: 0.35, roughness: 0.18, clearcoat: 0.6, clearcoatRoughness: 0.08, emissive: '#d6dbe4', emissiveIntensity: 0.45, envMapIntensity: 1.6 });
  const chromeSide = new THREE.MeshPhysicalMaterial({ color: '#3a3f48', metalness: 0.85, roughness: 0.3, emissive: '#15171b', envMapIntensity: 1.2 });
  const mats = [gold, goldSide, chrome, chromeSide];
  mats.forEach((m) => (m.transparent = true));
  const geos: THREE.BufferGeometry[] = [];
  fetch('textures/olb-outlines.json')
    .then((r) => r.json())
    .then((j: { btc: Outline[]; text: Outline[] }) => {
      const depthB = 0.12;
      const gb = new THREE.ExtrudeGeometry(shapes(j.btc), { depth: depthB, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.009, bevelSegments: 3, curveSegments: 4 });
      gb.translate(0, 0, -depthB / 2);
      gb.scale(BTC_H, BTC_H, BTC_H);
      const btc = new THREE.Mesh(gb, [gold, goldSide]);
      btc.position.set(0, BTC_Y, BTC_R);
      btcTurn.add(btc);
      const depthT = 0.05;
      const gt = new THREE.ExtrudeGeometry(shapes(j.text), { depth: depthT, bevelEnabled: true, bevelThickness: 0.005, bevelSize: 0.0035, bevelSegments: 2, curveSegments: 4 });
      gt.scale(1, 1.25, 1); // the traced lettering's height, rectified
      bendOntoBand(gt, depthT);
      const band = new THREE.Mesh(gt, [chrome, chromeSide]);
      band.scale.setScalar(BAND_R);
      band.position.y = BAND_Y;
      bandTurn.add(band);
      geos.push(gb, gt);
    })
    .catch(() => undefined);

  // reflections for the gold and chrome: black space, the blue Earth below, the fire, a key light
  const env = bakeEnv(renderer, (s) => {
    s.add(gradientRoom('#0d2c66', '#05070e', '#000000', 1.2));
    const key = softbox(30, 16, '#fff1dc', 9);
    key.position.set(-30, 26, 34);
    key.lookAt(0, 0, 0);
    const fill = softbox(40, 10, '#9fc4ff', 2.2);
    fill.position.set(36, -6, 20);
    fill.lookAt(0, 0, 0);
    const fire = softbox(60, 6, '#ff7a1a', 4);
    fire.position.set(0, 34, -20);
    fire.lookAt(0, 0, 0);
    const rim = softbox(8, 50, '#ffd9a8', 5);
    rim.position.set(40, 10, -26);
    rim.lookAt(0, 0, 0);
    s.add(key, fill, fire, rim);
  });
  scene.environment = env;
  const sunLight = new THREE.DirectionalLight('#fff0dc', 1.6);
  scene.add(sunLight, sunLight.target);
  const camFill = new THREE.DirectionalLight('#cfe0ff', 1.15);
  camFill.position.set(-0.6, 0.5, 1);
  camera.add(camFill);
  camera.add(camFill.target);
  camFill.target.position.set(0, 0, -1);
  const fireLight = new THREE.PointLight('#ff8a2a', 0, 6, 1.5);
  scene.add(fireLight);

  const fireU = { uTime: { value: 0 }, uOn: { value: 0 }, uBurst: { value: 0 }, uLimb: { value: 1 }, uExt: { value: 1.6 }, uPush: { value: 0.3 } };
  const fire = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({ uniforms: fireU, vertexShader: FIRE_VERT, fragmentShader: FIRE_FRAG, transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending }),
  );
  fire.frustumCulled = false;
  fire.renderOrder = 10;
  fire.visible = false;
  scene.add(fire);

  // ---- per-frame state
  const pos = v3();
  const sun = v3();
  const F = v3();
  const R = v3();
  const Up = v3();
  const tmp = v3();
  const m4 = new THREE.Matrix4();
  const toCam = v3();
  let idleT = 0;
  let idleOn = false;
  let lastC = 0;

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
    // phones: the emblem and its lettering fit the width, the globe a little over a third of it
    const hero = aspect < 1 ? smooth(4.9, 4.97, c) * (1 - smooth(5.1, 5.2, c)) : 0;
    if (hero > 0) {
      const d = 1 + g.alt / RKM;
      const fit = 2 * Math.atan(1 / Math.sqrt(d * d - 1) / 0.44 / aspect);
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
      sunDir(lerp(sunElAt(c), s.sunEl, smooth(5.22, 5.44, c)), sun);
      U.uCam.value.copy(camera.position);
      U.uAlt.value = g.alt / RKM;
      U.uProjInv.value.copy(camera.projectionMatrixInverse);
      U.uCamWorld.value.copy(camera.matrixWorld);
      U.uViewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      U.uSun.value.copy(sun);
      U.uTime.value = time;
      U.uLow.value = 1 - smooth(18, 50, g.alt);
      U.uSeaZ.value.fromArray(s.zenith);
      U.uSeaH.value.fromArray(s.horizon);
      U.uSeaS.value.fromArray(s.sunColor);
      U.uSeaG.value.fromArray(s.glow);
      U.uSeaMix.value = 0.85 * (1 - smooth(8, 40, g.alt));
      U.uStars.value = smooth(60, 400, g.alt);
      U.uHero.value = smooth(4.93, 4.99, c) * (1 - smooth(5.08, 5.16, c));
      U.uLights.value = smooth(4.74, 4.84, c) * (1 - smooth(5.34, 5.42, c) * 0.3);
      U.uFlare.value = 1 - smooth(4.9, 4.98, c) * 0.85;

      // ---- the emblem: it sweeps in round the globe, holds, then bursts into a ring of fire
      const form = smooth(4.915, 4.995, c);
      const leave = smooth(5.07, 5.115, c);
      const fireOn = smooth(4.9, 4.97, c) * (1 - smooth(5.1, 5.16, c));
      const burst = clamp01((c - 5.07) / 0.1);
      const show = form > 0.001 && leave < 0.999;
      logo.visible = show;
      fire.visible = fireOn > 0.001 || (burst > 0 && burst < 1);
      // keep turning while he rests on the emblem; finish a turn already started
      const atHero = Math.abs(c - 5.0) < 0.035;
      if (dt > 0 && (atHero || idleOn)) {
        idleT += dt;
        idleOn = (idleT / TURN_S) % 1 >= DWELL || atHero;
        if (!atHero && (idleT / TURN_S) % 1 < DWELL) idleT = Math.floor(idleT / TURN_S) * TURN_S;
      }
      if (Math.abs(c - lastC) > 0.2) idleT = 0;
      lastC = c;
      const idle = turnAngle((idleT / TURN_S) % 1);
      const sweep = (1 - form) * (1 - form) * Math.PI * 1.15;
      const dbg = (window as unknown as { __orbitTurn?: [number, number] }).__orbitTurn;
      btcTurn.rotation.y = dbg ? dbg[0] : -sweep + idle;
      bandTurn.rotation.y = dbg ? dbg[1] : sweep - idle;
      // the emblem faces the camera's side of the globe, on the Earth's own axis
      const heroLon = -107 * DEG;
      logo.rotation.set(0, heroLon, 0);
      const grow = 0.82 + 0.18 * form + leave * 0.35;
      logo.scale.setScalar(grow);
      btcTurn.scale.setScalar(Math.max(0.0001, 0.7 + 0.3 * form));
      // it burns off white-hot as the ring of fire goes out
      const fade = 1 - smooth(0.2, 0.75, leave);
      // fading glyphs must not hide the ring of fire behind them
      mats.forEach((m) => {
        m.opacity = fade;
        m.depthWrite = fade > 0.95;
      });
      logo.visible = show && fade > 0.02;
      gold.emissive.setRGB(1, lerp(0.54, 0.85, leave), lerp(0, 0.6, leave));
      gold.emissiveIntensity = 0.4 + 3 * leave;
      chrome.emissiveIntensity = 0.45 + 2.5 * leave;

      const dist = camera.position.length();
      fireU.uLimb.value = 1 / Math.sqrt(Math.max(1e-4, 1 - 1 / (dist * dist)));
      fireU.uPush.value = 0.3;
      fireU.uOn.value = fireOn;
      fireU.uBurst.value = burst > 0 && burst < 1 ? burst : 0;
      fireU.uExt.value = burst > 0 && burst < 1 ? 4.2 : 1.6;
      fireU.uTime.value = time;
      fireLight.intensity = 6 * fireOn;
      fireLight.position.copy(camera.position).normalize().multiplyScalar(1.3).add(tmp.set(0, 0.9, 0));
      sunLight.position.copy(sun).multiplyScalar(10);
      sunLight.target.position.set(0, 0, 0);

      // ---- grade
      const space = smooth(60, 1500, g.alt);
      return {
        // the dive crosses the Caribbean at dusk: lift it so the sea and the sunset clouds read
        exposure: lerp(0.86, 1.02, space) * (1 + 0.5 * burst * (1 - burst)) * (1 + 0.7 * smooth(5.13, 5.2, c) * (1 - smooth(5.36, 5.44, c))),
        bloom: lerp(0.9, 1.15, space) + fireOn * 0.25,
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
      geos.forEach((gg) => gg.dispose());
      mats.forEach((m) => m.dispose());
      env.dispose();
      planet.geometry.dispose();
      (planet.material as THREE.Material).dispose();
      fire.geometry.dispose();
      (fire.material as THREE.Material).dispose();
      cloudQuad.geometry.dispose();
      (cloudQuad.material as THREE.Material).dispose();
      blank.dispose();
    },
  };
}
