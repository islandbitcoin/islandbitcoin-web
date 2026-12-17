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
import { BEAT, createBand } from './panfolk';
import { music } from '../../music';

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

// ---- the players stand this far behind their pans (panfolk.ts builds and moves them)
const PLAYER_BACK = 0.5;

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

  // ---- the band (panfolk.ts): one player behind each pan, facing in
  const band = createBand(
    env,
    quality,
    pans.map((pan) => {
      const out = new THREE.Vector3(Math.cos(pan.angle), 0, Math.sin(pan.angle));
      // the hero pan's player a step further back, clear of the opening shots that look down into his pan
      const pos = new THREE.Vector3(pan.group.position.x, 0, pan.group.position.z).addScaledVector(out, pan === pans[0] ? PLAYER_BACK + 0.1 : PLAYER_BACK);
      return { pan: pan.group, hits: pan.hits, pos, yaw: Math.atan2(-out.x, -out.z) };
    }),
    noteLocal,
  );
  scene.add(band.group);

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

  // ---- the beat: the calypso's own clock while it plays (music.ts), else the film's at the same tempo.
  // The band comes in pan by pan, from the hero pan round both ways.
  const order = [0, 1, 11, 2, 10, 3, 9, 4, 8, 5, 7, 6];
  const DOWNBEAT = 0.02; // seconds into calypso.m4a of its first downbeat
  let phaseOff = 0;
  let lastTime = -1;
  function beatAt(time: number, dt: number) {
    const own = time / BEAT;
    const track = music.get('calypso');
    if (track && track.playing()) {
      let d = (track.time() - DOWNBEAT) / BEAT - own - phaseOff;
      d -= Math.round(d / 2) * 2; // the groove repeats every two beats
      // Just arrived: land on the beat at once. Already watching: ease onto it, no jump.
      phaseOff += lastTime < 0 || time - lastTime > 0.3 ? d : d * Math.min(1, dt * 2.5);
    }
    lastTime = time;
    return own + phaseOff;
  }


  let pulse = 0;
  return {
    name: 'Community',
    scene,
    camera,
    update(p, time, dt, aspect) {
      const s = sampleShots(PANYARD_SHOTS, p);
      frameCamera(camera, s, aspect);
      const active = 1 + smooth(-0.44, 0.2, p) * 11;
      pans.forEach((pan, i) => {
        pan.live = Math.min(1, Math.max(0, active - order.indexOf(i)));
        pan.uniforms.uLive.value = pan.live;
        pan.uniforms.uNow.value = time;
      });
      const heard = band.update(beatAt(time, dt), time, pans.map((pan) => pan.live));
      // Sound: lead notes as they land, for when the recorded calypso is off (sound.ts mutes them under it).
      for (const cu of heard) window.dispatchEvent(new CustomEvent('ib:cue', { detail: { name: 'pan', midi: cu.midi, vel: cu.vel } }));
      if (quality.tier === 'high') lamp.shadow.needsUpdate = true;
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
      band.dispose();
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
