import * as THREE from 'three';
import { KEYS, ORBIT_HANDOFF, type Sampled } from './timeline';
import { bitcoinShapes } from './island';
import { STACK_REST, type StackPose, type createStack } from './stack';

// Atoll, round 4: the stack rises out of a worksite in time-lapse. Between the orbit hand-off
// (c = 5.6) and the Atoll key (c = 6) the camera comes down out of the twilight onto the middle
// of the island: three tower cranes, scaffold towers at the corners, work lights, barges and
// trucks drawing light trails. Barges bring the glass layers in from the sea and the big crane
// sets them on the scaffold one by one, bottom up. Then the site packs itself away: the cranes
// climb down, the scaffolding comes off top first, the lights go out and the finished stack
// lights up on its own. Nothing here is on screen outside c 5.6 to 5.99.

type Stack = ReturnType<typeof createStack>;
type V3 = [number, number, number];

export const BUILD_FROM = ORBIT_HANDOFF.c;
export const BUILD_TO = 6;
const HIDE = 5.99;

const sm = THREE.MathUtils.smoothstep;
const lerp = THREE.MathUtils.lerp;
const TAU = Math.PI * 2;

// ---- the descent: from the hand-off frame high above the island down to key 6
const K6 = KEYS[6];
type Hand = { c: number; cam: V3; look: V3; fov: number; shift?: number; tall?: number };

function polar(cam: readonly number[], look: readonly number[]) {
  const dx = cam[0] - look[0];
  const dy = cam[1] - look[1];
  const dz = cam[2] - look[2];
  const d = Math.hypot(dx, dy, dz);
  return { d, el: Math.asin(dy / d), az: Math.atan2(dx, dz) };
}
// Cubic ease with a given start slope and a soft landing: the dive keeps the orbit's momentum.
const dive = (u: number, m0: number) => ((m0 - 2) * u + (3 - 2 * m0)) * u * u + m0 * u;

/** The camera for c in [5.6, 6): call on the sampled key before framing. Pass-through elsewhere. */
export function descend(c: number, s: Sampled): Sampled {
  // Until the site opens the stack does not exist: keep it and its labels out of the landing above.
  if (c >= 4.5 && c < BUILD_FROM) return { ...s, stack: 0, explode: 0 };
  if (c < BUILD_FROM || c >= BUILD_TO) return s;
  const H = ORBIT_HANDOFF as Hand;
  const u = (c - H.c) / (BUILD_TO - H.c);
  const a = polar(H.cam, H.look);
  const b = polar(K6.cam, K6.look);
  // Distance falls on a log scale (a Google Earth zoom); the tilt and the orbit come later.
  const d = Math.exp(lerp(Math.log(a.d), Math.log(b.d), dive(u, 1.4)));
  const el = lerp(a.el, b.el, sm(u, 0.12, 1));
  let daz = b.az - a.az;
  if (daz > Math.PI) daz -= TAU;
  if (daz < -Math.PI) daz += TAU;
  const az = a.az + daz * sm(u, 0.05, 1);
  const kl = sm(u, 0.25, 1);
  const look: V3 = [lerp(H.look[0], K6.look[0], kl), lerp(H.look[1], K6.look[1], kl), lerp(H.look[2], K6.look[2], kl)];
  const ce = Math.cos(el);
  const cam: V3 = [look[0] + d * ce * Math.sin(az), look[1] + d * Math.sin(el), look[2] + d * ce * Math.cos(az)];
  return {
    ...s,
    cam,
    look,
    fov: lerp(H.fov, K6.fov, sm(u, 0, 1)),
    shift: lerp(H.shift ?? 0, K6.shift, sm(u, 0.1, 0.75)),
    tall: lerp(H.tall ?? 0, K6.tall, sm(u, 0.1, 0.75)),
    // The stack is at full size the whole way; its labels wait for the finished stack.
    stack: 1,
    explode: sm(c, 5.975, 5.998),
  };
}

// ---- the schedule (scroll key c)
const CYCLE = 0.068;
const LIFT0 = 5.646;
const LIFT_AT = [0, 1, 2, 3].map((i) => LIFT0 + i * CYCLE);
// Within a lift cycle u in [0, 1]: hook down onto the glass, hoist, slew in, lower, let go, return.
const U = { attach: 0.06, hoisted: 0.24, slewFrom: 0.2, slewTo: 0.62, rest: 0.8, free: 0.85 };
const SCAFF: Array<[number, number]> = [
  [5.6, -0.6], [5.645, 3.9], [5.7, 4.0], [5.735, 5.7], [5.77, 5.8], [5.8, 7.5], [5.84, 7.6], [5.875, 9.45], [5.928, 9.45], [5.962, -0.6],
];
const ERECT: [number, number] = [5.6, 5.642];
const DOWN: [number, number] = [5.934, 5.972];
const LIGHTS_OFF: [number, number] = [5.94, 5.975];
const POWER = 5.958; // the finished stack lights up, bottom layer first
const LAPSE = 140; // seconds of sky (clouds, swell) fast-forwarded across the time-lapse

const restY = (i: number) => STACK_REST.lift + i * STACK_REST.gap;
const SITE_YAW = 0; // the scaffold grid runs with the ₿'s axes

function piecewise(keys: Array<[number, number]>, c: number) {
  if (c <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (c <= keys[i][0]) {
      const [c0, v0] = keys[i - 1];
      const [c1, v1] = keys[i];
      return lerp(v0, v1, sm(c, c0, c1));
    }
  }
  return keys[keys.length - 1][1];
}
function hash(a: number, b: number) {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

// ---- geometry: thin boxes merged into one buffer, faces oriented outward
class Kit {
  p: number[] = [];
  n: number[] = [];
  get count() {
    return this.p.length / 3;
  }
  private quad(a: number[], b: number[], c: number[], d: number[], nx: number, ny: number, nz: number) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * nx + cy * ny + cz * nz < 0) [b, d] = [d, b];
    for (const q of [a, b, c, a, c, d]) {
      this.p.push(q[0], q[1], q[2]);
      this.n.push(nx, ny, nz);
    }
  }
  /** A box from a to b with a w by h cross-section. */
  beam(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, h = w) {
    let fx = bx - ax, fy = by - ay, fz = bz - az;
    const L = Math.hypot(fx, fy, fz) || 1;
    fx /= L; fy /= L; fz /= L;
    let ux = 0, uy = 1, uz = 0;
    if (Math.abs(fy) > 0.9) { ux = 1; uy = 0; }
    let sx = fy * uz - fz * uy, sy = fz * ux - fx * uz, sz = fx * uy - fy * ux;
    const sl = Math.hypot(sx, sy, sz);
    sx /= sl; sy /= sl; sz /= sl;
    const vx = sy * fz - sz * fy, vy = sz * fx - sx * fz, vz = sx * fy - sy * fx;
    const hw = w / 2, hh = h / 2;
    const P = (t: number, i: number, j: number) => {
      const o = t ? [bx, by, bz] : [ax, ay, az];
      return [o[0] + sx * hw * i + vx * hh * j, o[1] + sy * hw * i + vy * hh * j, o[2] + sz * hw * i + vz * hh * j];
    };
    this.quad(P(0, 1, -1), P(1, 1, -1), P(1, 1, 1), P(0, 1, 1), sx, sy, sz);
    this.quad(P(0, -1, 1), P(1, -1, 1), P(1, -1, -1), P(0, -1, -1), -sx, -sy, -sz);
    this.quad(P(0, 1, 1), P(1, 1, 1), P(1, -1, 1), P(0, -1, 1), vx, vy, vz);
    this.quad(P(0, -1, -1), P(1, -1, -1), P(1, 1, -1), P(0, 1, -1), -vx, -vy, -vz);
    this.quad(P(0, -1, -1), P(0, 1, -1), P(0, 1, 1), P(0, -1, 1), -fx, -fy, -fz);
    this.quad(P(1, -1, -1), P(1, -1, 1), P(1, 1, 1), P(1, 1, -1), fx, fy, fz);
  }
  /** An axis-aligned box by centre and size. */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number) {
    this.beam(cx, cy - sy / 2, cz, cx, cy + sy / 2, cz, sz, sx);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.computeBoundingSphere();
    return g;
  }
}

// A square lattice mast, built bottom up; marks[k] is the vertex count after k + 1 sections.
function lattice(k: Kit, w: number, y0: number, n: number, sh: number, chord: number, brace: number, marks: number[]) {
  const h = w / 2;
  const C = [[-h, -h], [h, -h], [h, h], [-h, h]];
  for (let s = 0; s < n; s++) {
    const a = y0 + s * sh;
    const b = a + sh;
    for (let j = 0; j < 4; j++) {
      const [x0, z0] = C[j];
      const [x1, z1] = C[(j + 1) % 4];
      k.beam(x0, a, z0, x0, b, z0, chord);
      k.beam(x0, a, z0, x1, a, z1, brace);
      if ((s + j) % 2) k.beam(x0, a, z0, x1, b, z1, brace);
      else k.beam(x1, a, z1, x0, b, z0, brace);
    }
    marks.push(k.count);
  }
}
// A triangular lattice jib along +z: two bottom chords, one top chord.
function jibTruss(k: Kit, w: number, d: number, yb: number, z0: number, z1: number, n: number, chord: number, brace: number) {
  const L = (z1 - z0) / n;
  const hw = w / 2;
  for (let s = 0; s < n; s++) {
    const a = z0 + s * L;
    const b = a + L;
    const taper = s === n - 1 ? 0.55 : 1;
    const dt = d * taper;
    k.beam(-hw, yb, a, -hw, yb, b, chord);
    k.beam(hw, yb, a, hw, yb, b, chord);
    k.beam(0, yb + d, a, 0, yb + (s === n - 1 ? dt : d), b, chord * 0.9);
    k.beam(-hw, yb, a, 0, yb + d, a, brace);
    k.beam(hw, yb, a, 0, yb + d, a, brace);
    k.beam(-hw, yb, a, 0, yb + dt, b, brace);
    k.beam(hw, yb, a, 0, yb + dt, b, brace);
    k.beam(-hw, yb, a, hw, yb, a, brace);
    if (s % 2) k.beam(-hw, yb, a, hw, yb, b, brace);
    else k.beam(hw, yb, a, -hw, yb, b, brace);
  }
  k.beam(-hw, yb, z1, hw, yb, z1, brace);
}

// ---- materials
function makeMaterials() {
  const steel = new THREE.MeshStandardMaterial({ color: '#d79a17', metalness: 0.3, roughness: 0.5, envMapIntensity: 0.9 });
  const galv = new THREE.MeshStandardMaterial({ color: '#a9b0b6', metalness: 0.85, roughness: 0.38, envMapIntensity: 1 });
  const dark = new THREE.MeshStandardMaterial({ color: '#202327', metalness: 0.55, roughness: 0.45 });
  const concrete = new THREE.MeshStandardMaterial({ color: '#8f8c86', metalness: 0, roughness: 0.92 });
  const hull = new THREE.MeshStandardMaterial({ color: '#2c3034', metalness: 0.45, roughness: 0.62 });
  const rust = new THREE.MeshStandardMaterial({ color: '#7a2c1c', metalness: 0.3, roughness: 0.7 });
  const white = new THREE.MeshStandardMaterial({ color: '#d9d8d2', metalness: 0.1, roughness: 0.5 });
  const boards = new THREE.MeshStandardMaterial({ color: '#8b6b3e', metalness: 0, roughness: 0.85 });
  const lifter = new THREE.MeshStandardMaterial({ color: '#c33f1b', metalness: 0.35, roughness: 0.45 });
  const rubber = new THREE.MeshStandardMaterial({ color: '#141516', metalness: 0, roughness: 0.7 });
  const cabGlass = new THREE.MeshStandardMaterial({ color: '#0b1218', metalness: 0.3, roughness: 0.08, emissive: new THREE.Color('#ffc27a'), emissiveIntensity: 0.9 });
  const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff2dc').multiplyScalar(6) });
  return { steel, galv, dark, concrete, hull, rust, white, boards, lifter, rubber, cabGlass, lamp };
}
type Mats = ReturnType<typeof makeMaterials>;

const mesh = (g: THREE.BufferGeometry, m: THREE.Material, shadow = true) => {
  const x = new THREE.Mesh(g, m);
  x.castShadow = shadow;
  x.receiveShadow = true;
  return x;
};

// ---- light points: every small lamp on the site, drawn as round glints a few pixels wide at least
class Glints {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private col: Float32Array;
  private items: Array<{ obj: THREE.Object3D; local: THREE.Vector3; color: THREE.Color; k: number }> = [];
  private v = new THREE.Vector3();
  readonly uniforms = { uScale: { value: 800 }, uMinPx: { value: 2.2 } };
  constructor(max: number) {
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(max), 1));
    g.setDrawRange(0, 0);
    const m = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        attribute float size;
        attribute vec3 color;
        uniform float uScale;
        uniform float uMinPx;
        varying vec3 vColor;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          float px = size * uScale / max(-mv.z, 0.1);
          float p = max(px, uMinPx);
          // Below the floor size a lamp keeps most of its energy, so far lights stay lit.
          vColor = color * mix(1.0, px / p, 0.55);
          gl_PointSize = p * 2.6;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        void main() {
          vec2 q = gl_PointCoord * 2.0 - 1.0;
          float r2 = dot(q, q);
          if (r2 > 1.0) discard;
          float core = exp(-r2 * 9.0);
          float halo = exp(-r2 * 2.4) * 0.06;
          gl_FragColor = vec4(vColor * (core + halo), 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    this.points.layers.enable(1);
  }
  add(obj: THREE.Object3D, x: number, y: number, z: number, color: string, size: number, power: number) {
    const i = this.items.length;
    this.items.push({ obj, local: new THREE.Vector3(x, y, z), color: new THREE.Color(color).multiplyScalar(power), k: 1 });
    (this.points.geometry.getAttribute('size') as THREE.BufferAttribute).setX(i, size);
    this.points.geometry.setDrawRange(0, this.items.length);
    return i;
  }
  set(i: number, k: number) {
    this.items[i].k = k;
  }
  update() {
    this.items.forEach((it, i) => {
      const vis = it.k > 0.001 && visibleUp(it.obj);
      this.v.copy(it.local).applyMatrix4(it.obj.matrixWorld);
      this.pos.set([this.v.x, this.v.y, this.v.z], i * 3);
      const k = vis ? it.k : 0;
      this.col.set([it.color.r * k, it.color.g * k, it.color.b * k], i * 3);
    });
    const g = this.points.geometry;
    g.getAttribute('position').needsUpdate = true;
    g.getAttribute('color').needsUpdate = true;
  }
}
function visibleUp(o: THREE.Object3D | null) {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
}

// ---- light trails: ribbons along a path, lit behind a moving head (the exposure of each frame)
const TRAIL_VERT = /* glsl */ `
  attribute vec3 aSide;
  attribute float aU;
  attribute float aEdge;
  attribute float aLane;
  uniform float uW;
  uniform float uPix;
  varying float vU;
  varying float vEdge;
  varying float vLane;
  varying float vK;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    float dist = length(cameraPosition - wp.xyz);
    float w = max(uW, dist * uPix * 1.6);
    vK = pow(uW / w, 0.5);
    wp.xyz += aSide * aEdge * w * 0.5;
    vU = aU;
    vEdge = aEdge;
    vLane = aLane;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
function trailMaterial(loop: boolean, heads: number) {
  const uniforms = {
    uW: { value: 0.07 },
    uPix: { value: 0.001 },
    uOn: { value: 0 },
    uLen: { value: new THREE.Vector3(3, 3, 3) },
    uLoop: { value: 1 },
    uHeads: { value: new Array(heads).fill(-1e4) as number[] },
    uC0: { value: new THREE.Color() },
    uC1: { value: new THREE.Color() },
    uC2: { value: new THREE.Color() },
  };
  const m = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: TRAIL_VERT,
    fragmentShader: /* glsl */ `
      #define HEADS ${heads}
      uniform float uOn;
      uniform vec3 uLen;
      uniform float uLoop;
      uniform float uHeads[HEADS];
      uniform vec3 uC0;
      uniform vec3 uC1;
      uniform vec3 uC2;
      varying float vU;
      varying float vEdge;
      varying float vLane;
      varying float vK;
      void main() {
        float lane = floor(vLane + 0.5);
        float len = lane < 0.5 ? uLen.x : (lane < 1.5 ? uLen.y : uLen.z);
        float acc = 0.0;
        for (int i = 0; i < HEADS; i++) {
          float h = uHeads[i];
          ${loop ? 'float d = mod(h - (lane > 0.5 ? uLoop - vU : vU), uLoop);' : 'float d = h - vU;'}
          if (d >= 0.0 && d <= len) {
            float t = 1.0 - d / len;
            acc += t * t * (0.55 + 0.45 * t) + smoothstep(0.06, 0.0, d / len) * 0.8;
          }
        }
        float e = smoothstep(1.0, 0.15, abs(vEdge));
        vec3 col = lane < 0.5 ? uC0 : (lane < 1.5 ? uC1 : uC2);
        float k = acc * e * uOn * vK;
        if (k < 0.002) discard;
        gl_FragColor = vec4(col * k, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  return { m, u: uniforms };
}
// A ribbon with one strip per lane; lanes sit side by side at the given offsets.
function ribbon(points: THREE.Vector3[], lanes: number[], yLift: number) {
  const n = points.length;
  const pos: number[] = [];
  const side: number[] = [];
  const uu: number[] = [];
  const edge: number[] = [];
  const lane: number[] = [];
  const idx: number[] = [];
  const arc = [0];
  for (let i = 1; i < n; i++) arc.push(arc[i - 1] + points[i].distanceTo(points[i - 1]));
  const t = new THREE.Vector3();
  lanes.forEach((off, li) => {
    const base = pos.length / 3;
    for (let i = 0; i < n; i++) {
      t.subVectors(points[Math.min(i + 1, n - 1)], points[Math.max(i - 1, 0)]);
      t.y = 0;
      t.normalize();
      const sx = -t.z, sz = t.x;
      for (const e of [-1, 1]) {
        pos.push(points[i].x + sx * off, points[i].y + yLift, points[i].z + sz * off);
        side.push(sx, 0, sz);
        uu.push(arc[i]);
        edge.push(e);
        lane.push(li);
      }
      if (i < n - 1) {
        const a = base + i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 3));
  g.setAttribute('aU', new THREE.Float32BufferAttribute(uu, 1));
  g.setAttribute('aEdge', new THREE.Float32BufferAttribute(edge, 1));
  g.setAttribute('aLane', new THREE.Float32BufferAttribute(lane, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return { g, length: arc[n - 1] };
}

// ---- heights: read the ₿'s terrain from the island's own mesh (no copy of its maths)
function terrainSampler(island: THREE.Object3D) {
  let geo: THREE.PlaneGeometry | null = null;
  island.traverse((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.PlaneGeometry | undefined;
    if (!geo && g && g.type === 'PlaneGeometry' && g.parameters.width > 20 && g.parameters.width < 23) geo = g;
  });
  if (!geo) return (_x: number, _z: number) => 0.35;
  const G = geo as THREE.PlaneGeometry;
  const { width, height, widthSegments: nx, heightSegments: nz } = G.parameters;
  const pos = G.getAttribute('position');
  return (x: number, z: number) => {
    const fx = ((x + width / 2) / width) * nx;
    const fz = ((z + height / 2) / height) * nz;
    const ix = Math.max(0, Math.min(nx - 1, Math.floor(fx)));
    const iz = Math.max(0, Math.min(nz - 1, Math.floor(fz)));
    const tx = Math.min(Math.max(fx - ix, 0), 1);
    const tz = Math.min(Math.max(fz - iz, 0), 1);
    const h = (i: number, j: number) => pos.getY(j * (nx + 1) + i);
    const a = h(ix, iz), b = h(ix + 1, iz), c = h(ix, iz + 1), d = h(ix + 1, iz + 1);
    return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
  };
}

// The coast road: the ₿'s outline, a little inland. Same placement as the island's own map.
function coastRoad(inset: number) {
  const shapes = bitcoinShapes();
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const sh of shapes) for (const p of sh.getPoints(16)) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const pts = shapes[0].getSpacedPoints(420).slice(0, -1).map((p) => new THREE.Vector2((p.x - cx) * 0.1, -(p.y - cy) * 0.1 + 0.25));
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    area += a.x * b.y - b.x * a.y;
  }
  const sgn = area > 0 ? 1 : -1;
  const out: THREE.Vector2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[(i - 2 + pts.length) % pts.length], b = pts[(i + 2) % pts.length];
    const tx = b.x - a.x, tz = b.y - a.y;
    const l = Math.hypot(tx, tz) || 1;
    out.push(new THREE.Vector2(pts[i].x + (sgn * -tz / l) * inset, pts[i].y + (sgn * tx / l) * inset));
  }
  // Where the ₿ is narrower than twice the inset (its ticks) the offset folds over itself: drop those points.
  const shore: THREE.Vector2[] = [];
  const place = (p: THREE.Vector2) => new THREE.Vector2((p.x - cx) * 0.1, -(p.y - cy) * 0.1 + 0.25);
  for (const sh of shapes) {
    for (const p of sh.getSpacedPoints(420)) shore.push(place(p));
    for (const h of sh.holes) for (const p of h.getSpacedPoints(240)) shore.push(place(p));
  }
  const near = (0.72 * inset) ** 2;
  const keep = out.filter((q) => shore.every((p) => p.distanceToSquared(q) >= near));
  out.length = 0;
  out.push(...keep);
  // two passes of smoothing take the kinks out of the corners
  for (let pass = 0; pass < 2; pass++) {
    const prev = out.map((p) => p.clone());
    for (let i = 0; i < out.length; i++) {
      const a = prev[(i - 1 + out.length) % out.length], b = prev[(i + 1) % out.length];
      out[i].set((a.x + b.x + 2 * prev[i].x) / 4, (a.y + b.y + 2 * prev[i].y) / 4);
    }
  }
  out.push(out[0].clone());
  return out;
}

// ---- tower cranes
interface CraneSpec { x: number; z: number; mast: number; jib: number; counter: number; apex: number; w: number; heavy?: boolean }
const CRANES: CraneSpec[] = [
  // The heavy-lift crane in the west lagoon: it brings every layer in from the barge.
  { x: -7.5, z: 0.5, mast: 14.4, jib: 12.6, counter: 4.4, apex: 2.7, w: 0.42, heavy: true },
  { x: 5.4, z: -4.3, mast: 11.4, jib: 9.4, counter: 3.4, apex: 2.2, w: 0.34 },
  { x: -4.7, z: 6.5, mast: 10.0, jib: 8.4, counter: 3.1, apex: 2.0, w: 0.32 },
];
const JIB_Y = 0.06; // jib bottom chords above the slewing ring
const RIG = 1.25; // hook to the top of the glass: hook block, link and vacuum lifter

function buildCrane(spec: CraneSpec, mats: Mats, ground: number, glints: Glints) {
  const root = new THREE.Group();
  root.position.set(spec.x, ground, spec.z);
  // Pile cap in the lagoon or a footing on land
  const base = new Kit();
  base.box(0, -0.25, 0, spec.w * 3.2, 0.7, spec.w * 3.2);
  base.box(0, -1.4, 0, spec.w * 1.6, 1.6, spec.w * 1.6);
  root.add(mesh(base.geometry(), mats.concrete));
  // The mast, section by section
  const n = Math.max(6, Math.round(spec.mast / (spec.w * 1.55)));
  const sh = spec.mast / n;
  const mk = new Kit();
  const marks: number[] = [];
  lattice(mk, spec.w, 0.1, n, sh, spec.w * 0.11, spec.w * 0.05, marks);
  const mast = mesh(mk.geometry(), mats.steel);
  mast.layers.enable(1);
  root.add(mast);

  // Everything above the slewing ring turns together.
  const top = new THREE.Group();
  const pivot = new THREE.Group();
  top.add(pivot);
  root.add(top);
  const w = spec.w;
  const tk = new Kit();
  const ck = new Kit();
  const dk = new Kit();
  const gk = new Kit();
  // slewing ring and turntable
  dk.box(0, -0.12, 0, w * 1.5, 0.24, w * 1.5);
  tk.box(0, 0.03, 0, w * 1.25, 0.1, w * 1.25);
  // tower head (apex): a tapering lattice pyramid
  const ha = spec.apex;
  const tip = 0.05;
  const legs: Array<[number, number]> = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let j = 0; j < 4; j++) {
    const [ax, az] = legs[j];
    tk.beam((ax * w) / 2, 0.08, (az * w) / 2, ax * tip, ha, az * tip, w * 0.09);
    for (let q = 1; q < 4; q++) {
      const t = q / 4;
      const [bx, bz] = legs[(j + 1) % 4];
      const hw = lerp(w / 2, tip, t);
      tk.beam(ax * hw, 0.08 + (ha - 0.08) * t, az * hw, bx * hw, 0.08 + (ha - 0.08) * t, bz * hw, w * 0.045);
      const hw2 = lerp(w / 2, tip, t - 0.25);
      tk.beam(ax * hw2, 0.08 + (ha - 0.08) * (t - 0.25), az * hw2, bx * hw, 0.08 + (ha - 0.08) * t, bz * hw, w * 0.04);
    }
  }
  // jib (+z) and counter-jib (-z)
  const jd = w * 0.95;
  const sections = Math.round(spec.jib / (w * 1.25));
  jibTruss(tk, w * 0.82, jd, JIB_Y, w * 0.5, spec.jib, sections, w * 0.085, w * 0.04);
  const cw = w * 1.1;
  const cL = spec.counter;
  const cn = Math.max(4, Math.round(cL / (w * 1.3)));
  for (let s = 0; s < cn; s++) {
    const a = -w * 0.5 - (s * (cL - w * 0.5)) / cn;
    const b = -w * 0.5 - ((s + 1) * (cL - w * 0.5)) / cn;
    for (const sx of [-1, 1]) {
      const x = (sx * cw) / 2;
      tk.beam(x, JIB_Y, a, x, JIB_Y, b, w * 0.085);
      tk.beam(x, JIB_Y + w * 0.62, a, x, JIB_Y + w * 0.62, b, w * 0.06);
      tk.beam(x, JIB_Y, a, x, JIB_Y + w * 0.62, a, w * 0.04);
      tk.beam(x, JIB_Y, a, x, JIB_Y + w * 0.62, b, w * 0.035);
    }
    tk.beam(-cw / 2, JIB_Y, a, cw / 2, JIB_Y, a, w * 0.04);
  }
  dk.box(0, JIB_Y - 0.01, -cL / 2 - w * 0.25, cw * 0.98, 0.03, cL - w * 0.5); // walkway grating
  // counterweights: concrete blocks stacked on the tail
  for (let b = 0; b < 4; b++) ck.box(0, JIB_Y + 0.28, -cL + 0.14 + b * 0.19, cw + 0.08, 0.62, 0.17);
  dk.box(0, JIB_Y + 0.16, -cL * 0.45, cw * 0.7, 0.3, 0.42); // hoist winch
  // pendants from the apex to the jib and to the tail
  for (const sx of [-1, 1]) {
    tk.beam(sx * 0.03, ha, 0, sx * 0.02, JIB_Y + jd, spec.jib * 0.42, 0.022);
    tk.beam(sx * 0.03, ha, 0, sx * 0.02, JIB_Y + jd, spec.jib * 0.8, 0.02);
    tk.beam(sx * 0.03, ha, 0, (sx * cw) / 2, JIB_Y + w * 0.62, -cL + 0.25, 0.022);
  }
  // the operator's cab beside the ring, glazed, lit inside
  tk.box(w * 0.78 + 0.16, -0.16, w * 0.45, 0.34, 0.06, 0.4);
  gk.box(w * 0.78 + 0.16, -0.01, w * 0.45, 0.32, 0.24, 0.38);
  const topMesh = mesh(tk.geometry(), mats.steel);
  topMesh.layers.enable(1);
  pivot.add(topMesh, mesh(ck.geometry(), mats.concrete), mesh(dk.geometry(), mats.dark), mesh(gk.geometry(), mats.cabGlass, false));

  // trolley, cable falls and hook block
  const trk = new Kit();
  trk.box(0, -0.06, 0, w * 0.9, 0.12, w * 1.0);
  const trolley = mesh(trk.geometry(), mats.dark);
  const cbk = new Kit();
  for (const sx of [-1, 1]) cbk.beam(sx * w * 0.12, 0, 0, sx * w * 0.12, -1, 0, 0.016);
  const cable = mesh(cbk.geometry(), mats.dark, false);
  const hk = new Kit();
  const hs = spec.heavy ? 1.5 : 1;
  hk.box(0, -0.13 * hs, 0, 0.2 * hs, 0.26 * hs, 0.12 * hs);
  hk.beam(0, -0.26 * hs, 0, 0, -0.38 * hs, 0, 0.05 * hs, 0.03 * hs);
  const hookBlock = mesh(hk.geometry(), mats.steel);
  const hook = new THREE.Group();
  hook.add(hookBlock);
  pivot.add(trolley, cable, hook);

  // obstruction lights (red) at the peak and the two ends, work lights under the jib, the cab
  const red = '#ff2a12';
  glints.add(pivot, 0, ha + 0.05, 0, red, 0.09, 9);
  glints.add(pivot, 0, JIB_Y + jd * 0.6, spec.jib - 0.05, red, 0.08, 8);
  glints.add(pivot, 0, JIB_Y + w * 0.7, -cL + 0.05, red, 0.08, 8);
  glints.add(pivot, 0, JIB_Y - 0.06, spec.jib * 0.35, '#fff1dd', 0.1, 10);
  glints.add(pivot, 0, JIB_Y - 0.06, spec.jib * 0.68, '#fff1dd', 0.1, 10);
  glints.add(pivot, w * 0.78 + 0.16, 0, w * 0.45 + 0.2, '#ffc27a', 0.06, 3);

  const state = { m: 0, phi: 0, r: 2, hookY: 0 };
  return {
    spec,
    root,
    top,
    pivot,
    hook,
    ground,
    state,
    /** m: how much of the mast stands (0 to 1); phi: slew; r: trolley radius; hookY: world height of the hook. */
    pose(m: number, phi: number, r: number, hookY: number) {
      Object.assign(state, { m, phi, r, hookY });
      const k = Math.min(n, Math.ceil(m * n - 1e-4));
      mast.visible = k > 0;
      mast.geometry.setDrawRange(0, k > 0 ? marks[k - 1] : 0);
      top.visible = m > 0.2;
      top.position.y = 0.1 + m * spec.mast;
      pivot.rotation.y = phi;
      const ty = JIB_Y - 0.12;
      trolley.position.set(0, ty, r);
      const local = Math.min(hookY - (ground + top.position.y), ty - 0.5);
      hook.position.set(0, local, r);
      cable.position.set(0, ty - 0.06, r);
      cable.scale.set(1, Math.max(0.01, ty - 0.06 - local), 1);
    },
    hookWorld(out: THREE.Vector3) {
      const s = state;
      const y = ground + 0.1 + s.m * spec.mast + Math.min(s.hookY - (ground + 0.1 + s.m * spec.mast), JIB_Y - 0.62);
      return out.set(spec.x + Math.sin(s.phi) * s.r, y, spec.z + Math.cos(s.phi) * s.r);
    },
  };
}
type Crane = ReturnType<typeof buildCrane>;

// The heavy crane's vacuum lifter: a red cross frame with suction pads, hung under the hook.
function buildLifter(mats: Mats) {
  const g = new THREE.Group();
  const k = new Kit();
  const pk = new Kit();
  const top = STACK_REST.thick / 2;
  const fy = top + 0.18;
  for (const a of [Math.PI / 4, -Math.PI / 4]) {
    const dx = Math.cos(a) * 3.5, dz = Math.sin(a) * 3.5;
    k.beam(-dx, fy, -dz, dx, fy, dz, 0.12, 0.16);
    for (const r of [1.3, 3.2]) for (const sgn of [-1, 1]) {
      const px = (sgn * dx * r) / 3.5, pz = (sgn * dz * r) / 3.5;
      k.beam(px, fy, pz, px, top + 0.06, pz, 0.05);
      pk.box(px, top + 0.03, pz, 0.36, 0.05, 0.36);
    }
  }
  k.box(0, fy + 0.15, 0, 0.36, 0.26, 0.36);
  k.beam(0, fy + 0.28, 0, 0, top + RIG - 0.57, 0, 0.06);
  g.add(mesh(k.geometry(), mats.lifter), mesh(pk.geometry(), mats.rubber));
  return g;
}

// A deck barge with a pusher tug at its stern; local +x is ahead.
function buildBarge(mats: Mats, glints: Glints) {
  const g = new THREE.Group();
  const k = new Kit();
  k.box(0, 0.07, 0, 8.3, 0.5, 8.3);
  const rk = new Kit();
  for (const [x, z, sx, sz] of [[0, 4.12, 8.3, 0.06], [0, -4.12, 8.3, 0.06], [4.12, 0, 0.06, 8.3], [-4.12, 0, 0.06, 8.3]]) rk.box(x, 0.38, z, sx, 0.12, sz);
  const tk = new Kit();
  tk.box(-5.05, 0.06, 0, 1.6, 0.44, 1.1);
  const wk = new Kit();
  wk.box(-5.3, 0.55, 0, 0.62, 0.55, 0.7);
  wk.beam(-5.3, 0.82, 0, -5.3, 1.45, 0, 0.04);
  for (const [x, z] of [[3.9, 3.9], [3.9, -3.9], [-3.9, 3.9], [-3.9, -3.9]]) rk.beam(x, 0.32, z, x, 0.95, z, 0.05);
  g.add(mesh(k.geometry(), mats.hull), mesh(rk.geometry(), mats.rust), mesh(tk.geometry(), mats.hull), mesh(wk.geometry(), mats.white));
  g.traverse((o) => o.layers.enable(1));
  const lights = [
    ...[[3.9, 3.9], [3.9, -3.9], [-3.9, 3.9], [-3.9, -3.9]].map(([x, z]) => glints.add(g, x, 1.0, z, '#fff0d8', 0.1, 5)),
    glints.add(g, -5.3, 1.5, 0, '#ffffff', 0.08, 9),
    glints.add(g, -5.0, 0.7, 0.4, '#ff2a1a', 0.07, 7),
    glints.add(g, -5.0, 0.7, -0.4, '#20ff6a', 0.07, 6),
    glints.add(g, -5.0, 0.6, 0, '#ffc27a', 0.1, 3),
  ];
  return { g, lights };
}

type IslandLike = { group: THREE.Object3D; clearing?: (x: number, z: number, r: number, k: number) => void };

export function createConstruction(stack: Stack, sky: Record<string, THREE.IUniform>, tier: 'high' | 'medium' | 'low', island: IslandLike) {
  const group = new THREE.Group();
  group.name = 'construction';
  group.visible = false;
  // Real lights live outside the group so the light count never changes (no recompiles).
  const lights = new THREE.Group();
  const mats = makeMaterials();
  const ground = terrainSampler(island.group);
  const glints = new Glints(128);
  group.add(glints.points);

  const stackPos = stack.group.position;
  const cranes = CRANES.filter((_, i) => tier !== 'low' || i < 2).map((spec) => {
    const h = ground(spec.x, spec.z);
    const cr = buildCrane(spec, mats, Math.max(h, 0.05), glints);
    group.add(cr.root);
    return cr;
  });
  const heavy = cranes[0];
  const lifter = buildLifter(mats);
  group.add(lifter);

  // ---- the barges, the glass comes in from the open sea west of the ring
  const MOOR = new THREE.Vector3(-19.4, 0, 0.5);
  const routes = [
    {
      in: new THREE.CubicBezierCurve3(new THREE.Vector3(-64, 0, 30), new THREE.Vector3(-44, 0, 10), new THREE.Vector3(-28, 0, 0.5), MOOR),
      out: new THREE.CubicBezierCurve3(MOOR, new THREE.Vector3(-28, 0, 0.5), new THREE.Vector3(-42, 0, -10), new THREE.Vector3(-64, 0, -30)),
    },
    {
      in: new THREE.CubicBezierCurve3(new THREE.Vector3(-60, 0, -36), new THREE.Vector3(-42, 0, -12), new THREE.Vector3(-28, 0, 0.5), MOOR),
      out: new THREE.CubicBezierCurve3(MOOR, new THREE.Vector3(-28, 0, 0.5), new THREE.Vector3(-44, 0, 12), new THREE.Vector3(-62, 0, 34)),
    },
  ];
  const barges = routes.map((rt) => {
    const b = buildBarge(mats, glints);
    group.add(b.g);
    const mk = (curve: THREE.CubicBezierCurve3) => {
      const rb = ribbon(curve.getSpacedPoints(90), [0, 0.55, -0.55], 0.22);
      const tm = trailMaterial(false, 1);
      tm.u.uC0.value.setRGB(4.6, 4.2, 3.6);
      tm.u.uC1.value.setRGB(4.4, 0.35, 0.15);
      tm.u.uC2.value.setRGB(0.3, 3.4, 1.0);
      tm.u.uW.value = 0.2;
      const m = new THREE.Mesh(rb.g, tm.m);
      m.frustumCulled = false;
      m.renderOrder = 5;
      group.add(m);
      return { curve, mesh: m, u: tm.u, length: rb.length };
    };
    return { ...b, route: rt, trails: [mk(rt.in), mk(rt.out)] };
  });
  // Trip timing for layer i, on barge i % 2.
  const trip = (i: number) => {
    const a = LIFT_AT[i];
    return { arrive: a - 0.05, moor: a - 0.004, leave: a + CYCLE * 0.3, gone: a + CYCLE * 0.3 + 0.045 };
  };

  // ---- scaffold towers at the four corners of the stack, built and struck lift by lift
  const TOWER = 1.0;
  const LIFT_H = 0.5;
  const BASE_Y = -0.6;
  const LIFTS = 20;
  const tc = STACK_REST.half + 0.15 + TOWER / 2;
  const corners: Array<[number, number]> = [[tc, tc], [tc, -tc], [-tc, tc], [-tc, -tc]];
  const sk = new Kit();
  const bk = new Kit();
  const sMarks: number[] = [];
  const bMarks: number[] = [];
  const slabBottoms = [0, 1, 2, 3].map((i) => restY(i) - STACK_REST.thick / 2);
  const scaffLights: Array<{ i: number; y: number }> = [];
  const site = new THREE.Group();
  site.position.copy(stackPos);
  site.rotation.y = SITE_YAW;
  group.add(site);
  for (let j = 0; j < LIFTS; j++) {
    const y0 = BASE_Y + j * LIFT_H;
    const y1 = y0 + LIFT_H;
    for (const [cx, cz] of corners) {
      const h = TOWER / 2;
      const P: Array<[number, number]> = [[cx - h, cz - h], [cx + h, cz - h], [cx + h, cz + h], [cx - h, cz + h]];
      for (let q = 0; q < 4; q++) {
        const [ax, az] = P[q];
        const [bx, bz] = P[(q + 1) % 4];
        sk.beam(ax, y0, az, ax, y1, az, 0.03);
        sk.beam(ax, y1, az, bx, y1, bz, 0.022);
        if ((j + q) % 2 === 0) sk.beam(ax, y0, az, bx, y1, bz, 0.018);
      }
      if (j % 4 === 3 || j === LIFTS - 1) {
        bk.box(cx, y1 + 0.02, cz, TOWER - 0.04, 0.035, TOWER - 0.04);
        for (let q = 0; q < 4; q++) {
          const [ax, az] = P[q];
          const [bx, bz] = P[(q + 1) % 4];
          sk.beam(ax, y1 + 0.5, az, bx, y1 + 0.5, bz, 0.02);
        }
        scaffLights.push({ i: glints.add(site, cx - Math.sign(cx) * 0.45, y1 + 0.4, cz - Math.sign(cz) * 0.45, '#ffe3b0', 0.07, 5), y: y1 });
      }
      // Needles under each slab corner, on the level the slab rests at.
      for (const yb of slabBottoms) {
        if (yb >= y0 && yb < y1) {
          const ix = cx - Math.sign(cx) * h, iz = cz - Math.sign(cz) * h;
          const ex = Math.sign(cx) * (STACK_REST.half - 0.55), ez = Math.sign(cz) * (STACK_REST.half - 0.55);
          sk.beam(ix, yb - 0.05, iz, ex, yb - 0.05, ez, 0.09, 0.1);
          sk.beam(ix, yb - 0.75, iz, (ix + ex) / 2, yb - 0.08, (iz + ez) / 2, 0.05);
        }
      }
    }
    sMarks.push(sk.count);
    bMarks.push(bk.count);
  }
  const scaff = mesh(sk.geometry(), mats.galv);
  const decks = mesh(bk.geometry(), mats.boards);
  scaff.layers.enable(1);
  site.add(scaff, decks);

  // ---- light towers round the site: generator trailers, a telescopic mast, four floods aimed at the stack
  const TOWERS: Array<[number, number]> = [[-4.3, -1.6], [-4.3, 2.4], [-1.4, -4.2], [1.6, -4.1], [-0.8, 4.6], [1.9, 4.5], [3.7, 1.9]];
  const lampHeads: number[] = [];
  const lk = new Kit(); // galvanized mast, head frame, outriggers and flood housings
  const ly = new Kit(); // the yellow generator housing
  const lw = new Kit(); // wheels and tow bar
  const lampK = new Kit();
  const TILT = 0.32;
  for (const [x, z] of TOWERS) {
    const y = Math.max(ground(x, z), 0.05);
    const a = Math.atan2(stackPos.x - x, stackPos.z - z);
    const fx = Math.sin(a), fz = Math.cos(a); // towards the stack
    const sx = Math.cos(a), sz = -Math.sin(a); // across
    ly.beam(x - fx * 0.27, y + 0.2, z - fz * 0.27, x + fx * 0.27, y + 0.2, z + fz * 0.27, 0.22);
    for (const e of [-1, 1]) {
      lw.box(x + sx * 0.13 * e, y + 0.055, z + sz * 0.13 * e, 0.07, 0.11, 0.07);
      for (const g of [-1, 1]) {
        lk.beam(x + sx * 0.1 * e + fx * 0.22 * g, y + 0.16, z + sz * 0.1 * e + fz * 0.22 * g, x + sx * 0.3 * e + fx * 0.3 * g, y + 0.01, z + sz * 0.3 * e + fz * 0.3 * g, 0.022);
      }
    }
    lw.beam(x + fx * 0.27, y + 0.13, z + fz * 0.27, x + fx * 0.46, y + 0.06, z + fz * 0.46, 0.025);
    lk.beam(x, y + 0.31, z, x, y + 1.3, z, 0.06);
    lk.beam(x, y + 1.25, z, x, y + 2.08, z, 0.042);
    const hy = y + 2.0;
    for (const v of [-0.075, 0.075]) lk.beam(x - sx * 0.28, hy + v, z - sz * 0.28, x + sx * 0.28, hy + v, z + sz * 0.28, 0.026);
    const dx = fx * Math.cos(TILT), dy = -Math.sin(TILT), dz = fz * Math.cos(TILT);
    for (const u of [-0.135, 0.135]) for (const v of [-0.075, 0.075]) {
      const cx = x + sx * u + fx * 0.05, cy = hy + v, cz = z + sz * u + fz * 0.05;
      lk.beam(cx - dx * 0.035, cy - dy * 0.035, cz - dz * 0.035, cx + dx * 0.035, cy + dy * 0.035, cz + dz * 0.035, 0.13);
      lampK.beam(cx + dx * 0.036, cy + dy * 0.036, cz + dz * 0.036, cx + dx * 0.044, cy + dy * 0.044, cz + dz * 0.044, 0.11);
      lampHeads.push(glints.add(group, cx + dx * 0.07, cy + dy * 0.07, cz + dz * 0.07, '#fff4e2', 0.11, 6));
    }
  }
  const towersMesh = new THREE.Group();
  towersMesh.add(mesh(lk.geometry(), mats.galv), mesh(ly.geometry(), mats.steel), mesh(lw.geometry(), mats.dark));
  const lampMat = mats.lamp;
  const lampsMesh = mesh(lampK.geometry(), lampMat, false);
  group.add(towersMesh, lampsMesh);

  // ---- the coast road round the ₿, two lanes of traffic
  const roadPts = coastRoad(0.45).map((p) => {
    let g = ground(p.x, p.y);
    for (const [dx, dz] of [[0.13, 0], [-0.13, 0], [0, 0.13], [0, -0.13]]) g = Math.max(g, ground(p.x + dx, p.y + dz));
    return new THREE.Vector3(p.x, Math.max(g, 0.02) + 0.06, p.y);
  });
  const road = ribbon(roadPts, [0.06, -0.06], 0);
  const roadT = trailMaterial(true, 14);
  roadT.u.uC0.value.setRGB(5.2, 4.6, 3.7);
  roadT.u.uC1.value.setRGB(5.2, 0.34, 0.12);
  roadT.u.uC2.value.setRGB(0, 0, 0);
  roadT.u.uW.value = 0.07;
  roadT.u.uLoop.value = road.length;
  roadT.u.uLen.value.set(5.0, 4.2, 1);
  const roadMesh = new THREE.Mesh(road.g, roadT.m);
  roadMesh.name = 'build-road';
  roadMesh.frustumCulled = false;
  roadMesh.renderOrder = 5;
  group.add(roadMesh);

  // ---- real lights: a flood on the heavy crane's jib that sweeps with it, and one fixed flood
  const sweep = new THREE.SpotLight(0xffe3bc, 0, 0, 0.5, 0.75, 2);
  sweep.castShadow = tier === 'high';
  if (sweep.castShadow) {
    sweep.shadow.mapSize.set(1024, 1024);
    sweep.shadow.camera.near = 1;
    sweep.shadow.camera.far = 45;
    sweep.shadow.bias = -0.0006;
    sweep.shadow.normalBias = 0.03;
    sweep.shadow.autoUpdate = false;
  }
  lights.add(sweep, sweep.target);
  const flood = tier === 'high' ? new THREE.SpotLight(0xfff0dc, 0, 0, 0.55, 0.85, 2) : null;
  if (flood) {
    flood.position.set(9, 8.5, 10);
    flood.target.position.set(0, 4.2, 0.4);
    lights.add(flood, flood.target);
  }

  // ---- motion
  const yawOf = (phi: number) => SITE_YAW + (phi - placePhi);
  const v = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const hookP = new THREE.Vector3();
  const bargeYaw = [0, 0];
  const pickPhi = Math.atan2(MOOR.x - heavy.spec.x, MOOR.z - heavy.spec.z) + TAU; // west, unwrapped
  // Swing by the north: phi falls from the pick (about 3 pi / 2, west) through pi (north) to
  // the stack (about pi / 2, east).
  let placePhi = Math.atan2(stackPos.x - heavy.spec.x, stackPos.z - heavy.spec.z);
  while (placePhi > pickPhi) placePhi -= TAU;
  while (placePhi < pickPhi - TAU) placePhi += TAU;
  const pickR = Math.hypot(MOOR.x - heavy.spec.x, MOOR.z - heavy.spec.z);
  const placeR = Math.hypot(stackPos.x - heavy.spec.x, stackPos.z - heavy.spec.z);
  const deckTop = 0.32;
  const onDeckY = deckTop + STACK_REST.thick / 2 + 0.02;
  const hookAt = (slabY: number) => slabY + STACK_REST.thick / 2 + RIG;
  const SAFE = heavy.ground + heavy.spec.mast - 1.2;

  // The heavy crane's script, as keys of [c, phi, r, hook height, arc]: an arc lifts the empty
  // hook to the safe height on the way back to the barge.
  type HK = [number, number, number, number, number?];
  const heavyKeys: HK[] = [[BUILD_FROM, pickPhi, pickR, SAFE - 0.5]];
  LIFT_AT.forEach((a, i) => {
    const at = (u: number) => a + u * CYCLE;
    const travel = hookAt(restY(i) + 1.35);
    heavyKeys.push(
      [at(0), pickPhi, pickR, hookAt(onDeckY) + 0.9, i > 0 ? 1 : 0],
      [at(U.attach), pickPhi, pickR, hookAt(onDeckY)],
      [at(U.hoisted), pickPhi, pickR, travel],
      [at(U.slewTo), placePhi, placeR, travel],
      [at(U.rest), placePhi, placeR, hookAt(restY(i))],
      [at(U.free), placePhi, placeR, hookAt(restY(i)) + 0.9],
    );
  });
  const parkAt = LIFT_AT[3] + CYCLE;
  heavyKeys.push([parkAt + 0.012, placePhi + 0.9, 3.2, SAFE]);
  const heavyAt = (c: number): [number, number, number] => {
    const ks = heavyKeys;
    if (c <= ks[0][0]) return [ks[0][1], ks[0][2], ks[0][3]];
    for (let i = 1; i < ks.length; i++) {
      if (c <= ks[i][0]) {
        const a = ks[i - 1], b = ks[i];
        // the slew starts a little after the hoist and the trolley follows the slew
        const t = (c - a[0]) / (b[0] - a[0]);
        const e = sm(t, 0, 1);
        let y = lerp(a[3], b[3], e);
        if (b[4]) y += (SAFE - y) * Math.sin(Math.PI * Math.min(t * 1.15, 1));
        return [lerp(a[1], b[1], sm(t, 0.08, 1)), lerp(a[2], b[2], sm(t, 0.2, 1)), y];
      }
    }
    const z = ks[ks.length - 1];
    return [z[1], z[2], z[3]];
  };

  // The other two cranes feed the scaffold: tubes and boards from the yard to the tower tops.
  const ambient = (cr: Crane, seed: number, c: number, time: number, top: number) => {
    const p = time * 0.42 + (c - BUILD_FROM) * 48 + seed * 3.7;
    const n = Math.floor(p);
    const f = p - n;
    const sx = cr.spec.x, sz = cr.spec.z;
    const toSite = Math.atan2(stackPos.x - sx, stackPos.z - sz);
    const target = (k: number) => {
      const drop = k % 2 === 1;
      if (drop) {
        const [tx, tz] = corners[(seed * 2 + Math.floor(k / 2)) % 4];
        const wx = stackPos.x + tx, wz = stackPos.z + tz;
        return { phi: Math.atan2(wx - sx, wz - sz), r: Math.min(Math.hypot(wx - sx, wz - sz), cr.spec.jib - 0.4), y: Math.max(top, 0.6) + 0.7 };
      }
      // the yard: somewhere between the crane and the site, on the shore or a pontoon
      const a = toSite + (hash(seed, k) - 0.5) * 2.4;
      const r = 2.4 + hash(seed + 3, k) * 2.2;
      return { phi: a, r, y: Math.max(ground(sx + Math.sin(a) * r, sz + Math.cos(a) * r), 0.1) + 0.55 };
    };
    const A = target(n - 1);
    const B = target(n);
    let d = B.phi - A.phi;
    d -= TAU * Math.round(d / TAU);
    const mv = sm(f, 0.0, 0.55);
    const travel = Math.max(top + 2.2, cr.ground + 4);
    const lift = Math.sin(Math.min(f / 0.55, 1) * Math.PI);
    const y = f < 0.55 ? lerp(A.y, B.y, mv) + (travel - lerp(A.y, B.y, mv)) * lift : B.y + 0.25 * sm(f, 0.75, 0.95);
    return { phi: A.phi + d * mv, r: lerp(A.r, B.r, sm(f, 0.1, 0.55)), y, carry: n % 2 === 1 ? f < 0.8 : f > 0.8 };
  };
  const loads = cranes.slice(1).map(() => {
    const k = new Kit();
    k.box(0, -0.2, 0, 0.18, 0.16, 1.4);
    k.beam(0, -0.12, -0.5, 0, 0.12, 0, 0.012);
    k.beam(0, -0.12, 0.5, 0, 0.12, 0, 0.012);
    const m = mesh(k.geometry(), mats.galv);
    group.add(m);
    return m;
  });

  const CLEAR_R = 6.3;
  let cleared = -1;
  const restPose: StackPose = { rotation: 0, layers: [0, 1, 2, 3].map(() => ({ on: false, x: 0, y: 0, z: 0, yaw: 0, glyph: 0, rim: 0 })) };

  return {
    group,
    lights,
    update(c: number, time: number, s: Sampled, camera: THREE.PerspectiveCamera, viewH: number) {
      // Time-lapse sky: clouds and swell run fast while the site builds (a held offset after).
      sky.uTime.value += LAPSE * sm(c, BUILD_FROM, BUILD_TO);
      // Time-lapse jungle: the site is cleared as work starts and grows back as it packs up.
      const clear = c >= BUILD_FROM && c < HIDE ? sm(c, BUILD_FROM, BUILD_FROM + 0.03) * (1 - sm(c, 5.95, 5.99)) : 0;
      if (clear !== cleared) {
        island.clearing?.(stackPos.x, stackPos.z, CLEAR_R, clear);
        cleared = clear;
      }
      const live = c >= BUILD_FROM && c < BUILD_TO;
      const shown = c >= BUILD_FROM && c < HIDE;
      group.visible = shown;
      const siteOn = shown ? sm(c, BUILD_FROM, BUILD_FROM + 0.025) * (1 - sm(c, LIGHTS_OFF[0], LIGHTS_OFF[1])) : 0;
      sweep.intensity = siteOn * 170;
      if (flood) flood.intensity = siteOn * 260;
      if (sweep.castShadow) sweep.shadow.autoUpdate = shown && siteOn > 0.01;
      if (!live) return;

      // ---- cranes: up, working, down
      const erect = (i: number) => sm(c, ERECT[0] + i * 0.006, ERECT[1] + i * 0.006);
      const strike = (i: number) => 1 - sm(c, DOWN[0] + i * 0.004, DOWN[1] - (2 - i) * 0.004);
      const top = piecewise(SCAFF, c);
      cranes.forEach((cr, i) => {
        const m = Math.min(erect(i), strike(i));
        if (i === 0) {
          const [phi, r, y] = heavyAt(c);
          cr.pose(m, phi, r, y);
        } else {
          const work = sm(c, ERECT[1] + 0.008, ERECT[1] + 0.02) * (1 - sm(c, DOWN[0] - 0.012, DOWN[0]));
          const am = ambient(cr, i, c, time, top);
          const park = Math.atan2(stackPos.x - cr.spec.x, stackPos.z - cr.spec.z) + Math.PI;
          let d = am.phi - park;
          d -= TAU * Math.round(d / TAU);
          cr.pose(m, park + d * work, lerp(3, am.r, work), lerp(cr.ground + cr.spec.mast - 1.5, am.y, work));
          const load = loads[i - 1];
          load.visible = cr.top.visible && am.carry && work > 0.5;
          cr.hookWorld(v);
          load.position.set(v.x, v.y - 0.4, v.z);
          load.rotation.y = cr.state.phi + 0.5;
        }
      });

      // ---- the layers: on the barge, on the hook, on the scaffold; then the finished stack
      const amb = time * 0.12 + 0.5;
      const rep = SITE_YAW + Math.round((amb - SITE_YAW) / (Math.PI / 2)) * (Math.PI / 2);
      const kRot = sm(c, 5.962, 5.996);
      restPose.rotation = lerp(rep, amb, kRot);
      heavy.hookWorld(hookP);
      const hookYaw = yawOf(heavy.state.phi);
      lifter.visible = heavy.top.visible;
      lifter.position.set(hookP.x, hookP.y - RIG - STACK_REST.thick / 2, hookP.z);
      lifter.rotation.y = hookYaw;
      barges.forEach((b) => (b.g.visible = false));
      for (let i = 0; i < 4; i++) {
        const L = restPose.layers[i];
        const a = LIFT_AT[i];
        const tr = trip(i);
        const bi = i % 2;
        const b = barges[bi];
        const pw = sm(c, POWER + i * 0.006, POWER + 0.016 + i * 0.006);
        L.glyph = pw;
        L.rim = 0.34 + 0.66 * pw;
        // barge position on this trip
        if (c >= tr.arrive && c < tr.gone) {
          b.g.visible = true;
          let pos: THREE.Vector3;
          let yaw: number;
          if (c < tr.moor) {
            const u = 1 - Math.pow(1 - (c - tr.arrive) / (tr.moor - tr.arrive), 2);
            pos = b.route.in.getPointAt(u, v2);
            const t = b.route.in.getTangentAt(Math.min(u, 0.999), v);
            yaw = Math.atan2(-t.z, t.x);
          } else if (c < tr.leave) {
            pos = v2.copy(MOOR);
            yaw = 0;
          } else {
            const u = Math.pow((c - tr.leave) / (tr.gone - tr.leave), 2);
            pos = b.route.out.getPointAt(u, v2);
            const t = b.route.out.getTangentAt(Math.max(u, 0.001), v);
            yaw = Math.atan2(t.z, -t.x);
          }
          b.g.position.set(pos.x, 0, pos.z);
          b.g.rotation.y = yaw;
          bargeYaw[bi] = yaw;
          b.g.position.y = 0.02 * Math.sin(time * 1.3 + bi);
        }
        if (c < tr.arrive) {
          L.on = false;
        } else if (c < a + U.attach * CYCLE) {
          // riding on the deck
          L.on = true;
          v.set(0, onDeckY, 0).applyAxisAngle(THREE.Object3D.DEFAULT_UP, bargeYaw[bi]).add(b.g.position);
          L.x = v.x;
          L.y = onDeckY + b.g.position.y;
          L.z = v.z;
          L.yaw = yawOf(pickPhi) + bargeYaw[bi];
        } else if (c < a + U.rest * CYCLE) {
          L.on = true;
          L.x = hookP.x;
          L.y = hookP.y - RIG - STACK_REST.thick / 2;
          L.z = hookP.z;
          L.yaw = hookYaw;
        } else {
          L.on = true;
          L.x = stackPos.x;
          L.y = restY(i);
          L.z = stackPos.z;
          L.yaw = restPose.rotation;
        }
      }
      stack.pose(restPose);

      // ---- barge trails: each frame's exposure smears the lamps along the route
      barges.forEach((b, bi) => {
        b.trails.forEach((t) => (t.u.uOn.value = 0));
        for (let i = bi; i < 4; i += 2) {
          const tr = trip(i);
          if (c < tr.arrive || c >= tr.gone) continue;
          if (c < tr.moor) {
            const x = (c - tr.arrive) / (tr.moor - tr.arrive);
            const u = 1 - Math.pow(1 - x, 2);
            const speed = 2 * (1 - x) * b.trails[0].length; // arc length per unit x
            const t = b.trails[0];
            t.u.uOn.value = siteOn;
            t.u.uHeads.value[0] = u * t.length - 2.5;
            const len = Math.max(0.01, speed * 0.22);
            t.u.uLen.value.set(len, len * 0.8, len * 0.8);
          } else if (c >= tr.leave) {
            const x = (c - tr.leave) / (tr.gone - tr.leave);
            const t = b.trails[1];
            t.u.uOn.value = siteOn;
            t.u.uHeads.value[0] = x * x * t.length + 2.5;
            const len = Math.max(0.01, 2 * x * t.length * 0.22);
            t.u.uLen.value.set(len, len * 0.8, len * 0.8);
          }
        }
      });
      // ---- traffic on the coast road
      const flow = time * 2.2 + (c - BUILD_FROM) * 160;
      const heads = roadT.u.uHeads.value;
      for (let i = 0; i < heads.length; i++) heads[i] = (flow + (i * road.length) / heads.length + hash(i, 7) * 3) % road.length;
      roadT.u.uOn.value = siteOn * sm(c, BUILD_FROM + 0.01, BUILD_FROM + 0.04);
      const pix = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / Math.max(viewH, 1);
      roadT.u.uPix.value = pix;
      barges.forEach((b) => b.trails.forEach((t) => (t.u.uPix.value = pix)));

      // ---- scaffold: lift by lift up, top first down
      const lifts = Math.max(0, Math.min(LIFTS, Math.ceil((top - BASE_Y) / LIFT_H)));
      scaff.visible = decks.visible = lifts > 0;
      scaff.geometry.setDrawRange(0, lifts > 0 ? sMarks[lifts - 1] : 0);
      decks.geometry.setDrawRange(0, lifts > 0 ? bMarks[lifts - 1] : 0);
      scaffLights.forEach((L, i) => {
        const blink = hash(i, Math.floor(time * 5 + c * 400)) > 0.12 ? 1 : 0.25;
        glints.set(L.i, L.y < top ? siteOn * blink : 0);
      });
      lampHeads.forEach((g, i) => glints.set(g, siteOn * (hash(i, 3) > 0.1 ? 1 : 0.6)));
      lampMat.color.setRGB(6, 5.6, 5).multiplyScalar(Math.max(siteOn, 0.02));
      towersMesh.visible = lampsMesh.visible = siteOn > 0.001 || c < LIGHTS_OFF[0];

      // ---- the sweeping flood rides the heavy crane's jib
      if (heavy.top.visible) {
        heavy.pivot.updateWorldMatrix(true, false);
        sweep.position.set(0, JIB_Y - 0.15, heavy.spec.jib * 0.5).applyMatrix4(heavy.pivot.matrixWorld);
        sweep.target.position.set(0, -16, heavy.spec.jib * 0.62).applyMatrix4(heavy.pivot.matrixWorld);
      } else sweep.intensity = 0;

      group.updateMatrixWorld(true);
      glints.uniforms.uScale.value = viewH / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
      glints.update();
      void s;
    },
  };
}
