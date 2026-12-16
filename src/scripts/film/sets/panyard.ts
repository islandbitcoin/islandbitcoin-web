import * as THREE from 'three';
import { NOISE } from '../glsl';
import {
  BUMP,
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
const R = 0.29;
const DEPTH = 0.105;
const FLOOR_RING = 1.55;
const HERO = Math.PI / 2;
const DEG = Math.PI / 180;

const PAN_PARS = /* glsl */ `
uniform float uHit[29];
uniform float uNow;
uniform float uLive;
varying vec3 vPan;
${BUMP}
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
    pans.push({ group: g, uniforms, hits, angle: a, live: 0 });
  }
  scene.add(panRoot);

  // ---- the floor: wet concrete with the pans mirrored in it, and the gold circle
  const mirror = new Mirror(quality.reflScale, 0);
  const floorU = {
    uMirror: { value: mirror.rt.texture },
    uMirrorMatrix: { value: mirror.matrix },
    uMirrorTexel: { value: new THREE.Vector2(1 / 512, 1 / 512) },
    uArc: { value: 0 },
    uPulse: { value: 0 },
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
  const hash = (n: number) => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  function strike(pan: PanItem, now: number, seed: number) {
    const ring = hash(seed) < 0.55 ? 0 : hash(seed + 3) < 0.7 ? 1 : 2;
    const notes = scale[ring];
    pan.hits[notes[Math.floor(hash(seed + 7) * notes.length) % notes.length]] = now;
  }
  function play(now: number, p: number) {
    active = 1 + Math.floor(smooth(-0.44, 0.2, p) * 11.999);
    if (now < nextAt - 1 || now - nextAt > 1) nextAt = now;
    while (now >= nextAt) {
      const live = order.slice(0, active).sort((a, b) => a - b);
      const pan = pans[live[tick % live.length]];
      strike(pan, nextAt, tick);
      if (tick % 4 === 0) strike(pan, nextAt, tick + 101);
      tick++;
      nextAt += active > 6 ? 0.16 : 0.22;
    }
    if (p > 0.24 && now >= nextChord) {
      pans.forEach((pan, i) => strike(pan, now + i * 0.012, tick * 13 + i));
      nextChord = now + (p > 0.42 ? 0.9 : 1.5);
    }
  }

  const SHOTS: Shot[] = [
    { p: -0.62, cam: [0.17, 1.31, 2.96], look: [0, 0.86, 2.3], fov: 30, focus: 0.8, aperture: 0.85, shift: 0.17, tall: 0.12 },
    { p: -0.32, cam: [0.66, 1.5, 3.72], look: [0, 0.84, 2.05], fov: 32, focus: 1.65, aperture: 0.62, shift: 0.3, tall: 0.14 },
    { p: -0.02, cam: [1.8, 2.05, 5.3], look: [0, 0.8, 0.9], fov: 34, focus: 3.6, aperture: 0.42, shift: 0.34, tall: 0.14 },
    { p: 0.28, cam: [2.3, 4.7, 4.9], look: [0, 0.4, 0], fov: 36, focus: 6.8, aperture: 0.2, shift: 0.3, tall: 0.1 },
    { p: 0.62, cam: [0.02, 10.4, 0.36], look: [0, 0, 0], fov: 38, focus: 10.3, aperture: 0.06, shift: 0, tall: 0 },
  ];

  let pulse = 0;
  return {
    name: 'Community',
    scene,
    camera,
    update(p, time, dt, aspect) {
      const s = sampleShots(SHOTS, p);
      frameCamera(camera, s, aspect);
      play(time, p);
      pans.forEach((pan, i) => {
        const want = order.indexOf(i) < active ? 1 : 0;
        pan.live += (want - pan.live) * Math.min(1, dt * 3);
        pan.uniforms.uLive.value = pan.live;
        pan.uniforms.uNow.value = time;
      });
      const arc = smooth(-0.3, 0.3, p);
      floorU.uArc.value = arc;
      pulse = arc >= 0.999 ? Math.min(1, pulse + dt * 1.5) : Math.max(0, pulse - dt * 2);
      floorU.uPulse.value = pulse * (0.75 + 0.25 * Math.sin(time * 4));
      return {
        exposure: 1.06,
        bloom: 1.05,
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
