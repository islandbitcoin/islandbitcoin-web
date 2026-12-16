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

// ---- palms: a tapered, ringed trunk and drooping fronds cut into leaflets (in their shadows too)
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
