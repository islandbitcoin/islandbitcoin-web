import * as THREE from 'three';
import { BEACON_ANGLES } from './timeline';
import { ringCenter, islandHeight } from './island';

let seed = 1337;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const gauss = () => (rnd() + rnd() + rnd() - 1.5) / 1.5;

function streakQuad() {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, -0.5, 0, 1, -0.5, 0, 1, 0.5, 0, 0, 0.5, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

// ---------------------------------------------------------------------------------------------
// The loop: thousands of sats flowing in a closed circle around the island.

export function createSats(count: number) {
  const g = streakQuad();
  const seeds = new Float32Array(count * 4);
  const sizes = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    seeds[i * 4] = rnd();
    seeds[i * 4 + 1] = gauss() * 1.1;
    seeds[i * 4 + 2] = gauss() * 0.75;
    seeds[i * 4 + 3] = rnd();
    sizes[i] = 0.045 + Math.pow(rnd(), 4) * 0.16;
  }
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  g.setAttribute('aSize', new THREE.InstancedBufferAttribute(sizes, 1));
  g.instanceCount = count;
  const uniforms = {
    uPhase: { value: 0 },
    uVis: { value: 0 },
    uElectric: { value: 0 },
    uR: { value: 16.2 },
    uY: { value: 2.4 },
    uTrail: { value: 0.11 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      attribute float aSize;
      uniform float uPhase;
      uniform float uR;
      uniform float uY;
      uniform float uTrail;
      varying float vAlong;
      varying float vAcross;
      varying float vHue;
      vec3 pathAt(float th) {
        float r = uR + aSeed.y + 0.55 * sin(th * 3.0 + aSeed.x * 40.0);
        float y = uY + aSeed.z + 0.42 * sin(th * 4.0 + aSeed.x * 23.0);
        return vec3(cos(th) * r, y, sin(th) * r);
      }
      void main() {
        float sp = 0.55 + aSeed.w * 0.9;
        float th = aSeed.x * 6.2831853 + uPhase * sp;
        vec3 head = pathAt(th);
        vec3 tail = pathAt(th - uTrail * sp);
        vec3 base = mix(tail, head, position.x);
        vec3 tang = normalize(head - tail + vec3(1e-5));
        vec3 vd = normalize(cameraPosition - base);
        vec3 side = normalize(cross(tang, vd));
        float w = aSize * mix(0.3, 1.0, position.x);
        vAlong = position.x;
        vAcross = position.y * 2.0;
        vHue = aSeed.w;
        gl_Position = projectionMatrix * viewMatrix * vec4(base + side * position.y * w, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uVis;
      uniform float uElectric;
      varying float vAlong;
      varying float vAcross;
      varying float vHue;
      void main() {
        float across = 1.0 - smoothstep(0.0, 1.0, abs(vAcross));
        float a = across * pow(clamp(vAlong, 0.0, 1.0), 1.7);
        vec3 gold = mix(vec3(1.0, 0.55, 0.12), vec3(1.0, 0.85, 0.5), vHue);
        vec3 elec = mix(vec3(0.3, 0.7, 1.0), vec3(0.85, 0.95, 1.0), vHue);
        vec3 c = mix(gold, elec, uElectric);
        float head = pow(clamp(vAlong, 0.0, 1.0), 12.0) * 3.5;
        gl_FragColor = vec4(c * a * (1.0 + head) * uVis * 2.4, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  mesh.layers.enable(1);
  mesh.renderOrder = 5;
  let phase = 0;
  return {
    mesh,
    update(dt: number, vis: number, speed: number, electric: number) {
      phase += dt * speed;
      uniforms.uPhase.value = phase;
      uniforms.uVis.value = vis;
      uniforms.uElectric.value = electric;
      mesh.visible = vis > 0.005;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Rain: streaks in a box that travels with the camera.

export function createRain(count: number) {
  const g = streakQuad();
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    seeds[i * 4] = rnd();
    seeds[i * 4 + 1] = rnd();
    seeds[i * 4 + 2] = rnd();
    seeds[i * 4 + 3] = rnd();
  }
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  g.instanceCount = count;
  const uniforms = {
    uTime: { value: 0 },
    uRain: { value: 0 },
    uFlash: { value: 0 },
    uBox: { value: new THREE.Vector3(60, 40, 60) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime;
      uniform vec3 uBox;
      varying float vAlong;
      varying float vAcross;
      varying float vFade;
      void main() {
        vec3 vel = vec3(-6.0, -34.0 - aSeed.w * 10.0, 3.0);
        vec3 p = aSeed.xyz * uBox + vel * uTime;
        p = cameraPosition + mod(p - cameraPosition + uBox * 0.5, uBox) - uBox * 0.5;
        vec3 dir = normalize(vel);
        float len = 1.1 + aSeed.w * 0.8;
        vec3 base = p + dir * len * position.x;
        vec3 vd = normalize(cameraPosition - base);
        vec3 side = normalize(cross(dir, vd));
        vAlong = position.x;
        vAcross = position.y * 2.0;
        float d = length(p - cameraPosition);
        vFade = smoothstep(2.0, 6.0, d) * (1.0 - smoothstep(18.0, 30.0, d));
        gl_Position = projectionMatrix * viewMatrix * vec4(base + side * position.y * 0.022, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uRain;
      uniform float uFlash;
      varying float vAlong;
      varying float vAcross;
      varying float vFade;
      void main() {
        float a = (1.0 - abs(vAcross)) * sin(vAlong * 3.14159) * vFade;
        gl_FragColor = vec4(vec3(0.62, 0.68, 0.8) * a * uRain * (0.22 + uFlash * 2.5), 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return {
    mesh,
    update(time: number, rain: number, flash: number) {
      uniforms.uTime.value = time;
      uniforms.uRain.value = rain;
      uniforms.uFlash.value = flash;
      mesh.visible = rain > 0.01;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Lightning: a branching bolt with real weight, a flash that lights the island, the clouds
// and the sea, and a shockwave across the water. At most two flashes per strike, strikes
// seconds apart (well under three flashes in any second).

type P3 = [number, number, number];

function boltPath(a: P3, b: P3, rough: number, levels: number): P3[] {
  let pts: P3[] = [a, b];
  let disp = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * rough;
  for (let l = 0; l < levels; l++) {
    const next: P3[] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i];
      const q = pts[i + 1];
      const m: P3 = [(p[0] + q[0]) / 2 + (rnd() - 0.5) * disp, (p[1] + q[1]) / 2 + (rnd() - 0.5) * disp * 0.3, (p[2] + q[2]) / 2 + (rnd() - 0.5) * disp];
      next.push(m, q);
    }
    pts = next;
    disp *= 0.56;
  }
  return pts;
}

function boltGeometry(from: P3, to: P3, branches: number) {
  const lines: Array<{ pts: P3[]; w: number; i: number; t0: number; t1: number }> = [];
  const main = boltPath(from, to, 0.22, 7);
  lines.push({ pts: main, w: 1, i: 1, t0: 0, t1: 1 });
  for (let b = 0; b < branches; b++) {
    const k = Math.floor((0.12 + rnd() * 0.6) * (main.length - 1));
    const s = main[k];
    const remaining = s[1] - to[1];
    const len = remaining * (0.25 + rnd() * 0.35);
    const ang = rnd() * Math.PI * 2;
    const e: P3 = [s[0] + Math.cos(ang) * len * 0.55, s[1] - len, s[2] + Math.sin(ang) * len * 0.55];
    const t0 = k / (main.length - 1);
    lines.push({ pts: boltPath(s, e, 0.3, 5), w: 0.42, i: 0.5, t0, t1: t0 + 0.25 });
  }
  const pos: number[] = [];
  const next: number[] = [];
  const side: number[] = [];
  const wid: number[] = [];
  const tt: number[] = [];
  const inten: number[] = [];
  const idx: number[] = [];
  let base = 0;
  for (const L of lines) {
    const n = L.pts.length;
    for (let i = 0; i < n; i++) {
      const p = L.pts[i];
      const q = i < n - 1 ? L.pts[i + 1] : [2 * p[0] - L.pts[i - 1][0], 2 * p[1] - L.pts[i - 1][1], 2 * p[2] - L.pts[i - 1][2]];
      const f = i / (n - 1);
      const taper = L.w < 1 ? 1 - f * 0.85 : 1 - f * 0.25;
      for (const sd of [-1, 1]) {
        pos.push(p[0], p[1], p[2]);
        next.push(q[0], q[1], q[2]);
        side.push(sd);
        wid.push(L.w * taper);
        tt.push(L.t0 + (L.t1 - L.t0) * f);
        inten.push(L.i * (L.w < 1 ? 1 - f * 0.7 : 1));
      }
      if (i < n - 1) {
        const a = base + i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    base += n * 2;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aNext', new THREE.Float32BufferAttribute(next, 3));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  g.setAttribute('aW', new THREE.Float32BufferAttribute(wid, 1));
  g.setAttribute('aT', new THREE.Float32BufferAttribute(tt, 1));
  g.setAttribute('aI', new THREE.Float32BufferAttribute(inten, 1));
  g.setIndex(idx);
  return g;
}

function envelope(age: number) {
  if (age < 0) return { i: 0, reveal: 0 };
  if (age < 0.07) return { i: 0.32, reveal: age / 0.07 };
  if (age < 0.15) return { i: 1, reveal: 1 };
  if (age < 0.24) return { i: 0.16, reveal: 1 };
  if (age < 0.31) return { i: 0.85, reveal: 1 };
  return { i: 0.85 * Math.exp(-(age - 0.31) * 8), reveal: 1 };
}

export function createLightning() {
  const group = new THREE.Group();
  const material = new THREE.ShaderMaterial({
    uniforms: { uIntensity: { value: 0 }, uReveal: { value: 1 }, uWidth: { value: 1.3 } },
    vertexShader: /* glsl */ `
      attribute vec3 aNext;
      attribute float aSide;
      attribute float aW;
      attribute float aT;
      attribute float aI;
      uniform float uWidth;
      varying float vSide;
      varying float vT;
      varying float vI;
      void main() {
        vec3 dir = normalize(aNext - position + vec3(1e-6));
        vec3 vd = normalize(cameraPosition - position);
        vec3 s = normalize(cross(dir, vd));
        vSide = aSide;
        vT = aT;
        vI = aI;
        // Wider with distance, so a far strike still reads as a bolt on a phone.
        float grow = 0.55 + length(cameraPosition - position) * 0.013;
        gl_Position = projectionMatrix * viewMatrix * vec4(position + s * aSide * uWidth * aW * grow, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uIntensity;
      uniform float uReveal;
      varying float vSide;
      varying float vT;
      varying float vI;
      void main() {
        if (vT > uReveal) discard;
        float x = abs(vSide);
        float core = exp(-x * x * 46.0);
        float glow = exp(-x * x * 4.5);
        vec3 col = vec3(0.88, 0.92, 1.0) * core * 16.0 + vec3(0.42, 0.56, 1.0) * glow * 0.9;
        gl_FragColor = vec4(col * vI * uIntensity, 1.0);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const light = new THREE.PointLight(new THREE.Color(0.72, 0.8, 1.0), 0, 140, 1.6);
  group.add(light);

  type Bolt = { mesh: THREE.Mesh; born: number; power: number; mat: THREE.ShaderMaterial; to: P3 };
  const bolts: Bolt[] = [];
  let lastStrike = -10;
  let heroDone = false;
  let count = 0;
  const shock = new THREE.Vector4(0, 0, 99, 0);
  let shockBorn = -99;
  let flash = 0;
  const flashDir = new THREE.Vector3(0, 1, 0);
  let frozenAge: number | null = null;

  function strike(now: number, from: P3, to: P3, power: number, branches: number) {
    window.dispatchEvent(new CustomEvent('ib:cue', { detail: { name: 'strike', power } }));
    const mat = material.clone();
    const mesh = new THREE.Mesh(boltGeometry(from, to, branches), mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 7;
    mesh.layers.enable(1);
    group.add(mesh);
    bolts.push({ mesh, born: now, power, mat, to });
    lastStrike = now;
    shock.set(to[0], to[2], 0, power);
    shockBorn = now;
  }

  return {
    group,
    light,
    shock,
    flashDir,
    get flash() {
      return flash;
    },
    // A throwaway bolt so the shader compiles with everything else before the first frame.
    prime() {
      const m = new THREE.Mesh(boltGeometry([0, 50, 0], [0, 0, 0], 1), material);
      m.name = 'prime';
      m.frustumCulled = false;
      group.add(m);
    },
    unprime() {
      const m = group.getObjectByName('prime') as THREE.Mesh | undefined;
      if (m) {
        group.remove(m);
        m.geometry.dispose();
      }
    },
    // Debug and stills: a hero strike frozen at a given age.
    freezeHero(age: number) {
      frozenAge = age;
    },
    update(now: number, activity: number, camera: THREE.Camera) {
      if (frozenAge !== null && !heroDone) {
        seed = 4242;
        strike(now - frozenAge, [10, 150, -34], [0, -0.2, 0.4], 1, 9);
        heroDone = true;
      }
      if (frozenAge === null) {
        if (activity > 0.72 && !heroDone) {
          strike(now, [10, 150, -34], [0, -0.2, 0.4], 1, 9);
          heroDone = true;
        } else if (activity < 0.2) {
          heroDone = false;
        }
        const gap = 2.2 + (1 - activity) * 4 + rnd() * 1.4;
        if (activity > 0.35 && now - lastStrike > gap) {
          count++;
          // Every third strike in the heart of the storm hits the island again.
          if (activity > 0.72 && count % 3 === 0) {
            strike(now, [6 + rnd() * 8, 150, -30 - rnd() * 8], [0, -0.2, 0.4], 0.9, 7);
          } else {
            const fwd = new THREE.Vector3();
            camera.getWorldDirection(fwd);
            // Keep strikes inside the frame: a phone's view is narrow.
            const pc = camera as THREE.PerspectiveCamera;
            const half = Math.atan(Math.tan((pc.fov * Math.PI) / 360) * pc.aspect);
            const az = Math.atan2(fwd.z, fwd.x) + (rnd() - 0.5) * half * 1.5;
            const d = 60 + rnd() * 100;
            const cp = camera.position;
            const to: P3 = [cp.x + Math.cos(az) * d, 0, cp.z + Math.sin(az) * d];
            const from: P3 = [to[0] + (rnd() - 0.5) * 40, 130 + rnd() * 60, to[2] + (rnd() - 0.5) * 40];
            strike(now, from, to, 0.55 + rnd() * 0.25, 4 + Math.floor(rnd() * 4));
          }
        }
      }
      let f = 0;
      let lp: P3 | null = null;
      let li = 0;
      for (let i = bolts.length - 1; i >= 0; i--) {
        const b = bolts[i];
        const age = frozenAge !== null ? frozenAge : now - b.born;
        const e = envelope(age);
        b.mat.uniforms.uIntensity.value = e.i * b.power;
        b.mat.uniforms.uReveal.value = e.reveal;
        if (e.i * b.power > li) {
          li = e.i * b.power;
          lp = b.to;
        }
        f = Math.max(f, (age > 0.07 ? e.i : 0) * b.power);
        if (frozenAge === null && age > 1.4) {
          group.remove(b.mesh);
          b.mesh.geometry.dispose();
          b.mat.dispose();
          bolts.splice(i, 1);
        }
      }
      flash = f;
      if (lp) {
        light.position.set(lp[0], lp[1] + 9, lp[2]);
        flashDir.set(lp[0] - camera.position.x, 60, lp[2] - camera.position.z).normalize();
      }
      light.intensity = li * 2600;
      shock.z = frozenAge !== null ? frozenAge : now - shockBorn;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Beacons: four columns of light on the ring, one for each pillar.

export const BEACON_COLORS = ['#ffb511', '#ff6f2c', '#45bfff', '#b27cff'];

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d')!;
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createBeacons() {
  const group = new THREE.Group();
  const glow = glowTexture();
  const beamGeo = new THREE.CylinderGeometry(4.2, 0.85, 150, 32, 1, true);
  beamGeo.translate(0, 75, 0);
  // A wide, faint sleeve around each beam: light scattered in the night air.
  const hazeGeo = new THREE.CylinderGeometry(12, 2.6, 150, 32, 1, true);
  hazeGeo.translate(0, 75, 0);
  const items = BEACON_ANGLES.map((deg, i) => {
    const a = (deg * Math.PI) / 180;
    const rc = ringCenter(a);
    const h = islandHeight(rc, a).h;
    const base = new THREE.Vector3(Math.cos(a) * rc, h + 0.1, Math.sin(a) * rc);
    const color = new THREE.Color(BEACON_COLORS[i]);
    const uniforms = { uColor: { value: color.clone() }, uI: { value: 0 }, uTime: { value: 0 }, uSeed: { value: i * 1.7 }, uK: { value: 1.6 }, uP: { value: 1.5 } };
    const beam = new THREE.Mesh(
      beamGeo,
      new THREE.ShaderMaterial({
        uniforms,
        vertexShader: /* glsl */ `
          varying vec3 vW;
          varying vec3 vNw;
          varying float vY;
          void main() {
            vec4 w = modelMatrix * vec4(position, 1.0);
            vW = w.xyz;
            vNw = normalize(mat3(modelMatrix) * normal);
            vY = position.y / 150.0;
            gl_Position = projectionMatrix * viewMatrix * w;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          uniform float uI;
          uniform float uTime;
          uniform float uSeed;
          uniform float uK;
          uniform float uP;
          varying vec3 vW;
          varying vec3 vNw;
          varying float vY;
          void main() {
            vec3 V = normalize(cameraPosition - vW);
            float edge = pow(abs(dot(normalize(vNw), V)), uP);
            float fall = exp(-vY * 4.2) * 0.9 + 0.1 * (1.0 - vY);
            float streak = 0.72 + 0.28 * sin(vY * 90.0 - uTime * 5.0 + uSeed * 3.0);
            float base = smoothstep(0.0, 0.004, vY);
            vec3 c = mix(uColor, vec3(1.0), 0.25 * exp(-vY * 30.0));
            gl_FragColor = vec4(c * edge * fall * streak * base * uI * uK, 1.0);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    beam.position.copy(base);
    beam.renderOrder = 8;
    beam.layers.enable(1);
    const hazeUniforms = { ...uniforms, uK: { value: 0.32 }, uP: { value: 1.0 }, uI: { value: 0 } };
    const haze = new THREE.Mesh(hazeGeo, (beam.material as THREE.ShaderMaterial).clone());
    (haze.material as THREE.ShaderMaterial).uniforms = hazeUniforms;
    haze.position.copy(base);
    haze.renderOrder = 8;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glow, color: color.clone().multiplyScalar(3), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
    );
    sprite.position.copy(base).add(new THREE.Vector3(0, 0.6, 0));
    sprite.scale.setScalar(7);
    sprite.renderOrder = 9;
    sprite.layers.enable(1);
    const light = new THREE.PointLight(color, 0, 45, 1.7);
    light.position.copy(base).add(new THREE.Vector3(0, 2.2, 0));
    group.add(beam, haze, sprite, light);
    return { beam, haze, hazeUniforms, sprite, light, uniforms, base, color };
  });
  return {
    group,
    items,
    update(time: number, levels: number[]) {
      items.forEach((it, i) => {
        const v = Math.max(levels[i] ?? 0, 0);
        const flick = 1 + 0.04 * Math.sin(time * 7.3 + i * 2.1);
        it.uniforms.uI.value = v * flick;
        it.uniforms.uTime.value = time;
        it.hazeUniforms.uI.value = v * flick;
        it.beam.visible = v > 0.003;
        it.haze.visible = v > 0.003;
        it.sprite.visible = v > 0.003;
        (it.sprite.material as THREE.SpriteMaterial).opacity = Math.min(v, 1);
        it.light.intensity = v * 260;
      });
    },
  };
}
