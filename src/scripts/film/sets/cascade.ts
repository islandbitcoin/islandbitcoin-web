import * as THREE from 'three';
import { NOISE } from '../glsl';
import { BUMP, CAUSTIC, bakeEnv, frameCamera, gradientRoom, sampleShots, smooth, softbox, toScreen, type FilmSet, type SetQuality, type Shot } from './kit';

// Pillar 4, Foundation: glass calabash bowls on white plinths in a white studio. Liquid gold pours
// into the first bowl, fills it and overflows into the next, and the next: giving and receiving,
// in the open.

interface Bowl {
  x: number;
  z: number;
  base: number;
  R: number;
  H: number;
}
const WALL = 0.045;
const BOWLS: Bowl[] = [
  { x: -1.75, z: -0.35, base: 2.25, R: 0.56, H: 0.46 },
  { x: -0.05, z: 0.15, base: 1.45, R: 0.74, H: 0.56 },
  { x: 1.85, z: -0.1, base: 0.62, R: 0.98, H: 0.66 },
];
const RIM_A = (Math.PI / 2) * 0.93;

/** Inner radius of a bowl at height y above its base. */
function innerRadius(b: Bowl, y: number) {
  const c = 1 - Math.min(1, Math.max(0, (y - WALL) / (b.H - WALL)));
  return (b.R - WALL) * Math.sqrt(Math.max(0, 1 - c * c));
}
function rimHeight(b: Bowl) {
  return WALL + (b.H - WALL) * (1 - Math.cos(RIM_A));
}

/** A calabash half: a rounded outer shell, a rolled lip and the inner surface, as one closed lathe. */
function bowlGeometry(b: Bowl) {
  const pts: THREE.Vector2[] = [];
  const N = 36;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * RIM_A;
    pts.push(new THREE.Vector2(Math.max(1e-4, b.R * Math.sin(a)), b.H * (1 - Math.cos(a))));
  }
  const o = pts[pts.length - 1].clone();
  const n = new THREE.Vector2((b.R - WALL) * Math.sin(RIM_A), rimHeight(b));
  const c = o.clone().add(n).multiplyScalar(0.5);
  const r = o.distanceTo(n) / 2;
  const a0 = Math.atan2(o.y - c.y, o.x - c.x);
  for (let i = 1; i < 12; i++) {
    const a = a0 + (i / 12) * Math.PI;
    pts.push(new THREE.Vector2(c.x + Math.cos(a) * r, c.y + Math.sin(a) * r));
  }
  for (let i = N; i >= 0; i--) {
    const a = (i / N) * RIM_A;
    pts.push(new THREE.Vector2(Math.max(1e-4, (b.R - WALL) * Math.sin(a)), WALL + (b.H - WALL) * (1 - Math.cos(a))));
  }
  return new THREE.LatheGeometry(pts, 112);
}

/** The gold inside a bowl, full; a shader trims it to the current level. */
function liquidGeometry(b: Bowl) {
  const pts: THREE.Vector2[] = [];
  const N = 30;
  const top = rimHeight(b);
  for (let i = 0; i <= N; i++) {
    const y = WALL + 0.004 + (i / N) * (top - WALL - 0.004);
    pts.push(new THREE.Vector2(Math.max(1e-4, innerRadius(b, y) * 0.992), y));
  }
  return new THREE.LatheGeometry(pts, 96);
}

const GOLD_PARS = /* glsl */ `
#define FBM_OCTAVES 3
${NOISE}
${BUMP}
uniform float uTime;
uniform float uLevel;
uniform vec2 uHit;
uniform float uFlow;
varying vec3 vL;
`;

export function createCascade(renderer: THREE.WebGLRenderer, quality: SetQuality): FilmSet {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 300);
  scene.background = new THREE.Color('#efe9df');
  const timeU = { value: 0 };

  // ---- the studio: a seamless white sweep, floor curving up into the wall
  const sweep = (() => {
    const W = 80;
    const floorLen = 26;
    const bend = 9;
    const wallH = 40;
    const segs = 120;
    const pos: number[] = [];
    const idx: number[] = [];
    const prof: Array<[number, number]> = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const s = t * (floorLen + (Math.PI / 2) * bend + wallH);
      if (s < floorLen) prof.push([0, 12 - s]);
      else if (s < floorLen + (Math.PI / 2) * bend) {
        const a = (s - floorLen) / bend;
        prof.push([bend - Math.cos(a) * bend, 12 - floorLen - Math.sin(a) * bend]);
      } else prof.push([bend + (s - floorLen - (Math.PI / 2) * bend), 12 - floorLen - bend]);
    }
    for (let i = 0; i <= segs; i++)
      for (let j = 0; j <= 1; j++) {
        pos.push((j - 0.5) * W, prof[i][0], prof[i][1]);
      }
    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  })();
  const sweepMat = new THREE.MeshStandardMaterial({ color: 0xf3efe8, roughness: 0.9, metalness: 0, envMapIntensity: 0.25, side: THREE.DoubleSide });
  sweepMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vS;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvS = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vS;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 q = (vS.xz - vec2(0.4, -0.5)) / vec2(9.0, 6.5);
        float pool = exp(-dot(q, q) * 1.6);
        float wall = smoothstep(1.0, 9.0, vS.y);
        diffuseColor.rgb *= mix(0.62, 1.0, pool) * mix(1.0, 0.78, wall);`,
      );
  };
  const studio = new THREE.Mesh(sweep, sweepMat);
  studio.receiveShadow = true;
  scene.add(studio);

  // ---- reflections: a softbox overhead, two tall strips, a warm bounce card
  const env = bakeEnv(renderer, (s) => {
    s.add(gradientRoom('#2a241c', '#8c826f', '#c9c0b0', 1));
    const top = softbox(8, 5, '#ffffff', 9);
    top.position.set(-1, 9, 2);
    top.rotation.x = Math.PI / 2;
    const left = softbox(1.6, 9, '#ffffff', 7);
    left.position.set(-8, 3, 3);
    left.rotation.y = Math.PI / 2.6;
    const right = softbox(1.2, 9, '#fff6ea', 4.5);
    right.position.set(8, 3, 1);
    right.rotation.y = -Math.PI / 2.4;
    const bounce = softbox(10, 3, '#ffd9a0', 0.8);
    bounce.position.set(0, 0.6, 9);
    // the card the gold surfaces mirror: low behind the set, so every level shines toward the camera
    const back = softbox(16, 7.5, '#ffd9a0', 1.5);
    back.position.set(0, 4.2, -9);
    const backHi = softbox(16, 0.3, '#ffffff', 5);
    backHi.position.set(0, 5.4, -8.8);
    const backLo = softbox(16, 0.25, '#ffffff', 4);
    backLo.position.set(0, 2.2, -8.8);
    s.add(top, left, right, bounce, back, backHi, backLo);
  });
  scene.environment = env;

  // ---- plinths
  const plinthMat = new THREE.MeshPhysicalMaterial({ color: 0xeee8de, roughness: 0.34, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.8 });
  BOWLS.forEach((b) => {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(b.R * 0.42, b.R * 0.5, b.base, 64), plinthMat);
    p.position.set(b.x, b.base / 2, b.z);
    p.castShadow = true;
    p.receiveShadow = true;
    scene.add(p);
  });

  // ---- glass
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    metalness: 0,
    roughness: 0.0,
    transmission: 1,
    thickness: 0.3,
    ior: 1.5,
    attenuationColor: new THREE.Color('#fff1d6'),
    attenuationDistance: 1.6,
    specularIntensity: 1,
    envMapIntensity: 1.3,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
  });
  renderer.transmissionResolutionScale = quality.tier === 'low' ? 0.5 : 0.75;

  // ---- gold: one material per bowl (each has its own level), the streams share another
  const golds = BOWLS.map((b, i) => {
    const u = {
      uTime: timeU,
      uLevel: { value: 0 },
      uHit: { value: new THREE.Vector2(0, 0) },
      uFlow: { value: 0 },
    };
    const m = new THREE.MeshPhysicalMaterial({ color: 0xffca5e, metalness: 1, roughness: 0.05, emissive: new THREE.Color('#ff9a2a'), emissiveIntensity: 0.34, envMapIntensity: 1.5, side: THREE.DoubleSide });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vL;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvL = position;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\n${GOLD_PARS}`)
        .replace('void main() {', 'void main() {\n  if (vL.y > uLevel) discard;')
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          float rr = length(vL.xz - uHit);
          float ring = sin(rr * 52.0 - uTime * 9.0) * exp(-rr * 2.6) * 0.003 * uFlow + fbm(vL.xz * 4.0 + uTime * 0.35) * 0.0024;
          normal = bumpNormal(-vViewPosition, normal, ring, faceDirection);`,
        );
    };
    m.customProgramCacheKey = () => 'ib-gold-bowl';
    const body = new THREE.Mesh(liquidGeometry(b), m);
    const surface = new THREE.Mesh(new THREE.CircleGeometry(1, 96).rotateX(-Math.PI / 2), m);
    const g = new THREE.Group();
    g.position.set(b.x, b.base, b.z);
    const shell = new THREE.Mesh(bowlGeometry(b), glass);
    body.castShadow = true;
    g.add(body, surface, shell);
    scene.add(g);
    return { u, surface, group: g, bowl: b, i };
  });

  // ---- streams: from above into the first bowl, then lip to lip
  const streamU = { uTime: timeU };
  const streamMat = new THREE.MeshPhysicalMaterial({ color: 0xffca5e, metalness: 1, roughness: 0.05, emissive: new THREE.Color('#ff9a2a'), emissiveIntensity: 0.4, envMapIntensity: 1.6 });
  const streams: Array<{ mesh: THREE.Mesh; on: { value: number } }> = [];
  const makeStream = (pts: THREE.Vector3[], radius: number) => {
    const curve = new THREE.CatmullRomCurve3(pts);
    const geo = new THREE.TubeGeometry(curve, 120, radius, 14, false);
    const on = { value: 0 };
    const m = streamMat.clone();
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, streamU, { uOn: on, uR: { value: radius } });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uOn;\nuniform float uR;\nvarying float vU;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vU = uv.x;
          float pulse = 0.5 + 0.5 * sin(uv.x * 46.0 - uTime * 14.0);
          float neck = mix(1.0, 0.55, smoothstep(0.0, 0.6, uv.x));
          transformed -= normal * uR * (1.0 - neck * (0.86 + 0.14 * pulse));`,
        );
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uOn;\nvarying float vU;')
        .replace('void main() {', 'void main() {\n  if (vU > uOn) discard;');
    };
    m.customProgramCacheKey = () => 'ib-gold-stream';
    const mesh = new THREE.Mesh(geo, m);
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
    streams.push({ mesh, on });
  };
  const first = BOWLS[0];
  const firstHit = new THREE.Vector3(first.x + 0.1, first.base + rimHeight(first) * 0.6, first.z + 0.05);
  makeStream([new THREE.Vector3(first.x + 0.12, 9, first.z + 0.06), new THREE.Vector3(first.x + 0.11, 5, first.z + 0.055), firstHit], 0.032);
  const hits: THREE.Vector2[] = [new THREE.Vector2(0.1, 0.05)];
  for (let i = 0; i < BOWLS.length - 1; i++) {
    const a = BOWLS[i];
    const b = BOWLS[i + 1];
    const dir = new THREE.Vector2(b.x - a.x, b.z - a.z).normalize();
    const lip = new THREE.Vector3(a.x + dir.x * (a.R - WALL * 0.5), a.base + rimHeight(a) + 0.012, a.z + dir.y * (a.R - WALL * 0.5));
    const land = new THREE.Vector3(b.x - dir.x * b.R * 0.35, b.base + rimHeight(b) * 0.55, b.z - dir.y * b.R * 0.35);
    const out = lip.clone().add(new THREE.Vector3(dir.x * 0.16, 0.02, dir.y * 0.16));
    const mid = new THREE.Vector3((out.x + land.x) / 2 + dir.x * 0.08, out.y - (out.y - land.y) * 0.3, (out.z + land.z) / 2 + dir.y * 0.08);
    makeStream([lip, out, mid, land], 0.026);
    hits.push(new THREE.Vector2(land.x - b.x, land.z - b.z));
  }
  golds.forEach((g, i) => g.u.uHit.value.copy(hits[i]));

  // ---- gold light on the floor where each bowl's glow falls, with glass caustics through it
  const floorGlowU = { uTime: timeU, uAmt: { value: [0, 0, 0] } };
  const glowMat = new THREE.ShaderMaterial({
    uniforms: floorGlowU,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `varying vec2 vUv; varying vec3 vW; void main() { vUv = uv; vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */ `
      #define FBM_OCTAVES 3
      ${NOISE}
      ${CAUSTIC}
      uniform float uTime; uniform float uAmt[3]; varying vec2 vUv; varying vec3 vW;
      void main() {
        float k = 0.0;
        ${BOWLS.map((b, i) => {
          const sx = b.x + (b.base + b.H * 0.5) * 0.42;
          const sz = b.z - (b.base + b.H * 0.5) * 0.22;
          return `{ vec2 d = (vW.xz - vec2(${sx.toFixed(3)}, ${sz.toFixed(3)})) / vec2(${(b.R * 1.15).toFixed(3)}, ${(b.R * 0.8).toFixed(3)}); k += exp(-dot(d, d) * 2.2) * uAmt[${i}]; }`;
        }).join('\n        ')}
        float c = caustics(vW.xz * 5.0, uTime * 0.7);
        gl_FragColor = vec4(vec3(1.0, 0.64, 0.24) * 1.5, clamp(k * (0.22 + c * 0.9), 0.0, 0.85));
      }`,
  });
  const glowPlane = new THREE.Mesh(new THREE.PlaneGeometry(14, 10).rotateX(-Math.PI / 2), glowMat);
  glowPlane.position.set(0.6, 0.004, -0.6);
  scene.add(glowPlane);

  // ---- light
  const key = new THREE.DirectionalLight(0xfff6ea, 3.4);
  key.position.set(-4.2, 9, 5.2);
  key.castShadow = true;
  key.shadow.mapSize.set(quality.tier === 'low' ? 1024 : 2048, quality.tier === 'low' ? 1024 : 2048);
  key.shadow.radius = 7;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  const sc = key.shadow.camera as THREE.OrthographicCamera;
  sc.left = -7;
  sc.right = 7;
  sc.top = 7;
  sc.bottom = -7;
  sc.near = 1;
  sc.far = 30;
  key.shadow.autoUpdate = true;
  scene.add(key, key.target, new THREE.HemisphereLight(0xffffff, 0xcfc2ae, 0.55));

  const SHOTS: Shot[] = [
    { p: -0.64, cam: [first.x + 0.95, first.base + 1.05, first.z + 1.5], look: [first.x + 0.05, first.base + 0.32, first.z], fov: 30, focus: 1.9, aperture: 0.55, shift: 0, tall: 0 },
    { p: -0.4, cam: [first.x + 1.9, first.base + 1.0, first.z + 3.0], look: [first.x + 0.75, first.base + 0.05, first.z], fov: 32, focus: 3.3, aperture: 0.42, shift: 0.1, tall: 0.04 },
    { p: -0.1, cam: [1.5, 2.5, 8.0], look: [0.35, 1.45, 0], fov: 34, focus: 8.0, aperture: 0.22, shift: 0.3, tall: 0.12 },
    { p: 0.22, cam: [1.3, 2.9, 9.6], look: [0.4, 1.3, 0], fov: 34, focus: 9.6, aperture: 0.14, shift: 0.3, tall: 0.12 },
    // Down into the last bowl until its gold fills the frame; the night island's gold ₿ comes up out of it.
    { p: 0.42, cam: [1.85, 3.22, 0.65], look: [1.85, 1.15, -0.1], fov: 40, focus: 2.2, aperture: 0.08, shift: 0, tall: 0 },
    { p: 0.62, cam: [1.85, 1.86, 0.16], look: [1.85, 1.15, -0.1], fov: 40, focus: 0.75, aperture: 0.1, shift: 0, tall: 0 },
  ];

  const hit = new THREE.Vector3();
  return {
    name: 'Foundation',
    scene,
    camera,
    update(p, time, _dt, aspect) {
      timeU.value = time;
      const fills = [smooth(-0.62, -0.28, p) * 0.4 + 0.52, smooth(-0.26, 0.08, p) * 0.7 + 0.2, smooth(0.08, 0.44, p) * 0.72 + 0.12];
      const flows = [1, smooth(-0.3, -0.22, p), smooth(0.04, 0.12, p)];
      streams[0].on.value = 1;
      streams[1].on.value = flows[1];
      streams[2].on.value = flows[2];
      golds.forEach((g, i) => {
        const top = rimHeight(g.bowl);
        const lvl = WALL + (top - WALL) * Math.min(0.97, fills[i]);
        g.u.uLevel.value = lvl + 0.0005;
        g.u.uFlow.value = i === 0 ? 1 : flows[i];
        const r = innerRadius(g.bowl, lvl) * 0.99;
        g.surface.position.y = lvl;
        g.surface.scale.set(r, 1, r);
        floorGlowU.uAmt.value[i] = Math.max(0, fills[i] - 0.15) * 1.3;
      });
      const s = sampleShots(SHOTS, p);
      frameCamera(camera, s, aspect);
      const last = golds[golds.length - 1];
      hit.set(last.bowl.x, last.bowl.base + rimHeight(last.bowl) * 0.7, last.bowl.z);
      const hand = toScreen(camera, hit.x, hit.y, hit.z);
      return {
        exposure: 1.12,
        bloom: 0.6,
        sat: 1.1,
        grain: 0.03,
        focus: s.focus,
        aperture: s.aperture,
        hand: [Math.min(0.9, Math.max(0.1, hand[0])), Math.min(0.9, Math.max(0.1, hand[1]))],
        handColor: [1, 0.78, 0.4],
      };
    },
    dispose() {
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
