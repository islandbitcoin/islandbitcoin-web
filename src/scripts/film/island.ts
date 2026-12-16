import * as THREE from 'three';
import { NOISE, SKY, SKY_UNIFORMS } from './glsl';

// The island is a ring of polished gold (an atoll). Its lagoon is clear water over a gold
// floor with a bitcoin set into it. From the side the lagoon mirrors the sky; from above,
// Fresnel makes the water clear and the coin shows. The ring itself reads as a coin's rim.

export const RING_R = 12;
const TAU = Math.PI * 2;

export function ringCenter(th: number) {
  return RING_R + 0.55 * Math.sin(2 * th + 1.3) + 0.35 * Math.sin(3 * th + 0.4) + 0.18 * Math.sin(5 * th + 2.1);
}
function ringWidth(th: number) {
  return 2.7 + 0.55 * Math.sin(2 * th + 2.2) + 0.3 * Math.sin(4 * th + 0.7);
}
export function crestHeight(th: number) {
  return 1.05 + 0.38 * Math.sin(th + 0.3) + 0.26 * Math.sin(3 * th + 1.9) + 0.12 * Math.sin(7 * th + 0.5);
}
const BOTTOM = -1.7;

function profile(t: number) {
  // 1 on the crest, easing down to 0 past the edge.
  const x = Math.min(Math.max((t - 0.12) / 1.05, 0), 1);
  const s = x * x * (3 - 2 * x);
  return Math.pow(1 - s, 1.25);
}

export function islandHeight(r: number, th: number) {
  const rc = ringCenter(th);
  const w = ringWidth(th);
  const d = r - rc;
  const t = d > 0 ? d / (w * 0.78) : -d / (w * 1.18);
  const p = profile(t);
  const H = crestHeight(th);
  const hills = 0.22 * Math.pow(Math.max(Math.sin(th * 5 + 0.8), 0), 6) + 0.16 * Math.pow(Math.max(Math.sin(th * 3 - 1.1), 0), 8);
  return { h: BOTTOM + (H + hills - BOTTOM) * p, crest: p };
}

// Where the waterline sits, per angle: [outer radius, inner radius]. Ocean and lagoon shaders
// read this as a texture for shore foam and the shallow reef shelf.
function waterline(th: number): [number, number] {
  const rc = ringCenter(th);
  let outer = rc;
  for (let r = rc; r < rc + 8; r += 0.02) {
    if (islandHeight(r, th).h < 0) { outer = r; break; }
  }
  let inner = rc;
  for (let r = rc; r > rc - 8; r -= 0.02) {
    if (islandHeight(r, th).h < 0) { inner = r; break; }
  }
  return [outer, inner];
}

export function makeShoreTexture(): THREE.DataTexture {
  const N = 512;
  const data = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    const th = (i / N) * TAU - Math.PI;
    const [o, inn] = waterline(th);
    data[i * 4] = Math.round(((o - 8) / 12) * 255);
    data[i * 4 + 1] = Math.round(((inn - 4) / 12) * 255);
    data[i * 4 + 2] = 0;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, N, 1, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export const SHORE_GLSL = /* glsl */ `
uniform sampler2D uShore;
vec2 shoreRadii(vec2 xz) {
  float u = atan(xz.y, xz.x) / 6.2831853 + 0.5;
  vec2 s = texture2D(uShore, vec2(u, 0.5)).rg;
  return vec2(8.0 + s.r * 12.0, 4.0 + s.g * 12.0);
}
`;

function buildRingGeometry() {
  const radial = 84;
  const angular = 520;
  const r0 = 7.4;
  const r1 = 16.8;
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const crest: number[] = [];
  const copper = new THREE.Color('#e3a066');
  const gold = new THREE.Color('#ffffff');
  const c = new THREE.Color();
  for (let j = 0; j <= angular; j++) {
    const th = (j / angular) * TAU;
    for (let i = 0; i <= radial; i++) {
      const r = r0 + (r1 - r0) * (i / radial);
      const { h, crest: cr } = islandHeight(r, th);
      pos.push(Math.cos(th) * r, h, Math.sin(th) * r);
      uv.push((j / angular) * 28, (i / radial) * 3);
      const k = THREE.MathUtils.smoothstep(h, -0.35, 0.55);
      c.copy(copper).lerp(gold, k);
      col.push(c.r, c.g, c.b);
      crest.push(cr);
    }
  }
  const idx: number[] = [];
  const row = radial + 1;
  for (let j = 0; j < angular; j++) {
    for (let i = 0; i < radial; i++) {
      const a = j * row + i;
      const b = (j + 1) * row + i;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('crest', new THREE.Float32BufferAttribute(crest, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Seam: average normals where the ring closes so the join is invisible.
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i <= radial; i++) {
    const a = i;
    const b = angular * row + i;
    const nx = (n.getX(a) + n.getX(b)) / 2, ny = (n.getY(a) + n.getY(b)) / 2, nz = (n.getZ(a) + n.getZ(b)) / 2;
    const l = Math.hypot(nx, ny, nz) || 1;
    n.setXYZ(a, nx / l, ny / l, nz / l);
    n.setXYZ(b, nx / l, ny / l, nz / l);
  }
  return g;
}

// A soft "hammered and polished" normal map, made once on a canvas.
function makeNormalMap(size = 256): THREE.Texture {
  const h = new Float32Array(size * size);
  const pts: Array<[number, number, number]> = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 70; i++) pts.push([rnd() * size, rnd() * size, 8 + rnd() * 14]);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0;
      for (const [px, py, r] of pts) {
        for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
          const dx = x - (px + ox * size), dy = y - (py + oy * size);
          const d2 = (dx * dx + dy * dy) / (r * r);
          if (d2 < 1) v += (1 - d2) * (1 - d2);
        }
      }
      h[y * size + x] = v;
    }
  }
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = h[y * size + ((x - 1 + size) % size)], r = h[y * size + ((x + 1) % size)];
      const u = h[((y - 1 + size) % size) * size + x], d = h[((y + 1) % size) * size + x];
      let nx = (l - r) * 1.2, ny = (u - d) * 1.2, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const o = (y * size + x) * 4;
      data[o] = (nx * 0.5 + 0.5) * 255;
      data[o + 1] = (ny * 0.5 + 0.5) * 255;
      data[o + 2] = (nz * 0.5 + 0.5) * 255;
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// The bitcoin mark, drawn as a shape (classic proportions, 14 degree tilt applied later).
function bitcoinShapes(): THREE.Shape[] {
  const b = new THREE.Shape();
  b.moveTo(0, 0);
  b.lineTo(57, 0);
  b.bezierCurveTo(96, 0, 96, 57, 61, 57);
  b.bezierCurveTo(88, 60, 88, 100, 52, 100);
  b.lineTo(0, 100);
  b.lineTo(0, 0);
  const top = new THREE.Path();
  top.moveTo(26, 66);
  top.lineTo(48, 66);
  top.bezierCurveTo(62, 66, 62, 86, 48, 86);
  top.lineTo(26, 86);
  top.lineTo(26, 66);
  const bottom = new THREE.Path();
  bottom.moveTo(26, 14);
  bottom.lineTo(54, 14);
  bottom.bezierCurveTo(71, 14, 71, 44, 54, 44);
  bottom.lineTo(26, 44);
  bottom.lineTo(26, 14);
  b.holes.push(top, bottom);
  const bar = (x: number, y: number) => {
    const s = new THREE.Shape();
    s.moveTo(x, y);
    s.lineTo(x + 11, y);
    s.lineTo(x + 11, y + 17);
    s.lineTo(x, y + 17);
    s.lineTo(x, y);
    return s;
  };
  // Small overlap with the body so the bars read as one piece.
  return [b, bar(14, 99), bar(37, 99), bar(14, -16), bar(37, -16)];
}

const CAUSTIC_GLSL = /* glsl */ `
uniform float uCaust;
uniform float uCoinGlow;
uniform vec3 uCoinColor;
uniform float uCTime;
varying vec3 vWPos;
float causticPattern(vec2 p, float t) {
  vec2 q = p * 0.42;
  float c = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    q += vec2(sin(t * 0.55 + fi * 1.7 + q.y * 1.2), cos(t * 0.45 - fi * 2.3 + q.x * 1.05)) * 0.55;
    c += abs(sin(q.x * 2.0 + t * 0.9) + sin(q.y * 1.8 - t * 0.7));
  }
  c = 1.0 - c / 6.0;
  return pow(clamp(c, 0.0, 1.0), 7.0);
}
`;

function causticMaterial(params: THREE.MeshPhysicalMaterialParameters, uniforms: Record<string, THREE.IUniform>, isCoin: boolean) {
  const m = new THREE.MeshPhysicalMaterial(params);
  // Both users share this closure's source text, so give each its own program cache key.
  m.customProgramCacheKey = () => (isCoin ? 'ib-coin' : 'ib-floor');
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + CAUSTIC_GLSL)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float cp = causticPattern(vWPos.xz, uCTime);
        totalEmissiveRadiance += vec3(0.7, 1.0, 0.92) * cp * uCaust * 0.42;
        ${isCoin ? 'totalEmissiveRadiance += uCoinColor * uCoinGlow * (0.55 + 0.45 * cp);' : 'totalEmissiveRadiance += uCoinColor * uCoinGlow * 0.06;'}`,
      );
    if (isCoin) {
      // The coin is drawn after the water's tint pass, so it fades by the water's Fresnel here:
      // from the side the surface mirrors the sky and the coin disappears; from above it shines.
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>
        vec3 Vw = normalize(cameraPosition - vWPos);
        float Fw = 0.02 + 0.98 * pow(clamp(1.0 - Vw.y, 0.0, 1.0), 5.0);
        gl_FragColor.rgb *= vec3(0.86, 0.97, 1.0) * (1.0 - Fw);`,
      );
    }
  };
  return m;
}

export interface Island {
  group: THREE.Group;
  ringMaterial: THREE.MeshPhysicalMaterial;
  floorMaterial: THREE.MeshPhysicalMaterial;
  coinMaterial: THREE.MeshPhysicalMaterial;
  lagoonMul: THREE.ShaderMaterial;
  lagoonAdd: THREE.ShaderMaterial;
  shore: THREE.DataTexture;
  occluder: THREE.Mesh;
  update(s: { islandGlow: number; lagoonGlow: number; caustics: number; coin: number; time: number; electric: number; sunUp: number }): void;
}

export function createIsland(sky: Record<string, THREE.IUniform>, refl: { tex: THREE.IUniform; matrix: THREE.IUniform; on: THREE.IUniform }, quality: { octaves: number }): Island {
  const group = new THREE.Group();
  const shore = makeShoreTexture();

  // --- the ring
  const ringGeo = buildRingGeometry();
  const glowU = { value: 0 };
  const glowColor = { value: new THREE.Color('#ffb24a') };
  const ringMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#ffdd8e'),
    metalness: 1,
    roughness: 0.13,
    clearcoat: 0.55,
    clearcoatRoughness: 0.06,
    vertexColors: true,
    normalMap: makeNormalMap(),
    normalScale: new THREE.Vector2(0.1, 0.1),
    envMapIntensity: 1.15,
  });
  ringMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uIslandGlow = glowU;
    shader.uniforms.uGlowColor = glowColor;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float crest;\nvarying float vCrest;\nvarying float vH;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCrest = crest;\nvH = position.y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uIslandGlow;\nuniform vec3 uGlowColor;\nvarying float vCrest;\nvarying float vH;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float line = smoothstep(0.86, 0.985, vCrest);
        float shoreline = smoothstep(0.35, 0.0, abs(vH - 0.05));
        totalEmissiveRadiance += uGlowColor * uIslandGlow * (line * 1.6 + shoreline * 0.25);`,
      );
  };
  const ring = new THREE.Mesh(ringGeo, ringMaterial);
  ring.layers.enable(1);
  group.add(ring);

  // --- lagoon floor and the coin
  const causticU: Record<string, THREE.IUniform> = {
    uCaust: { value: 0.5 },
    uCoinGlow: { value: 0 },
    uCoinColor: { value: new THREE.Color('#ffb511').multiplyScalar(1.6) },
    uCTime: { value: 0 },
  };
  const floorMaterial = causticMaterial(
    { color: new THREE.Color('#9fe0d8'), metalness: 0.1, roughness: 0.7, envMapIntensity: 0.5 },
    causticU,
    false,
  );
  const floor = new THREE.Mesh(new THREE.CircleGeometry(11.2, 96), floorMaterial);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -1.05;
  floor.layers.enable(1);
  group.add(floor);

  const coinMaterial = causticMaterial(
    { color: new THREE.Color('#ffcf73'), metalness: 1, roughness: 0.16, clearcoat: 0.6, clearcoatRoughness: 0.05, envMapIntensity: 1.2 },
    causticU,
    true,
  );
  const coinGeo = new THREE.ExtrudeGeometry(bitcoinShapes(), {
    depth: 9,
    bevelEnabled: true,
    bevelThickness: 2.4,
    bevelSize: 2.2,
    bevelSegments: 4,
    curveSegments: 18,
  });
  coinGeo.center();
  const coin = new THREE.Mesh(coinGeo, coinMaterial);
  const s = 9.2 / 132;
  coin.scale.set(s, s, s);
  coin.rotation.order = 'YXZ';
  coin.rotation.x = -Math.PI / 2;
  coin.rotation.y = 0;
  coin.rotation.z = -0.24; // the logo's tilt
  coin.position.set(0, -1.05 + (9 * s) / 2 + 0.05, 0.4);
  coin.layers.enable(1);
  // Drawn between the water's tint and its surface passes (see causticMaterial).
  coinMaterial.transparent = true;
  coinMaterial.depthWrite = true;
  coin.renderOrder = 2.5;
  group.add(coin);

  // --- lagoon water: a multiply pass (absorption) then an additive pass (reflection, glints)
  const lagoonUniforms: Record<string, THREE.IUniform> = {
    ...sky,
    uShore: { value: shore },
    uReflTex: refl.tex,
    uReflMatrix: refl.matrix,
    uReflOn: refl.on,
    uLagoonGlow: { value: 0 },
    uShallow: { value: new THREE.Color('#26c7d2') },
    uElectric: { value: 0 },
    uSunUp: { value: 1 },
  };
  const lagoonVert = /* glsl */ `
    uniform mat4 uReflMatrix;
    varying vec3 vW;
    varying vec4 vRefl;
    void main() {
      vec4 w = modelMatrix * vec4(position, 1.0);
      vW = w.xyz;
      vRefl = uReflMatrix * w;
      gl_Position = projectionMatrix * viewMatrix * w;
    }
  `;
  const lagoonCommon = /* glsl */ `
    #define FBM_OCTAVES ${quality.octaves}
    ${SKY_UNIFORMS}
    ${NOISE}
    ${SKY}
    ${SHORE_GLSL}
    uniform sampler2D uReflTex;
    uniform float uReflOn;
    uniform float uLagoonGlow;
    uniform vec3 uShallow;
    uniform float uElectric;
    uniform float uSunUp;
    varying vec3 vW;
    varying vec4 vRefl;
    vec3 lagoonNormal(vec2 p) {
      float t = uTime;
      vec2 g = vec2(0.0);
      g += vec2(0.8, 0.6) * cos(dot(p, vec2(0.8, 0.6)) * 1.7 + t * 1.3) * 0.05;
      g += vec2(-0.5, 0.86) * cos(dot(p, vec2(-0.5, 0.86)) * 2.6 + t * 1.7) * 0.035;
      g += vec2(0.2, -0.98) * cos(dot(p, vec2(0.2, -0.98)) * 4.1 + t * 2.3) * 0.02;
      g += vec2(-0.93, -0.36) * cos(dot(p, vec2(-0.93, -0.36)) * 6.3 + t * 2.9) * 0.012;
      return normalize(vec3(-g.x, 1.0, -g.y));
    }
  `;
  const lagoonMul = new THREE.ShaderMaterial({
    uniforms: lagoonUniforms,
    vertexShader: lagoonVert,
    fragmentShader: /* glsl */ `
      ${lagoonCommon}
      void main() {
        vec3 N = lagoonNormal(vW.xz);
        vec3 V = normalize(cameraPosition - vW);
        float F = 0.02 + 0.98 * pow(clamp(1.0 - dot(N, V), 0.0, 1.0), 5.0);
        // Light that makes it down and back up through clear tropical water.
        vec3 trans = mix(vec3(1.0), uShallow * 1.1 + 0.08, 0.5);
        trans = clamp(trans, 0.0, 1.0) * (1.0 - F);
        gl_FragColor = vec4(trans, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.ZeroFactor,
  });
  const lagoonAdd = new THREE.ShaderMaterial({
    uniforms: lagoonUniforms,
    vertexShader: lagoonVert,
    fragmentShader: /* glsl */ `
      ${lagoonCommon}
      void main() {
        vec3 N = lagoonNormal(vW.xz);
        vec3 V = normalize(cameraPosition - vW);
        float F = 0.02 + 0.98 * pow(clamp(1.0 - dot(N, V), 0.0, 1.0), 5.0);
        vec3 R = reflect(-V, N);
        R.y = abs(R.y);
        vec3 refl = skyColor(R, 1.0);
        if (uReflOn > 0.5) {
          vec4 rc = vRefl;
          rc.xy += N.xz * 0.35 * rc.w * 0.12;
          vec4 ro = texture2DProj(uReflTex, rc);
          refl = refl * (1.0 - ro.a) + ro.rgb;
        }
        float sv = sunVisibility();
        float spec = pow(max(dot(R, uSunDir), 0.0), 600.0) * 40.0 * sv;
        vec3 scatter = uShallow * (0.04 + 0.1 * uSunUp);
        // Thin bright ring where the lagoon meets the beach.
        vec2 sr = shoreRadii(vW.xz);
        float rr = length(vW.xz);
        float foam = smoothstep(sr.y - 0.9, sr.y + 0.05, rr) * (0.5 + 0.5 * vnoise(vW.xz * 3.0 + uTime * 0.6));
        vec3 glow = mix(vec3(1.0, 0.72, 0.25), vec3(0.45, 0.85, 1.0), uElectric) * uLagoonGlow * 0.35;
        vec3 col = refl * F + uSunColor * spec + scatter * (1.0 - F) + foam * (0.25 + 0.75 * uSunUp) * 0.5 + glow * (1.0 - F);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const lagoonGeo = new THREE.CircleGeometry(11, 128);
  lagoonGeo.rotateX(-Math.PI / 2);
  const lagoon1 = new THREE.Mesh(lagoonGeo, lagoonMul);
  const lagoon2 = new THREE.Mesh(lagoonGeo, lagoonAdd);
  lagoon1.renderOrder = 2;
  lagoon2.renderOrder = 3;
  group.add(lagoon1, lagoon2);

  // A black twin of the ring for the light-shaft occlusion pass.
  const occluder = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0x000000 }));

  return {
    group,
    ringMaterial,
    floorMaterial,
    coinMaterial,
    lagoonMul,
    lagoonAdd,
    shore,
    occluder,
    update(st) {
      glowU.value = st.islandGlow;
      causticU.uCaust.value = st.caustics;
      causticU.uCoinGlow.value = st.coin;
      causticU.uCTime.value = st.time;
      (causticU.uCoinColor.value as THREE.Color).set(st.electric > 0.5 ? '#8fd8ff' : '#ffb511').multiplyScalar(1.6);
      lagoonUniforms.uLagoonGlow.value = st.lagoonGlow;
      lagoonUniforms.uElectric.value = st.electric;
      lagoonUniforms.uSunUp.value = st.sunUp;
    },
  };
}
