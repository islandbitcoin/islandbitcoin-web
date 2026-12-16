import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { NOISE } from './glsl';
import { bitcoinShapes } from './island';

// Two brand marks that live in the film's world. The Flash wordmark is built from glossy tubes
// and its bolt is lit by the storm's hero strike. The One Love Bitcoin emblem rises over the
// sunset: an Earth in a ring of fire, a gold ₿ spinning in front, chrome lettering below.

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const backOut = (t: number) => {
  const s = 1.9;
  const u = t - 1;
  return 1 + u * u * ((s + 1) * u + s);
};
const V = (x: number, y: number) => new THREE.Vector3(x, y, 0);
const line = (a: THREE.Vector3, b: THREE.Vector3) => new THREE.LineCurve3(a, b);
const cubic = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => new THREE.CubicBezierCurve3(a, b, c, d);
function path(...curves: THREE.Curve<THREE.Vector3>[]) {
  const p = new THREE.CurvePath<THREE.Vector3>();
  curves.forEach((c) => p.add(c));
  return p;
}

// The scale at which an object `width` wide fills `frac` of what the camera sees at its distance.
function fitScale(obj: THREE.Object3D, camera: THREE.PerspectiveCamera, width: number, frac: number) {
  const d = obj.position.distanceTo(camera.position);
  const seen = 2 * d * Math.tan((camera.fov * Math.PI) / 360) * camera.aspect;
  return (seen * frac) / width;
}

// ---------------------------------------------------------------- Flash

const R = 0.19; // stroke radius, in x-heights

function tube(curve: THREE.Curve<THREE.Vector3>, segs: number, caps: THREE.Vector3[]) {
  const parts: THREE.BufferGeometry[] = [new THREE.TubeGeometry(curve, segs, R, 20, false)];
  for (const c of caps) {
    const s = new THREE.SphereGeometry(R, 20, 14);
    s.translate(c.x, c.y, c.z);
    parts.push(s);
  }
  return mergeGeometries(parts)!;
}

function flashLetters(): THREE.BufferGeometry[] {
  const f = mergeGeometries([
    tube(path(line(V(0.18, 0), V(0.18, 1.15)), cubic(V(0.18, 1.15), V(0.18, 1.52), V(0.32, 1.58), V(0.62, 1.58))), 56, [V(0.18, 0), V(0.62, 1.58)]),
    tube(line(V(0.18, 0.92), V(0.64, 0.92)), 6, [V(0.64, 0.92)]),
  ])!;
  const l = tube(line(V(1.02, 0), V(1.02, 1.58)), 8, [V(1.02, 0), V(1.02, 1.58)]);
  const ring = new THREE.CatmullRomCurve3(
    Array.from({ length: 28 }, (_, i) => {
      const t = (i / 28) * Math.PI * 2;
      return V(1.88 + Math.cos(t) * 0.46, 0.48 + Math.sin(t) * 0.46);
    }),
    true,
  );
  const a = mergeGeometries([new THREE.TubeGeometry(ring, 72, R, 20, true), tube(line(V(2.34, 0), V(2.34, 0.94)), 8, [V(2.34, 0), V(2.34, 0.94)])])!;
  const h = mergeGeometries([
    tube(line(V(3.78, 0), V(3.78, 1.58)), 8, [V(3.78, 0), V(3.78, 1.58)]),
    tube(path(cubic(V(3.78, 0.5), V(3.78, 0.82), V(3.98, 0.96), V(4.22, 0.96)), cubic(V(4.22, 0.96), V(4.48, 0.96), V(4.66, 0.82), V(4.66, 0.5)), line(V(4.66, 0.5), V(4.66, 0))), 56, [
      V(4.66, 0),
    ]),
  ])!;
  return [f, l, a, h];
}

function boltShape() {
  const s = new THREE.Shape();
  const P = [[0.32, 1.14], [0.74, 1.14], [0.52, 0.64], [0.76, 0.64], [0.2, -0.08], [0.38, 0.44], [0.14, 0.44]];
  P.forEach(([x, y], i) => (i ? s.lineTo(2.68 + x, y) : s.moveTo(2.68 + x, y)));
  s.closePath();
  return s;
}

export function createFlashLogo() {
  const group = new THREE.Group();
  const inner = new THREE.Group();
  inner.position.set(-2.4, -0.79, 0);
  group.add(inner);
  const glowU = { value: 0 };
  const sweepU = { value: -2 };

  const letterMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.25 });
  letterMat.onBeforeCompile = (sh) => {
    sh.uniforms.uGlow = glowU;
    sh.uniforms.uSweep = sweepU;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLP;\nuniform float uGlow;\nuniform float uSweep;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= mix(vec3(0.7, 0.96, 0.85), vec3(1.0), smoothstep(-0.15, 0.95, vLP.y));')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float under = 1.0 - smoothstep(-0.2, 0.6, vLP.y);
        float sw = exp(-pow((vLP.x + vLP.y * 0.4 - uSweep) * 2.4, 2.0));
        totalEmissiveRadiance += (vec3(0.16) + vec3(0.35, 1.0, 0.75) * under * 0.55 + vec3(1.0) * sw * 0.8) * uGlow;`,
      );
  };
  const outlineMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: { uOn: glowU },
    vertexShader: /* glsl */ `
      void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position + normal * 0.034, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOn;
      void main() { gl_FragColor = vec4(vec3(0.03, 0.2, 0.14) + vec3(0.1, 0.4, 0.3) * uOn * 0.3, 1.0); }
    `,
  });
  const letters = flashLetters().map((g) => {
    const m = new THREE.Mesh(g, letterMat);
    m.add(new THREE.Mesh(g, outlineMat));
    const box = new THREE.Box3().setFromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute);
    // Scale each letter about its own foot so it pops up from the baseline.
    const pivot = new THREE.Group();
    pivot.position.set((box.min.x + box.max.x) / 2, 0, 0);
    m.position.set(-pivot.position.x, 0, 0);
    pivot.add(m);
    inner.add(pivot);
    return pivot;
  });

  const boltGeo = new THREE.ExtrudeGeometry(boltShape(), { depth: 0.2, bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.06, bevelSegments: 4 });
  boltGeo.translate(0, 0, -0.1);
  const boltMat = new THREE.MeshPhysicalMaterial({ color: '#eaff3d', emissive: '#d8ff20', emissiveIntensity: 0, roughness: 0.25, clearcoat: 1 });
  const shadowMat = new THREE.MeshPhysicalMaterial({ color: '#27c45e', emissive: '#18c454', emissiveIntensity: 0, roughness: 0.3 });
  const bolt = new THREE.Group();
  const boltFront = new THREE.Mesh(boltGeo, boltMat);
  const boltBack = new THREE.Mesh(boltGeo, shadowMat);
  boltBack.position.set(-0.07, -0.08, -0.12);
  bolt.add(boltFront, boltBack);
  inner.add(bolt);

  // A four-point glint at the bolt's tip and a mint glow under the word.
  const glintU = { uOn: { value: 0 }, uTime: { value: 0 } };
  const glint = new THREE.Mesh(
    new THREE.PlaneGeometry(0.9, 0.9),
    new THREE.ShaderMaterial({
      uniforms: glintU,
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uOn; uniform float uTime; varying vec2 vUv;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float star = exp(-abs(p.x) * 26.0) * exp(-abs(p.y) * 3.0) + exp(-abs(p.y) * 26.0) * exp(-abs(p.x) * 3.0);
          float core = exp(-dot(p, p) * 30.0);
          float tw = 0.65 + 0.35 * sin(uTime * 3.1);
          gl_FragColor = vec4(vec3(1.0, 1.0, 0.85) * (star * 0.9 + core * 1.6) * uOn * tw * 2.0, 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  glint.position.set(2.68 + 0.28, 1.2, 0.2);
  inner.add(glint);
  const halo = new THREE.Mesh(
    new THREE.PlaneGeometry(7.6, 2.6),
    new THREE.ShaderMaterial({
      uniforms: { uOn: glowU },
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uOn; varying vec2 vUv;
        void main() {
          vec2 p = (vUv - 0.5) * vec2(2.0, 2.0);
          float g = exp(-(p.x * p.x * 2.6 + p.y * p.y * 7.0)) * (1.0 - smoothstep(0.6, 1.0, abs(p.x))) * (1.0 - smoothstep(0.5, 1.0, abs(p.y)));
          gl_FragColor = vec4(vec3(0.3, 1.0, 0.7) * g * uOn * 0.5, 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  halo.position.set(2.4, 0.15, -0.5);
  inner.add(halo);

  group.visible = false;
  const BASE = 3.3;

  return {
    group,
    update(c: number, time: number, camera: THREE.PerspectiveCamera, flash: number) {
      const appear = smooth(3.42, 3.9, c);
      const leave = smooth(4.6, 4.95, c);
      group.visible = appear > 0.001 && leave < 0.999;
      if (!group.visible) return;
      letters.forEach((p, i) => {
        const t = Math.min(Math.max((c - 3.42 - [0, 0.06, 0.12, 0.2][i]) / 0.28, 0), 1);
        p.scale.setScalar(Math.max(backOut(t), 0.0001));
      });
      // The bolt arrives with the hero strike and catches like neon.
      const drop = smooth(3.5, 3.7, c);
      bolt.position.y = (1 - drop) * 7;
      bolt.scale.setScalar(Math.max(drop, 0.0001));
      const ignite = smooth(3.66, 3.76, c);
      const flick = ignite < 1 ? (Math.sin(time * 53) > -0.2 ? 1 : 0.2) * (Math.sin(time * 31) > -0.5 ? 1 : 0.4) : 1;
      boltMat.emissiveIntensity = (2.6 * ignite * flick + flash * 2) * (1 - leave);
      shadowMat.emissiveIntensity = 1.1 * ignite * flick * (1 - leave);
      glowU.value = appear * (1 - leave);
      glintU.uOn.value = ignite * (1 - leave);
      glintU.uTime.value = time;
      sweepU.value = ((time * 0.55) % 3.4) * 2.6 - 1.6;
      group.position.set(0, 9.6 + 0.16 * Math.sin(time * 0.8) + leave * 7, 0);
      group.lookAt(camera.position);
      group.rotateY(0.12 * Math.sin(time * 0.45));
      group.rotateX(0.04 * Math.sin(time * 0.37));
      const frac = camera.aspect < 1 ? 0.86 : 0.42;
      group.scale.setScalar(BASE * Math.min(1, fitScale(group, camera, BASE * 5.1, frac)));
    },
  };
}

// ---------------------------------------------------------------- One Love Bitcoin

function rrect(p: THREE.Path, x: number, y: number, w: number, h: number, r: number) {
  p.moveTo(x + r, y);
  p.lineTo(x + w - r, y);
  p.absarc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
  p.lineTo(x + w, y + h - r);
  p.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
  p.lineTo(x + r, y + h);
  p.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
  p.lineTo(x, y + r);
  p.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
}
function poly(pts: number[][]) {
  const s = new THREE.Shape();
  pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  return s;
}

// Heavy, slightly extended capitals, enough for ONE LOVE BITCOIN.
function glyph(ch: string, H: number): { w: number; shapes: THREE.Shape[] } {
  const t = 0.24 * H;
  switch (ch) {
    case 'O': {
      const w = 0.86 * H;
      const s = new THREE.Shape();
      rrect(s, 0, 0, w, H, 0.32 * H);
      const hole = new THREE.Path();
      rrect(hole, t, t * 0.85, w - 2 * t, H - 1.7 * t, 0.12 * H);
      s.holes.push(hole);
      return { w, shapes: [s] };
    }
    case 'C': {
      const w = 0.8 * H, r = 0.32 * H, ri = 0.12 * H;
      const s = new THREE.Shape();
      s.moveTo(w, 0);
      s.lineTo(r, 0);
      s.absarc(r, r, r, -Math.PI / 2, -Math.PI, true);
      s.lineTo(0, H - r);
      s.absarc(r, H - r, r, Math.PI, Math.PI / 2, true);
      s.lineTo(w, H);
      s.lineTo(w, H - t);
      s.lineTo(t + ri, H - t);
      s.absarc(t + ri, H - t - ri, ri, Math.PI / 2, Math.PI, false);
      s.lineTo(t, t + ri);
      s.absarc(t + ri, t + ri, ri, Math.PI, Math.PI * 1.5, false);
      s.lineTo(w, t);
      s.closePath();
      return { w, shapes: [s] };
    }
    case 'B': {
      const w = 0.76 * H, rb = 0.28 * H, rt = 0.24 * H, wt = w - 0.06 * H, waist = 0.52 * H;
      const s = new THREE.Shape();
      s.moveTo(0, 0);
      s.lineTo(w - rb, 0);
      s.absarc(w - rb, rb, rb, -Math.PI / 2, 0, false);
      s.lineTo(w, waist - 0.1 * H);
      s.lineTo(w - 0.1 * H, waist);
      s.lineTo(wt, waist + 0.08 * H);
      s.lineTo(wt, H - rt);
      s.absarc(wt - rt, H - rt, rt, 0, Math.PI / 2, false);
      s.lineTo(0, H);
      s.closePath();
      const h1 = new THREE.Path();
      rrect(h1, t, t, w - 2 * t, waist - 1.5 * t, 0.08 * H);
      const h2 = new THREE.Path();
      rrect(h2, t, waist + 0.5 * t, wt - 2 * t, H - waist - 1.5 * t, 0.07 * H);
      s.holes.push(h1, h2);
      return { w, shapes: [s] };
    }
    case 'I':
      return { w: t * 1.05, shapes: [poly([[0, 0], [t * 1.05, 0], [t * 1.05, H], [0, H]])] };
    case 'L': {
      const w = 0.64 * H;
      return { w, shapes: [poly([[0, 0], [w, 0], [w, t], [t, t], [t, H], [0, H]])] };
    }
    case 'T': {
      const w = 0.72 * H;
      return { w, shapes: [poly([[0, H], [w, H], [w, H - t], [w / 2 + t / 2, H - t], [w / 2 + t / 2, 0], [w / 2 - t / 2, 0], [w / 2 - t / 2, H - t], [0, H - t]])] };
    }
    case 'E': {
      const w = 0.64 * H;
      return { w, shapes: [poly([[0, 0], [w, 0], [w, t], [t, t], [t, H / 2 - t / 2], [w * 0.9, H / 2 - t / 2], [w * 0.9, H / 2 + t / 2], [t, H / 2 + t / 2], [t, H - t], [w, H - t], [w, H], [0, H]])] };
    }
    case 'N': {
      const w = 0.78 * H, d = 0.36 * H;
      return { w, shapes: [poly([[0, 0], [t, 0], [t, H - d], [w - t, 0], [w, 0], [w, H], [w - t, H], [w - t, d], [t, H], [0, H]])] };
    }
    case 'V': {
      const w = 0.8 * H;
      return { w, shapes: [poly([[0, H], [w / 2 - t * 0.62, 0], [w / 2 + t * 0.62, 0], [w, H], [w - t * 1.15, H], [w / 2, t * 1.5], [t * 1.15, H]])] };
    }
  }
  return { w: 0.4 * H, shapes: [] };
}

function wordGeometry(text: string) {
  const parts: THREE.BufferGeometry[] = [];
  let x = 0;
  let first = true;
  for (const ch of text) {
    if (ch === ' ') {
      x += 0.36;
      first = true;
      continue;
    }
    const g = glyph(ch, first ? 1 : 0.8);
    first = false;
    if (g.shapes.length) {
      const geo = new THREE.ExtrudeGeometry(g.shapes, { depth: 0.2, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.035, bevelSegments: 3, curveSegments: 10 });
      geo.translate(x, 0, 0);
      parts.push(geo);
    }
    x += g.w + 0.1;
  }
  const geo = mergeGeometries(parts)!;
  geo.applyMatrix4(new THREE.Matrix4().makeShear(0, 0, 0.24, 0, 0, 0)); // x += 0.24 y: an italic lean
  geo.computeBoundingBox();
  const b = geo.boundingBox!;
  geo.translate(-(b.min.x + b.max.x) / 2, 0, -0.1);
  geo.computeVertexNormals();
  return { geo, width: b.max.x - b.min.x };
}

export function createOneLove() {
  const group = new THREE.Group();
  const RG = 1.15; // globe radius
  const onU = { value: 0 };
  const timeU = { value: 0 };
  const earthU = { value: null as THREE.Texture | null };
  const hasU = { value: 0 };

  // The Earth: NASA's Blue Marble with drifting cloud bands, front-lit by its own ring of fire.
  const globe = new THREE.Mesh(
    new THREE.SphereGeometry(RG, 72, 48),
    new THREE.ShaderMaterial({
      uniforms: { uEarth: earthU, uHas: hasU, uTime: timeU, uOn: onU },
      vertexShader: /* glsl */ `
        varying vec3 vN; varying vec3 vV; varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal);
          vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        #define FBM_OCTAVES 4
        ${NOISE}
        uniform sampler2D uEarth; uniform float uHas; uniform float uTime; uniform float uOn;
        varying vec3 vN; varying vec3 vV; varying vec2 vUv;
        void main() {
          vec3 base = uHas > 0.5 ? texture2D(uEarth, vUv).rgb : mix(vec3(0.02, 0.08, 0.3), vec3(0.08, 0.3, 0.1), step(0.56, fbm(vUv * vec2(9.0, 4.5))));
          float cl = smoothstep(0.52, 0.82, fbm(vec2(vUv.x * 10.0 + uTime * 0.012, vUv.y * 6.0)) * (0.7 + 0.5 * sin(vUv.y * 18.0)));
          base = mix(base, base * vec3(0.75, 0.95, 1.35), 0.6) * 1.6;
          vec3 col = mix(base, vec3(1.0), cl * 0.7);
          float ndv = max(dot(vN, vV), 0.0);
          col *= 0.5 + 0.6 * max(dot(vN, normalize(vec3(-0.35, 0.45, 1.0))), 0.0);
          float fres = pow(1.0 - ndv, 2.4);
          col += vec3(0.25, 0.5, 1.0) * fres * 0.9;
          col += vec3(1.0, 0.42, 0.1) * pow(1.0 - ndv, 5.0) * 2.2;
          gl_FragColor = vec4(col * uOn, 1.0);
        }`,
    }),
  );
  globe.rotation.z = 0.41;
  const earthSpin = new THREE.Group();
  earthSpin.add(globe);
  group.add(earthSpin);

  // The ring of fire: a camera-facing band of flame hugging the limb.
  const fire = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: { uTime: timeU, uOn: onU, uR: { value: RG } },
      vertexShader: /* glsl */ `
        uniform float uR;
        varying vec2 vP;
        void main() {
          vP = position.xy * 1.9;
          vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          mv.xy += position.xy * uR * 1.9;
          mv.z -= uR * 0.2;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        #define FBM_OCTAVES 4
        ${NOISE}
        uniform float uTime; uniform float uOn;
        varying vec2 vP;
        void main() {
          float r = length(vP);
          float a = atan(vP.y, vP.x);
          vec2 q = vec2(cos(a), sin(a));
          float n = fbm(q * 2.2 + vec2(0.0, -uTime * 0.9) + r * 2.0);
          float n2 = fbm(q * 5.0 + vec2(uTime * 0.6, -uTime * 2.1) + r * 4.5);
          float tongue = 1.0 + 0.55 * n + 0.35 * n2;
          float band = smoothstep(tongue * 1.18, 0.98, r) * smoothstep(0.9, 1.0, r);
          float heat = band * (0.55 + 0.9 * n2);
          vec3 col = mix(vec3(0.9, 0.16, 0.02), vec3(1.0, 0.62, 0.16), smoothstep(0.15, 0.7, heat));
          col = mix(col, vec3(1.0, 0.94, 0.75), smoothstep(0.75, 1.15, heat));
          float smoke = smoothstep(1.7, 1.1, r) * smoothstep(1.0, 1.25, r) * fbm(q * 3.0 + r * 3.0 - uTime * 0.4) * 0.25;
          gl_FragColor = vec4((col * heat * 3.2 + vec3(1.0, 0.35, 0.08) * smoke) * uOn, 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  fire.renderOrder = 8;
  fire.frustumCulled = false;
  group.add(fire);

  // The gold ₿, spinning.
  const coinGeo = new THREE.ExtrudeGeometry(bitcoinShapes(), { depth: 14, bevelEnabled: true, bevelThickness: 3.5, bevelSize: 2.6, bevelSegments: 5, curveSegments: 24 });
  coinGeo.center();
  const coinMat = new THREE.MeshPhysicalMaterial({ color: '#ffb52e', metalness: 1, roughness: 0.2, clearcoat: 0.7, clearcoatRoughness: 0.08, emissive: '#ff8a00', emissiveIntensity: 0.3, envMapIntensity: 1.4 });
  const coin = new THREE.Mesh(coinGeo, coinMat);
  const cs = (RG * 1.62) / 132;
  coin.scale.set(cs, cs, cs);
  const coinSpin = new THREE.Group();
  coinSpin.position.set(0, RG * 0.2, RG * 0.95);
  coinSpin.rotation.z = -0.12;
  coinSpin.add(coin);
  group.add(coinSpin);

  // ONE LOVE BITCOIN in chrome, set across the bottom of the globe.
  const { geo: wordGeo, width: wordW } = wordGeometry('ONE LOVE BITCOIN');
  const sweepU = { value: -3 };
  const chrome = new THREE.MeshPhysicalMaterial({ color: '#eef1f6', metalness: 1, roughness: 0.14, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.6 });
  chrome.onBeforeCompile = (sh) => {
    sh.uniforms.uSweep = sweepU;
    sh.uniforms.uOn = onU;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLP;\nuniform float uSweep;\nuniform float uOn;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float sw = exp(-pow((vLP.x + vLP.y * 0.5 - uSweep) * 1.6, 2.0));
        totalEmissiveRadiance += (vec3(0.14, 0.14, 0.16) + vec3(1.0, 0.9, 0.75) * sw * 1.1) * uOn;`,
      );
  };
  const word = new THREE.Mesh(wordGeo, chrome);
  const ws = (RG * 3.9) / wordW;
  word.scale.set(ws, ws, ws * 1.4);
  word.position.set(0, -RG * 1.2, RG * 1.2);
  word.rotation.x = -0.18;
  group.add(word);

  group.visible = false;
  new THREE.TextureLoader().load('textures/earth.jpg', (t) => {
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    earthU.value = t;
    hasU.value = 1;
  });
  const anchor = new THREE.Vector3(-28.2, 2.15, 4.0);

  return {
    group,
    update(c: number, time: number, camera: THREE.PerspectiveCamera) {
      const appear = smooth(4.55, 4.95, c);
      const leave = smooth(5.4, 5.72, c);
      group.visible = appear > 0.001 && leave < 0.999;
      if (!group.visible) return;
      const k = appear * (1 - leave);
      onU.value = k;
      timeU.value = time;
      sweepU.value = ((time * 0.4) % 3.0) * 9.0 - 9.0;
      earthSpin.rotation.y = time * 0.16 + c * 1.2;
      // The coin spins like the original title card: full turns, easing through each face.
      const turn = time * 0.42;
      const f = turn - Math.floor(turn);
      coin.rotation.y = (Math.floor(turn) + f * f * (3 - 2 * f)) * Math.PI * 2;
      group.position.copy(anchor);
      group.position.y += (1 - appear) * -2.2 + leave * 2.5 + 0.06 * Math.sin(time * 0.7) + (camera.aspect < 1 ? 2.4 : 0);
      group.lookAt(camera.position);
      // As large as the frame allows: the emblem is this scene's hero, on a phone too.
      const s = Math.max(k, 0.0001) * Math.min(camera.aspect < 1 ? 2.4 : 1.32, fitScale(group, camera, RG * 4.2, 0.9));
      group.scale.setScalar(s);
    },
  };
}
