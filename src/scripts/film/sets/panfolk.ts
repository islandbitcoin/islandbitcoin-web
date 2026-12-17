import * as THREE from 'three';
import type { SetQuality } from './kit';

// The panyard's steel band (round 5): twelve players drawn the way a hand-made animated feature
// draws people, built here from simple shapes (no downloaded models), skinned to a small
// skeleton and played by the beat. Soft wrap lighting and a warm rim keep them clean and warm
// against the chrome. Every pose is a pure function of the beat and the film position, so the
// film can be scrubbed back and forth without a pop.

/** Measured from public/audio/calypso.m4a: 100 beats a minute, its first downbeat at the start. */
export const BPM = 100.004;
export const BEAT = 60 / BPM;
/** Each part repeats every four bars; the 64-beat loop holds four of them. */
export const CYCLE = 16;

const PI = Math.PI;
const STICK = 0.215;
const TIP_R = 0.016;
const LOCS_PITCH = 0.45; // locs and braids are built to hang straight down when the head bows this far
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const noise = (x: number, y: number, z: number) =>
  Math.sin(x * 1.7 + Math.sin(y * 2.3 + 1.1)) * Math.sin(y * 1.9 + Math.sin(z * 2.9 + 0.3)) * Math.sin(z * 2.1 + Math.sin(x * 1.3 + 2.2));
const spow = (x: number, e: number) => Math.sign(x) * Math.pow(Math.abs(x), e);
/** A smooth curve through [x, y] keys (Catmull-Rom, clamped at the ends). */
function spline(keys: Array<[number, number]>, x: number) {
  const n = keys.length;
  if (x <= keys[0][0]) return keys[0][1];
  if (x >= keys[n - 1][0]) return keys[n - 1][1];
  let i = 0;
  while (x > keys[i + 1][0]) i++;
  const [x0, y0] = keys[Math.max(i - 1, 0)];
  const [x1, y1] = keys[i];
  const [x2, y2] = keys[i + 1];
  const [x3, y3] = keys[Math.min(i + 2, n - 1)];
  const h = x2 - x1;
  const t = (x - x1) / h;
  const m1 = ((y2 - y0) / (x2 - x0)) * h;
  const m2 = ((y3 - y1) / (x3 - x1)) * h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y1 + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * y2 + (t3 - t2) * m2;
}

// ---------------------------------------------------------------- who is in the band

type Hair = 'locs' | 'wrap' | 'fade' | 'afro' | 'cap' | 'braids' | 'puff' | 'bun' | 'twa' | 'bald';
type Role = 'lead' | 'strum' | 'bass';
interface Look {
  fem: boolean;
  S: number;
  build: number;
  skin: string;
  shirt: string;
  trim: string;
  pants: string;
  shoe: string;
  sole: string;
  hair: Hair;
  hairColor: string;
  wrap?: [string, string];
  beard?: boolean;
  shorts?: boolean;
  grin?: boolean;
  role: Role;
}
// One band shirt in three colourways: teal, gold and cream.
const TEAL = '#0a5a74';
const GOLD = '#e09f34';
const CREAM = '#ede1c8';
const INK = '#18110c';
const DENIM = '#1b2231';
const BLACK = '#131317';
const KHAKI = '#6d5e48';
const LOOKS: Look[] = [
  { fem: false, S: 0.99, build: 0.6, skin: '#4b2a1b', shirt: TEAL, trim: GOLD, pants: DENIM, shoe: '#efece6', sole: '#c9a36b', hair: 'locs', hairColor: '#1b130d', role: 'lead' },
  { fem: true, S: 0.96, build: 0.35, skin: '#7b4a2f', shirt: GOLD, trim: TEAL, pants: CREAM, shoe: '#b8362a', sole: '#efece6', hair: 'puff', hairColor: INK, role: 'lead', grin: true },
  { fem: false, S: 1.0, build: 0.8, skin: '#2e1a11', shirt: TEAL, trim: GOLD, pants: BLACK, shoe: BLACK, sole: '#e8e4da', hair: 'fade', hairColor: '#0f0b09', beard: true, role: 'strum' },
  { fem: true, S: 0.97, build: 0.4, skin: '#5d3522', shirt: CREAM, trim: TEAL, pants: DENIM, shoe: '#efece6', sole: '#efece6', hair: 'braids', hairColor: '#1a120c', role: 'bass' },
  { fem: false, S: 1.01, build: 0.5, skin: '#9a6544', shirt: TEAL, trim: GOLD, pants: KHAKI, shoe: '#26262b', sole: '#efece6', hair: 'cap', hairColor: INK, wrap: [GOLD, '#8f5f1c'], role: 'strum', grin: true },
  { fem: false, S: 1.04, build: 0.7, skin: '#3a2117', shirt: GOLD, trim: TEAL, pants: BLACK, shoe: '#efece6', sole: '#c9a36b', hair: 'bun', hairColor: '#1d140e', beard: true, role: 'lead' },
  { fem: true, S: 0.97, build: 0.45, skin: '#6a3d26', shirt: TEAL, trim: GOLD, pants: DENIM, shoe: GOLD, sole: '#efece6', hair: 'wrap', hairColor: INK, wrap: ['#c0392b', '#f0b43c'], role: 'lead', grin: true },
  { fem: true, S: 0.95, build: 0.3, skin: '#8b5738', shirt: CREAM, trim: TEAL, pants: BLACK, shoe: '#efece6', sole: '#efece6', hair: 'afro', hairColor: '#1c130d', role: 'strum', grin: true },
  { fem: false, S: 0.99, build: 0.55, skin: '#43271a', shirt: TEAL, trim: CREAM, pants: DENIM, shoe: '#b8362a', sole: '#efece6', hair: 'twa', hairColor: '#120d0a', role: 'bass', shorts: true },
  { fem: true, S: 0.96, build: 0.5, skin: '#b47b55', shirt: GOLD, trim: TEAL, pants: DENIM, shoe: '#efece6', sole: '#efece6', hair: 'wrap', hairColor: INK, wrap: ['#1f7a4a', '#f2c94c'], role: 'strum' },
  { fem: false, S: 1.02, build: 0.9, skin: '#26150e', shirt: TEAL, trim: GOLD, pants: KHAKI, shoe: BLACK, sole: '#e8e4da', hair: 'bald', hairColor: '#0e0a08', beard: true, role: 'bass', grin: true },
  { fem: true, S: 0.97, build: 0.4, skin: '#54301f', shirt: TEAL, trim: GOLD, pants: CREAM, shoe: TEAL, sole: '#efece6', hair: 'afro', hairColor: '#1a110b', role: 'lead' },
];

// ---------------------------------------------------------------- skeleton

const PELVIS = 0;
const SPINE = 1;
const CHEST = 2;
const NECK = 3;
const HEAD = 4;
const UPPER = [5, 8];
const FORE = [6, 9];
const HAND = [7, 10];
const THIGH = [11, 14];
const SHIN = [12, 15];
const FOOT = [13, 16];
const NB = 17;
const SIDE = [1, -1]; // +1: the player's left (+x in their frame)

// Material kinds, read by the shader.
const FAB = 0;
const SKIN = 1;
const HAIR = 2;
const EYE = 3;
const DARK = 4;
const GLINT = 5;
const RUBBER = 6;
const LIP = 7;

interface Rig {
  S: number;
  pelvis: THREE.Vector3;
  spine: THREE.Vector3;
  chest: THREE.Vector3;
  neck: THREE.Vector3;
  head: THREE.Vector3;
  shoulder: THREE.Vector3[];
  elbow: THREE.Vector3[];
  wrist: THREE.Vector3[];
  hip: THREE.Vector3[];
  knee: THREE.Vector3[];
  ankle: THREE.Vector3[];
  l1: number;
  l2: number;
  lt: number;
  ls: number;
  skull: THREE.Vector3;
  rx: number;
  ry: number;
  rz: number;
}
const armPole = (s: number, out: number) => new THREE.Vector3(s * out, -0.65, -0.2).normalize();
const legPole = (s: number) => new THREE.Vector3(s * 0.12, 0, 1).normalize();

function makeRig(L: Look): Rig {
  const S = L.S;
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x * S, y * S, z * S);
  const sw = (L.fem ? 0.157 : 0.175) + L.build * 0.012;
  const hw = L.fem ? 0.096 : 0.089;
  // The bind pose is close to the playing pose (forearms forward), so the skin bends little.
  const shoulder = [v(sw, 1.372, -0.01), v(-sw, 1.372, -0.01)];
  const elbow = shoulder.map((sh, k) => sh.clone().add(v(SIDE[k] * 0.06, -0.205, 0.165)));
  const wrist = elbow.map((e, k) => e.clone().add(v(-SIDE[k] * 0.035, -0.04, 0.255)));
  const hip = [v(hw, 0.895, 0), v(-hw, 0.895, 0)];
  const knee = [v(hw * 1.02, 0.49, 0.012), v(-hw * 1.02, 0.49, 0.012)];
  const ankle = [v(hw * 1.08, 0.085, 0), v(-hw * 1.08, 0.085, 0)];
  const head = v(0, 1.515, 0.005);
  const f = L.fem ? 0.965 : 1;
  return {
    S,
    pelvis: v(0, 0.93, 0),
    spine: v(0, 1.06, 0),
    chest: v(0, 1.22, 0),
    neck: v(0, 1.43, -0.005),
    head,
    shoulder,
    elbow,
    wrist,
    hip,
    knee,
    ankle,
    l1: shoulder[0].distanceTo(elbow[0]),
    l2: elbow[0].distanceTo(wrist[0]),
    lt: hip[0].distanceTo(knee[0]),
    ls: knee[0].distanceTo(ankle[0]),
    skull: head.clone().add(v(0, 0.098, 0.008)),
    rx: 0.097 * S * f,
    ry: 0.118 * S * f,
    rz: 0.106 * S * f,
  };
}

const fX = new THREE.Vector3();
const fY = new THREE.Vector3();
const fZ = new THREE.Vector3();
/** A bone frame at `o` whose y axis runs to `to` and whose x axis leans toward `pole`. */
function limbFrame(out: THREE.Matrix4, o: THREE.Vector3, to: THREE.Vector3, pole: THREE.Vector3) {
  fY.subVectors(to, o).normalize();
  fX.copy(pole).addScaledVector(fY, -pole.dot(fY));
  if (fX.lengthSq() < 1e-8) fX.set(1, 0, 0).addScaledVector(fY, -fY.x);
  fX.normalize();
  fZ.crossVectors(fX, fY);
  return out.makeBasis(fX, fY, fZ).setPosition(o);
}

// ---------------------------------------------------------------- geometry

class Geo {
  p: number[] = [];
  c: number[] = [];
  k: number[] = [];
  si: number[] = [];
  sw: number[] = [];
  ix: number[] = [];
  v(x: THREE.Vector3, col: THREE.Color, kind: number, b0: number, b1 = b0, w = 0) {
    this.p.push(x.x, x.y, x.z);
    this.c.push(col.r, col.g, col.b);
    this.k.push(kind);
    this.si.push(b0, b1, 0, 0);
    this.sw.push(1 - w, w, 0, 0);
    return this.p.length / 3 - 1;
  }
  /** A (nu+1) x nv grid of vertices, wrapped round in v. */
  grid(nu: number, nv: number, f: (u: number, v: number) => number) {
    const rows: number[][] = [];
    for (let i = 0; i <= nu; i++) {
      const r: number[] = [];
      for (let j = 0; j < nv; j++) r.push(f(i / nu, j / nv));
      rows.push(r);
    }
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        const a = rows[i][j];
        const b = rows[i][(j + 1) % nv];
        const c = rows[i + 1][j];
        const d = rows[i + 1][(j + 1) % nv];
        this.ix.push(a, c, b, b, c, d);
      }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aKind', new THREE.Float32BufferAttribute(this.k, 1));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    g.setIndex(this.ix);
    g.computeVertexNormals();
    return g;
  }
}

const tv = new THREE.Vector3();
const tc = new THREE.Color();
const col = (hex: string, k = 1) => new THREE.Color(hex).multiplyScalar(k);
const dirOf = (th: number, ph: number, out = new THREE.Vector3()) => out.set(Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph));

/** A small ellipsoid in the frame (X, Y, Z), all on one bone. */
function blob(
  g: Geo,
  C: THREE.Vector3,
  r: [number, number, number],
  c: THREE.Color | ((d: THREE.Vector3) => THREE.Color),
  kind: number,
  bone: number,
  nu = 8,
  nv = 12,
  axes?: [THREE.Vector3, THREE.Vector3, THREE.Vector3],
  bend?: (d: THREE.Vector3) => number,
) {
  const [X, Y, Z] = axes ?? [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
  const d = new THREE.Vector3();
  g.grid(nu, nv, (u, v) => {
    dirOf(u * PI, v * 2 * PI, d);
    const k = bend ? bend(d) : 1;
    tv.copy(C)
      .addScaledVector(X, d.x * r[0] * k)
      .addScaledVector(Y, d.y * r[1] * k)
      .addScaledVector(Z, d.z * r[2] * k);
    return g.v(tv, typeof c === 'function' ? c(d) : c, kind, bone);
  });
}

/** A tube along a smooth path; `ring` gives each ring its radius, colour, kind and skinning. */
function tube(
  g: Geo,
  pts: THREE.Vector3[],
  nu: number,
  nv: number,
  ref: THREE.Vector3,
  ring: (u: number, len: number) => { r: number; rz?: number; c: THREE.Color; k: number; b0: number; b1: number; w: number; inner?: number },
) {
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const len = curve.getLength();
  const C = new THREE.Vector3();
  const T = new THREE.Vector3();
  const N = new THREE.Vector3();
  const Bn = new THREE.Vector3();
  let cache = -1;
  let ringNow = ring(0, len);
  g.grid(nu, nv, (u, v) => {
    if (u !== cache) {
      cache = u;
      curve.getPointAt(u, C);
      curve.getTangentAt(u, T);
      N.copy(ref).addScaledVector(T, -ref.dot(T)).normalize();
      Bn.crossVectors(T, N);
      ringNow = ring(u, len);
    }
    const th = v * 2 * PI;
    tv.copy(C)
      .addScaledVector(N, Math.cos(th) * ringNow.r)
      .addScaledVector(Bn, Math.sin(th) * (ringNow.rz ?? ringNow.r));
    // `inner` shades the side facing away from `ref` (the inside of an arm), for soft folds
    const sh = ringNow.inner ? 1 - ringNow.inner * (0.5 - 0.5 * Math.cos(th)) ** 2 : 1;
    return g.v(tv, sh < 1 ? tc.copy(ringNow.c).multiplyScalar(sh) : ringNow.c, ringNow.k, ringNow.b0, ringNow.b1, ringNow.w);
  });
}

const TORSO_M: Array<[number, number, number, number]> = [
  [0.765, 0.05, 0.04, 0.04], [0.8, 0.148, 0.094, 0.1], [0.88, 0.16, 0.1, 0.112], [0.96, 0.156, 0.095, 0.102], [1.04, 0.149, 0.094, 0.09],
  [1.12, 0.157, 0.102, 0.092], [1.2, 0.17, 0.112, 0.095], [1.28, 0.18, 0.108, 0.097], [1.34, 0.183, 0.097, 0.095], [1.39, 0.178, 0.084, 0.088],
  [1.415, 0.16, 0.072, 0.074], [1.435, 0.125, 0.062, 0.062], [1.455, 0.058, 0.05, 0.05],
];
const TORSO_F: Array<[number, number, number, number]> = [
  [0.765, 0.05, 0.04, 0.04], [0.8, 0.162, 0.098, 0.11], [0.88, 0.176, 0.104, 0.12], [0.96, 0.16, 0.094, 0.104], [1.04, 0.134, 0.084, 0.084],
  [1.12, 0.141, 0.094, 0.084], [1.19, 0.151, 0.124, 0.087], [1.26, 0.157, 0.12, 0.089], [1.33, 0.163, 0.094, 0.089], [1.38, 0.159, 0.079, 0.082],
  [1.407, 0.143, 0.068, 0.07], [1.428, 0.112, 0.058, 0.058], [1.45, 0.054, 0.047, 0.047],
];

function trunkWeight(y: number): [number, number, number] {
  if (y < 0.95) return [PELVIS, PELVIS, 0];
  if (y < 1.07) return [PELVIS, SPINE, smooth(0.95, 1.07, y)];
  if (y < 1.13) return [SPINE, SPINE, 0];
  if (y < 1.23) return [SPINE, CHEST, smooth(1.13, 1.23, y)];
  return [CHEST, CHEST, 0];
}

function buildBody(L: Look, R: Rig, seed: number) {
  const g = new Geo();
  const S = R.S;
  const skin = col(L.skin);
  const shirt = col(L.shirt);
  const trim = col(L.trim);
  const pants = col(L.pants);
  const hairC = col(L.hairColor);

  // ---- torso: shirt over trousers, a band stripe across the chest, a trimmed collar
  const keys = L.fem ? TORSO_F : TORSO_M;
  const kx = 0.94 + 0.12 * L.build;
  const kz = 0.95 + 0.1 * L.build;
  const rxK = keys.map((k) => [k[0], k[1]] as [number, number]);
  const frK = keys.map((k) => [k[0], k[2]] as [number, number]);
  const bkK = keys.map((k) => [k[0], k[3]] as [number, number]);
  const y0 = keys[0][0];
  const y1 = keys[keys.length - 1][0];
  const hem = L.fem ? 1.0 : 0.985;
  g.grid(40, 44, (u, v) => {
    const y = y0 + (y1 - y0) * u;
    const flare = 1 + 0.03 * smooth(hem + 0.07, hem + 0.01, y) * smooth(hem - 0.004, hem + 0.004, y);
    const rx = spline(rxK, y) * kx * flare;
    const th = v * 2 * PI;
    const c = Math.cos(th);
    const s = Math.sin(th);
    const rz = (s > 0 ? spline(frK, y) : spline(bkK, y)) * kz * flare;
    tv.set(rx * spow(c, 0.88) * S, y * S, rz * spow(s, 0.88) * S);
    const stripe = y > 1.18 && y < 1.235;
    const c0 = y < hem ? pants : y > 1.412 || stripe ? trim : shirt;
    const [b0, b1, w] = trunkWeight(y);
    // a soft shade down the sides, where the arms keep the light off
    const pit = Math.abs(c) ** 6 * smooth(1.16, 1.3, y) * smooth(1.42, 1.34, y);
    return g.v(tv, pit > 0 ? tc.copy(c0).multiplyScalar(1 - 0.24 * pit) : c0, FAB, b0, b1, w);
  });

  // ---- neck
  const neckR = (L.fem ? 0.041 : 0.047) * S;
  tube(g, [new THREE.Vector3(0, 1.38 * S, -0.014 * S), new THREE.Vector3(0, 1.47 * S, -0.006 * S), new THREE.Vector3(0, 1.575 * S, 0.004 * S)], 8, 16, new THREE.Vector3(1, 0, 0), (u) => {
    const y = 1.38 + u * 0.195;
    if (y < 1.45) return { r: neckR, c: skin, k: SKIN, b0: CHEST, b1: NECK, w: smooth(1.39, 1.45, y) };
    return { r: neckR, c: skin, k: SKIN, b0: NECK, b1: HEAD, w: smooth(1.49, 1.555, y) };
  });

  // ---- arms: a short sleeve with a trimmed edge, then the bare arm
  const bulk = (0.94 + 0.12 * L.build) * (L.fem ? 0.87 : 1);
  const ARM: Array<[number, number]> = [[0, 0.046], [0.05, 0.048], [0.14, 0.049], [0.24, 0.044], [0.272, 0.041], [0.33, 0.045], [0.42, 0.039], [0.53, 0.031], [0.56, 0.028]];
  for (const k of [0, 1]) {
    const s = SIDE[k];
    const sh = R.shoulder[k];
    const el = R.elbow[k];
    const wr = R.wrist[k];
    const dirW = wr.clone().sub(el).normalize();
    const start = sh.clone().add(new THREE.Vector3(-s * 0.055 * S, -0.004 * S, 0));
    const d0 = start.distanceTo(sh);
    const end = wr.clone().addScaledVector(dirW, 0.014 * S);
    const pole = armPole(s, 0.75);
    tube(g, [start, sh, sh.clone().lerp(el, 0.5), el, el.clone().lerp(wr, 0.5), wr, end], 40, 20, pole, (u, len) => {
      const a = u * len - d0;
      const A = a / S;
      let r = A < 0 ? 0.044 : spline(ARM, A);
      r *= bulk;
      const sleeve = A < 0.115;
      if (sleeve) r += 0.005;
      const c0 = !sleeve ? skin : A > 0.097 ? trim : shirt;
      let b0 = UPPER[k];
      let b1 = UPPER[k];
      let w = 0;
      if (A < 0.05) {
        // the top of the shoulder stays with the chest
        b0 = CHEST;
        w = smooth(-0.045, 0.05, A);
      } else if (a > R.l1 - 0.045 * S && a < R.l1 + 0.045 * S) {
        b1 = FORE[k];
        w = smooth(R.l1 - 0.045 * S, R.l1 + 0.045 * S, a);
      } else if (a >= R.l1 + 0.045 * S) {
        b0 = FORE[k];
        b1 = HAND[k];
        w = smooth(R.l1 + R.l2 - 0.025 * S, R.l1 + R.l2 + 0.012 * S, a);
        if (w <= 0) b1 = FORE[k];
      }
      const inner = (sleeve ? 0.15 + 0.15 * smooth(0.09, 0.0, A) : 0.07) + 0.16 * Math.exp(-(((a - R.l1) / (0.024 * S)) ** 2));
      const tuck = 1 - 0.12 * smooth(0.05, -0.03, A);
      return { r: r * S, c: tuck < 1 ? c0.clone().multiplyScalar(tuck) : c0, k: sleeve ? FAB : SKIN, b0, b1, w, inner };
    });
    // the fist round the stick, thumb on top
    const Y = dirW.clone();
    const X = pole.clone().addScaledVector(Y, -pole.dot(Y)).normalize();
    const Z = new THREE.Vector3().crossVectors(X, Y);
    const fist = wr.clone().addScaledVector(Y, 0.042 * S);
    blob(g, fist, [0.034 * S * bulk, 0.047 * S, 0.042 * S * bulk], skin, SKIN, HAND[k], 9, 14, [X, Y, Z]);
    blob(g, fist.clone().addScaledVector(X, -0.03 * S).addScaledVector(Y, 0.014 * S), [0.014 * S, 0.026 * S, 0.014 * S], skin, SKIN, HAND[k], 6, 8, [X, Y, Z]);
  }

  // ---- legs: trousers to the shoe (or shorts and bare calves), then sneakers
  const LEG: Array<[number, number]> = [[-0.07, 0.07], [0, 0.088], [0.12, 0.08], [0.3, 0.066], [0.405, 0.057], [0.5, 0.06], [0.58, 0.058], [0.75, 0.048], [0.83, 0.046]];
  for (const k of [0, 1]) {
    const s = SIDE[k];
    const hp = R.hip[k];
    const kn = R.knee[k];
    const an = R.ankle[k];
    const top = hp.clone().add(new THREE.Vector3(-s * 0.01, 0.07, 0).multiplyScalar(S));
    const d0 = top.distanceTo(hp);
    const bottom = an.clone().add(new THREE.Vector3(0, -0.025 * S, 0));
    tube(g, [top, hp, hp.clone().lerp(kn, 0.5), kn, kn.clone().lerp(an, 0.5), an, bottom], 30, 14, legPole(s), (u, len) => {
      const a = u * len - d0;
      const A = a / S;
      let r = spline(LEG, A) * (L.fem ? 1.06 - 0.1 * clamp(A / 0.8, 0, 1) : 1) * (0.95 + 0.1 * L.build);
      let c0 = pants;
      let kind = FAB;
      if (L.shorts) {
        if (A < 0.3) r += 0.012;
        else {
          c0 = skin;
          kind = SKIN;
          r *= 0.93;
        }
      } else r = Math.max(r, 0.054) + 0.007;
      let b0 = THIGH[k];
      let b1 = THIGH[k];
      let w = 0;
      if (A < 0.02) {
        b0 = PELVIS;
        w = smooth(-0.07, 0.02, A);
      } else if (a > R.lt - 0.05 * S && a < R.lt + 0.05 * S) {
        b1 = SHIN[k];
        w = smooth(R.lt - 0.05 * S, R.lt + 0.05 * S, a);
      } else if (a >= R.lt + 0.05 * S) {
        b0 = SHIN[k];
        b1 = FOOT[k];
        w = smooth(R.lt + R.ls - 0.04 * S, R.lt + R.ls, a);
        if (w <= 0) b1 = SHIN[k];
      }
      return { r: r * S, c: c0, k: kind, b0, b1, w };
    });
    const shoe = col(L.shoe);
    const sole = col(L.sole);
    const C = an.clone().add(new THREE.Vector3(0, -0.04, 0.045).multiplyScalar(S));
    const d = new THREE.Vector3();
    g.grid(12, 18, (u, v) => {
      dirOf(u * PI, v * 2 * PI, d);
      tv.set(C.x + d.x * 0.054 * S, C.y + d.y * 0.047 * S, C.z + d.z * 0.13 * S);
      if (d.z > 0.3 && d.y > 0) tv.y -= (d.z - 0.3) * d.y * 0.03 * S;
      tv.y = Math.max(tv.y, 0.003);
      return g.v(tv, tv.y < 0.024 * S ? sole : shoe, RUBBER, FOOT[k]);
    });
  }

  // ---- head: a rounded skull with a soft jaw, big friendly eyes, brows, nose, ears, a smile
  const C0 = R.skull;
  const { rx, ry, rz } = R;
  const skullPoint = (d: THREE.Vector3, out: THREE.Vector3) => {
    let x = d.x * rx;
    const y = d.y * ry;
    let z = d.z * rz;
    if (d.y < 0.15) {
      const t = (0.15 - d.y) / 1.15;
      x *= 1 - 0.3 * Math.pow(t, 1.3);
      z *= z > 0 ? 1 - 0.08 * t : 1 - 0.22 * t;
    }
    if (z > 0 && d.y < -0.45) z += 0.012 * S * smooth(-0.45, -0.85, d.y);
    if (z < 0 && d.y > -0.2) z *= 1.04;
    return out.set(C0.x + x, C0.y + y, C0.z + z);
  };
  const beardC = hairC;
  const dd = new THREE.Vector3();
  const noseY = (-0.027 * S) / ry;
  const blush = skin.clone().multiply(new THREE.Color(1.12, 0.84, 0.78));
  const fc = new THREE.Color();
  // rows and columns bunch up over the face, so the nose and cheeks stay smooth
  g.grid(34, 48, (u, v) => {
    const th = PI * (u + (0.4 * Math.sin(2 * PI * u)) / (2 * PI));
    const ph = 2 * PI * (v - (0.45 * Math.sin(2 * PI * v)) / (2 * PI));
    dirOf(th, ph, dd);
    skullPoint(dd, tv);
    if (dd.z > 0.4) {
      // the nose: a soft rise in the face itself, longer up the bridge than below the tip
      const gx = dd.x / 0.11;
      const gy = (dd.y - noseY) / (dd.y > noseY ? 0.15 : 0.07);
      tv.addScaledVector(dd, 0.0062 * S * Math.exp(-(gx * gx + gy * gy)) * smooth(0.4, 0.7, dd.z));
    }
    const beard = !!L.beard && dd.y < -0.12 && dd.z > -0.3 && Math.abs(dd.x) < 0.98;
    if (beard) tv.addScaledVector(dd, 0.004 * S * smooth(-0.12, -0.3, dd.y));
    const cx = Math.abs(dd.x) - 0.5;
    const cy = dd.y - noseY + 0.07;
    const cheek = dd.z > 0.2 ? Math.exp(-(cx * cx + cy * cy) / 0.045) : 0;
    fc.copy(skin).lerp(blush, 0.6 * cheek).multiplyScalar(1 - 0.12 * smooth(-0.5, -0.95, dd.y));
    return g.v(tv, beard ? beardC : fc, beard ? HAIR : SKIN, HEAD);
  });
  const zs = (x: number, y: number) => rz * Math.sqrt(Math.max(0, 1 - (x / rx) ** 2 - (y / ry) ** 2));
  const at = (x: number, y: number, z: number) => new THREE.Vector3(C0.x + x, C0.y + y, C0.z + z);
  const white = col('#f3ede3');
  const iris = col('#1b100b');
  const lashC = col('#120b08');
  for (const s of SIDE) {
    const ex = s * 0.037 * S;
    const ey = 0.006 * S;
    const ez = zs(ex, ey) - 0.006 * S;
    blob(g, at(ex, ey, ez), [0.0172 * S, 0.0198 * S, 0.0112 * S], white, EYE, HEAD, 10, 14);
    blob(g, at(ex + s * 0.0008 * S, ey - 0.0015 * S, ez + 0.0084 * S), [0.0122 * S, 0.014 * S, 0.0048 * S], iris, DARK, HEAD, 8, 12);
    // the catch-light sits on the same side in both eyes
    blob(g, at(ex + 0.0036 * S, ey + 0.0032 * S, ez + 0.0128 * S), [0.0032 * S, 0.0032 * S, 0.002 * S], white, GLINT, HEAD, 5, 8);
    // a fine dark lash line along the top of the eye, a touch heavier at the outer corner
    const lash: THREE.Vector3[] = [];
    for (let i = 0; i <= 6; i++) {
      const al = PI * (0.97 - (0.93 * i) / 6);
      const lx = ex + s * Math.cos(al) * 0.0172 * S * 0.9;
      const ly = ey + Math.sin(al) * 0.0198 * S * 0.86;
      lash.push(at(lx, ly, zs(lx, ly) + 0.0009 * S));
    }
    tube(g, lash, 12, 6, new THREE.Vector3(0, 0, 1), (u) => ({ r: 0.0021 * S * (0.55 + 0.8 * u) * Math.sqrt(Math.sin(PI * clamp(u, 0.03, 0.97))), c: lashC, k: HAIR, b0: HEAD, b1: HEAD, w: 0 }));
    const bx = s * 0.039 * S;
    const by = ey + 0.038 * S;
    const tilt = s * 0.1;
    blob(g, at(bx, by, zs(bx, by) - 0.0012 * S), [0.019 * S, 0.0034 * S, 0.0058 * S], hairC, HAIR, HEAD, 6, 12, [
      new THREE.Vector3(Math.cos(tilt), Math.sin(tilt), 0),
      new THREE.Vector3(-Math.sin(tilt), Math.cos(tilt), 0),
      new THREE.Vector3(0, 0, 1),
    ]);
    blob(g, at(s * rx * 0.97, -0.004 * S, -0.006 * S), [0.013 * S, 0.025 * S, 0.018 * S], skin, SKIN, HEAD, 8, 12);
  }
  // a hint of a mouth: a short soft line, turned up at the ends
  const my = -0.054 * S;
  const mw = (L.grin ? 0.018 : 0.014) * S;
  const lift = (L.grin ? 0.006 : 0.0035) * S;
  const mouth: THREE.Vector3[] = [];
  for (let i = 0; i <= 4; i++) {
    const x = -mw + (2 * mw * i) / 4;
    const y = my + lift * (x / mw) ** 2;
    mouth.push(at(x, y, zs(x * 0.8, y) * 0.97 + 0.002 * S));
  }
  tube(g, mouth, 10, 6, new THREE.Vector3(0, 0, 1), (u) => ({ r: 0.0024 * S * Math.sqrt(Math.sin(PI * clamp(u, 0.02, 0.98))), c: col('#4a1d15'), k: LIP, b0: HEAD, b1: HEAD, w: 0 }));
  if (L.beard) blob(g, at(0, -0.04 * S, zs(0, -0.04 * S) + 0.001 * S), [0.023 * S, 0.0058 * S, 0.0085 * S], hairC, HAIR, HEAD, 6, 12);

  // ---- hair
  const hairVar = (d: THREE.Vector3) => hairC.clone().multiplyScalar(0.85 + 0.3 * (0.5 + 0.5 * noise(d.x * 13, d.y * 13, d.z * 13)));
  const cap = (thick: number, bump: (d: THREE.Vector3, ph: number) => number, c: (d: THREE.Vector3) => THREE.Color, kind: number, front = 0.95, back = 2.0, nv = 52) => {
    const d = new THREE.Vector3();
    g.grid(18, nv, (u, v) => {
      const ph = v * 2 * PI;
      const tmax = front + (back - front) * Math.pow(0.5 - 0.5 * Math.cos(ph), 1.2);
      dirOf(u * tmax, ph, d);
      skullPoint(d, tv);
      const edge = smooth(1.0, 0.72, u);
      // thins to almost nothing at the hairline, so no ledge shows over the skin
      tv.addScaledVector(d, (thick * edge * (1 + bump(d, ph)) + 0.0035 * smooth(1.0, 0.82, u) + 0.0008) * S);
      return g.v(tv, c(d), kind, HEAD);
    });
  };
  const volume = (centre: THREE.Vector3, r: [number, number, number], mask: (d: THREE.Vector3) => number, rough: (d: THREE.Vector3) => number, c: (d: THREE.Vector3) => THREE.Color, kind: number) => {
    const d = new THREE.Vector3();
    const inner = new THREE.Vector3();
    g.grid(32, 48, (u, v) => {
      dirOf(u * PI, v * 2 * PI, d);
      const k = 1 + rough(d);
      tv.set(centre.x + d.x * r[0] * k, centre.y + d.y * r[1] * k, centre.z + d.z * r[2] * k);
      const m = mask(d);
      if (m > 0) {
        skullPoint(d, inner);
        inner.sub(C0).multiplyScalar(0.88).add(C0);
        tv.lerp(inner, m);
      }
      return g.v(tv, c(d), kind, HEAD);
    });
  };
  /** 0 where hair grows, 1 below the hairline (face, temples, nape), soft across it. */
  const hairline = (front: number, back: number, e = 1.2) => (d: THREE.Vector3) => {
    const th = Math.acos(clamp(d.y, -1, 1));
    const ph = Math.atan2(d.x, d.z);
    const edge = front + (back - front) * Math.pow(0.5 - 0.5 * Math.cos(ph), e);
    return smooth(edge - 0.16, edge + 0.2, th);
  };
  const strands = (count: number, len: number, rad: number, braid: boolean, gather: number, from = 58) => {
    const ca = Math.cos(LOCS_PITCH);
    const sa = Math.sin(LOCS_PITCH);
    const down = new THREE.Vector3(0, -ca, sa);
    const d = new THREE.Vector3();
    for (let j = 0; j < count; j++) {
      const row = j % 2;
      const ph = ((from + ((360 - 2 * from) * (j + 0.5)) / count) * PI) / 180;
      dirOf(row ? 1.22 : 0.86, ph, d);
      const root = skullPoint(d, new THREE.Vector3()).addScaledVector(d, 0.006 * S);
      const outward = new THREE.Vector3(d.x, 0, d.z).normalize();
      const l = len * (0.85 + 0.3 * hash(seed * 7 + j)) * S;
      const p1 = root.clone().addScaledVector(outward, 0.02 * S).addScaledVector(down, 0.025 * S);
      const p2 = root.clone().addScaledVector(outward, 0.027 * S).addScaledVector(down, l * 0.5);
      const p3 = root.clone().addScaledVector(outward, 0.031 * S).addScaledVector(down, l);
      p2.x = C0.x + (p2.x - C0.x) * (1 - gather * 0.5);
      p3.x = C0.x + (p3.x - C0.x) * (1 - gather);
      const shade = hairC.clone().multiplyScalar(0.8 + 0.4 * hash(seed + j * 1.7));
      const turns = l / (0.011 * S);
      tube(g, [root, p1, p2, p3], braid ? 18 : 10, 7, new THREE.Vector3(1, 0, 0), (u) => {
        let r = rad * S * (1 - 0.25 * u) * Math.sqrt(Math.min(1, (1 - u) / 0.07 + 0.02));
        if (braid) r *= 1 + 0.3 * Math.abs(Math.sin(u * turns * PI));
        return { r, c: shade, k: HAIR, b0: HEAD, b1: HEAD, w: 0 };
      });
    }
  };
  switch (L.hair) {
    case 'fade':
      cap(0.006, () => 0, hairVar, HAIR);
      break;
    case 'twa':
      cap(0.017, (d) => 0.12 * noise(d.x * 7, d.y * 7, d.z * 7), hairVar, HAIR);
      break;
    case 'locs':
      cap(0.014, (d, ph) => 0.14 * Math.sin(ph * 13) * smooth(0.1, 0.8, d.y), hairVar, HAIR);
      strands(26, 0.2, 0.0105, false, 0);
      break;
    case 'braids':
      cap(0.009, (_d, ph) => 0.45 * Math.cos(ph * 12), hairVar, HAIR, 0.98, 2.05, 72);
      strands(22, 0.27, 0.0075, true, 0.55, 76);
      break;
    case 'bun':
      cap(0.012, (d, ph) => 0.12 * Math.sin(ph * 12) * smooth(0.3, 0.9, d.y), hairVar, HAIR);
      blob(g, at(0, ry * 0.86, -rz * 0.42), [0.062 * S, 0.05 * S, 0.062 * S], hairVar, HAIR, HEAD, 14, 20, undefined, (d) => 1 + 0.035 * Math.sin(Math.atan2(d.x, d.z) * 9 + d.y * 6));
      break;
    case 'puff':
      cap(0.016, (d) => 0.1 * noise(d.x * 7, d.y * 7, d.z * 7), hairVar, HAIR);
      blob(g, at(0, ry * 0.98, -rz * 0.22), [0.076 * S, 0.068 * S, 0.076 * S], hairVar, HAIR, HEAD, 16, 24, undefined, (d) => 1 + 0.03 * noise(d.x * 3 + seed, d.y * 3, d.z * 3));
      break;
    case 'afro':
      // one soft rounded mass; the shader gives it a fine grain
      volume(at(0, 0.03 * S, -0.024 * S), [rx + 0.062 * S, ry + 0.054 * S, rz + 0.056 * S], hairline(1.0, 2.3, 0.6), (d) => 0.02 * noise(d.x * 3 + seed, d.y * 3, d.z * 3) + 0.016 * noise(d.x * 8.5, d.y * 8.5 + seed, d.z * 8.5), hairVar, HAIR);
      break;
    case 'wrap': {
      const [a, b] = (L.wrap ?? [GOLD, TEAL]).map((h) => col(h));
      // wavy bands of two colours, wrapped round in soft folds
      const cloth = (d: THREE.Vector3) => (Math.sin(d.y * 10 + Math.sin(Math.atan2(d.x, d.z) * 2) * 0.9) > 0 ? a : b);
      const folds = (d: THREE.Vector3) => 0.03 * Math.sin(Math.atan2(d.x, d.z) * 6 + d.y * 5);
      cap(0.05, (d, ph) => -0.5 + 1.1 * smooth(-0.2, 0.95, d.y) * (0.55 + 0.45 * Math.cos(ph + PI)) + 2.4 * folds(d), cloth, FAB, 0.92, 1.9);
      blob(g, at(0, ry + 0.035 * S, rz * 0.28), [0.044 * S, 0.034 * S, 0.04 * S], cloth, FAB, HEAD, 10, 14, undefined, (d) => 1 + folds(d) * 1.6);
      break;
    }
    case 'cap': {
      const [a, b] = (L.wrap ?? [GOLD, TEAL]).map((h) => col(h));
      cap(0.006, () => 0, hairVar, HAIR);
      cap(0.017, () => 0, () => a, RUBBER, 1.12, 1.5);
      // worn backwards: the brim over the nape, tipped up
      const tilt = 0.35;
      blob(g, at(0, 0.035 * S, -(rz + 0.03 * S)), [0.076 * S, 0.0075 * S, 0.056 * S], b, RUBBER, HEAD, 6, 16, [
        new THREE.Vector3(1, 0, 0),
        new THREE.Vector3(0, Math.cos(tilt), Math.sin(tilt)),
        new THREE.Vector3(0, -Math.sin(tilt), Math.cos(tilt)),
      ]);
      blob(g, at(0, ry + 0.02 * S, 0), [0.008 * S, 0.005 * S, 0.008 * S], b, RUBBER, HEAD, 4, 8);
      break;
    }
    default:
      break;
  }
  return g.build();
}

// ---------------------------------------------------------------- the shader look

/** Soft value noise for the grain in the hair (GLSL, no sine, so it holds up on phones). */
const GRAIN_GLSL = `
float ibH(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float ibN(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(ibH(i), ibH(i + vec3(1.0, 0.0, 0.0)), f.x), mix(ibH(i + vec3(0.0, 1.0, 0.0)), ibH(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(ibH(i + vec3(0.0, 0.0, 1.0)), ibH(i + vec3(1.0, 0.0, 1.0)), f.x), mix(ibH(i + vec3(0.0, 1.0, 1.0)), ibH(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
`;

function folkMaterial(env: THREE.Texture) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0, envMap: env, envMapIntensity: 0.55, side: THREE.DoubleSide });
  const uniforms = { uRim: { value: new THREE.Color(1.0, 0.62, 0.34).multiplyScalar(0.55) }, uWrap: { value: 0.5 } };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aKind;\nvarying float vKind;\nvarying vec3 vObjP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvKind = aKind;\nvObjP = position;');
    // Wrap the diffuse light round the form: soft terminators, the hand-made animated look.
    const lights = THREE.ShaderChunk.lights_physical_pars_fragment.replace(
      'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );',
      'reflectedLight.directDiffuse += saturate( ( dot( geometryNormal, directLight.direction ) + uWrap ) / ( 1.0 + uWrap ) ) * directLight.color * diffuseBRDF * ( 1.0 - F );',
    );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim;\nuniform float uWrap;\nvarying float vKind;\nvarying vec3 vObjP;\n' + GRAIN_GLSL)
      .replace('#include <lights_physical_pars_fragment>', lights)
      // hair: a dim sheen in its own colour, so dark hair stays dark under the lamp
      .replace(
        '#include <aomap_fragment>',
        `if (kd > 1.5 && kd < 2.5) {
          vec3 tint = diffuseColor.rgb / max(max(diffuseColor.r, diffuseColor.g), max(diffuseColor.b, 1e-4));
          reflectedLight.indirectSpecular *= 0.3 * tint;
          reflectedLight.directSpecular *= 0.55 * tint;
        }
        #include <aomap_fragment>`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float kd = floor(vKind + 0.5);
        roughnessFactor = kd < 0.5 ? 0.86 : kd < 1.5 ? 0.5 : kd < 2.5 ? 0.6 : kd < 3.5 ? 0.22 : kd < 4.5 ? 0.12 : kd < 5.5 ? 0.3 : kd < 6.5 ? 0.58 : 0.36;
        if (kd > 1.5 && kd < 2.5) {
          vec3 gq = vObjP * 240.0;
          float grain = ibN(gq) * 0.6 + ibN(gq * 2.3 + 7.1) * 0.4;
          float gaa = clamp(1.3 - length(fwidth(gq)) * 1.6, 0.0, 1.0);
          diffuseColor.rgb *= 1.0 + (grain - 0.5) * 0.55 * gaa;
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          float fres = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
          float rimK = kd < 0.5 ? 0.55 : kd < 1.5 ? 0.75 : kd < 2.5 ? 0.32 : kd > 5.5 && kd < 6.5 ? 0.45 : 0.0;
          totalEmissiveRadiance += uRim * fres * rimK;
          if (kd > 0.5 && kd < 1.5) totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.55, 0.4) * 0.05;
          if (kd > 2.5 && kd < 3.5) totalEmissiveRadiance += diffuseColor.rgb * 0.16;
          if (kd > 4.5 && kd < 5.5) totalEmissiveRadiance += vec3(1.4);
        }`,
      );
  };
  m.customProgramCacheKey = () => 'ib-folk';
  return m;
}

// ---------------------------------------------------------------- the parts they play

interface Hit {
  b: number;
  note: number;
  vel: number;
}
function compose(role: Role, seed: number, cand: number[][]): Hit[][] {
  const hands: Hit[][] = [[], []];
  const walk = [Math.floor(cand[0].length / 2), Math.floor(cand[1].length / 2)];
  const push = (k: number, b: number, vel: number) => {
    const c = cand[k];
    walk[k] = clamp(walk[k] + Math.round((hash(seed + b * 3.7 + k) - 0.5) * 3.2), 0, c.length - 1);
    hands[k].push({ b, note: c[walk[k]], vel });
  };
  if (role === 'lead') {
    let hand = 0;
    for (let s = 0; s < 32; s++) {
      const b = s / 2;
      const on = s % 2 === 0;
      let prob = s % 8 === 0 ? 1 : on ? 0.8 : 0.52;
      if (s >= 28) prob *= 0.4; // the phrase breathes at its end
      if (hash(seed + s * 1.31) > prob) continue;
      if (s > 0 && s < 28 && hash(seed + s * 2.17) < 0.14) {
        hand ^= 1;
        push(hand, b - 0.25, 0.55);
      }
      hand ^= 1;
      push(hand, b, s % 8 === 0 ? 1 : on ? 0.8 : 0.62);
    }
  } else if (role === 'strum') {
    // the calypso strum: a bass note on one and three, chords on every off-beat
    for (let q = 0; q < 16; q++) {
      if (q % 2 === 0) push(1, q, q % 4 === 0 ? 1 : 0.75);
      push(0, q + 0.5, 0.7);
      push(1, q + 0.535, 0.6);
    }
  } else {
    for (let bar = 0; bar < 4; bar++) {
      const o = bar * 4;
      push(1, o, 1);
      push(0, o + 1.5, 0.8);
      push(1, o + 2, 0.9);
      push(0, o + 3, 0.75);
      if (bar % 2) push(1, o + 3.5, 0.7);
    }
  }
  return hands.map((h) => {
    h.sort((a, b) => a.b - b.b);
    const out: Hit[] = [];
    for (const x of h) if (!out.length || x.b - out[out.length - 1].b >= 0.2) out.push(x);
    while (out.length > 1 && out[0].b + CYCLE - out[out.length - 1].b < 0.2) out.pop();
    return out;
  });
}

const span = { b0: 0, b1: 0, h0: null as unknown as Hit, h1: null as unknown as Hit };
/** The hits either side of beat x in a part that repeats every CYCLE beats. */
function around(h: Hit[], x: number) {
  const c = Math.floor(x / CYCLE);
  const r = x - c * CYCLE;
  let j = h.length - 1;
  while (j >= 0 && h[j].b > r) j--;
  if (j < 0) {
    span.h0 = h[h.length - 1];
    span.b0 = (c - 1) * CYCLE + span.h0.b;
  } else {
    span.h0 = h[j];
    span.b0 = c * CYCLE + span.h0.b;
  }
  if (j + 1 < h.length) {
    span.h1 = h[j + 1];
    span.b1 = c * CYCLE + span.h1.b;
  } else {
    span.h1 = h[0];
    span.b1 = (c + 1) * CYCLE + span.h1.b;
  }
  return span;
}

/** Height of a stroke, 0 at each hit and 1 at the top: a quick rebound, a hold, a falling strike. */
function stroke(tau: number, sigma: number, gap: number, fallExtra: number) {
  let tr = Math.min(gap * 0.5, 0.42);
  let tf = Math.min(gap * 0.5, 0.36) + fallExtra;
  if (tr + tf > gap) {
    const k = gap / (tr + tf);
    tr *= k;
    tf *= k;
  }
  if (tau < tr) return Math.sin((PI / 2) * (tau / tr));
  if (sigma < tf) return Math.sin((PI / 2) * (sigma / tf));
  return 1;
}
const liftFor = (gap: number, vel: number) => clamp(0.03 + 0.075 * gap, 0.045, 0.14) * (0.75 + 0.35 * vel);

// ---------------------------------------------------------------- the band

export interface BandSpot {
  pan: THREE.Group;
  hits: Float32Array;
  pos: THREE.Vector3;
  yaw: number;
}
export interface Cue {
  midi: number;
  vel: number;
}

function ik(a: THREE.Vector3, target: THREE.Vector3, l1: number, l2: number, pole: THREE.Vector3, mid: THREE.Vector3, end: THREE.Vector3) {
  const d = end.subVectors(target, a);
  let dist = d.length();
  // Soft reach: near full stretch the elbow would whip about, so the last tenth eases in.
  const max = (l1 + l2) * 0.999;
  const soft = max * 0.88;
  if (dist > soft) dist = soft + (max - soft) * (1 - Math.exp(-(dist - soft) / (max - soft)));
  dist = Math.max(dist, Math.abs(l1 - l2) + 1e-3);
  d.normalize();
  const along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(l1 * l1 - along * along, 0));
  mid.copy(pole).addScaledVector(d, -pole.dot(d)).normalize();
  mid.multiplyScalar(h).addScaledVector(d, along).add(a);
  end.multiplyScalar(dist).add(a);
}

const PENTA = [0, 2, 4, 7, 9];

export function createBand(env: THREE.Texture, quality: SetQuality, spots: BandSpot[], noteLocal: THREE.Vector3[]) {
  const group = new THREE.Group();
  const material = folkMaterial(env);
  const stickMat = new THREE.MeshStandardMaterial({ color: 0xd2b48a, roughness: 0.45, envMap: env });
  const tipMat = new THREE.MeshStandardMaterial({ color: 0x9c2219, roughness: 0.5, envMap: env });
  const stickGeo = new THREE.CylinderGeometry(0.0062, 0.0068, 1, 8, 1);
  stickGeo.translate(0, 0.5, 0);
  const sticks = new THREE.InstancedMesh(stickGeo, stickMat, spots.length * 2);
  const tips = new THREE.InstancedMesh(new THREE.SphereGeometry(TIP_R, 12, 9), tipMat, spots.length * 2);
  for (const m of [sticks, tips]) {
    m.frustumCulled = false;
    m.castShadow = true;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(m);
  }

  const players = spots.map((spot, i) => {
    const L = LOOKS[i % LOOKS.length];
    const R = makeRig(L);
    const geo = buildBody(L, R, i + 1);
    // bind frames, in the player's own space
    const bind: THREE.Matrix4[] = [];
    for (let j = 0; j < NB; j++) bind.push(new THREE.Matrix4());
    bind[PELVIS].makeTranslation(R.pelvis.x, R.pelvis.y, R.pelvis.z);
    bind[SPINE].makeTranslation(R.spine.x, R.spine.y, R.spine.z);
    bind[CHEST].makeTranslation(R.chest.x, R.chest.y, R.chest.z);
    bind[NECK].makeTranslation(R.neck.x, R.neck.y, R.neck.z);
    bind[HEAD].makeTranslation(R.head.x, R.head.y, R.head.z);
    const rnd = (k: number) => hash(i * 7.31 + k * 1.93);
    const elbowOut = 0.62 + 0.3 * rnd(9);
    for (const k of [0, 1]) {
      const s = SIDE[k];
      const bp = armPole(s, 0.75);
      const grip = R.wrist[k].clone().addScaledVector(R.wrist[k].clone().sub(R.elbow[k]).normalize(), 0.055 * R.S);
      limbFrame(bind[UPPER[k]], R.shoulder[k], R.elbow[k], bp);
      limbFrame(bind[FORE[k]], R.elbow[k], R.wrist[k], bp);
      limbFrame(bind[HAND[k]], R.wrist[k], grip, bp);
      limbFrame(bind[THIGH[k]], R.hip[k], R.knee[k], legPole(s));
      limbFrame(bind[SHIN[k]], R.knee[k], R.ankle[k], legPole(s));
      bind[FOOT[k]].makeTranslation(R.ankle[k].x, R.ankle[k].y, R.ankle[k].z);
    }
    const bones = bind.map(() => {
      const b = new THREE.Bone();
      b.matrixAutoUpdate = false;
      b.matrixWorldAutoUpdate = false;
      return b;
    });
    const skeleton = new THREE.Skeleton(bones, bind.map((m) => m.clone().invert()));
    const mesh = new THREE.SkinnedMesh(geo, material);
    mesh.bind(skeleton, new THREE.Matrix4());
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    group.add(mesh);

    // where they stand, and what each hand can reach
    const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), spot.yaw);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(qYaw);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(qYaw);
    spot.pan.updateMatrixWorld(true);
    const notes = noteLocal.map((p) => p.clone().applyMatrix4(spot.pan.matrixWorld));
    const normal = new THREE.Vector3(0, 1, 0).applyQuaternion(spot.pan.quaternion);
    const reach = (R.l1 + R.l2) * 1.18;
    const cand: number[][] = [0, 1].map((k) => {
      const ok: Array<[number, number]> = [];
      notes.forEach((P, id) => {
        const rel = tv.subVectors(P, spot.pos);
        const lat = rel.dot(right) * SIDE[k];
        const dist = Math.hypot(rel.x, rel.z);
        const ring = id < 12 ? 0 : id < 24 ? 1 : 2;
        const wantRing = L.role === 'bass' ? ring === 0 : L.role === 'strum' ? ring >= 1 : true;
        if (lat > -0.02 && dist < Math.min(0.62, reach) && dist > 0.26 && wantRing) ok.push([Math.atan2(rel.dot(fwd), lat), id]);
      });
      if (ok.length < 2) notes.forEach((_P, id) => ok.push([id, id]));
      return ok.sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    });
    // at rest each stick waits over a near note on its own side
    const rest = cand.map((c, k) => {
      const ideal = spot.pos.clone().addScaledVector(fwd, 0.4).addScaledVector(right, SIDE[k] * 0.1);
      return c.reduce((best, id) => (notes[id].distanceToSquared(ideal) < notes[best].distanceToSquared(ideal) ? id : best), c[0]);
    });
    const parts = compose(L.role, i * 13 + 5, cand);
    return {
      L,
      R,
      mesh,
      bones,
      skeleton,
      spot,
      qYaw,
      fwd,
      right,
      notes,
      normal,
      parts,
      rest,
      lag: i === 0 ? 0 : (rnd(1) - 0.35) * 0.07,
      bounce: (0.6 + 0.6 * rnd(2)) * (L.role === 'bass' ? 1.2 : 1),
      sway: 0.35 + 0.65 * rnd(3),
      wine: rnd(4) < 0.45 ? 0.3 + 0.6 * rnd(5) : 0,
      nod: 0.6 + 0.6 * rnd(6),
      look: rnd(7),
      // the hero pan's player stands taller: the film's opening looks down past his head
      lean: i === 0 ? 0.05 : 0.1 + 0.08 * rnd(8),
      elbowOut,
      lift: (0.9 + 0.3 * rnd(10)) * (L.role === 'bass' ? 1.2 : 1),
      phase: rnd(11) * 2 * PI,
    };
  });

  // scratch
  const M = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const qP = new THREE.Quaternion();
  const qS = new THREE.Quaternion();
  const qC = new THREE.Quaternion();
  const qN = new THREE.Quaternion();
  const qH = new THREE.Quaternion();
  const e = new THREE.Euler(0, 0, 0, 'YXZ');
  const ONE = new THREE.Vector3(1, 1, 1);
  const UP = new THREE.Vector3(0, 1, 0);
  const pelvisP = new THREE.Vector3();
  const spineP = new THREE.Vector3();
  const chestP = new THREE.Vector3();
  const neckP = new THREE.Vector3();
  const headP = new THREE.Vector3();
  const sh = new THREE.Vector3();
  const elb = new THREE.Vector3();
  const wri = new THREE.Vector3();
  const grip = new THREE.Vector3();
  const tip = new THREE.Vector3();
  const P = new THREE.Vector3();
  const G = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const pole = new THREE.Vector3();
  const hipP = new THREE.Vector3();
  const knee = new THREE.Vector3();
  const ank = new THREE.Vector3();
  const t1 = new THREE.Vector3();
  const t2 = new THREE.Vector3();
  const stickScale = new THREE.Vector3();
  const local = (pl: (typeof players)[number], x: number, y: number, z: number, out: THREE.Vector3) => out.set(x, y, z).applyQuaternion(pl.qYaw).add(pl.spot.pos);
  const rotate = (out: THREE.Quaternion, base: THREE.Quaternion, pitch: number, yaw: number, roll: number) => out.copy(base).multiply(q.setFromEuler(e.set(pitch, yaw, roll, 'YXZ')));
  const offset = (out: THREE.Vector3, from: THREE.Vector3, qq: THREE.Quaternion, a: THREE.Vector3, b: THREE.Vector3) => out.subVectors(a, b).applyQuaternion(qq).add(from);

  /** Where a stick tip is and where its hand wants to be, for one hand at beat x. */
  function hand(pl: (typeof players)[number], k: number, x: number, live: number) {
    const part = pl.parts[k];
    const sp = around(part, x);
    const gap = sp.b1 - sp.b0;
    const tau = x - sp.b0;
    const lat = smooth(0.15, 0.7, tau / gap);
    const n0 = sp.h0.note;
    const n1 = sp.h1.note;
    const H = liftFor(gap, sp.h1.vel) * pl.lift;
    const tipH = H * stroke(tau, sp.b1 - x, gap, 0);
    // the hand moves less, starts down first and follows through after the strike
    const hs = around(part, x - 0.07);
    const hGap = hs.b1 - hs.b0;
    const handH = 0.42 * liftFor(hGap, hs.h1.vel) * pl.lift * stroke(x - 0.07 - hs.b0, hs.b1 - (x - 0.07), hGap, 0.14);
    P.copy(pl.notes[n0]).lerp(pl.notes[n1], lat);
    const restP = pl.notes[pl.rest[k]];
    const idle = 0.075 + 0.008 * Math.sin(x * PI + k * 2);
    P.lerp(restP, 1 - live);
    return { tipH: tipH * live + idle * (1 - live), handH: handH * live + idle * 0.3 * (1 - live) };
  }

  let lastB = -1e9;
  const cues: Cue[] = [];

  function update(B: number, time: number, live: number[]) {
    cues.length = 0;
    players.forEach((pl, i) => {
      const lv = live[i];
      const R = pl.R;
      const S = R.S;
      const Bp = B - pl.lag;
      const Bg = Bp - 0.05;
      const gg = 0.45 + 0.55 * lv;
      const dip = Math.pow(0.5 + 0.5 * Math.cos(2 * PI * Bg), 1.6) * pl.bounce * gg;
      const sw = Math.sin(PI * (Bg - 0.5)) * pl.sway * gg;
      const fb = Math.cos(PI * (Bg - 0.5)) * pl.wine * gg;

      // ---- trunk
      local(pl, 0.028 * sw, R.pelvis.y - 0.012 * S - 0.022 * S * dip, 0.012 * fb - 0.015, pelvisP);
      const pYaw = 0.08 * sw + 0.05 * fb;
      const pRoll = -0.05 * sw;
      rotate(qP, pl.qYaw, 0.04, pYaw, pRoll);
      rotate(qS, qP, pl.lean * 0.5 + 0.03 * dip, -0.6 * pYaw, -0.6 * pRoll);
      offset(spineP, pelvisP, qP, R.spine, R.pelvis);
      rotate(qC, qS, pl.lean * 0.5, -0.3 * pYaw, -0.3 * pRoll);
      offset(chestP, spineP, qS, R.chest, R.spine);
      rotate(qN, qC, 0.08, 0, 0);
      offset(neckP, chestP, qC, R.neck, R.chest);
      const nod = 0.07 * pl.nod * (0.5 + 0.5 * Math.cos(2 * PI * (Bg - 0.1))) * gg;
      const lookYaw = 0.22 * pl.look * Math.sin((2 * PI * Bp) / CYCLE + pl.phase);
      const tilt = 0.06 * pl.sway * Math.sin(PI * (Bg - 0.62)) * gg;
      rotate(qH, qN, 0.22 + nod, lookYaw, tilt);
      offset(headP, neckP, qN, R.head, R.neck);
      const bm = pl.bones;
      bm[PELVIS].matrixWorld.compose(pelvisP, qP, ONE);
      bm[SPINE].matrixWorld.compose(spineP, qS, ONE);
      bm[CHEST].matrixWorld.compose(chestP, qC, ONE);
      bm[NECK].matrixWorld.compose(neckP, qN, ONE);
      bm[HEAD].matrixWorld.compose(headP, qH, ONE);

      // ---- arms and sticks
      for (const k of [0, 1]) {
        const s = SIDE[k];
        const { tipH, handH } = hand(pl, k, Bp, lv);
        offset(sh, chestP, qC, R.shoulder[k], R.chest);
        sh.addScaledVector(UP, 0.1 * handH);
        const n = pl.normal;
        const rel = t1.subVectors(P, pl.spot.pos);
        const horiz = Math.hypot(rel.x, rel.z);
        const bk = clamp(horiz - 0.3, 0.02, 0.15);
        G.copy(P)
          .addScaledVector(pl.fwd, -bk)
          .addScaledVector(n, 0.12 + (0.15 - bk) * 0.7 + handH)
          .addScaledVector(pl.right, s * 0.025);
        tip.copy(P).addScaledVector(n, tipH + TIP_R);
        dir.subVectors(G, tip).normalize();
        grip.copy(tip).addScaledVector(dir, STICK);
        t2.subVectors(sh, grip).normalize();
        wri.copy(dir).multiplyScalar(0.6).addScaledVector(t2, 0.4).normalize().multiplyScalar(0.06 * S).add(grip);
        pole.set(s * pl.elbowOut, -0.65, -0.2).normalize().applyQuaternion(qC);
        ik(sh, wri, R.l1, R.l2, pole, elb, t2);
        // out of reach: the hand stays on the arm and the stick goes with it
        if (t2.distanceToSquared(wri) > 1e-8) {
          t1.subVectors(t2, wri);
          grip.add(t1);
          tip.add(t1);
          wri.copy(t2);
        }
        limbFrame(bm[UPPER[k]].matrixWorld, sh, elb, pole);
        limbFrame(bm[FORE[k]].matrixWorld, elb, wri, pole);
        limbFrame(bm[HAND[k]].matrixWorld, wri, grip, pole);
        const butt = t1.copy(grip).addScaledVector(dir, 0.03);
        t2.subVectors(tip, butt);
        const len = t2.length();
        q.setFromUnitVectors(UP, t2.multiplyScalar(1 / len));
        M.compose(butt, q, stickScale.set(1, len, 1));
        sticks.setMatrixAt(i * 2 + k, M);
        M.compose(tip, q, ONE);
        tips.setMatrixAt(i * 2 + k, M);
      }

      // ---- legs: feet planted, the free heel lifts as the weight shifts
      for (const k of [0, 1]) {
        const s = SIDE[k];
        const weight = 0.5 + 0.5 * Math.sin(PI * (Bg - 0.5)) * s;
        const heel = 0.14 * smooth(0.4, 0.05, weight) * pl.sway * gg;
        local(pl, R.ankle[k].x, R.ankle[k].y, R.ankle[k].z, ank);
        // pivot on the ball of the foot
        const ball = local(pl, R.ankle[k].x, 0.02, R.ankle[k].z + 0.11 * S, t1);
        q.setFromAxisAngle(pl.right, heel);
        ank.sub(ball).applyQuaternion(q).add(ball);
        offset(hipP, pelvisP, qP, R.hip[k], R.pelvis);
        pole.copy(legPole(s)).applyQuaternion(pl.qYaw);
        ik(hipP, ank, R.lt, R.ls, pole, knee, t2);
        limbFrame(bm[THIGH[k]].matrixWorld, hipP, knee, pole);
        limbFrame(bm[SHIN[k]].matrixWorld, knee, t2, pole);
        qH.copy(q).multiply(pl.qYaw);
        bm[FOOT[k]].matrixWorld.compose(t2, qH, ONE);
      }

      // ---- the pan lights where each stick lands; the lead pans are heard when the track is off
      const hits = pl.spot.hits;
      hits.fill(-100);
      if (lv > 0.01)
        for (const part of pl.parts) {
          const c = Math.floor(Bp / CYCLE);
          for (let cyc = c - 1; cyc <= c; cyc++)
            for (const h of part) {
              const b = cyc * CYCLE + h.b;
              if (b > Bp || Bp - b > 6.5) continue;
              const t = time - (Bp - b) * BEAT;
              if (t > hits[h.note]) hits[h.note] = t;
              if (pl.L.role === 'lead' && lv > 0.5 && b > lastB - pl.lag && B - lastB < 0.5) {
                const ring = h.note < 12 ? 0 : h.note < 24 ? 1 : 2;
                const kk = ring === 0 ? h.note : ring === 1 ? h.note - 12 : h.note - 24;
                cues.push({ midi: 55 + 12 * ring + PENTA[kk % 5] + 12 * Math.floor(kk / 5), vel: 0.45 + 0.4 * h.vel });
              }
            }
        }
    });
    lastB = B;
    sticks.instanceMatrix.needsUpdate = true;
    tips.instanceMatrix.needsUpdate = true;
    return cues;
  }

  return {
    group,
    players,
    update,
    dispose() {
      players.forEach((pl) => {
        pl.mesh.geometry.dispose();
        pl.skeleton.dispose();
      });
      material.dispose();
      stickMat.dispose();
      tipMat.dispose();
      sticks.geometry.dispose();
      tips.geometry.dispose();
      void quality;
    },
  };
}
