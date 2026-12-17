import * as THREE from 'three';
import { SKY_VERT, skyFragment } from '../glsl';

// Shared tools for the four pillar sets: each set is its own world with its own scene, camera,
// light and grade, rendered by the film in place of the island while its pillar is on screen.

export interface SetLook {
  exposure: number;
  bloom: number;
  sat: number;
  grain: number;
  /** Distance in metres the lens is focused at. */
  focus: number;
  /** 0 = everything sharp, 1 = the largest blur the post pass allows. */
  aperture: number;
  /** Where on screen (0..1, y up) the next world opens from, and the colour of that light. */
  hand: [number, number];
  handColor: [number, number, number];
}

export interface SetQuality {
  tier: 'high' | 'medium' | 'low';
  octaves: number;
  reflections: boolean;
  reflScale: number;
  envSize: number;
}

export interface FilmSet {
  readonly name: string;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  /** p runs from -0.5 (the set opens) through 0 to 0.5 (it hands over); a little past either end while blending. */
  update(p: number, time: number, dt: number, aspect: number): SetLook;
  /** Extra passes before the main render, such as a mirror. */
  prepare?(renderer: THREE.WebGLRenderer): void;
  resize?(w: number, h: number): void;
  dispose(): void;
}

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const color = (hex: string, k = 1): [number, number, number] => {
  const c = new THREE.Color(hex);
  return [c.r * k, c.g * k, c.b * k];
};

// ---------------------------------------------------------------- camera paths

export interface Shot {
  p: number;
  cam: [number, number, number];
  look: [number, number, number];
  fov: number;
  focus: number;
  aperture: number;
  /** Wide screens: moves the subject right (NDC units) to leave the words room on the left. */
  shift?: number;
  /** Tall screens: moves the subject up (positive) or down (negative). */
  tall?: number;
}

const cr = (a: number, b: number, c: number, d: number, t: number) =>
  0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);

/** Catmull-Rom through the shots for position and aim; eased blends for lens and framing. */
export function sampleShots(shots: Shot[], p: number): Shot {
  const n = shots.length;
  if (p <= shots[0].p) return shots[0];
  if (p >= shots[n - 1].p) return shots[n - 1];
  let i = 0;
  while (i < n - 2 && p >= shots[i + 1].p) i++;
  const a = shots[Math.max(0, i - 1)];
  const b = shots[i];
  const c = shots[i + 1];
  const d = shots[Math.min(n - 1, i + 2)];
  const t = (p - b.p) / (c.p - b.p);
  const e = t * t * (3 - 2 * t);
  const v3 = (k: 'cam' | 'look') =>
    [0, 1, 2].map((j) => cr(a[k][j], b[k][j], c[k][j], d[k][j], t)) as [number, number, number];
  return {
    p,
    cam: v3('cam'),
    look: v3('look'),
    fov: lerp(b.fov, c.fov, e),
    focus: lerp(b.focus, c.focus, e),
    aperture: lerp(b.aperture, c.aperture, e),
    shift: lerp(b.shift ?? 0, c.shift ?? 0, e),
    tall: lerp(b.tall ?? 0, c.tall ?? 0, e),
  };
}

const DEG = Math.PI / 180;

/** Shots are composed for 16:9; taller screens keep most of the subject's width (as the island does). */
export function frameCamera(cam: THREE.PerspectiveCamera, s: Shot, aspect: number) {
  const vf = s.fov * DEG;
  const hf = 2 * Math.atan(Math.tan(vf / 2) * (16 / 9));
  let fov = vf;
  if (aspect < 16 / 9) {
    const keep = aspect >= 1 ? 1 : 0.8;
    const want = 2 * Math.atan(Math.tan((hf * keep) / 2) / aspect);
    fov = Math.min(want, 82 * DEG);
    if (aspect >= 1) fov = Math.max(vf, fov);
  }
  cam.fov = fov / DEG;
  cam.aspect = aspect;
  cam.position.set(s.cam[0], s.cam[1], s.cam[2]);
  cam.up.set(0, 1, 0);
  cam.lookAt(s.look[0], s.look[1], s.look[2]);
  cam.updateProjectionMatrix();
  const wide = THREE.MathUtils.smoothstep(aspect, 1.05, 1.45);
  cam.projectionMatrix.elements[8] = -(s.shift ?? 0) * wide;
  cam.projectionMatrix.elements[9] = -(s.tall ?? 0) * (1 - wide);
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  cam.updateMatrixWorld();
}

/** Where a world point lands on screen, 0..1 with y up. */
export function toScreen(cam: THREE.Camera, x: number, y: number, z: number): [number, number] {
  const v = new THREE.Vector3(x, y, z).project(cam);
  return [v.x * 0.5 + 0.5, v.y * 0.5 + 0.5];
}

// ---------------------------------------------------------------- a mirror across a level floor

export class Mirror {
  readonly rt: THREE.WebGLRenderTarget;
  readonly matrix = new THREE.Matrix4();
  readonly cam = new THREE.PerspectiveCamera();
  private plane = new THREE.Plane();
  private clip = new THREE.Vector4();
  private q = new THREE.Vector4();
  private v = new THREE.Vector3();
  private look = new THREE.Vector3();
  private rot = new THREE.Matrix4();

  constructor(private scale: number, private level = 0) {
    this.rt = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      depthBuffer: true,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
    });
  }

  setSize(w: number, h: number) {
    this.rt.setSize(Math.max(1, Math.ceil(w * this.scale)), Math.max(1, Math.ceil(h * this.scale)));
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, hide: THREE.Object3D[]) {
    const pos = camera.position;
    if (pos.y <= this.level + 0.02) return false;
    const UP = new THREE.Vector3(0, 1, 0);
    this.v.copy(pos);
    this.v.y = 2 * this.level - pos.y;
    this.rot.extractRotation(camera.matrixWorld);
    this.look.set(0, 0, -1).applyMatrix4(this.rot).add(pos);
    this.look.y = 2 * this.level - this.look.y;
    const rc = this.cam;
    rc.position.copy(this.v);
    rc.up.set(0, 1, 0).applyMatrix4(this.rot).reflect(UP);
    rc.lookAt(this.look);
    rc.far = camera.far;
    rc.near = camera.near;
    rc.updateMatrixWorld();
    rc.projectionMatrix.copy(camera.projectionMatrix);
    const tm = this.matrix;
    tm.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    tm.multiply(rc.projectionMatrix);
    tm.multiply(rc.matrixWorldInverse);
    this.plane.setFromNormalAndCoplanarPoint(UP, new THREE.Vector3(0, this.level, 0));
    this.plane.applyMatrix4(rc.matrixWorldInverse);
    const c = this.clip.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const pm = rc.projectionMatrix;
    const q = this.q;
    q.x = (Math.sign(c.x) + pm.elements[8]) / pm.elements[0];
    q.y = (Math.sign(c.y) + pm.elements[9]) / pm.elements[5];
    q.z = -1;
    q.w = (1 + pm.elements[10]) / pm.elements[14];
    c.multiplyScalar(2 / c.dot(q));
    pm.elements[2] = c.x;
    pm.elements[6] = c.y;
    pm.elements[10] = c.z + 1 - 0.003;
    pm.elements[14] = c.w;
    rc.projectionMatrixInverse.copy(pm).invert();
    const was = hide.map((o) => o.visible);
    hide.forEach((o) => (o.visible = false));
    renderer.setRenderTarget(this.rt);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    renderer.render(scene, rc);
    hide.forEach((o, i) => (o.visible = was[i]));
    return true;
  }

  dispose() {
    this.rt.dispose();
  }
}

/** GLSL: soft read of a Mirror, blurred through its mip chain. Needs uMirror, uMirrorTexel and vMirror. */
export const MIRROR_READ = /* glsl */ `
vec3 readMirror(vec2 wobble, float lod) {
  vec2 uv = vMirror.xy / vMirror.w + wobble;
  vec2 o = uMirrorTexel * exp2(lod) * 0.7;
  vec3 c = textureLod(uMirror, uv, lod).rgb * 0.4;
  c += textureLod(uMirror, uv + vec2(o.x, o.y), lod).rgb * 0.15;
  c += textureLod(uMirror, uv + vec2(-o.x, o.y), lod).rgb * 0.15;
  c += textureLod(uMirror, uv + vec2(o.x, -o.y), lod).rgb * 0.15;
  c += textureLod(uMirror, uv + vec2(-o.x, -o.y), lod).rgb * 0.15;
  return c;
}`;

// ---------------------------------------------------------------- sky and studio light

export interface SkyValues {
  sunEl: number;
  sunAz: number;
  sunColor: string;
  sunInt?: number;
  sunSize?: number;
  sunDisk?: number;
  zenith: string;
  horizon: string;
  glow: string;
  sea: string;
  clouds: number;
  cloudDark?: number;
  stars?: number;
  envLift?: number;
}

const dirFrom = (el: number, az: number) =>
  new THREE.Vector3(Math.cos(el * DEG) * Math.sin(az * DEG), Math.sin(el * DEG), -Math.cos(el * DEG) * Math.cos(az * DEG)).normalize();

/** The island's own sky (glsl.ts), with values of this set's choosing. */
export function skyUniforms(v: SkyValues): Record<string, THREE.IUniform> {
  return {
    uSunDir: { value: dirFrom(v.sunEl, v.sunAz) },
    uSunColor: { value: new THREE.Color(v.sunColor) },
    uSunSize: { value: Math.cos(0.03 * (v.sunSize ?? 1)) },
    uSunDisk: { value: v.sunDisk ?? 12 },
    uEnvLift: { value: v.envLift ?? 0.3 },
    uMoonDir: { value: dirFrom(30, 205) },
    uMoon: { value: 0 },
    uZenith: { value: new THREE.Color(v.zenith) },
    uHorizon: { value: new THREE.Color(v.horizon) },
    uGlow: { value: new THREE.Color(v.glow) },
    uSunInt: { value: v.sunInt ?? 1 },
    uClouds: { value: v.clouds },
    uCloudDark: { value: v.cloudDark ?? 0 },
    uStars: { value: v.stars ?? 0 },
    uTime: { value: 0 },
    uFlash: { value: 0 },
    uFlashDir: { value: new THREE.Vector3(0, 1, 0) },
    uSea: { value: new THREE.Color(v.sea) },
  };
}

export function skyDome(u: Record<string, THREE.IUniform>, octaves: number, mode: 'dome' | 'env' = 'dome', radius = 2000) {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 48, 24),
    new THREE.ShaderMaterial({ uniforms: u, vertexShader: SKY_VERT, fragmentShader: skyFragment(mode, octaves), side: THREE.BackSide, depthWrite: false }),
  );
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}

/** Prefiltered reflections from a small scene of the set's own lights. */
export function bakeEnv(renderer: THREE.WebGLRenderer, build: (s: THREE.Scene) => void): THREE.Texture {
  const pm = new THREE.PMREMGenerator(renderer);
  const s = new THREE.Scene();
  build(s);
  const rt = pm.fromScene(s, 0, 0.1, 400);
  pm.dispose();
  s.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.geometry.dispose();
      (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
    }
  });
  return rt.texture;
}

/** A light that only reflections see: an emissive card. */
export function softbox(w: number, h: number, hex: string, k: number) {
  const c = new THREE.Color(hex).multiplyScalar(k);
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }));
}

/** A bright bulb (HDR colour, blooms and turns to a bokeh disc out of focus). */
export function bulbMaterial(hex: string, k: number) {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k) });
}

/** A gradient room for reflections: dark at the floor, a tint overhead. */
export function gradientRoom(bottom: string, middle: string, top: string, k = 1) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { uB: { value: new THREE.Color(bottom) }, uM: { value: new THREE.Color(middle) }, uT: { value: new THREE.Color(top) }, uK: { value: k } },
    vertexShader: /* glsl */ `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uB; uniform vec3 uM; uniform vec3 uT; uniform float uK; varying vec3 vDir;
      void main() {
        float y = normalize(vDir).y;
        vec3 c = y < 0.0 ? mix(uM, uB, smoothstep(0.0, -0.6, y)) : mix(uM, uT, smoothstep(0.0, 0.8, y));
        gl_FragColor = vec4(c * uK, 1.0);
      }`,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(60, 32, 16), mat);
}

/** GLSL: a height field turned into a bent normal (screen-space derivatives, as three's bump map does). */
export const BUMP = /* glsl */ `
vec3 bumpNormal(vec3 surfPos, vec3 surfNorm, float h, float faceDir) {
  vec3 vSigmaX = dFdx(surfPos);
  vec3 vSigmaY = dFdy(surfPos);
  vec3 vN = surfNorm;
  vec3 R1 = cross(vSigmaY, vN);
  vec3 R2 = cross(vN, vSigmaX);
  float fDet = dot(vSigmaX, R1) * faceDir;
  vec2 dHdxy = vec2(dFdx(h), dFdy(h));
  vec3 vGrad = sign(fDet) * (dHdxy.x * R1 + dHdxy.y * R2);
  return normalize(abs(fDet) * surfNorm - vGrad);
}`;

/** GLSL: moving caustic light, two warped cell layers (needs NOISE's fbm). */
export const CAUSTIC = /* glsl */ `
vec2 cHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float causticLayer(vec2 p, float t) {
  p += 0.42 * vec2(sin(p.y * 1.7 + t * 0.8), cos(p.x * 1.4 - t * 0.7));
  vec2 n = floor(p);
  vec2 f = fract(p);
  float f1 = 8.0;
  float f2 = 8.0;
  for (int j = -1; j <= 1; j++)
  for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 o = 0.5 + 0.42 * sin(t + 6.2831 * cHash(n + g));
    vec2 r = g + o - f;
    float d = dot(r, r);
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
  }
  return exp(-(sqrt(f2) - sqrt(f1)) * 16.0);
}
float caustics(vec2 p, float t) {
  float a = causticLayer(p * 0.6, t * 0.9);
  float b = causticLayer(p * 0.83 + vec2(3.1, 7.7), t * 1.15 + 1.7);
  float big = 0.45 + 0.9 * fbm(p * 0.045 + t * 0.02);
  return (a * 0.55 + b * 0.45 + a * b * 2.4) * big;
}
vec3 causticLight(vec2 p, float t) {
  // a slight split of colour at the edges, as light through moving water has
  return vec3(caustics(p + 0.035, t), caustics(p, t), caustics(p - 0.035, t));
}`;

// ---- the earlier low-poly frond, kept for sets/roots.ts (the island and Energy use coconutPalm below)
// palms: a tapered, ringed trunk and drooping fronds cut into leaflets (in their shadows too)
export const LEAF = /* glsl */ `
varying vec2 vLeaf;
void leafCut() {
  float u = vLeaf.x;
  float v = abs(vLeaf.y - 0.5) * 2.0;
  float env = pow(sin(clamp(u, 0.0, 1.0) * 3.14159), 0.55) * (1.0 - u * 0.25);
  float strip = fract(u * 34.0 - v * 2.6);
  bool rib = v < 0.035;
  if (!rib && (v > env || strip > 0.62)) discard;
}`;

export function frondGeometry() {
  const L = 3.3;
  const W = 1.15;
  const NU = 16;
  const NV = 6;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= NU; i++) {
    const u = i / NU;
    for (let j = 0; j <= NV; j++) {
      const v = j / NV;
      const z = (v - 0.5) * W;
      const x = u * L;
      const y = 0.75 * u * L * 0.35 - 1.55 * u * u - Math.abs(z) * 0.45 * u;
      pos.push(x, y, z);
      uv.push(u, v);
    }
  }
  for (let i = 0; i < NU; i++)
    for (let j = 0; j < NV; j++) {
      const a = i * (NV + 1) + j;
      const b = a + NV + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function leafy<T extends THREE.Material>(m: T) {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLeaf;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLeaf = uv;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\n${LEAF}`).replace('void main() {', 'void main() {\n  leafCut();');
  };
  m.customProgramCacheKey = () => 'ib-leaf-' + m.type;
  return m;
}

// ---------------------------------------------------------------- plants: coconut palms, leaf cards, wind
// One coconut palm for the island and the Energy islet. 'hero' builds every leaflet as geometry;
// 'far' folds each side of a frond into one painted, alpha-cut wing. Both grow from the same frond
// skeleton, so the two read as the same tree. A palm is built at unit height: scale the mesh to the
// palm's height. Leaves sway in the vertex shader, glow when the sun is behind them, and cast
// shadows with their holes. Every texture is painted here, at runtime.

const PTAU = Math.PI * 2;

export function plantRandom(seed: number) {
  let a = Math.imul(seed | 0, 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Collects a plant's vertices: position, normal, uv, colour and wind weights (aWind). */
export class PlantGeo {
  private p: number[] = [];
  private n: number[] = [];
  private t: number[] = [];
  private c: number[] = [];
  private w: number[] = [];
  private i: number[] = [];
  get count() {
    return this.p.length / 3;
  }
  /** wind: x = height (whole-plant sway), y = branch phase 0..1, z = along the branch 0..1, w = leaf flutter 0..1 */
  vert(pos: THREE.Vector3, nrm: THREE.Vector3, u: number, v: number, col: THREE.Color, wx: number, wy: number, wz: number, ww: number) {
    this.p.push(pos.x, pos.y, pos.z);
    this.n.push(nrm.x, nrm.y, nrm.z);
    this.t.push(u, v);
    this.c.push(col.r, col.g, col.b);
    this.w.push(wx, wy, wz, ww);
    return this.count - 1;
  }
  tri(a: number, b: number, c: number) {
    this.i.push(a, b, c);
  }
  quad(a: number, b: number, c: number, d: number) {
    this.i.push(a, b, c, a, c, d);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.t, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aWind', new THREE.Float32BufferAttribute(this.w, 4));
    g.setIndex(this.i);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

// ---- painted textures
function paintCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}
function plantTexture(c: HTMLCanvasElement, repeat = false) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** One palm leaflet, base to tip along v: darker margins, fine parallel veins, a pale midrib. */
function paintLeaflet() {
  const W = 64;
  const H = 512;
  const { c, g } = paintCanvas(W, H);
  const r = plantRandom(5);
  g.fillStyle = 'rgb(206,214,190)';
  g.fillRect(0, 0, W, H);
  const edge = g.createLinearGradient(0, 0, W, 0);
  edge.addColorStop(0, 'rgba(36,50,16,0.62)');
  edge.addColorStop(0.24, 'rgba(36,50,16,0)');
  edge.addColorStop(0.76, 'rgba(36,50,16,0)');
  edge.addColorStop(1, 'rgba(36,50,16,0.62)');
  g.fillStyle = edge;
  g.fillRect(0, 0, W, H);
  for (let x = 2.5; x < W - 2; x += 3.1) {
    g.strokeStyle = `rgba(28,44,12,${0.07 + 0.08 * r()})`;
    g.lineWidth = 0.7 + r() * 0.5;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x + (W / 2 - x) * 0.05, H);
    g.stroke();
  }
  const mid = g.createLinearGradient(W / 2 - 6, 0, W / 2 + 6, 0);
  mid.addColorStop(0, 'rgba(255,244,186,0)');
  mid.addColorStop(0.5, 'rgba(255,244,186,0.95)');
  mid.addColorStop(1, 'rgba(255,244,186,0)');
  g.fillStyle = mid;
  g.fillRect(W / 2 - 6, 0, 12, H);
  for (let k = 0; k < 30; k++) {
    g.fillStyle = `rgba(80,64,28,${0.05 + 0.12 * r()})`;
    g.beginPath();
    g.ellipse(4 + r() * (W - 8), r() * H, 0.8 + r() * 2.2, 2 + r() * 12, 0, 0, PTAU);
    g.fill();
  }
  return plantTexture(c);
}

/** Coconut bark: grey-brown fibre with the ringed scars old leaves leave behind. Tiles in both directions. */
function paintBark() {
  const W = 128;
  const H = 512;
  const { c, g } = paintCanvas(W, H);
  const r = plantRandom(91);
  g.fillStyle = 'rgb(166,154,136)';
  g.fillRect(0, 0, W, H);
  for (let k = 0; k < 70; k++) {
    const dark = r() < 0.55;
    g.fillStyle = dark ? `rgba(86,76,62,${0.06 + r() * 0.1})` : `rgba(214,206,188,${0.05 + r() * 0.08})`;
    const x = r() * W;
    const y = r() * H;
    const rx = 5 + r() * 22;
    const ry = 10 + r() * 46;
    for (const ox of [-W, 0, W])
      for (const oy of [-H, 0, H]) {
        g.beginPath();
        g.ellipse(x + ox, y + oy, rx, ry, 0, 0, PTAU);
        g.fill();
      }
  }
  for (let k = 0; k < 460; k++) {
    const x = r() * W;
    const y = r() * H;
    const l = 6 + r() * 54;
    const dx = (r() - 0.5) * 3;
    g.strokeStyle = r() < 0.6 ? `rgba(64,54,42,${0.08 + r() * 0.14})` : `rgba(230,220,200,${0.07 + r() * 0.1})`;
    g.lineWidth = 0.5 + r() * 0.9;
    for (const ox of [-W, 0, W])
      for (const oy of [-H, 0, H]) {
        g.beginPath();
        g.moveTo(x + ox, y + oy);
        g.lineTo(x + ox + dx, y + oy + l);
        g.stroke();
      }
  }
  const rings = 44;
  for (let k = 0; k < rings; k++) {
    const y0 = ((k + 0.5) / rings) * H + (r() - 0.5) * 3;
    const ph = r() * PTAU;
    const amp = 0.5 + r() * 1.6;
    const wid = 1.3 + r() * 2.4;
    const dark = 0.55 + r() * 0.35;
    for (const oy of [-H, 0, H]) {
      const line = (dy: number) => {
        g.beginPath();
        for (let x = 0; x <= W; x += 4) {
          const y = y0 + oy + dy + Math.sin((x / W) * PTAU * 2 + ph) * amp + Math.sin((x / W) * PTAU * 5 + ph * 2) * amp * 0.3;
          if (x === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
      };
      g.strokeStyle = `rgba(44,35,27,${dark})`;
      g.lineWidth = wid;
      line(0);
      g.strokeStyle = 'rgba(236,228,208,0.34)';
      g.lineWidth = 1;
      line(wid * 0.5 + 1);
    }
  }
  return plantTexture(c, true);
}

/** One side of a far palm frond: leaflets across v, from the rachis (v = 0) to their tips. */
function paintWing() {
  const W = 512;
  const H = 128;
  const { c, g } = paintCanvas(W, H);
  const r = plantRandom(37);
  g.clearRect(0, 0, W, H);
  const n = 30;
  for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) / n) * W + (r() - 0.5) * 4;
    const w0 = (W / n) * (0.5 + r() * 0.16);
    const L = H * (0.88 + r() * 0.12);
    const lum = 168 + r() * 72;
    g.fillStyle = `rgb(${(lum * 0.92) | 0},${lum | 0},${(lum * 0.76) | 0})`;
    g.beginPath();
    g.moveTo(x - w0 / 2, 0);
    g.quadraticCurveTo(x - w0 * 0.55, L * 0.55, x + w0 * 0.12, L);
    g.quadraticCurveTo(x + w0 * 0.42, L * 0.5, x + w0 / 2, 0);
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(255,246,196,0.42)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x + w0 * 0.1, L * 0.94);
    g.stroke();
  }
  g.fillStyle = 'rgb(206,196,124)';
  g.fillRect(0, 0, W, 5);
  return plantTexture(c);
}

/** Broadleaf clusters for jungle leaf cards: big leaves left, small leaves right, bark in the last 24 px. */
function paintBroadleaf() {
  const W = 1024;
  const H = 512;
  const { c, g } = paintCanvas(W, H);
  const r = plantRandom(11);
  g.clearRect(0, 0, W, H);
  const leaf = (x: number, y: number, ang: number, len: number, wid: number, lum: number) => {
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    const lit = `rgb(${(lum * 0.9) | 0},${lum | 0},${(lum * 0.7) | 0})`;
    const shade = `rgb(${(lum * 0.6) | 0},${(lum * 0.7) | 0},${(lum * 0.47) | 0})`;
    const gr = g.createLinearGradient(0, -wid / 2, 0, wid / 2);
    gr.addColorStop(0, shade);
    gr.addColorStop(0.3, lit);
    gr.addColorStop(0.5, lit);
    gr.addColorStop(0.53, shade);
    gr.addColorStop(1, shade);
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(len * 0.22, -wid * 0.64, len * 0.72, -wid * 0.52, len, 0);
    g.bezierCurveTo(len * 0.72, wid * 0.52, len * 0.22, wid * 0.64, 0, 0);
    g.fill();
    g.strokeStyle = 'rgba(248,250,214,0.32)';
    g.lineWidth = Math.max(1, wid * 0.05);
    g.beginPath();
    g.moveTo(len * 0.04, 0);
    g.lineTo(len * 0.9, 0);
    g.stroke();
    g.restore();
  };
  const cluster = (cx: number, cy: number, R: number, count: number, lmin: number, lmax: number) => {
    for (let k = 0; k < count; k++) {
      const depth = k / count;
      const a = r() * PTAU;
      const rr = Math.sqrt(r()) * R * 0.36;
      const len = R * (lmin + r() * (lmax - lmin)) * (1 - 0.25 * (rr / R));
      const ang = a + (r() - 0.5) * 1.1;
      leaf(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, ang, len, len * (0.34 + r() * 0.16), 96 + depth * 124 + r() * 30);
    }
  };
  cluster(248, 256, 236, 58, 0.4, 0.6);
  cluster(744, 256, 236, 130, 0.22, 0.36);
  g.fillStyle = 'rgb(118,102,84)';
  g.fillRect(1000, 0, 24, H);
  for (let k = 0; k < 60; k++) {
    g.strokeStyle = `rgba(60,48,36,${0.2 + r() * 0.3})`;
    g.lineWidth = 1;
    const x = 1001 + r() * 22;
    g.beginPath();
    g.moveTo(x, r() * H);
    g.lineTo(x, r() * H);
    g.stroke();
  }
  return plantTexture(c);
}

let plantTex: { leaflet: THREE.Texture; bark: THREE.Texture; wing: THREE.Texture; broadleaf: THREE.Texture } | null = null;
/** The painted plant textures, made once and shared by every world. */
export function plantTextures() {
  if (!plantTex) plantTex = { leaflet: paintLeaflet(), bark: paintBark(), wing: paintWing(), broadleaf: paintBroadleaf() };
  return plantTex;
}

// ---- materials: wind, light through the leaf, alpha cut that survives mip-mapping
export interface PlantUniforms {
  uTime: { value: number };
  uWind: { value: number };
  /** World direction the wind blows toward (x, z). */
  uWindDir: { value: THREE.Vector2 };
}
export function plantUniforms(wind = 1, dir: [number, number] = [0.82, 0.57]): PlantUniforms {
  return { uTime: { value: 0 }, uWind: { value: wind }, uWindDir: { value: new THREE.Vector2(dir[0], dir[1]).normalize() } };
}

// The displacement is worked out in world units relative to the plant's own size, then taken back
// into the mesh's frame, so every palm and tree bends the same way whatever its yaw.
const PLANT_WIND = /* glsl */ `
uniform float uTime;
uniform float uWind;
uniform vec2 uWindDir;
attribute vec4 aWind;
vec3 plantWind(vec3 p) {
  #ifdef USE_INSTANCING
  mat4 M = modelMatrix * instanceMatrix;
  #else
  mat4 M = modelMatrix;
  #endif
  mat3 R = mat3(M);
  float s = length(R[0]);
  vec3 o = M[3].xyz;
  float t = uTime;
  float ph = dot(o.xz, vec2(0.71, 0.53)) / max(s, 0.05) * 0.35 + aWind.y * 6.2831;
  float gust = 0.62 + 0.38 * sin(t * 0.41 + o.x * 0.13) * sin(t * 0.27 + o.z * 0.11 + 1.3);
  vec3 dir = vec3(uWindDir.x, 0.0, uWindDir.y);
  vec3 side = vec3(-uWindDir.y, 0.0, uWindDir.x);
  float h = aWind.x;
  vec3 d = dir * (0.55 + 0.45 * sin(t * 0.83 + ph * 0.3)) * 0.02 * h * h * gust;
  float b = aWind.z * aWind.z;
  d.y += (sin(t * 1.6 + ph) * 0.6 + sin(t * 2.7 + ph * 1.9) * 0.4) * 0.03 * b * gust;
  d += side * sin(t * 1.2 + ph * 0.8) * 0.014 * b * gust + dir * 0.012 * b * gust;
  d.y += sin(t * 7.5 + ph * 2.0 + p.x * 23.0 + p.z * 19.0) * 0.0045 * aWind.w * gust;
  return transpose(R) * (d * uWind) / s;
}
`;

// Sunlight through the blade: some whenever the sun is on the far side, a lot when you look toward it.
const LEAF_LIGHT = /* glsl */ `
void RE_Direct_Leaf( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  float through = clamp( -dot( geometryNormal, directLight.direction ), 0.0, 1.0 );
  float toward = pow( clamp( dot( geometryViewDir, -directLight.direction ), 0.0, 1.0 ), 5.0 );
  vec3 tint = material.diffuseColor * vec3( 1.0, 1.3, 0.5 );
  reflectedLight.directDiffuse += directLight.color * BRDF_Lambert( tint ) * uTrans * ( through * 0.55 + toward * ( 0.6 + 1.6 * through ) );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Leaf
`;

// Alpha-cut leaves thin out and vanish in the small mip levels; this keeps their coverage.
const MIP_ALPHA = /* glsl */ `
#ifdef USE_MAP
{
  vec2 tx = vMapUv * uMapSize;
  vec2 ddx = dFdx(tx);
  vec2 ddy = dFdy(tx);
  float lod = max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))));
  diffuseColor.a = min(1.0, diffuseColor.a * (1.0 + lod * 0.3));
}
#endif
`;

export interface PlantMaterialOptions {
  map?: THREE.Texture | null;
  /** Cut the map's alpha (leaf cards, frond wings). */
  cut?: boolean;
  /** Resolve the cut through MSAA coverage (only where the target is multisampled). */
  coverage?: boolean;
  /** Strength of the light through the leaf; 0 for wood and nuts. */
  trans?: number;
  /** Keep the stored normals on back faces: leaf cards lit as one rounded crown. */
  keepNormals?: boolean;
  /** Bump from the map's brightness, in world units (bark). */
  bark?: number;
  roughness?: number;
  env?: number;
}

export interface PlantMaterial {
  material: THREE.MeshStandardMaterial;
  depth: THREE.MeshDepthMaterial;
}

export function plantMaterial(u: PlantUniforms, o: PlantMaterialOptions, key: string): PlantMaterial {
  const cut = !!o.cut && !!o.map;
  const m = new THREE.MeshStandardMaterial({
    map: o.map ?? null,
    vertexColors: true,
    roughness: o.roughness ?? 0.7,
    metalness: 0,
    side: THREE.DoubleSide,
    envMapIntensity: o.env ?? 0.6,
    alphaTest: cut ? 0.5 : 0,
    alphaToCoverage: cut && !!o.coverage,
  });
  const img = o.map?.image as { width?: number; height?: number } | undefined;
  const extra = { uTrans: { value: o.trans ?? 0 }, uBark: { value: o.bark ?? 0 }, uMapSize: { value: new THREE.Vector2(img?.width ?? 1, img?.height ?? 1) } };
  const wind = (sh: { vertexShader: string; uniforms: Record<string, THREE.IUniform> }) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + PLANT_WIND)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += plantWind(transformed);');
  };
  m.onBeforeCompile = (sh) => {
    wind(sh);
    Object.assign(sh.uniforms, extra);
    let f = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTrans;\nuniform float uBark;\nuniform vec2 uMapSize;\n' + BUMP)
      .replace('#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>\n' + (o.trans ? LEAF_LIGHT : ''));
    if (cut) f = f.replace('#include <map_fragment>', '#include <map_fragment>\n' + MIP_ALPHA);
    if (o.keepNormals) f = f.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
    if (o.bark && o.map)
      f = f.replace(
        '#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>\nnormal = bumpNormal(-vViewPosition, normal, dot(texture2D(map, vMapUv).rgb, vec3(0.333)) * uBark, faceDirection);',
      );
    sh.fragmentShader = f;
  };
  m.customProgramCacheKey = () => 'ib-plant-' + key;
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: cut ? o.map! : null, alphaTest: cut ? 0.5 : 0, side: THREE.DoubleSide });
  depth.onBeforeCompile = (sh) => wind(sh);
  depth.customProgramCacheKey = () => 'ib-plant-depth-' + key;
  return { material: m, depth };
}

export interface PalmMaterials {
  trunk: PlantMaterial;
  leaf: PlantMaterial;
  nut: PlantMaterial;
}
/** coverage: the target is multisampled, so the far fronds' cut can resolve to soft coverage. */
export function palmMaterials(u: PlantUniforms, detail: 'hero' | 'far', coverage = false, bark = 0): PalmMaterials {
  const t = plantTextures();
  return {
    trunk: plantMaterial(u, { map: t.bark, roughness: 0.93, env: 0.45, bark }, 'palm-trunk-' + detail + (bark ? '-b' : '')),
    leaf: plantMaterial(
      u,
      detail === 'hero' ? { map: t.leaflet, roughness: 0.48, env: 0.75, trans: 1.7 } : { map: t.wing, cut: true, coverage, roughness: 0.6, env: 0.6, trans: 1.4 },
      'palm-frond-' + detail + (coverage ? '-a2c' : ''),
    ),
    nut: plantMaterial(u, { roughness: 0.6, env: 0.35 }, 'palm-nut'),
  };
}

// ---- the coconut palm
export interface PalmOptions {
  detail: 'hero' | 'far';
  seed: number;
  /** Crown offset from the base, in palm heights. */
  lean?: number;
  /** Fronds in the crown, youngest to dead. */
  fronds?: number;
  /** Trunk radius under the crown, in palm heights. */
  girth?: number;
  /** Leaflets on each side of a full frond (hero). */
  leaflets?: number;
  /** Frond length, in palm heights. */
  reach?: number;
}
export interface PalmGeometry {
  trunk: THREE.BufferGeometry;
  fronds: THREE.BufferGeometry;
  nuts: THREE.BufferGeometry;
  /** Where the fronds spring from, in the palm's unit frame. */
  crown: THREE.Vector3;
}

const mixRGB = (out: THREE.Color, a: number[], b: number[], t: number) => out.setRGB(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
const FROND_YOUNG = [0.34, 0.52, 0.09];
const FROND_PRIME = [0.085, 0.21, 0.035];
const FROND_OLD = [0.4, 0.36, 0.085];
const FROND_DEAD = [0.32, 0.19, 0.08];
const LEAF_TIP = [0.36, 0.25, 0.09];

export function coconutPalm(o: PalmOptions): PalmGeometry {
  const r = plantRandom(o.seed * 7919 + 13);
  const hero = o.detail === 'hero';
  const lean = o.lean ?? 0.16;
  const girth = o.girth ?? 0.016;
  const reach = o.reach ?? 0.4;
  const nF = o.fronds ?? 18;
  const HT = 0.9;
  const UP = new THREE.Vector3(0, 1, 0);
  const DOWN = new THREE.Vector3(0, -1, 0);
  const wob = r() * PTAU;
  // The trunk leans out from its swollen foot and curves back up under the crown.
  const axis = (t: number, out: THREE.Vector3) =>
    out.set(lean * (1 - Math.pow(1 - t, 1.8)) + 0.012 * Math.sin(t * 4.2 + wob) * t, HT * t, 0.01 * Math.sin(t * 3.1 + wob * 1.7) * t);
  const radius = (t: number) => girth * (1 + 0.95 * Math.exp(-t * 15)) * (1.16 - 0.16 * t) * (1 + 0.16 * smooth(0.86, 0.98, t));
  const col = new THREE.Color();
  const tmpC = new THREE.Color();
  const P = new THREE.Vector3();
  const Q = new THREE.Vector3();
  const T = new THREE.Vector3();
  const N = new THREE.Vector3();
  const B = new THREE.Vector3();
  const V = new THREE.Vector3();
  const Z = new THREE.Vector3(0, 0, 1);

  // ---- trunk
  const trunk = new PlantGeo();
  const rows = hero ? 64 : 8;
  const sides = hero ? 14 : 6;
  const tile = PTAU * girth * 4.2; // one bark tile spans about four trunk circumferences
  let arc = 0;
  const last = new THREE.Vector3();
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    axis(t, P);
    axis(Math.min(1, t + 0.01), Q);
    axis(Math.max(0, t - 0.01), V);
    T.subVectors(Q, V).normalize();
    if (j > 0) arc += P.distanceTo(last);
    last.copy(P);
    N.crossVectors(Z, T).normalize();
    B.crossVectors(T, N).normalize();
    const rr = radius(t);
    const slope = (radius(Math.min(1, t + 0.01)) - radius(Math.max(0, t - 0.01))) / (0.02 * HT);
    mixRGB(col, [0.52, 0.47, 0.4], [0.76, 0.72, 0.62], smooth(0.04, 0.6, t));
    col.lerp(tmpC.setRGB(0.62, 0.6, 0.36), smooth(0.86, 0.97, t));
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * PTAU;
      V.copy(N).multiplyScalar(Math.cos(a)).addScaledVector(B, Math.sin(a));
      Q.copy(P).addScaledVector(V, rr);
      const nrm = V.clone().addScaledVector(T, -slope).normalize();
      trunk.vert(Q, nrm, i / sides, arc / tile, col, P.y, 0, 0, 0);
    }
  }
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < sides; i++) {
      const a = j * (sides + 1) + i;
      const b = a + sides + 1;
      trunk.quad(a, b, b + 1, a + 1);
    }

  // ---- crown
  const top = axis(1, new THREE.Vector3());
  const crown = top.clone().add(new THREE.Vector3(0, girth * 0.6, 0));
  const fronds = new PlantGeo();
  const dead = nF >= 16 ? 2 : 1;
  const nLeaf = o.leaflets ?? 44;
  const base0 = r() * PTAU;
  const S = new THREE.Vector3();
  const U = new THREE.Vector3();
  const D = new THREE.Vector3();
  const W = new THREE.Vector3();
  const n = new THREE.Vector3();
  const pts: THREE.Vector3[] = [];
  const tans: THREE.Vector3[] = [];
  const M = hero ? 16 : 6;
  for (let i = 0; i <= M; i++) {
    pts.push(new THREE.Vector3());
    tans.push(new THREE.Vector3());
  }

  for (let k = 0; k < nF; k++) {
    const age = k / (nF - 1);
    const isDead = k >= nF - dead;
    const spear = k < 2;
    const az = base0 + k * 2.39996 + (r() - 0.5) * 0.25;
    const hz = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
    const side = new THREE.Vector3(-hz.z, 0, hz.x);
    const elev = isDead ? -1.25 - r() * 0.2 : THREE.MathUtils.lerp(1.36, -0.4, Math.pow(age, 0.85)) + (r() - 0.5) * 0.2;
    const L = reach * (k === 0 ? 0.5 : k === 1 ? 0.74 : 1) * (0.88 + r() * 0.24) * (isDead ? 0.86 : 1);
    const droop = isDead ? 0.3 : THREE.MathUtils.lerp(0.25, 1.95, age) + r() * 0.3;
    const hang = isDead ? 1.32 : spear ? 0.16 : THREE.MathUtils.lerp(0.32, 0.92, age) + (r() - 0.5) * 0.14;
    const bend = isDead ? 1.1 : 0.2 + 0.6 * age;
    const curl = (r() - 0.5) * 0.45;
    const phase = r();
    const frondCol = new THREE.Color();
    if (isDead) mixRGB(frondCol, FROND_DEAD, FROND_DEAD, 0);
    else if (age < 0.45) mixRGB(frondCol, FROND_YOUNG, FROND_PRIME, smooth(0.0, 0.4, age));
    else mixRGB(frondCol, FROND_PRIME, FROND_OLD, smooth(0.72, 0.97, age));
    frondCol.multiplyScalar(0.88 + r() * 0.24);
    const tipK = isDead ? 0 : 0.12 + 0.75 * age * age;
    const rachisCol = isDead ? new THREE.Color(0.3, 0.19, 0.09) : new THREE.Color(0.34, 0.36, 0.1).lerp(frondCol, 0.3);

    // the rachis: out at its spring angle, bending down toward the tip
    const start = crown.clone().addScaledVector(hz, girth * 0.8);
    start.y -= girth * 2.6 * age;
    pts[0].copy(start);
    for (let i = 0; i <= M; i++) {
      const s = i / M;
      const th = elev - droop * Math.pow(s, 1.6);
      tans[i].copy(hz).multiplyScalar(Math.cos(th)).addScaledVector(UP, Math.sin(th)).addScaledVector(side, curl * s).normalize();
      if (i > 0) pts[i].copy(pts[i - 1]).addScaledVector(tans[i], L / M);
    }
    const frame = (s: number) => {
      const fi = Math.min(s, 0.9999) * M;
      const i0 = Math.floor(fi);
      const f = fi - i0;
      P.lerpVectors(pts[i0], pts[i0 + 1], f);
      T.lerpVectors(tans[i0], tans[i0 + 1], f).normalize();
      S.copy(side).addScaledVector(T, -side.dot(T)).normalize();
      U.crossVectors(S, T).normalize();
    };
    // a leaflet at rachis position s on side sg: where it points and how long it is
    const s0 = 0.13;
    const leaflet = (u: number, sg: number, jitter: number) => {
      const s = s0 + (1 - s0) * u;
      frame(s);
      const env = Math.pow(Math.sin(Math.PI * (0.06 + 0.94 * u)), 0.55) * (1 - 0.32 * u);
      const len = L * 0.36 * env * (0.9 + jitter * 0.2) * (isDead ? 0.8 : 1);
      const fwd = THREE.MathUtils.lerp(0.98, 0.52, u) * (spear ? 0.45 : 1);
      const hg = hang + (jitter - 0.5) * 0.14;
      D.copy(T)
        .multiplyScalar(Math.cos(fwd))
        .addScaledVector(S, sg * Math.cos(hg) * Math.sin(fwd))
        .addScaledVector(U, -Math.sin(hg) * Math.sin(fwd))
        .normalize();
      return { s, len };
    };

    if (hero) {
      // the rachis itself, a tapering three-sided rod
      const rodBase = fronds.count;
      for (let i = 0; i <= M; i++) {
        const s = i / M;
        frame(Math.min(s, 0.999));
        const rr = girth * (0.34 * (1 - 0.86 * s) + 0.03);
        for (let a = 0; a < 3; a++) {
          const ang = (a / 3) * PTAU;
          V.copy(U).multiplyScalar(Math.cos(ang)).addScaledVector(S, Math.sin(ang));
          Q.copy(pts[i]).addScaledVector(V, rr);
          fronds.vert(Q, V, 0.5, s, rachisCol, Q.y, phase, s, 0);
        }
      }
      for (let i = 0; i < M; i++)
        for (let a = 0; a < 3; a++) {
          const p0 = rodBase + i * 3 + a;
          const p1 = rodBase + i * 3 + ((a + 1) % 3);
          fronds.quad(p0, p1, p1 + 3, p0 + 3);
        }
      // every leaflet: folded along its midrib, hanging from the rachis, bending down to its tip
      const nL = Math.max(8, Math.round(nLeaf * (L / reach)));
      const F = [0, 0.34, 0.7, 1];
      const WID = [0.5, 1, 0.72];
      for (const sg of [-1, 1])
        for (let j = 0; j < nL; j++) {
          const jit = r();
          const u = (j + 0.5 + (r() - 0.5) * 0.5) / nL;
          const { s, len } = leaflet(u, sg, jit);
          const w = len * (isDead ? 0.05 : 0.085);
          const D0 = D.clone();
          const ids: number[] = [];
          Q.copy(P);
          for (let q = 0; q < 4; q++) {
            if (q > 0) {
              const dq = D0.clone().addScaledVector(DOWN, bend * Math.pow(F[q], 1.4) * 1.2).normalize();
              Q.addScaledVector(dq, len * (F[q] - F[q - 1]));
            }
            const dq = D0.clone().addScaledVector(DOWN, bend * Math.pow(F[q], 1.4) * 1.2).normalize();
            W.copy(T).addScaledVector(dq, -T.dot(dq)).normalize();
            n.crossVectors(dq, W).normalize();
            if (n.dot(U) < 0) n.negate();
            mixRGB(col, [frondCol.r, frondCol.g, frondCol.b], LEAF_TIP, tipK * Math.pow(F[q], 3));
            col.multiplyScalar(0.9 + jit * 0.2);
            const fl = F[q];
            if (q < 3) {
              const hw = (w * WID[q]) / 2;
              ids.push(fronds.vert(V.copy(Q).addScaledVector(W, -hw), N.copy(n).addScaledVector(W, 0.45).normalize(), 0, fl, col, Q.y, phase, s, fl));
              ids.push(fronds.vert(V.copy(Q).addScaledVector(n, -w * 0.22), n, 0.5, fl, col, Q.y, phase, s, fl));
              ids.push(fronds.vert(V.copy(Q).addScaledVector(W, hw), N.copy(n).addScaledVector(W, -0.45).normalize(), 1, fl, col, Q.y, phase, s, fl));
            } else ids.push(fronds.vert(Q, n, 0.5, 1, col, Q.y, phase, s, 1));
          }
          for (let q = 0; q < 2; q++) {
            const a = ids[q * 3];
            const b = ids[q * 3 + 3];
            fronds.quad(a, b, b + 1, a + 1);
            fronds.quad(a + 1, b + 1, b + 2, a + 2);
          }
          fronds.tri(ids[6], ids[9], ids[7]);
          fronds.tri(ids[7], ids[9], ids[8]);
        }
    } else {
      // far: each side is one wing from the rachis out to the leaflet tips, painted with leaflets
      const cols = M;
      for (const sg of [-1, 1]) {
        const ids: number[] = [];
        for (let i = 0; i <= cols; i++) {
          const u = i / cols;
          const { s, len } = leaflet(u, sg, 0.5);
          const D0 = D.clone();
          const dm = D0.clone().addScaledVector(DOWN, bend * 0.45).normalize();
          const dt = D0.clone().addScaledVector(DOWN, bend * 1.2).normalize();
          W.copy(T);
          n.crossVectors(D0, W).normalize();
          if (n.dot(U) < 0) n.negate();
          const mid = P.clone().addScaledVector(dm, len * 0.5);
          const tip = mid.clone().addScaledVector(dt, len * 0.5);
          mixRGB(col, [frondCol.r, frondCol.g, frondCol.b], LEAF_TIP, tipK);
          ids.push(fronds.vert(P, n, u, 0, frondCol, P.y, phase, s, 0));
          ids.push(fronds.vert(mid, n, u, 0.5, frondCol, mid.y, phase, s, 0.5));
          ids.push(fronds.vert(tip, n, u, 1, col, tip.y, phase, s, 1));
        }
        for (let i = 0; i < cols; i++) {
          const a = ids[i * 3];
          const b = ids[i * 3 + 3];
          fronds.quad(a, b, b + 1, a + 1);
          fronds.quad(a + 1, b + 1, b + 2, a + 2);
        }
      }
    }
  }

  // ---- coconuts, in bunches under the frond bases
  const nuts = new PlantGeo();
  const bunches = hero ? 3 : 1;
  const nutR = girth * (hero ? 1.05 : 1.35);
  const seg = hero ? [10, 7] : [4, 3];
  const TONES = [
    [0.14, 0.21, 0.03],
    [0.36, 0.24, 0.035],
    [0.16, 0.085, 0.03],
  ];
  for (let c = 0; c < bunches; c++) {
    const a = base0 + c * 2.1 + r() * 0.6;
    const cx = crown.x + Math.cos(a) * girth * 1.75;
    const cz = crown.z + Math.sin(a) * girth * 1.75;
    const cy = crown.y - girth * 2.3;
    const tone = TONES[Math.floor(r() * 2.6) % 3];
    const count = hero ? 3 + Math.floor(r() * 4) : 3;
    for (let j = 0; j < count; j++) {
      const ox = Math.cos(a + (r() - 0.5) * 2.2) * nutR * (0.6 + r() * 1.2);
      const oz = Math.sin(a + (r() - 0.5) * 2.2) * nutR * (0.6 + r() * 1.2);
      const oy = -r() * nutR * 1.7;
      const rad = nutR * (0.85 + r() * 0.3);
      col.setRGB(tone[0], tone[1], tone[2]).multiplyScalar(0.85 + r() * 0.3);
      const b0 = nuts.count;
      for (let y = 0; y <= seg[1]; y++) {
        const v = y / seg[1];
        const th = v * Math.PI;
        for (let x = 0; x <= seg[0]; x++) {
          const ph = (x / seg[0]) * PTAU;
          N.set(Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph));
          Q.set(cx + ox + N.x * rad, cy + oy + N.y * rad * 1.14, cz + oz + N.z * rad);
          nuts.vert(Q, N, x / seg[0], v, col, Q.y, 0, 0, 0);
        }
      }
      for (let y = 0; y < seg[1]; y++)
        for (let x = 0; x < seg[0]; x++) {
          const p0 = b0 + y * (seg[0] + 1) + x;
          const p1 = p0 + seg[0] + 1;
          nuts.quad(p0, p1, p1 + 1, p0 + 1);
        }
    }
  }
  return { trunk: trunk.build(), fronds: fronds.build(), nuts: nuts.build(), crown };
}

/** A steel pan's playing surface in pan units (radius PAN_R): note rings, grooves, hammer dimples. */
export const PAN_R = 0.29;
export const PAN_DEPTH = 0.105;
export const PAN_FIELD = /* glsl */ `
struct Pan { float h; float id; float e; float groove; };
vec2 panHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float dimple(vec2 x) {
  vec2 n = floor(x);
  vec2 f = fract(x);
  float d1 = 8.0;
  for (int j = -1; j <= 1; j++)
  for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 r = g + panHash(n + g) * 0.8 + 0.1 - f;
    d1 = min(d1, dot(r, r));
  }
  return d1;
}
void noteRing(float r, float th, float n, float rc, float a, float b, float off, float base, inout Pan pn) {
  float seg = 6.2831853 / n;
  float k = floor((th - off) / seg + 0.5);
  float dth = th - (off + k * seg);
  float e = length(vec2((r - rc) / a, (r * dth) / b));
  if (e < pn.e) { pn.e = e; pn.id = base + mod(k + n, n); }
}
Pan panField(vec2 q) {
  Pan pn;
  pn.e = 9.0; pn.id = -1.0; pn.h = 0.0; pn.groove = 0.0;
  float r = length(q);
  float th = atan(q.y, q.x);
  noteRing(r, th, 12.0, 0.232, 0.046, 0.043, 0.0, 0.0, pn);
  noteRing(r, th, 12.0, 0.150, 0.030, 0.030, 0.2618, 12.0, pn);
  noteRing(r, th, 5.0, 0.066, 0.029, 0.027, 0.6283, 24.0, pn);
  float e = pn.e;
  float inside = step(e, 1.0);
  float dome = (1.0 - e * e) * inside * 0.0019;
  float g = exp(-pow((e - 1.08) / 0.055, 2.0));
  pn.groove = g;
  float dz = dimple(q * 105.0);
  float hammer = dz * mix(0.00028, 0.00005, inside);
  float shoulder = smoothstep(0.268, 0.29, r) * 0.004;
  pn.h = dome - g * 0.0026 + hammer + shoulder;
  return pn;
}
`;

// ---- round 5, cliff builder: the cliff plant atlas (fern fronds and hanging creepers) that
// island.ts grows on its cliff faces. Painted at runtime like the atlases above.
/**
 * 1024 x 512, alpha cut. Top half (v 0.5 to 1): one fern frond, its rachis along u from the base
 * (u 0) to the tip (u 1) at v 0.75. Bottom half (v 0 to 0.5): four 256 px cells of creeper, each a
 * stem hanging from the cell's top edge with heart-shaped leaves on short stalks both sides.
 */
function paintCliffPlants() {
  const W = 1024;
  const H = 512;
  const { c, g } = paintCanvas(W, H);
  const r = plantRandom(29);
  g.clearRect(0, 0, W, H);
  // the frond: alternate pinnae, longest a quarter of the way out, each cut into paired lobes
  const Y = 128;
  const X0 = 6;
  const X1 = 1016;
  const n = 64;
  for (let i = 0; i < n; i++) {
    const side = i % 2 ? 1 : -1;
    const t = (i + 0.5) / n;
    const x = X0 + 6 + t * (X1 - X0 - 12);
    const reach = 106 * (t < 0.25 ? 0.55 + 0.45 * Math.sin((t / 0.25) * (Math.PI / 2)) : 1 - 0.88 * Math.pow((t - 0.25) / 0.75, 1.3));
    const ang = 1.2 - 0.5 * t;
    const len = Math.min(reach / Math.sin(ang), 140);
    const dx = Math.cos(ang);
    const dy = Math.sin(ang) * side;
    const lum = 150 + r() * 80;
    const m = Math.max(3, Math.round(len / 10));
    for (let j = 0; j < m; j++) {
      const q = (j + 0.5) / m;
      const cx = x + dx * len * q;
      const cy = Y + dy * len * q;
      const a = (len / m) * 0.62;
      const b = (len * 0.075 + 2.5) * (1 - 0.55 * q);
      for (const s of [-1, 1]) {
        // the lobe toward the frond's tip a little lighter, as if lit along the frond
        const l = lum * (s > 0 ? 1 : 0.8);
        g.fillStyle = `rgb(${(l * 0.84) | 0},${l | 0},${(l * 0.62) | 0})`;
        g.beginPath();
        g.ellipse(cx - dy * s * b * 0.55, cy + dx * s * b * 0.55, b * 0.75, a * 0.72, Math.atan2(dy, dx) + s * 1.0, 0, PTAU);
        g.fill();
      }
    }
    g.strokeStyle = 'rgba(232,236,180,0.45)';
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(x, Y);
    g.lineTo(x + dx * len * 0.95, Y + dy * len * 0.95);
    g.stroke();
  }
  g.fillStyle = 'rgb(168,160,96)';
  g.beginPath();
  g.moveTo(X0, Y - 3);
  g.lineTo(X1, Y - 0.75);
  g.lineTo(X1, Y + 0.75);
  g.lineTo(X0, Y + 3);
  g.closePath();
  g.fill();
  // the creeper: hanging sprigs of heart-shaped leaves, veined, on a wavy stem
  const leaf = (x: number, y: number, ang: number, len: number, lum: number, young: boolean) => {
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    const wid = len * 0.84;
    const k = young ? [0.96, 1, 0.52] : [0.84, 1, 0.66];
    const lit = `rgb(${(lum * k[0]) | 0},${(lum * k[1]) | 0},${(lum * k[2]) | 0})`;
    const shade = `rgb(${(lum * k[0] * 0.66) | 0},${(lum * 0.72) | 0},${(lum * k[2] * 0.66) | 0})`;
    const gr = g.createLinearGradient(0, -wid / 2, 0, wid / 2);
    gr.addColorStop(0, shade);
    gr.addColorStop(0.42, lit);
    gr.addColorStop(0.5, lit);
    gr.addColorStop(0.54, shade);
    gr.addColorStop(1, shade);
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(-len * 0.18, -wid * 0.66, len * 0.5, -wid * 0.68, len, 0);
    g.bezierCurveTo(len * 0.5, wid * 0.68, -len * 0.18, wid * 0.66, 0, 0);
    g.fill();
    g.strokeStyle = 'rgba(244,248,206,0.36)';
    g.lineWidth = Math.max(1, len * 0.035);
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(len * 0.9, 0);
    g.stroke();
    g.lineWidth = Math.max(0.7, len * 0.018);
    for (let v = 1; v <= 3; v++) {
      const x0 = len * (0.06 + v * 0.18);
      for (const s of [-1, 1]) {
        g.beginPath();
        g.moveTo(x0, 0);
        g.quadraticCurveTo(x0 + len * 0.1, s * wid * 0.16, x0 + len * 0.22, s * wid * 0.28);
        g.stroke();
      }
    }
    g.restore();
  };
  for (let k = 0; k < 4; k++) {
    const cx = k * 256 + 128;
    const wob = (y: number) => cx + Math.sin(y * 0.035 + k * 1.7) * 9;
    g.strokeStyle = 'rgb(112,104,64)';
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(wob(256), 256);
    for (let y = 262; y <= 506; y += 6) g.lineTo(wob(y), y);
    g.stroke();
    let side = k % 2 ? 1 : -1;
    for (let y = 262 + r() * 8; y < 436; y += 26 + r() * 12) {
      side = -side;
      const sx = wob(y);
      const pa = Math.PI / 2 - side * (0.7 + r() * 0.5);
      const px = sx + Math.cos(pa) * 10;
      const py = y + Math.sin(pa) * 10;
      g.strokeStyle = 'rgb(124,118,70)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(sx, y);
      g.lineTo(px, py);
      g.stroke();
      leaf(px, py, pa + side * 0.2, 42 + r() * 26, 110 + r() * 115, r() < 0.14);
    }
  }
  return plantTexture(c);
}

let cliffTex: THREE.Texture | null = null;
/** The cliff plant atlas, painted once and shared. */
export function cliffPlantTexture() {
  if (!cliffTex) cliffTex = paintCliffPlants();
  return cliffTex;
}
