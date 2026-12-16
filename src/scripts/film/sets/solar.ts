import * as THREE from 'three';
import { NOISE, SKY, SKY_UNIFORMS } from '../glsl';
import { BUMP, coconutPalm, frameCamera, palmMaterials, plantUniforms, sampleShots, skyDome, skyUniforms, smooth, toScreen, type FilmSet, type SetQuality, type Shot } from './kit';

// Pillar 2, Energy and mining: a solar flower on a palm islet at tropical noon. Nine
// chrome petals unfold, turn to the sun and pour its light into a gold jewel that burns white.

const PETALS = 9;
const R0 = 0.26;
const LEN = 2.05;
const WIDE = 0.8;
const F = 1.55;
const CLOSED = 1.2;
const HUB = new THREE.Vector3(0, 3.0, 0);

function petalGeometry() {
  const NU = 28;
  const NV = 12;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= NU; i++) {
    const u = i / NU;
    const x = u * LEN;
    const r = R0 + x;
    const half = (WIDE / 2) * Math.pow(Math.sin(Math.PI * Math.min(1, u * 0.98 + 0.02)), 0.75) * (1 - 0.2 * u) + 0.012;
    for (let j = 0; j <= NV; j++) {
      const v = j / NV;
      const k = v * 2 - 1;
      const z = k * half;
      const y = (r * r + z * z - R0 * R0) / (4 * F) + k * k * 0.09 * Math.sin(Math.PI * u);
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

const SEA_FRAG = (octaves: number) => /* glsl */ `
#define FBM_OCTAVES ${octaves}
${SKY_UNIFORMS}
${NOISE}
${SKY}
varying vec3 vW;
void main() {
  vec3 V = normalize(cameraPosition - vW);
  vec2 p = vW.xz;
  float t = uTime;
  vec2 g = vec2(fbm(p * 0.09 + t * 0.05) - fbm(p * 0.09 + vec2(3.1, 1.7) - t * 0.04), fbm(p * 0.13 + vec2(5.2, 9.1) + t * 0.03) - fbm(p * 0.13 + vec2(1.3, 4.4) - t * 0.035));
  vec3 N = normalize(vec3(g.x * 0.5, 1.0, g.y * 0.5));
  vec3 R = reflect(-V, N);
  R.y = abs(R.y) + 0.02;
  vec3 sky = skyColor(normalize(R), 0.0);
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  float dist = length(p);
  float reef = 1.0 - smoothstep(40.0, 120.0, dist + fbm(p * 0.05) * 36.0);
  vec3 deep = vec3(0.003, 0.05, 0.16);
  vec3 shallow = vec3(0.0, 0.52, 0.56);
  vec3 sand = vec3(0.62, 0.7, 0.6);
  vec3 water = mix(deep, shallow, reef);
  water = mix(water, sand, (1.0 - smoothstep(29.0, 40.0, dist + fbm(p * 0.2) * 8.0)) * 0.6);
  vec3 H = normalize(uSunDir + V);
  float spec = pow(max(dot(N, H), 0.0), 700.0) * 30.0;
  vec3 col = mix(water * (0.55 + 0.45 * uSunDir.y), sky, fres) + uSunColor * spec;
  float foam = smoothstep(0.58, 0.85, fbm(p * 0.7 + t * 0.25)) * (1.0 - smoothstep(27.5, 31.0, dist + fbm(p * 0.3) * 4.0));
  col = mix(col, vec3(0.95), foam * 0.8);
  float haze = 1.0 - exp(-length(vW - cameraPosition) * 0.0004);
  col = mix(col, uHorizon * 1.02, haze);
  gl_FragColor = vec4(col, 1.0);
}`;

const GROUND_PARS = /* glsl */ `
#define FBM_OCTAVES 5
${NOISE}
${BUMP}
varying vec3 vG;
`;

const BEAM_FRAG = /* glsl */ `
uniform float uOn;
varying vec3 vN;
varying vec3 vV;
varying float vT;
void main() {
  float edge = pow(abs(dot(normalize(vN), normalize(vV))), 2.0);
  float a = edge * uOn * pow(vT, 2.0);
  gl_FragColor = vec4(vec3(1.0, 0.86, 0.6) * a * 0.8, 1.0);
}`;
const BEAM_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying float vT;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * normal);
  vV = cameraPosition - wp.xyz;
  vT = position.y + 0.5;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;


// ---- mini wind turbines between the palms: a tapered white tower, a nacelle and three twisted blades
const DEG = Math.PI / 180;
function bladeGeometry(R: number) {
  const SPAN = 18;
  const RING = 10;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= SPAN; i++) {
    const u = i / SPAN;
    const r = R * (0.08 + 0.92 * u);
    // a narrow root that widens to a shoulder, then a long slender taper to the tip
    const chord = R * (0.15 * Math.pow(1 - u, 0.85) + 0.032) * (u < 0.14 ? 0.5 + (u / 0.14) * 0.5 : 1);
    const thick = chord * (0.2 - 0.09 * u);
    const twist = (22 - 18 * u) * DEG;
    for (let j = 0; j < RING; j++) {
      const a = (j / RING) * Math.PI * 2;
      const c = 0.5 - 0.5 * Math.cos(a);
      const x = chord * (c - 0.3);
      const z = thick * 0.5 * Math.sin(a) * (1 - 0.7 * c);
      pos.push(x * Math.cos(twist) - z * Math.sin(twist), r, x * Math.sin(twist) + z * Math.cos(twist));
    }
  }
  const tip = pos.length / 3;
  pos.push(0, R * 1.005, 0);
  for (let i = 0; i < SPAN; i++)
    for (let j = 0; j < RING; j++) {
      const a = i * RING + j;
      const b = i * RING + ((j + 1) % RING);
      idx.push(a, b, b + RING, a, b + RING, a + RING);
    }
  for (let j = 0; j < RING; j++) idx.push(SPAN * RING + j, SPAN * RING + ((j + 1) % RING), tip);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

interface Turbine {
  group: THREE.Group;
  rotor: THREE.Group;
  speed: number;
  phase: number;
}
function makeTurbine(height: number, R: number, yaw: number, white: THREE.Material, base: THREE.Material, blade: THREE.BufferGeometry): Turbine {
  const group = new THREE.Group();
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.05 * R, 0.1 * R, height, 32, 1), white);
  tower.position.y = height / 2;
  const footing = new THREE.Mesh(new THREE.CylinderGeometry(0.24 * R, 0.27 * R, 0.16, 40), base);
  footing.position.y = 0.02;
  const head = new THREE.Group();
  head.position.y = height;
  head.rotation.y = yaw;
  const nacelle = new THREE.Mesh(new THREE.CapsuleGeometry(0.072 * R, 0.34 * R, 8, 24), white);
  nacelle.rotation.x = Math.PI / 2;
  nacelle.position.z = -0.05 * R;
  const rotor = new THREE.Group();
  rotor.position.z = 0.2 * R;
  const spinner = new THREE.Mesh(new THREE.SphereGeometry(0.085 * R, 32, 16), white);
  spinner.scale.set(1, 1, 1.55);
  rotor.add(spinner);
  for (let k = 0; k < 3; k++) {
    const b = new THREE.Mesh(blade, white);
    b.rotation.z = (k / 3) * Math.PI * 2;
    rotor.add(b);
  }
  head.add(nacelle, rotor);
  group.add(footing, tower, head);
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });
  return { group, rotor, speed: 0, phase: 0 };
}

export function createSolar(renderer: THREE.WebGLRenderer, quality: SetQuality): FilmSet {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.08, 5000);

  // ---- tropical noon, with the sun over the viewer's shoulder so the sky behind the flower is deep blue
  const skyU = skyUniforms({
    sunEl: 56,
    sunAz: 160,
    sunColor: '#fff3df',
    zenith: '#0f45a0',
    horizon: '#a9d8f2',
    glow: '#fff1d2',
    sea: '#0b4c80',
    clouds: 0.3,
    sunDisk: 14,
    envLift: 0.18,
  });
  const sunDir = skyU.uSunDir.value as THREE.Vector3;
  scene.add(skyDome(skyU, quality.octaves, 'dome', 3500));
  scene.fog = new THREE.Fog(new THREE.Color('#b9e0f4'), 400, 4200);



  // ---- the sea, a white limestone headland and islands far off
  const seaMat = new THREE.ShaderMaterial({
    uniforms: skyU,
    vertexShader: /* glsl */ `varying vec3 vW; void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: SEA_FRAG(Math.min(quality.octaves, 4)),
  });
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000, 1, 1), seaMat);
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = -7;
  scene.add(sea);
  sea.position.y = -0.62;

  // A low islet: flat sand that slopes into the lagoon, with an irregular shore.
  const landGeo = new THREE.CylinderGeometry(26, 33, 1.4, 200, 4, false);
  {
    const p = landGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const z = p.getZ(i);
      const r = Math.hypot(x, z);
      if (r < 1) continue;
      const a = Math.atan2(z, x);
      const n = 1 + 0.12 * Math.sin(a * 3 + 1.3) + 0.07 * Math.sin(a * 7 + 0.4) + 0.04 * Math.sin(a * 13 + 2.2);
      p.setX(i, x * n);
      p.setZ(i, z * n);
    }
    landGeo.translate(0, -0.7, 0);
    landGeo.computeVertexNormals();
  }
  const landMat = new THREE.MeshStandardMaterial({ color: 0xefe3cb, roughness: 0.92, metalness: 0, envMapIntensity: 0.5 });
  landMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vG;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvG = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${GROUND_PARS}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float n1 = fbm(vG.xz * 0.3);
        float n2 = fbm(vG.xz * 2.4 + 4.0);
        vec3 sand = mix(vec3(0.66, 0.55, 0.38), vec3(0.86, 0.76, 0.58), n1) * (0.9 + 0.14 * n2);
        float wetBand = smoothstep(-0.25, -0.75, vG.y);
        sand = mix(sand, vec3(0.62, 0.56, 0.44), wetBand);
        float rr = length(vG.xz);
        float bush = 0.0;
        vec3 green = mix(vec3(0.07, 0.17, 0.04), vec3(0.2, 0.36, 0.1), n2);
        diffuseColor.rgb = mix(sand, green, bush);`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(0.92, 0.35, smoothstep(-0.25, -0.75, vG.y));')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float rip = sin(dot(vG.xz, vec2(0.8, 0.6)) * 9.0 + fbm(vG.xz * 0.6) * 9.0) * 0.012 + fbm(vG.xz * 5.0) * 0.01;
        normal = bumpNormal(-vViewPosition, normal, rip, faceDirection);`,
      );
  };
  const land = new THREE.Mesh(landGeo, landMat);
  land.receiveShadow = true;
  scene.add(land);

  const hillMat = new THREE.MeshStandardMaterial({ color: 0x35584a, roughness: 1, envMapIntensity: 0.2 });
  [
    [-1300, -2300, 700, 120, 260],
    [600, -2700, 900, 160, 320],
    [2100, -1900, 500, 90, 220],
  ].forEach(([x, z, sx, sy, sz]) => {
    const h = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), hillMat);
    h.scale.set(sx, sy, sz);
    h.position.set(x, -7, z);
    scene.add(h);
  });

  // ---- coconut palms (the shared high-definition palm, every leaflet modelled) and the wind
  const plantU = plantUniforms(1, [0.15, -0.99]);
  const palmMats = palmMaterials(plantU, 'hero', false, 0.035);
  const leafDensity = quality.tier === 'high' ? 1 : quality.tier === 'medium' ? 0.74 : 0.55;
  [
    [16, 8.4, 1.6, 0.4],
    [19, 7.6, 2.2, 1.3],
    [14.5, 9.2, 1.2, 2.4],
    [21, 7.2, 2.6, 3.4],
    [17.5, 8.8, 1.9, 4.3],
    [22.5, 6.8, 2.4, 5.4],
    [13.5, 7.9, 1.5, 6.0],
    [24.5, 7.0, 2.3, 2.95],
    [25, 7.8, 2.6, 5.05],
  ].forEach(([r, h, lean, a], i) => {
    const geo = coconutPalm({ detail: 'hero', seed: 40 + i, lean: lean / h, fronds: 16 + ((i * 5) % 7), girth: 0.0165, leaflets: Math.round(46 * leafDensity), reach: 0.41 });
    const palm = new THREE.Group();
    palm.position.set(Math.cos(a) * r, -0.06, Math.sin(a) * r);
    palm.rotation.y = -a;
    palm.scale.setScalar(h);
    for (const [g, pm] of [
      [geo.trunk, palmMats.trunk],
      [geo.fronds, palmMats.leaf],
      [geo.nuts, palmMats.nut],
    ] as const) {
      const mesh = new THREE.Mesh(g, pm.material);
      mesh.customDepthMaterial = pm.depth;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      palm.add(mesh);
    }
    scene.add(palm);
  });

  // ---- mini wind turbines between the palms, rotors into the wind, each at its own pace
  const turbineWhite = new THREE.MeshPhysicalMaterial({ color: 0xf3f4f6, roughness: 0.2, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.0 });
  const turbineBase = new THREE.MeshStandardMaterial({ color: 0xc9c2b4, roughness: 0.9 });
  const bladeGeo = bladeGeometry(1);
  const into = Math.atan2(-0.15, 0.99);
  const turbines: Turbine[] = [
    [17.5, 5.3, 1.65, 0.85, 1.12],
    [15.8, 6.1, 1.8, 1.86, 0.94],
    [16.5, 5.7, 1.7, 3.86, 1.2],
    [18.6, 6.5, 1.85, 4.82, 1.0],
    [17.2, 5.0, 1.55, 5.72, 1.08],
  ].map(([r, h, R, a, sp], i) => {
    const blade = bladeGeo.clone().scale(R, R, R);
    const t = makeTurbine(h, R, into + Math.sin(i * 2.7) * 0.09, turbineWhite, turbineBase, blade);
    t.group.position.set(Math.cos(a) * r, -0.04, Math.sin(a) * r);
    t.speed = sp * Math.PI * 2;
    t.phase = i * 1.37;
    scene.add(t.group);
    return t;
  });

  // ---- a 22 degree halo round the sun: the panyard's ring of light, seen again in the noon sky
  const haloU = { uSunDir: { value: sunDir }, uK: { value: 1 }, uWarm: { value: 1 } };
  const halo = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: haloU,
      vertexShader: /* glsl */ `varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir;
        uniform float uK;
        uniform float uWarm;
        varying vec3 vW;
        void main() {
          vec3 d = normalize(vW - cameraPosition);
          float th = degrees(acos(clamp(dot(d, uSunDir), -1.0, 1.0)));
          // ice crystals bend light no less than 22 degrees: a sharp red inner edge, then white fading to blue
          float inner = smoothstep(21.4, 22.05, th);
          float ring = inner * (exp(-max(th - 22.05, 0.0) / 1.1) * 0.9 + exp(-max(th - 22.05, 0.0) / 5.0) * 0.1) * (1.0 - smoothstep(32.0, 44.0, th));
          vec3 c = mix(vec3(1.0, 0.36, 0.16), vec3(1.0, 0.94, 0.86), smoothstep(21.9, 23.0, th));
          c = mix(c, vec3(0.72, 0.84, 1.0), smoothstep(23.5, 30.0, th));
          c = mix(c, vec3(1.0, 0.6, 0.21), uWarm);
          // the sky round the sun is bright (forward scattering), so the ring never frames a dark disc
          vec3 aureole = vec3(1.0, 0.97, 0.92) * (exp(-th / 6.5) * 0.5 + exp(-th / 15.0) * 0.26) * (1.0 - inner * 0.55);
          gl_FragColor = vec4(c * ring * uK + aureole * uK, 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  halo.frustumCulled = false;
  halo.renderOrder = 3;
  scene.add(halo);

  // ---- the flower: a chrome lotus on a slender stem, and a gold jewel at its focus
  const flower = new THREE.Group();
  scene.add(flower);
  const chrome = new THREE.MeshPhysicalMaterial({ color: 0xf3f3f5, metalness: 1, roughness: 0.045, side: THREE.DoubleSide, envMapIntensity: 1.2 });
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.4, 0.1, 96), new THREE.MeshStandardMaterial({ color: 0xece4d4, roughness: 0.6 }));
  pad.position.y = 0.05;
  pad.receiveShadow = true;
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.6, 0.34, 64), chrome);
  plinth.position.y = 0.27;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, HUB.y - 0.4, 32), chrome);
  stem.position.y = 0.4 + (HUB.y - 0.4) / 2;
  [plinth, stem].forEach((m) => (m.castShadow = true));
  flower.add(pad, plinth, stem);

  const head = new THREE.Group();
  head.position.copy(HUB);
  flower.add(head);
  const hub = new THREE.Mesh(new THREE.SphereGeometry(0.29, 48, 24, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), chrome);
  hub.castShadow = true;
  head.add(hub);

  const heatU = { uHeat: { value: 0 } };
  // Chrome backs; the faces that turn to the sun are solar cells under glass, in a chrome frame.
  const petalMat = new THREE.MeshPhysicalMaterial({ color: 0xf5f5f7, metalness: 1, roughness: 0.035, side: THREE.DoubleSide, envMapIntensity: 1.25, clearcoat: 0.45, clearcoatRoughness: 0.04 });
  petalMat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, heatU);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvP = uv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vP;\nuniform float uHeat;\n${BUMP}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 cg = vec2(vP.x * 10.0, vP.y * 4.0);
        vec2 cf = fract(cg);
        float seam = max(smoothstep(0.9, 0.97, abs(cf.x * 2.0 - 1.0)), smoothstep(0.88, 0.96, abs(cf.y * 2.0 - 1.0)));
        float fingers = smoothstep(0.82, 1.0, abs(sin(cf.y * 3.14159 * 7.0))) * 0.3;
        float bus = 1.0 - smoothstep(0.012, 0.026, abs(cf.x - 0.5));
        float cv = fract(sin(dot(floor(cg), vec2(12.9898, 78.233))) * 43758.5453);
        vec3 cell = mix(vec3(0.015, 0.04, 0.14), vec3(0.035, 0.08, 0.22), cv);
        float sil = max(seam, max(fingers, bus * 0.85));
        float frame = clamp(smoothstep(0.82, 0.93, abs(vP.y * 2.0 - 1.0)) + smoothstep(0.93, 0.985, vP.x) + 1.0 - smoothstep(0.03, 0.07, vP.x), 0.0, 1.0);
        float pvK = (gl_FrontFacing ? 1.0 : 0.0) * (1.0 - frame);
        diffuseColor.rgb = mix(diffuseColor.rgb, mix(cell, vec3(0.8, 0.82, 0.86), sil), pvK);`,
      )
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, sil * 0.9, pvK);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, mix(0.32, 0.18, sil), pvK);')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float k = vP.y * 2.0 - 1.0;
        float flute = cos(k * 3.14159 * 3.0) * 0.006 * (1.0 - abs(k)) + exp(-k * k * 260.0) * 0.012;
        normal = bumpNormal(-vViewPosition, normal, flute * sin(3.14159 * vP.x), faceDirection);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float inner = gl_FrontFacing ? 1.0 : 0.0;
        totalEmissiveRadiance += vec3(1.0, 0.66, 0.3) * inner * uHeat * (0.06 + 0.5 * pow(1.0 - vP.x, 3.0));`,
      );
  };
  petalMat.customProgramCacheKey = () => 'ib-petal';
  const petalGeo = petalGeometry();
  const petals: THREE.Mesh[] = [];
  for (let i = 0; i < PETALS; i++) {
    const phi = (i / PETALS) * Math.PI * 2;
    const pivot = new THREE.Group();
    pivot.rotation.y = phi;
    pivot.position.copy(new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), phi).multiplyScalar(R0));
    const petal = new THREE.Mesh(petalGeo, petalMat);
    petal.castShadow = true;
    pivot.add(petal);
    head.add(pivot);
    petals.push(petal);
  }
  const pistil = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.03, F - 0.16, 16), chrome);
  pistil.position.y = (F - 0.16) / 2;
  head.add(pistil);

  const jewelMat = new THREE.MeshPhysicalMaterial({ color: 0xffc55c, metalness: 1, roughness: 0.07, flatShading: true, emissive: new THREE.Color('#ff9a2e'), emissiveIntensity: 0, envMapIntensity: 1.3 });
  const jewel = new THREE.Mesh(new THREE.IcosahedronGeometry(0.19, 0), jewelMat);
  jewel.position.y = F;
  jewel.castShadow = true;
  head.add(jewel);
  const glowTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.18, 'rgba(255,235,200,0.75)');
    gr.addColorStop(0.5, 'rgba(255,170,80,0.18)');
    gr.addColorStop(1, 'rgba(255,140,40,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color(1, 1, 1), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  glow.position.y = F;
  glow.scale.setScalar(0.001);
  head.add(glow);

  // light poured from each petal into the jewel
  const beamU = { uOn: { value: 0 } };
  const beamMat = new THREE.ShaderMaterial({
    uniforms: beamU,
    vertexShader: BEAM_VERT,
    fragmentShader: BEAM_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const beamGeo = new THREE.CylinderGeometry(0.012, 0.05, 1, 12, 1, true);
  const beams = new THREE.Group();
  for (let i = 0; i < PETALS; i++) {
    const phi = (i / PETALS) * Math.PI * 2;
    const r = R0 + LEN * 0.5;
    const from = new THREE.Vector3(Math.cos(phi) * r, (r * r - R0 * R0) / (4 * F), -Math.sin(phi) * r);
    const to = new THREE.Vector3(0, F, 0);
    const d = to.clone().sub(from);
    const b = new THREE.Mesh(beamGeo, beamMat);
    b.position.copy(from).addScaledVector(d, 0.5);
    b.scale.set(1, d.length(), 1);
    b.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    b.frustumCulled = false;
    beams.add(b);
  }
  head.add(beams);

  // ---- light
  const sun = new THREE.DirectionalLight(0xfff3df, 2.7);
  sun.position.copy(sunDir).multiplyScalar(50);
  sun.target.position.set(0, 0, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(quality.tier === 'high' ? 2048 : 1024, quality.tier === 'high' ? 2048 : 1024);
  const sc = sun.shadow.camera as THREE.OrthographicCamera;
  sc.left = -28;
  sc.right = 28;
  sc.top = 28;
  sc.bottom = -28;
  sc.near = 5;
  sc.far = 90;
  sun.shadow.bias = -0.0003;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  scene.add(new THREE.HemisphereLight(0xbfd8ff, 0xd9c7a0, 0.34));

  // The chrome reflects this very place: capture the scene from the flower's head (flower hidden).
  const env = (() => {
    const cube = new THREE.WebGLCubeRenderTarget(quality.tier === 'low' ? 128 : 256, { type: THREE.HalfFloatType });
    const cc = new THREE.CubeCamera(0.1, 5000, cube);
    cc.position.set(0, HUB.y + 0.6, 0);
    flower.visible = false;
    skyU.uTime.value = 0;
    cc.update(renderer, scene);
    flower.visible = true;
    const pm = new THREE.PMREMGenerator(renderer);
    const t = pm.fromCubemap(cube.texture).texture;
    pm.dispose();
    cube.dispose();
    return t;
  })();
  scene.environment = env;
  [chrome, petalMat, jewelMat].forEach((m) => (m.envMap = env));

  const up = new THREE.Vector3(0, 1, 0);
  const axis = new THREE.Vector3();
  const coreWorld = new THREE.Vector3();

  const sunAt = (c: [number, number, number], k = 30): [number, number, number] => [c[0] + sunDir.x * k, c[1] + sunDir.y * k, c[2] + sunDir.z * k];
  const OPEN_A: [number, number, number] = [-2.3, 0.9, -6.6];
  const OPEN_B: [number, number, number] = [-2.2, 0.95, -6.45];
  const SHOTS: Shot[] = [
    // The panyard's ring of light is still on screen: here it is the halo round the noon sun, the
    // same size in frame (both 22 degrees across at this lens). Then down to the flower drinking it in.
    { p: -0.62, cam: OPEN_A, look: sunAt(OPEN_A), fov: 60, focus: 60, aperture: 0, shift: 0, tall: 0 },
    { p: -0.42, cam: OPEN_B, look: sunAt(OPEN_B), fov: 58, focus: 60, aperture: 0, shift: 0, tall: 0 },
    { p: -0.27, cam: [-2.9, 1.1, -7.6], look: [0.35, 4.8, 0.9], fov: 46, focus: 8.2, aperture: 0.06, shift: 0.12, tall: -0.08 },
    { p: -0.13, cam: [8.4, 3.2, -3.4], look: [0, 3.3, 0], fov: 40, focus: 9, aperture: 0.1, shift: 0.24, tall: -0.2 },
    { p: -0.02, cam: [3.3, 1.15, 7.7], look: [0, 3.7, 0], fov: 38, focus: 8.4, aperture: 0.16, shift: 0.3, tall: -0.3 },
    { p: 0.27, cam: [1.9, 2.4, 5.8], look: [0.25, 4.2, 0.75], fov: 32, focus: 5.3, aperture: 0.3, shift: 0.24, tall: -0.2 },
    { p: 0.62, cam: [0.62, 3.85, 1.95], look: [0.27, 4.28, 0.78], fov: 26, focus: 1.25, aperture: 0.5, shift: 0, tall: 0 },
  ];

  return {
    name: 'Energy and mining',
    scene,
    camera,
    update(p, time, _dt, aspect) {
      skyU.uTime.value = time;
      plantU.uTime.value = time;
      turbines.forEach((t) => (t.rotor.rotation.z = -(time * t.speed + t.phase)));
      // unfold, petal by petal, then turn to face the sun
      petals.forEach((petal, i) => {
        const o = smooth(-0.4 + i * 0.022, -0.02 + i * 0.022, p);
        const eased = o < 1 ? o * o * (3 - 2 * o) : 1;
        petal.rotation.z = (1 - eased) * CLOSED;
      });
      const track = smooth(-0.16, 0.14, p);
      axis.copy(up).lerp(sunDir, track * 0.92).normalize();
      head.quaternion.setFromUnitVectors(up, axis);
      const heat = smooth(0.06, 0.36, p);
      heatU.uHeat.value = heat + smooth(0.4, 0.6, p) * 1.2;
      beamU.uOn.value = heat * (0.85 + 0.15 * Math.sin(time * 9.0));
      const s = sampleShots(SHOTS, p);
      frameCamera(camera, s, aspect);
      // the halo keeps its place in the sky round the sun, gold as it arrives from the panyard
      halo.position.copy(camera.position).addScaledVector(sunDir, 1200);
      halo.lookAt(camera.position);
      halo.scale.setScalar(1200 * 1.5);
      haloU.uWarm.value = 1 - smooth(-0.6, -0.4, p);
      haloU.uK.value = 0.7 + 0.8 * (1 - smooth(-0.48, -0.26, p));
      const open = 1 - smooth(-0.45, -0.2, p);
      jewel.getWorldPosition(coreWorld);
      jewelMat.emissiveIntensity = heat * 2.5 + smooth(0.35, 0.6, p) * 30;
      jewel.rotation.y = time * 0.35;
      jewel.rotation.x = time * 0.21;
      const g = heat * heat * 0.9 + smooth(0.32, 0.62, p) * 2.6;
      glow.scale.setScalar(0.001 + g);
      glow.material.color.setScalar(1.4 + 10 * smooth(0.3, 0.62, p));
      const hand = toScreen(camera, coreWorld.x, coreWorld.y, coreWorld.z);
      return {
        exposure: 0.84 - 0.12 * open,
        bloom: 0.5 + heat * 0.9 + 0.25 * open,
        sat: 1.2,
        grain: 0.022,
        focus: s.focus,
        aperture: s.aperture,
        hand,
        handColor: [1, 0.86, 0.62],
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
