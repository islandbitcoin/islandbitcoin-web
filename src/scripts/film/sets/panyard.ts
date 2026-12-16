import * as THREE from 'three';
import { NOISE } from '../glsl';
import {
  BUMP,
  PAN_DEPTH,
  PAN_FIELD,
  PAN_R,
  MIRROR_READ,
  Mirror,
  bakeEnv,
  bulbMaterial,
  frameCamera,
  gradientRoom,
  sampleShots,
  skyDome,
  skyUniforms,
  smooth,
  softbox,
  type FilmSet,
  type SetQuality,
  type Shot,
} from './kit';

// Pillar 1, Community: a steel band at night. Twelve chrome pans stand in a ring under string
// lights; a melody passes from pan to pan, and a gold line closes the circle on the floor.

const N = 12;
const RING = 2.3;
const R = PAN_R;
const DEPTH = PAN_DEPTH;
const FLOOR_RING = 1.55;
const HERO = Math.PI / 2;
const DEG = Math.PI / 180;
const TILT = 15 * DEG;
const LEAD = 0.14; // strikes are scheduled this far ahead so the sticks can swing down to them
const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

// The hero pan, where the island's last frame becomes the panyard's first.
const heroOut = new THREE.Vector3(Math.cos(HERO), 0, Math.sin(HERO));
export const HERO_PAN = {
  pos: new THREE.Vector3(heroOut.x * RING, 0.93, heroOut.z * RING),
  quat: new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, Math.cos(TILT), 0).addScaledVector(heroOut, Math.sin(TILT)).normalize(),
  ),
};
const heroPt = (x: number, y: number, z: number): [number, number, number] => {
  const v = new THREE.Vector3(x, y, z).applyQuaternion(HERO_PAN.quat).add(HERO_PAN.pos);
  return [v.x, v.y, v.z];
};

// Straight down into the hero pan, then up and back over its player until the whole band is in view.
export const PANYARD_SHOTS: Shot[] = [
  { p: -0.62, cam: heroPt(0, 0.95, 0.12), look: heroPt(0, -0.03, 0), fov: 30, focus: 0.95, aperture: 0.1, shift: 0, tall: 0 },
  { p: -0.4, cam: heroPt(0, 0.88, 0.11), look: heroPt(0, -0.03, 0), fov: 30, focus: 0.88, aperture: 0.12, shift: 0, tall: 0 },
  { p: -0.2, cam: heroPt(0, 2.1, -0.3), look: heroPt(0, 0, -0.1), fov: 32, focus: 2.05, aperture: 0.3, shift: 0.1, tall: 0.05 },
  { p: 0.08, cam: [1.8, 2.75, 5.5], look: [0, 0.8, 0.9], fov: 34, focus: 4.1, aperture: 0.38, shift: 0.34, tall: 0.14 },
  { p: 0.32, cam: [2.3, 4.7, 4.9], look: [0, 0.4, 0], fov: 36, focus: 6.8, aperture: 0.2, shift: 0.3, tall: 0.1 },
  // Last moments: down over the ring, straight into its light as it flares. At the edge the ring is
  // 22 degrees across, the size of the halo round Energy's noon sun, which takes its place.
  { p: 0.5, cam: [0.0, 1.55 / Math.tan((22 * Math.PI) / 180), 0.05], look: [0, 0, 0], fov: 60, focus: 3.8, aperture: 0.03, shift: 0, tall: 0 },
  { p: 0.62, cam: [0.0, 3.45, 0.045], look: [0, 0, 0], fov: 60, focus: 3.4, aperture: 0.03, shift: 0, tall: 0 },
];

// ---- the players: one behind each pan, sticks in both hands
const PLAYER_BACK = 0.46;
const L_UP = 0.29;
const L_FORE = 0.27;
const L_STICK = 0.36;
const SKIN = ['#4a2c1d', '#5b3523', '#3d2418', '#6b4128', '#4f301f', '#2f1c13'];
const SHIRT = ['#2a2522', '#7d1b22', '#8c6a17', '#0f4647', '#151519', '#b9b2a3', '#1d335c', '#4f1428', '#8f4a1d', '#1f4524', '#6d665b', '#0c0c0f'];
const PANTS = ['#1b1b20', '#2b2f3a', '#3a3128', '#15161a'];

function torsoGeometry() {
  const prof: Array<[number, number]> = [
    [0.0, 0.0], [0.15, 0.0], [0.16, 0.06], [0.148, 0.18], [0.146, 0.28], [0.164, 0.4], [0.176, 0.47], [0.17, 0.52], [0.148, 0.565], [0.115, 0.6], [0.075, 0.625], [0.054, 0.64], [0.05, 0.72], [0.0, 0.73],
  ];
  const g = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 32);
  g.scale(1.18, 1, 0.66);
  return g;
}
function limbGeometry(r0: number, r1: number) {
  const g = new THREE.CylinderGeometry(r1, r0, 1, 10, 1);
  g.translate(0, 0.5, 0);
  return g;
}

interface Arm {
  note: number;
  prev: number;
  at: number;
}

const PAN_PARS = /* glsl */ `
uniform float uHit[29];
uniform float uNow;
uniform float uLive;
varying vec3 vPan;
${BUMP}
${PAN_FIELD}
vec3 panGlow(Pan pn) {
  if (pn.id < 0.0 || uLive < 0.01) return vec3(0.0);
  float age = uNow - uHit[int(pn.id)];
  if (age < 0.0 || age > 4.0) return vec3(0.0);
  float env = exp(-age * 2.4);
  float fill = (1.0 - smoothstep(0.45, 1.0, pn.e)) * env;
  float wave = exp(-pow((pn.e - age * 2.2) / 0.16, 2.0)) * exp(-age * 1.6) * step(pn.e, 1.25);
  float edge = pn.groove * env;
  return vec3(1.0, 0.55, 0.19) * (fill * 1.4 + wave * 3.2 + edge * 2.4) * uLive;
}
`;

function panMaterial(env: THREE.Texture) {
  const hits = new Float32Array(29).fill(-100);
  const uniforms = { uHit: { value: hits }, uNow: { value: 0 }, uLive: { value: 0 } };
  const m = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0.9, 0.9, 0.93),
    metalness: 1,
    roughness: 0.1,
    envMap: env,
    envMapIntensity: 1.15,
    side: THREE.DoubleSide,
  });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPan;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPan = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${PAN_PARS}`)
      .replace(
        '#include <roughnessmap_fragment>',
        `Pan pn = panField(vPan.xz);
        #include <roughnessmap_fragment>
        roughnessFactor = mix(mix(0.15, 0.065, step(pn.e, 1.0)), 0.34, pn.groove);`,
      )
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = bumpNormal(-vViewPosition, normal, pn.h, faceDirection);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += panGlow(pn);');
  };
  m.customProgramCacheKey = () => 'ib-pan';
  return { material: m, uniforms, hits };
}

function bowlGeometry() {
  const pts: THREE.Vector2[] = [];
  const steps = 56;
  for (let i = 0; i <= steps; i++) {
    const r = (i / steps) * R;
    const y = -DEPTH * Math.pow(1 - (r / R) * (r / R), 1.1);
    pts.push(new THREE.Vector2(Math.max(r, 0.0005), y));
  }
  return new THREE.LatheGeometry(pts, 128);
}

const FLOOR_PARS = /* glsl */ `
#define FBM_OCTAVES 4
${NOISE}
uniform sampler2D uMirror;
uniform vec2 uMirrorTexel;
uniform float uArc;
uniform float uPulse;
uniform float uFlare;
uniform float uReflOn;
varying vec4 vMirror;
varying vec2 vW;
${MIRROR_READ}
`;

export function createPanyard(renderer: THREE.WebGLRenderer, quality: SetQuality): FilmSet {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 220);
  scene.background = new THREE.Color(0.006, 0.005, 0.006);
  scene.fog = new THREE.FogExp2(new THREE.Color(0.03, 0.02, 0.016), 0.022);
  const skyU = skyUniforms({
    sunEl: -24,
    sunAz: 20,
    sunColor: '#ffb070',
    zenith: '#03050f',
    horizon: '#1b1526',
    glow: '#3a2010',
    sea: '#05060a',
    clouds: 0.18,
    cloudDark: 0.6,
    stars: 1,
  });
  scene.add(skyDome(skyU, quality.octaves, 'dome', 150));

  // ---- string lights: strung pole to pole round the yard, sagging between them
  const POLES = 10;
  const PER = 11;
  const YARD = 6.4;
  const bulbGeo = new THREE.SphereGeometry(0.036, 12, 8);
  const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMaterial('#ffb46c', 15), POLES * PER);
  const poleGeo = new THREE.CylinderGeometry(0.05, 0.06, 3.7, 10);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x1a1614, roughness: 0.75, metalness: 0.2 });
  const poles = new THREE.Group();
  const m4 = new THREE.Matrix4();
  const tint = new THREE.Color();
  let bi = 0;
  const bulbPositions: THREE.Vector3[] = [];
  for (let k = 0; k < POLES; k++) {
    const a0 = ((k + 0.5) / POLES) * Math.PI * 2;
    const a1 = ((k + 1.5) / POLES) * Math.PI * 2;
    const A = new THREE.Vector3(Math.cos(a0) * YARD, 3.6, Math.sin(a0) * YARD);
    const B = new THREE.Vector3(Math.cos(a1) * YARD, 3.6, Math.sin(a1) * YARD);
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.set(A.x, 1.85, A.z);
    poles.add(pole);
    for (let i = 0; i < PER; i++) {
      const t = (i + 0.5) / PER;
      const P = A.clone().lerp(B, t);
      P.y -= 0.55 * 4 * t * (1 - t);
      bulbPositions.push(P);
      m4.makeTranslation(P.x, P.y, P.z);
      bulbs.setMatrixAt(bi, m4);
      tint.setHSL(0.07 + Math.sin(bi * 12.9898) * 0.015, 1, 0.5 + Math.sin(bi * 78.233) * 0.08);
      bulbs.setColorAt(bi, tint.lerp(new THREE.Color(1, 1, 1), 0.55));
      bi++;
    }
  }
  scene.add(bulbs, poles);

  // ---- light from the strings and the lamp overhead, baked for the chrome to reflect
  const env = bakeEnv(renderer, (s) => {
    s.add(gradientRoom('#020203', '#0e0a08', '#0a0d17', 1));
    const b = new THREE.InstancedMesh(new THREE.SphereGeometry(0.09, 8, 6), bulbMaterial('#ffb46c', 22), bulbPositions.length);
    bulbPositions.forEach((P, i) => b.setMatrixAt(i, m4.makeTranslation(P.x, P.y, P.z)));
    s.add(b);
    const lamp = softbox(2.2, 2.2, '#ffd29e', 9);
    lamp.position.set(0, 6.5, 0);
    lamp.rotation.x = Math.PI / 2;
    s.add(lamp);
    const canopy = softbox(9, 9, '#ffcf9a', 1.1);
    canopy.position.set(0, 8, 0);
    canopy.rotation.x = Math.PI / 2;
    s.add(canopy);
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(14, 14, 1.4, 48, 1, true),
      new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff9a4f').multiplyScalar(0.55), side: THREE.DoubleSide }),
    );
    band.position.y = 1.2;
    s.add(band);
    const porch = softbox(12, 3.5, '#ff9b55', 0.5);
    porch.position.set(-9, 2.2, -4);
    porch.lookAt(0, 1, 0);
    s.add(porch);
    const moon = softbox(10, 6, '#6f86ff', 0.16);
    moon.position.set(8, 6, 7);
    moon.lookAt(0, 1, 0);
    s.add(moon);
    const pool = new THREE.Mesh(new THREE.CircleGeometry(3.4, 40), bulbMaterial('#4a2c16', 0.9));
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.01;
    s.add(pool);
  });

  // ---- the pans
  const bowlGeo = bowlGeometry();
  const skirtGeo = new THREE.CylinderGeometry(R + 0.004, R + 0.004, 0.17, 128, 1, true);
  skirtGeo.translate(0, -0.08, 0);
  const rimGeo = new THREE.TorusGeometry(R + 0.004, 0.009, 12, 128);
  rimGeo.rotateX(Math.PI / 2);
  const chrome = new THREE.MeshPhysicalMaterial({ color: 0xdedee6, metalness: 1, roughness: 0.16, envMap: env, envMapIntensity: 1.1, side: THREE.DoubleSide });
  const legGeo = new THREE.CylinderGeometry(0.008, 0.008, 1, 8);
  legGeo.translate(0, 0.5, 0);
  const legMat = new THREE.MeshStandardMaterial({ color: 0xbdbdc4, metalness: 1, roughness: 0.25, envMap: env });

  interface PanItem {
    group: THREE.Group;
    uniforms: { uHit: { value: Float32Array }; uNow: { value: number }; uLive: { value: number } };
    hits: Float32Array;
    angle: number;
    live: number;
    arms: [Arm, Arm];
    nextArm: number;
  }
  const pans: PanItem[] = [];
  const panRoot = new THREE.Group();
  for (let i = 0; i < N; i++) {
    const a = HERO + (i * Math.PI * 2) / N;
    const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const g = new THREE.Group();
    const { material, uniforms, hits } = panMaterial(env);
    const bowl = new THREE.Mesh(bowlGeo, material);
    const skirt = new THREE.Mesh(skirtGeo, chrome);
    const rim = new THREE.Mesh(rimGeo, chrome);
    g.add(bowl, skirt, rim);
    g.position.set(out.x * RING, 0.93, out.z * RING);
    const up = new THREE.Vector3(0, 1, 0).multiplyScalar(Math.cos(15 * DEG)).addScaledVector(out, Math.sin(15 * DEG)).normalize();
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
    g.rotateY(i * 1.7);
    [bowl, skirt, rim].forEach((m) => {
      m.castShadow = true;
    });
    g.updateMatrixWorld(true);
    // three legs from under the skirt, splayed out to the floor
    for (let k = 0; k < 3; k++) {
      const la = (k / 3) * Math.PI * 2 + 0.4;
      const top = new THREE.Vector3(Math.cos(la) * R * 0.9, -0.15, Math.sin(la) * R * 0.9).applyMatrix4(g.matrixWorld);
      const foot = top.clone();
      const radial = new THREE.Vector3(top.x - g.position.x, 0, top.z - g.position.z).normalize();
      foot.addScaledVector(radial, 0.2);
      foot.y = 0;
      const dir = top.clone().sub(foot);
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.copy(foot);
      leg.scale.set(1, dir.length(), 1);
      leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      leg.castShadow = true;
      panRoot.add(leg);
    }
    panRoot.add(g);
    pans.push({ group: g, uniforms, hits, angle: a, live: 0, arms: [{ note: 26, prev: 26, at: -100 }, { note: 27, prev: 27, at: -100 }], nextArm: 0 });
  }
  scene.add(panRoot);

  // Note centres in each pan's frame, from the same rings the shader draws.
  const noteLocal: THREE.Vector3[] = [];
  const bowlY = (r: number) => -DEPTH * Math.pow(Math.max(1 - (r / R) * (r / R), 0), 1.1);
  const rings: Array<[number, number, number]> = [
    [12, 0.232, 0],
    [12, 0.15, 0.2618],
    [5, 0.066, 0.6283],
  ];
  for (const [n, rc, off] of rings) {
    for (let k = 0; k < n; k++) {
      const th = off + (k * Math.PI * 2) / n;
      noteLocal.push(new THREE.Vector3(Math.cos(th) * rc, bowlY(rc) + 0.004, Math.sin(th) * rc));
    }
  }

  const NP = N;
  const figMat = () => new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0, envMap: env, envMapIntensity: 0.4 });
  const torsos = new THREE.InstancedMesh(torsoGeometry(), figMat(), NP);
  const heads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.1, 18, 14), figMat(), NP);
  const hair = new THREE.InstancedMesh(new THREE.SphereGeometry(0.104, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), figMat(), NP);
  const legs = new THREE.InstancedMesh(limbGeometry(0.066, 0.048), figMat(), NP * 2);
  const shoes = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 0.07, 0.25), figMat(), NP * 2);
  const uppers = new THREE.InstancedMesh(limbGeometry(0.05, 0.042), figMat(), NP * 2);
  const fores = new THREE.InstancedMesh(limbGeometry(0.038, 0.03), figMat(), NP * 2);
  const hands = new THREE.InstancedMesh(new THREE.SphereGeometry(0.038, 10, 8), figMat(), NP * 2);
  const stickMat = new THREE.MeshStandardMaterial({ color: 0xc8a878, roughness: 0.5, envMap: env });
  const sticks = new THREE.InstancedMesh(limbGeometry(0.0065, 0.0065), stickMat, NP * 2);
  const tipMat = new THREE.MeshStandardMaterial({ color: 0x8e1b1b, roughness: 0.45, envMap: env });
  const tips = new THREE.InstancedMesh(new THREE.SphereGeometry(0.017, 10, 8), tipMat, NP * 2);
  const players = new THREE.Group();
  players.add(torsos, heads, hair, legs, shoes, uppers, fores, hands, sticks, tips);
  [torsos, heads, hair, legs, shoes].forEach((m) => (m.castShadow = true));
  [uppers, fores, hands, sticks, tips, torsos, heads, hair, legs, shoes].forEach((m) => {
    m.frustumCulled = false;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  });
  scene.add(players);

  const colour = new THREE.Color();
  interface Player {
    pos: THREE.Vector3;
    yaw: number;
    scale: number;
    phase: number;
    pan: PanItem;
  }
  const people: Player[] = pans.map((pan, i) => {
    const out = new THREE.Vector3(Math.cos(pan.angle), 0, Math.sin(pan.angle));
    const pos = new THREE.Vector3(pan.group.position.x, 0, pan.group.position.z).addScaledVector(out, PLAYER_BACK);
    const scale = 0.95 + hash(i * 3.1) * 0.1;
    const skin = SKIN[i % SKIN.length];
    torsos.setColorAt(i, colour.set(SHIRT[i % SHIRT.length]));
    heads.setColorAt(i, colour.set(skin));
    hair.setColorAt(i, colour.set('#0b0908'));
    for (const k of [0, 1]) {
      legs.setColorAt(i * 2 + k, colour.set(PANTS[i % PANTS.length]));
      shoes.setColorAt(i * 2 + k, colour.set(i % 3 ? '#0e0e10' : '#e8e8e8'));
      uppers.setColorAt(i * 2 + k, colour.set(SHIRT[i % SHIRT.length]));
      fores.setColorAt(i * 2 + k, colour.set(skin));
      hands.setColorAt(i * 2 + k, colour.set(skin));
    }
    return { pos, yaw: Math.atan2(-out.x, -out.z), scale, phase: hash(i + 0.5) * 6.28, pan };
  });

  const qY = new THREE.Quaternion();
  const qT = new THREE.Quaternion();
  const qBody = new THREE.Quaternion();
  const qHead = new THREE.Quaternion();
  const qNod = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.35);
  const hairC = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const tmp = { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), d: new THREE.Vector3(), e: new THREE.Vector3() };
  const one = new THREE.Vector3(1, 1, 1);
  function place(mesh: THREE.InstancedMesh, i: number, at: THREE.Vector3, q: THREE.Quaternion, sc: THREE.Vector3) {
    m4.compose(at, q, sc);
    mesh.setMatrixAt(i, m4);
  }
  const segScale = new THREE.Vector3();
  function segment(mesh: THREE.InstancedMesh, i: number, A: THREE.Vector3, B: THREE.Vector3, w = 1) {
    const d = tmp.e.subVectors(B, A);
    const len = d.length();
    qT.setFromUnitVectors(UP, d.multiplyScalar(1 / Math.max(len, 1e-5)));
    place(mesh, i, A, qT, segScale.set(w, len, w));
  }
  const notePos = (pan: PanItem, id: number, out: THREE.Vector3) => out.copy(noteLocal[Math.max(0, Math.min(noteLocal.length - 1, id))]).applyMatrix4(pan.group.matrixWorld);
  const panUp = (pan: PanItem, out: THREE.Vector3) => out.set(0, 1, 0).applyQuaternion(pan.group.quaternion);

  // Where a stick's tip is: hovering over the last note, then a quick drop onto the next.
  const tipAt = (pan: PanItem, arm: Arm, now: number, out: THREE.Vector3) => {
    const dt = now - arm.at;
    const n = panUp(pan, tmp.d);
    const from = notePos(pan, arm.prev, tmp.a);
    const to = notePos(pan, arm.note, tmp.b);
    let lift: number;
    let k: number;
    if (dt < -LEAD) {
      lift = 0.13;
      k = smooth(-0.5, -LEAD, dt);
    } else if (dt < 0) {
      const u = (dt + LEAD) / LEAD;
      lift = 0.13 * (1 - u * u);
      k = 1;
    } else {
      const u = Math.min(dt / 0.2, 1);
      lift = 0.13 * (1 - (1 - u) * (1 - u));
      k = 1;
    }
    return out.copy(from).lerp(to, k).addScaledVector(n, lift + 0.012);
  };

  const shoulder = new THREE.Vector3();
  const hand = new THREE.Vector3();
  const elbow = new THREE.Vector3();
  const tipV = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const right = new THREE.Vector3();
  const pole = new THREE.Vector3();
  function pose(now: number) {
    people.forEach((pl, i) => {
      const live = pl.pan.live;
      // Sway with the music: a small bob on the beat, a lean into the pan.
      const beat = Math.sin(now * 6.28 * 1.15 + pl.phase);
      const bob = 0.012 * live * beat;
      const lean = 0.16 + 0.05 * live * Math.sin(now * 3.6 + pl.phase);
      const sw = 0.05 * live * Math.sin(now * 2.2 + pl.phase);
      qY.setFromAxisAngle(UP, pl.yaw + sw);
      fwd.set(0, 0, 1).applyQuaternion(qY);
      right.set(1, 0, 0).applyQuaternion(qY);
      const S = pl.scale;
      // legs and shoes
      for (const k of [0, 1]) {
        const side = k ? 1 : -1;
        const hip = tmp.a.copy(pl.pos).addScaledVector(right, side * 0.095 * S).setY(0.88 * S + bob);
        const ankle = tmp.b.copy(pl.pos).addScaledVector(right, side * 0.12 * S).addScaledVector(fwd, 0.02).setY(0.06);
        segment(legs, i * 2 + k, hip, ankle, S);
        place(shoes, i * 2 + k, tmp.c.copy(ankle).addScaledVector(fwd, 0.05).setY(0.035), qY, tmp.d.set(S, S, S));
      }
      // torso, leaning toward the pan
      const hips = tmp.c.copy(pl.pos).setY(0.84 * S + bob);
      qBody.setFromAxisAngle(right, lean).multiply(qY);
      place(torsos, i, hips, qBody, tmp.d.set(S, S, S));
      const neck = tmp.a.set(0, 0.73 * S, 0).applyQuaternion(qBody).add(hips);
      qHead.copy(qBody).multiply(qNod);
      const headC = tmp.b.set(0, 0.1 * S, 0.02 * S).applyQuaternion(qHead).add(neck);
      place(heads, i, headC, qHead, tmp.d.set(0.82 * S, 1.02 * S, 0.94 * S));
      hairC.copy(headC).addScaledVector(tmp.e.set(0, 0.012, -0.012).applyQuaternion(qHead), S);
      place(hair, i, hairC, qHead, tmp.d.set(0.85 * S, 0.98 * S, 0.97 * S));
      // arms: tip → hand along the stick → elbow by two-bone IK
      for (const k of [0, 1]) {
        const side = k ? 1 : -1;
        shoulder.set(side * 0.2 * S, 0.55 * S, 0).applyQuaternion(qBody).add(hips);
        const arm = pl.pan.arms[k];
        if (live > 0.02 || arm.at > now - 2) tipAt(pl.pan, arm, now, tipV);
        else tipV.copy(notePos(pl.pan, k ? 27 : 26, tmp.e)).addScaledVector(panUp(pl.pan, tmp.d), 0.16);
        const B = tmp.a.copy(shoulder).addScaledVector(UP, -0.42 * S).addScaledVector(fwd, 0.2 * S);
        hand.subVectors(B, tipV).normalize().multiplyScalar(L_STICK).add(tipV);
        const reach = (L_UP + L_FORE) * S;
        const dv = tmp.b.subVectors(hand, shoulder);
        let d = dv.length();
        if (d > reach * 0.995) {
          hand.copy(shoulder).addScaledVector(dv.normalize(), reach * 0.995);
          d = reach * 0.995;
        } else dv.normalize();
        const a1 = L_UP * S;
        const a2 = L_FORE * S;
        const along = (a1 * a1 - a2 * a2 + d * d) / (2 * d);
        const h = Math.sqrt(Math.max(a1 * a1 - along * along, 0));
        pole.copy(right).multiplyScalar(side * 0.7).addScaledVector(UP, -0.7).addScaledVector(fwd, -0.2);
        pole.addScaledVector(dv, -pole.dot(dv)).normalize();
        elbow.copy(shoulder).addScaledVector(dv, along).addScaledVector(pole, h);
        segment(uppers, i * 2 + k, shoulder, elbow, S);
        segment(fores, i * 2 + k, elbow, hand, S);
        place(hands, i * 2 + k, hand, qY, tmp.d.set(S, S, S));
        segment(sticks, i * 2 + k, hand, tipV);
        place(tips, i * 2 + k, tipV, qY, one);
      }
    });
    [torsos, heads, hair, legs, shoes, uppers, fores, hands, sticks, tips].forEach((m) => (m.instanceMatrix.needsUpdate = true));
  }

  // ---- the floor: wet concrete with the pans mirrored in it, and the gold circle
  const mirror = new Mirror(quality.reflScale, 0);
  const floorU = {
    uMirror: { value: mirror.rt.texture },
    uMirrorMatrix: { value: mirror.matrix },
    uMirrorTexel: { value: new THREE.Vector2(1 / 512, 1 / 512) },
    uArc: { value: 0 },
    uPulse: { value: 0 },
    uFlare: { value: 0 },
    uReflOn: { value: quality.reflections ? 1 : 0 },
  };
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x121013, roughness: 0.62, metalness: 0, envMap: env, envMapIntensity: 0.35 });
  floorMat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, floorU);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 uMirrorMatrix;\nvarying vec4 vMirror;\nvarying vec2 vW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvec4 wpF = modelMatrix * vec4(transformed, 1.0);\nvMirror = uMirrorMatrix * wpF;\nvW = wpF.xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${FLOOR_PARS}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float grit = fbm(vW * 2.3);
        float wet = smoothstep(0.42, 0.7, fbm(vW * 0.32 + 3.1)) * 0.85 + 0.15;
        diffuseColor.rgb *= 0.7 + 0.55 * grit;`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.74, 0.16, wet);')
      .replace(
        '#include <opaque_fragment>',
        `{
          vec3 V = normalize(vViewPosition);
          float nv = clamp(dot(normal, V), 0.0, 1.0);
          float fres = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
          vec2 wob = vec2(fbm(vW * 9.0) - 0.5, fbm(vW * 9.0 + 7.0) - 0.5) * 0.012 * (1.2 - wet);
          vec3 refl = readMirror(wob, mix(4.2, 1.1, wet));
          outgoingLight += refl * uReflOn * mix(0.12, 0.8, wet) * mix(0.3, 1.0, fres);
          float rr = length(vW);
          float band = exp(-pow((rr - ${FLOOR_RING.toFixed(2)}) / 0.014, 2.0));
          float halo = exp(-pow((rr - ${FLOOR_RING.toFixed(2)}) / 0.16, 2.0));
          float th = atan(vW.y, vW.x);
          float d = mod(th - ${HERO.toFixed(6)} + 12.5663706, 6.2831853);
          float dd = min(d, 6.2831853 - d);
          float reach = uArc * 3.1415927;
          float lit = 1.0 - smoothstep(reach - 0.03, reach + 0.001, dd);
          float head = exp(-pow((dd - reach) * ${FLOOR_RING.toFixed(2)} / 0.09, 2.0)) * step(uArc, 0.995) * step(0.001, uArc);
          vec3 gold = vec3(1.0, 0.6, 0.21);
          float k = 1.0 + uPulse * 1.6;
          outgoingLight += gold * (band * (lit * 7.0 + head * 26.0) * k + halo * (lit * 0.22 * k + head * 1.6));
          // the flare: the ring burns brighter and its glow spreads across the floor until it fills the frame
          float fl = uFlare * uFlare;
          float spread = exp(-pow((rr - ${FLOOR_RING.toFixed(2)}) / mix(0.2, 2.2, uFlare), 2.0));
          float pool = 1.0 - smoothstep(0.0, ${FLOOR_RING.toFixed(2)} * 1.15, rr);
          outgoingLight += mix(gold, vec3(1.0, 0.86, 0.66), 0.3 * uFlare) * (band * fl * 80.0 + spread * fl * 3.6 + pool * fl * 0.9);
        }
        #include <opaque_fragment>`,
      );
  };
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80, 1, 1), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // ---- light: one warm lamp over the ring (soft shadows), a cool fill, two glints from the strings
  const lamp = new THREE.SpotLight(0xffc489, 95, 30, 0.82, 0.95, 2);
  lamp.position.set(0.3, 6.6, 0.8);
  lamp.target.position.set(0, 0, 0.3);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(quality.tier === 'high' ? 2048 : 1024, quality.tier === 'high' ? 2048 : 1024);
  lamp.shadow.bias = -0.0004;
  lamp.shadow.normalBias = 0.02;
  lamp.shadow.radius = 5;
  lamp.shadow.autoUpdate = false;
  lamp.shadow.needsUpdate = true;
  scene.add(lamp, lamp.target);
  scene.add(new THREE.HemisphereLight(0x2a3350, 0x0b0806, 0.35));
  const glintA = new THREE.PointLight(0xffb070, 6, 14, 2);
  glintA.position.set(-2.2, 3.8, 3.4);
  const glintB = new THREE.PointLight(0xffb070, 4, 14, 2);
  glintB.position.set(2.8, 3.6, -1.5);
  scene.add(glintA, glintB);
  scene.environment = env;

  // ---- the melody: it starts at the hero pan and spreads both ways round the ring
  const order = [0, 1, 11, 2, 10, 3, 9, 4, 8, 5, 7, 6];
  const scale = [
    [0, 2, 4, 7, 9],
    [12, 14, 17, 19, 21],
    [24, 25, 26, 27, 28],
  ];
  let tick = 0;
  let nextAt = 0;
  let nextChord = 0;
  let active = 1;
  const PENTA = [0, 2, 4, 7, 9];
  const cues: Array<{ at: number; midi: number; vel: number }> = [];
  function strike(pan: PanItem, at: number, seed: number) {
    const ring = hash(seed) < 0.55 ? 0 : hash(seed + 3) < 0.7 ? 1 : 2;
    const notes = scale[ring];
    const id = notes[Math.floor(hash(seed + 7) * notes.length) % notes.length];
    pan.hits[id] = at;
    const arm = pan.arms[pan.nextArm];
    pan.nextArm ^= 1;
    arm.prev = arm.note;
    arm.note = id;
    arm.at = at;
    const k = ring === 0 ? id : ring === 1 ? id - 12 : id - 24;
    cues.push({ at, midi: 55 + 12 * ring + PENTA[k % 5] + 12 * Math.floor(k / 5), vel: 0.5 + 0.4 * hash(seed + 11) });
  }
  function play(now: number, p: number) {
    active = 1 + Math.floor(smooth(-0.44, 0.2, p) * 11.999);
    const ahead = now + LEAD;
    if (ahead < nextAt - 1 || ahead - nextAt > 1) nextAt = ahead;
    while (ahead >= nextAt) {
      const live = order.slice(0, active).sort((a, b) => a - b);
      const pan = pans[live[tick % live.length]];
      strike(pan, nextAt, tick);
      if (tick % 4 === 0) strike(pan, nextAt, tick + 101);
      tick++;
      nextAt += active > 6 ? 0.16 : 0.22;
    }
    if (p > 0.24 && now >= nextChord) {
      pans.forEach((pan, i) => strike(pan, ahead + i * 0.012, tick * 13 + i));
      nextChord = now + (p > 0.42 ? 0.9 : 1.5);
    }
  }


  let pulse = 0;
  return {
    name: 'Community',
    scene,
    camera,
    update(p, time, dt, aspect) {
      const s = sampleShots(PANYARD_SHOTS, p);
      frameCamera(camera, s, aspect);
      play(time, p);
      // Sound: each strike is announced as it lands; stale ones (after a jump) are dropped.
      for (let i = cues.length - 1; i >= 0; i--) {
        const cu = cues[i];
        if (cu.at <= time) {
          if (time - cu.at < 0.25) window.dispatchEvent(new CustomEvent('ib:cue', { detail: { name: 'pan', midi: cu.midi, vel: cu.vel } }));
          cues.splice(i, 1);
        } else if (cu.at > time + 2) cues.splice(i, 1);
      }
      pans.forEach((pan, i) => {
        const want = order.indexOf(i) < active ? 1 : 0;
        pan.live += (want - pan.live) * Math.min(1, dt * 3);
        pan.uniforms.uLive.value = pan.live;
        pan.uniforms.uNow.value = time;
      });
      pose(time);
      const arc = smooth(-0.3, 0.3, p);
      floorU.uArc.value = arc;
      pulse = arc >= 0.999 ? Math.min(1, pulse + dt * 1.5) : Math.max(0, pulse - dt * 2);
      floorU.uPulse.value = pulse * (0.75 + 0.25 * Math.sin(time * 4));
      const flare = smooth(0.3, 0.52, p);
      floorU.uFlare.value = flare;
      return {
        exposure: 1.06 + 0.1 * flare,
        bloom: 1.05 + 1.6 * flare,
        sat: 1.02,
        grain: 0.04,
        focus: s.focus,
        aperture: s.aperture,
        hand: [0.5, 0.5],
        handColor: [1, 0.62, 0.25],
      };
    },
    prepare(r) {
      if (floorU.uReflOn.value > 0.5) mirror.render(r, scene, camera, [floor]);
    },
    resize(w, h) {
      mirror.setSize(w, h);
      floorU.uMirrorTexel.value.set(1 / mirror.rt.width, 1 / mirror.rt.height);
    },
    dispose() {
      mirror.dispose();
      env.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
        }
      });
    },
  };
}
