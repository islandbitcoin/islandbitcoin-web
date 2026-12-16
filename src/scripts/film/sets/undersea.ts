import * as THREE from 'three';
import { NOISE } from '../glsl';
import { BUMP, CAUSTIC, bakeEnv, frameCamera, gradientRoom, sampleShots, toScreen, type FilmSet, type SetQuality, type Shot } from './kit';

// Pillar 3, Infrastructure: two cables run like rails across a sunlit seabed, out toward the open
// ocean. Gold pulses race along them both ways; each lights the sand it passes over.

const BED = -12;
const PULSES = 5;
const FISH = 160;
const WATER = new THREE.Color('#0a5f78');
const DEEP = new THREE.Color('#021c2e');

// A small value noise for shaping the seabed on the CPU.
function hash(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x: number, y: number) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy);
  const b = hash(ix + 1, iy);
  const c = hash(ix, iy + 1);
  const d = hash(ix + 1, iy + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function bedHeight(x: number, z: number) {
  let h = 0;
  let amp = 1.3;
  let f = 0.018;
  for (let i = 0; i < 4; i++) {
    h += (vnoise(x * f + 11, z * f + 3) - 0.5) * amp;
    amp *= 0.5;
    f *= 2.1;
  }
  // a shallow trench where the cables run
  const trench = Math.exp(-((x * x) / 18)) * 0.35;
  return BED + h - trench;
}

// Water: everything fades into the sea by distance, lighter looking up, darker looking down.
const WATER_FOG = /* glsl */ `
uniform vec3 uWater;
uniform vec3 uDeep;
uniform float uDensity;
uniform vec3 uGlowAt;
uniform float uGlow;
vec3 seaFog(vec3 col, vec3 wp) {
  vec3 ray = wp - cameraPosition;
  float d = length(ray);
  float up = clamp(ray.y / max(d, 1e-3) * 0.5 + 0.5, 0.0, 1.0);
  vec3 fogC = mix(uDeep, uWater, smoothstep(0.1, 0.8, up)) * mix(0.8, 1.1, smoothstep(${BED}.0, 0.0, cameraPosition.y));
  float g = max(dot(ray / max(d, 1e-3), normalize(uGlowAt - cameraPosition)), 0.0);
  fogC += vec3(1.0, 0.68, 0.34) * (pow(g, 90.0) * 1.1 + pow(g, 14.0) * 0.22) * uGlow;
  float k = 1.0 - exp(-d * uDensity);
  // red goes first under water
  col *= exp(-vec3(0.11, 0.035, 0.028) * d);
  return mix(col, fogC, k);
}`;

function shaderFog(sh: THREE.WebGLProgramParametersWithUniforms, u: Record<string, THREE.IUniform>) {
  Object.assign(sh.uniforms, u);
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vSea;')
    .replace('#include <project_vertex>', '#include <project_vertex>\nvSea = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>\nvarying vec3 vSea;\n${WATER_FOG}`)
    .replace('#include <opaque_fragment>', 'outgoingLight = seaFog(outgoingLight, vSea);\n#include <opaque_fragment>');
}

export function createUndersea(_renderer: THREE.WebGLRenderer, quality: SetQuality): FilmSet {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 600);
  scene.background = DEEP.clone();
  const fogU = { uWater: { value: WATER.clone() }, uDeep: { value: DEEP.clone() }, uDensity: { value: 0.022 }, uGlowAt: { value: new THREE.Vector3(0.6, -10.5, -240) }, uGlow: { value: 1 } };
  const timeU = { value: 0 };

  // ---- the far water: the fog colour itself, so the distance has no edge
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(500, 32, 16),
    new THREE.ShaderMaterial({
      uniforms: { ...fogU },
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: /* glsl */ `varying vec3 vW; void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: /* glsl */ `${WATER_FOG}
        varying vec3 vW;
        void main() { gl_FragColor = vec4(seaFog(vec3(0.0), cameraPosition + normalize(vW - cameraPosition) * 1e4), 1.0); }`,
    }),
  );
  dome.renderOrder = -10;
  scene.add(dome);

  // ---- the surface seen from below: Snell's window overhead, the sea's own blue beyond it
  const surfaceMat = new THREE.ShaderMaterial({
    uniforms: { ...fogU, uTime: timeU },
    side: THREE.DoubleSide,
    depthWrite: false,
    vertexShader: /* glsl */ `varying vec3 vW; void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */ `
      #define FBM_OCTAVES 3
      ${NOISE}
      ${WATER_FOG}
      uniform float uTime;
      varying vec3 vW;
      void main() {
        vec3 ray = normalize(vW - cameraPosition);
        vec3 sunW = normalize(vec3(0.16, 0.94, -0.3));
        vec2 w = vec2(fbm(vW.xz * 0.12 + uTime * 0.12), fbm(vW.xz * 0.12 + 5.0 - uTime * 0.1)) - 0.5;
        float cosZ = ray.y + (w.x + w.y) * 0.12;
        float window = smoothstep(0.645, 0.67, cosZ);
        float ring = exp(-pow((cosZ - 0.655) / 0.012, 2.0));
        vec3 sky = mix(vec3(0.42, 0.78, 0.95), vec3(0.85, 0.97, 1.0), smoothstep(0.7, 1.0, cosZ));
        float rip = fbm(vW.xz * 0.9 + vec2(uTime * 0.25, -uTime * 0.2));
        float lines = smoothstep(0.035, 0.0, abs(rip - 0.5)) * 0.5;
        vec3 col = mix(uWater * 0.55, sky * (0.85 + 0.3 * rip + lines), window) + vec3(0.7, 0.95, 1.0) * ring * 0.5;
        vec3 rr = normalize(ray + vec3(w.x, 0.0, w.y) * 0.04);
        float sd = max(dot(rr, sunW), 0.0);
        col += vec3(1.0, 0.95, 0.85) * (pow(sd, 2400.0) * 40.0 + pow(sd, 200.0) * 2.0 + pow(sd, 20.0) * 0.25) * window;
        gl_FragColor = vec4(seaFog(col, vW), 1.0);
      }`,
  });
  const surface = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400, 1, 1), surfaceMat);
  surface.renderOrder = -5;
  surface.rotation.x = Math.PI / 2;
  surface.position.y = 0;
  scene.add(surface);

  // ---- the seabed: rippled sand under moving caustics, lit by the pulses that pass over it
  const bedGeo = new THREE.PlaneGeometry(320, 420, 220, 280);
  bedGeo.rotateX(-Math.PI / 2);
  bedGeo.translate(0, 0, -150);
  {
    const p = bedGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setY(i, bedHeight(p.getX(i), p.getZ(i)));
    bedGeo.computeVertexNormals();
  }
  const pulseU = {
    uPulse: { value: Array.from({ length: PULSES * 2 }, () => new THREE.Vector3(0, -100, 0)) },
    uTime: timeU,
  };
  const bedMat = new THREE.MeshStandardMaterial({ color: 0xd9ccaa, roughness: 0.95, metalness: 0 });
  bedMat.onBeforeCompile = (sh) => {
    shaderFog(sh, { ...fogU, ...pulseU });
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        #define FBM_OCTAVES 4
        ${NOISE}
        ${BUMP}
        ${CAUSTIC}
        uniform vec3 uPulse[${PULSES * 2}];
        uniform float uTime;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float g1 = fbm(vSea.xz * 0.4);
        diffuseColor.rgb *= 0.78 + 0.3 * g1;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float rip = sin(vSea.x * 2.6 + fbm(vSea.xz * 0.35) * 7.0 + vSea.z * 0.4) * 0.025 + fbm(vSea.xz * 3.0) * 0.012;
        normal = bumpNormal(-vViewPosition, normal, rip, faceDirection);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        vec3 ca = causticLight(vSea.xz * 0.9, uTime * 0.8);
        totalEmissiveRadiance += vec3(0.8, 1.0, 0.95) * ca * 0.75 * diffuseColor.rgb;
        vec3 pl = vec3(0.0);
        for (int i = 0; i < ${PULSES * 2}; i++) {
          vec3 d = vSea - uPulse[i];
          pl += vec3(1.0, 0.62, 0.22) * exp(-dot(d, d) * 0.55) * 2.2 + vec3(1.0, 0.7, 0.3) * exp(-dot(d, d) * 0.04) * 0.12;
        }
        totalEmissiveRadiance += pl * diffuseColor.rgb;`,
      );
  };
  const bed = new THREE.Mesh(bedGeo, bedMat);
  scene.add(bed);

  // ---- rocks and seagrass give it scale
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x8a8a78, roughness: 0.85 });
  rockMat.onBeforeCompile = (sh) => {
    shaderFog(sh, { ...fogU, uTime: timeU });
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n#define FBM_OCTAVES 3\n${NOISE}\n${CAUSTIC}\nuniform float uTime;`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float top = clamp(dot(normalize(vNormal), normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)), 0.0, 1.0);
        diffuseColor.rgb *= 0.7 + 0.5 * fbm(vSea.xz * 2.0 + vSea.y);
        totalEmissiveRadiance += causticLight(vSea.xz * 0.9, uTime * 0.8) * top * 0.5 * diffuseColor.rgb;`,
      );
  };
  for (let i = 0; i < 14; i++) {
    const g = new THREE.IcosahedronGeometry(1, 3);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < p.count; k++) {
      const v = new THREE.Vector3(p.getX(k), p.getY(k), p.getZ(k));
      const n = 0.75 + 0.45 * vnoise(v.x * 1.7 + i * 3.1, v.y * 1.7 + v.z * 1.3);
      v.multiplyScalar(n);
      p.setXYZ(k, v.x, v.y * 0.62, v.z);
    }
    g.computeVertexNormals();
    const rock = new THREE.Mesh(g, rockMat);
    const side = i % 2 ? 1 : -1;
    const x = side * (5 + hash(i, 2) * 16);
    const z = 8 - hash(i, 5) * 190;
    const s = 0.7 + hash(i, 9) * 2.3;
    rock.scale.setScalar(s);
    rock.position.set(x, bedHeight(x, z) + s * 0.15, z);
    rock.rotation.y = hash(i, 7) * 6;
    scene.add(rock);
  }

  const bladeGeo = new THREE.PlaneGeometry(0.075, 1, 1, 6);
  bladeGeo.translate(0, 0.5, 0);
  const grassCount = quality.tier === 'low' ? 2200 : 6000;
  const grassMat = new THREE.MeshStandardMaterial({ color: 0x6f9a3c, roughness: 0.7, side: THREE.DoubleSide, emissive: new THREE.Color('#1d3a12'), emissiveIntensity: 1 });
  grassMat.onBeforeCompile = (sh) => {
    shaderFog(sh, { ...fogU, uTime: timeU });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 ip = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float sway = sin(uTime * 1.3 + ip.x * 0.7 + ip.z * 0.4) * 0.28 + sin(uTime * 2.1 + ip.z) * 0.08;
        transformed.x += sway * position.y * position.y;
        transformed.z += sway * 0.4 * position.y * position.y;`,
      );
  };
  const grass = new THREE.InstancedMesh(bladeGeo, grassMat, grassCount);
  {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    const pos = new THREE.Vector3();
    let n = 0;
    for (let i = 0; n < grassCount && i < grassCount * 6; i++) {
      const x = (hash(i, 1) - 0.5) * 50;
      const z = 6 - hash(i, 3) * 140;
      const patch = vnoise(x * 0.09 + 4, z * 0.09 + 9);
      if (patch < 0.6 || Math.abs(x) < 2.2) continue;
      pos.set(x, bedHeight(x, z) - 0.05, z);
      q.setFromEuler(new THREE.Euler((hash(i, 4) - 0.5) * 0.4, hash(i, 6) * 6.28, (hash(i, 8) - 0.5) * 0.4));
      const h = (0.3 + hash(i, 10) * 0.5) * (0.6 + (patch - 0.6) * 2.5);
      sc.set(1, h, 1);
      grass.setMatrixAt(n++, m.compose(pos, q, sc));
    }
    grass.count = n;
  }
  scene.add(grass);

  // ---- the rails: two armoured cables, wound wire, with gold pulses running along them
  const cables: Array<{ curve: THREE.CatmullRomCurve3; length: number; u: { value: number[] }; dir: number }> = [];
  const cableMats: THREE.Material[] = [];
  [-0.58, 0.58].forEach((ox, ci) => {
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 40; k++) {
      const z = 14 - k * 6;
      const x = ox + Math.sin(k * 0.23) * 0.9 + Math.sin(k * 0.071) * 2.2;
      pts.push(new THREE.Vector3(x, bedHeight(x, z) + 0.07, z));
    }
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const length = curve.getLength();
    const tube = new THREE.TubeGeometry(curve, 900, 0.11, 16, false);
    const u = { value: new Array(PULSES).fill(-1) };
    const m = new THREE.MeshStandardMaterial({ color: 0x2b3034, roughness: 0.32, metalness: 0.8, envMapIntensity: 1.4 });
    m.onBeforeCompile = (sh) => {
      shaderFog(sh, { ...fogU, uPulseU: u, uLen: { value: length }, uTime: timeU });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vCable;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCable = uv;');
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          ${BUMP}
          varying vec2 vCable;
          uniform float uPulseU[${PULSES}];
          uniform float uLen;
          uniform float uTime;`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          float wind = fract(vCable.x * uLen * 9.0 + vCable.y * 7.0);
          normal = bumpNormal(-vViewPosition, normal, smoothstep(0.0, 0.5, wind) * smoothstep(1.0, 0.5, wind) * 0.004, faceDirection);`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          float glow = 0.0;
          for (int i = 0; i < ${PULSES}; i++) {
            float d = (vCable.x - uPulseU[i]) * uLen;
            glow += exp(-d * d * 3.0) * 10.0 + exp(-abs(d) * 0.3) * 1.3 * step(0.0, -d * ${ci === 0 ? '1.0' : '-1.0'});
          }
          float stripe = smoothstep(0.9, 1.0, cos((vCable.y - 0.25) * 6.2831));
          float seam = 0.5 + 0.5 * sin(vCable.x * uLen * 0.9 - uTime * 4.0 * ${ci === 0 ? '1.0' : '-1.0'});
          totalEmissiveRadiance += vec3(1.0, 0.6, 0.2) * (glow + stripe * (0.35 + seam * 0.5));`,
        );
    };
    m.customProgramCacheKey = () => 'ib-cable-' + ci;
    cableMats.push(m);
    scene.add(new THREE.Mesh(tube, m));
    cables.push({ curve, length, u, dir: ci === 0 ? 1 : -1 });
  });

  // the station: a chrome repeater on each line, banded in gold
  const chrome = new THREE.MeshPhysicalMaterial({ color: 0xeef2f4, metalness: 1, roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.6 });
  const bandMats: THREE.MeshPhysicalMaterial[] = [];
  const repeaters = cables.map((cb, ci) => {
    const u = 0.075 + ci * 0.012;
    const at = cb.curve.getPointAt(u);
    const tan = cb.curve.getTangentAt(u);
    const g = new THREE.Group();
    g.position.copy(at).add(new THREE.Vector3(0, 0.2, 0));
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tan);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1.9, 12, 40), chrome);
    g.add(body);
    const band = new THREE.MeshPhysicalMaterial({ color: 0xffc160, metalness: 1, roughness: 0.18, emissive: new THREE.Color('#ff9a2e'), emissiveIntensity: 0, envMapIntensity: 1.4 });
    bandMats.push(band);
    [-0.62, 0, 0.62].forEach((y) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.035, 12, 64), band);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = y;
      g.add(ring);
    });
    scene.add(g);
    return { u, group: g };
  });

  // a school of silver fish turning over the line
  const fishGeo = (() => {
    const g = new THREE.SphereGeometry(0.5, 12, 8);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const t = 0.5 - x;
      p.setXYZ(i, x * 0.34, p.getY(i) * 0.1 * (0.4 + t), p.getZ(i) * 0.035 * (0.3 + t));
    }
    g.computeVertexNormals();
    return g;
  })();
  const fishMat = new THREE.MeshPhysicalMaterial({ color: 0xdfe8ec, metalness: 1, roughness: 0.18, envMapIntensity: 1.8 });
  fishMat.onBeforeCompile = (sh) => shaderFog(sh, fogU);
  const fish = new THREE.InstancedMesh(fishGeo, fishMat, FISH);
  fish.frustumCulled = false;
  scene.add(fish);
  const fishM = new THREE.Matrix4();
  const fishQ = new THREE.Quaternion();
  const fishP = new THREE.Vector3();
  const fishN = new THREE.Vector3();
  const fishS = new THREE.Vector3();
  const fishUp = new THREE.Vector3(0, 1, 0);
  const fishLook = new THREE.Matrix4();
  const SCHOOL = new THREE.Vector3(0.6, -8.6, -6);
  const fishAt = (k: number, t: number, out: THREE.Vector3) => {
    const a = t * (0.32 + hash(k, 31) * 0.05) + hash(k, 32) * 6.283;
    const r = 2.1 + hash(k, 33) * 1.6 + Math.sin(t * 0.6 + k) * 0.25;
    out.set(SCHOOL.x + Math.cos(a) * r, SCHOOL.y + (hash(k, 34) - 0.5) * 1.6 + Math.sin(a * 2 + k) * 0.3, SCHOOL.z + Math.sin(a) * r * 1.5);
    return out;
  };

  // beads of light that ride the pulses (they bloom into stars)
  const beadTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.25, 'rgba(255,214,150,0.6)');
    gr.addColorStop(1, 'rgba(255,160,60,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const beads: THREE.Sprite[] = [];
  for (let i = 0; i < PULSES * 2; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: beadTex, color: new THREE.Color(6, 4.2, 2.2), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    s.scale.setScalar(0.55);
    scene.add(s);
    beads.push(s);
  }

  // where the rails lead: a warm glow out in the open water
  const far = { position: fogU.uGlowAt.value };


  // ---- light shafts from the surface: soft ribbons that turn to face the camera around their own axis
  const shaftMat = new THREE.ShaderMaterial({
    uniforms: { uTime: timeU },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vS;
      varying float vD;
      varying float vSeed;
      void main() {
        vec3 c = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec3 axis = (instanceMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
        float w = length((instanceMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
        vec3 side = normalize(cross(normalize(axis), cameraPosition - c));
        float wide = mix(1.0, 2.2, 0.5 - position.y);
        vec3 wp = c + axis * position.y + side * position.x * w * wide;
        vS = position.xy;
        vD = length(cameraPosition - wp);
        vSeed = c.x * 0.37 + c.z * 0.11;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vS;
      varying float vD;
      varying float vSeed;
      void main() {
        float across = exp(-vS.x * vS.x * 14.0);
        float along = smoothstep(-0.32, 0.4, vS.y) * smoothstep(0.5, 0.42, vS.y);
        float flicker = 0.55 + 0.45 * sin(uTime * 0.7 + vSeed * 6.0);
        float near = smoothstep(1.5, 6.0, vD) * exp(-vD * 0.03);
        gl_FragColor = vec4(vec3(0.6, 0.95, 1.0) * across * along * flicker * near * 0.14, 1.0);
      }`,
  });
  const shaftCount = 16;
  const shafts = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1, 1, 1), shaftMat, shaftCount);
  {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.12, 0, 0.2));
    for (let i = 0; i < shaftCount; i++) {
      const w = 0.8 + hash(i, 12) * 2.2;
      m.compose(new THREE.Vector3((hash(i, 13) - 0.5) * 46, -5.6, 12 - hash(i, 14) * 120), q, new THREE.Vector3(w, 22, 1));
      shafts.setMatrixAt(i, m);
    }
  }
  shafts.frustumCulled = false;
  scene.add(shafts);

  // ---- marine snow drifting in the light
  const snowCount = quality.tier === 'low' ? 900 : 2400;
  const snowPos = new Float32Array(snowCount * 3);
  for (let i = 0; i < snowCount; i++) {
    snowPos[i * 3] = (hash(i, 21) - 0.5) * 40;
    snowPos[i * 3 + 1] = BED + hash(i, 22) * 12;
    snowPos[i * 3 + 2] = 12 - hash(i, 23) * 90;
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
  const snow = new THREE.Points(
    snowGeo,
    new THREE.ShaderMaterial({
      uniforms: { uTime: timeU },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        uniform float uTime; varying float vA;
        void main() {
          vec3 p = position;
          p.y += mod(-uTime * 0.12 + position.x * 3.1, 12.0) - 6.0;
          p.x += sin(uTime * 0.3 + position.z) * 0.3;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp(26.0 / -mv.z, 1.0, 7.0);
          vA = exp(-(-mv.z) * 0.05);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          gl_FragColor = vec4(vec3(0.75, 0.95, 0.9) * smoothstep(0.5, 0.0, d) * vA * 0.6, 1.0);
        }`,
    }),
  );
  scene.add(snow);

  scene.environment = bakeEnv(_renderer, (s) => {
    s.add(gradientRoom('#02141a', '#0a4f5e', '#a9f0f2', 1.2));
  });

  // ---- light
  const sunU = new THREE.DirectionalLight(0xbff6ff, 2.1);
  sunU.position.set(6, 30, 8);
  scene.add(sunU, new THREE.HemisphereLight(0x4fb7c7, 0x0b2a2c, 0.9));

  const SHOTS: Shot[] = [
    // Looking straight up at the sun through the surface, where the jewel's white light just was.
    { p: -0.66, cam: [0, -9.6, 16], look: [1.6, -0.2, 13], fov: 50, focus: 11, aperture: 0.02, shift: 0, tall: 0 },
    { p: -0.46, cam: [0.3, -9.4, 15.2], look: [1.8, -0.4, 12.1], fov: 48, focus: 11, aperture: 0.03, shift: 0, tall: 0 },
    { p: -0.26, cam: [2.2, -7.4, 8.2], look: [0.3, -10.4, -4], fov: 38, focus: 11, aperture: 0.16, shift: 0.26, tall: 0.1 },
    { p: 0.02, cam: [2.4, -10.3, 3.2], look: [0.2, -10.9, -8], fov: 36, focus: 7.5, aperture: 0.34, shift: 0.3, tall: 0.12 },
    { p: 0.3, cam: [0.8, -10.9, -14], look: [0, -10.8, -40], fov: 36, focus: 9, aperture: 0.3, shift: 0.28, tall: 0.1 },
    { p: 0.62, cam: [0.4, -9.8, -26], look: [0.4, -10, -90], fov: 34, focus: 60, aperture: 0.08, shift: 0, tall: 0 },
  ];

  const tmp = new THREE.Vector3();
  return {
    name: 'Infrastructure',
    scene,
    camera,
    update(p, time, _dt, aspect) {
      timeU.value = time;
      cables.forEach((cb, ci) => {
        for (let k = 0; k < PULSES; k++) {
          const speed = 9 / cb.length;
          let u = (time * speed + k / PULSES + ci * 0.11) % 1;
          if (cb.dir < 0) u = 1 - u;
          cb.u.value[k] = u;
          cb.curve.getPointAt(Math.min(0.999, Math.max(0.001, u)), tmp);
          pulseU.uPulse.value[ci * PULSES + k].copy(tmp);
          beads[ci * PULSES + k].position.copy(tmp).add(new THREE.Vector3(0, 0.12, 0));
        }
      });
      repeaters.forEach((r, ri) => {
        let g = 0;
        const cb = cables[ri];
        for (let k = 0; k < PULSES; k++) g += Math.exp(-(((cb.u.value[k] - r.u) * cb.length) ** 2) * 0.35);
        bandMats[ri].emissiveIntensity = 0.4 + g * 14;
      });
      for (let k = 0; k < FISH; k++) {
        fishAt(k, time, fishP);
        fishAt(k, time + 0.05, fishN);
        fishLook.lookAt(fishN, fishP, fishUp);
        fishQ.setFromRotationMatrix(fishLook).multiply(new THREE.Quaternion().setFromAxisAngle(fishUp, Math.PI / 2));
        const sc = 0.75 + hash(k, 35) * 0.5;
        fishS.set(sc, sc, sc);
        fish.setMatrixAt(k, fishM.compose(fishP, fishQ, fishS));
      }
      fish.instanceMatrix.needsUpdate = true;
      const s = sampleShots(SHOTS, p);
      frameCamera(camera, s, aspect);
      const hand = toScreen(camera, far.position.x, far.position.y, far.position.z);
      return {
        exposure: 1.04,
        bloom: 1.0,
        sat: 1.16,
        grain: 0.045,
        focus: s.focus,
        aperture: s.aperture,
        hand: [Math.min(0.9, Math.max(0.1, hand[0])), Math.min(0.9, Math.max(0.1, hand[1]))],
        handColor: [1, 0.78, 0.45],
      };
    },
    dispose() {
      beadTex.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh || (o as THREE.Points).isPoints) {
          m.geometry.dispose();
          (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
        }
      });
    },
  };
}
