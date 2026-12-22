import * as THREE from 'three';
import { SKY_VERT, skyFragment } from './glsl';
import { KEYS, PRE_DAWN, mixSampled, sample, sampleKey, type Sampled } from './timeline';
import { PAN_K, PAN_RIM, PAN_RISE, createIsland } from './island';
import { createFlashLogo } from './flash-logo'; // round 4 flash: the exact wordmark in 3D
import { createOcean } from './ocean';
import { createBeacons, createLightning, createRain, createSats } from './effects';
import { createStack } from './stack';
import { createConstruction, descend } from './construction'; // round 4 build: the construction time-lapse
import { Post, type PostParams } from './post';
import { HERO_PAN, PANYARD_SHOTS, createPanyard } from './sets/panyard';
import { createSolar } from './sets/solar';
import { createUndersea } from './sets/undersea';
// Foundation is the Roots world (round 4); cascade.ts stays on disk until the lead removes it.
import { createRoots } from './sets/roots';
import { createOrbit, orbitIsland, orbitStillReady, orbitWindow, type OrbitSet } from './sets/orbit'; // round 4 orbit: rise to space, One Love, dive (round 5: orbitStillReady)
import { sampleShots, type FilmSet, type SetLook, type SetQuality } from './sets/kit';

// The four pillars are their own worlds. Each builder makes one set; the film renders it in
// place of the island while its pillar is on screen and opens one world into the next.
const SET_BUILDERS: Array<(r: THREE.WebGLRenderer, q: SetQuality) => FilmSet> = [createPanyard, createSolar, createUndersea, createRoots];
const FIRST_SET_KEY = 7;
const SET_EDGES = [6.5, 7.5, 8.5, 9.5, 10.5];
const BLEND = 0.085;
const ISLAND = -1;
const NONE = -2;

export interface FrameInfo {
  clock: number;
  name: string;
  callouts: Array<{ x: number; y: number; on: number; side: number }>;
}

export interface FilmOptions {
  onFrame?: (info: FrameInfo) => void;
  onReady?: () => void;
  skipIntro?: boolean;
  reducedMotion?: boolean;
  still?: { c: number; time?: number; strikeAge?: number } | null;
}

export interface Film {
  setTarget(c: number): void;
  resize(): void;
  /** Stop drawing while something covers the film; the last frame stays on screen. */
  setPaused(on: boolean): void;
  destroy(): void;
  /** Whether the move to film key k can run without building anything on the way. */
  readyFor(k: number): boolean;
  readonly keyCount: number;
}

interface Quality {
  tier: 'high' | 'medium' | 'low';
  dprCap: number;
  octaves: number;
  oceanRadial: number;
  oceanAngular: number;
  sats: number;
  rain: number;
  reflections: boolean;
  reflScale: number;
  msaa: number;
  raySamples: number;
  envSize: number;
  transmission: boolean;
}

function pickQuality(): Quality {
  const q = new URLSearchParams(location.search).get('q');
  const coarse = matchMedia('(pointer: coarse)').matches;
  const small = Math.min(screen.width, screen.height) < 900;
  const cores = navigator.hardwareConcurrency || 4;
  let tier: Quality['tier'] = coarse && small ? 'medium' : 'high';
  if (cores <= 4 && coarse) tier = 'low';
  if (q === 'high' || q === 'medium' || q === 'low') tier = q;
  const T: Record<Quality['tier'], Quality> = {
    high: { tier: 'high', dprCap: 2, octaves: 5, oceanRadial: 260, oceanAngular: 360, sats: 5200, rain: 6000, reflections: true, reflScale: 0.5, msaa: 4, raySamples: 56, envSize: 128, transmission: true },
    medium: { tier: 'medium', dprCap: 1.6, octaves: 4, oceanRadial: 200, oceanAngular: 300, sats: 3200, rain: 3600, reflections: true, reflScale: 0.4, msaa: 2, raySamples: 40, envSize: 96, transmission: false },
    low: { tier: 'low', dprCap: 1.1, octaves: 3, oceanRadial: 150, oceanAngular: 220, sats: 1700, rain: 2000, reflections: false, reflScale: 0.33, msaa: 0, raySamples: 28, envSize: 64, transmission: false },
  };
  return T[tier];
}

const DEG = Math.PI / 180;
const dirFrom = (el: number, az: number, out: THREE.Vector3) =>
  out.set(Math.cos(el * DEG) * Math.sin(az * DEG), Math.sin(el * DEG), -Math.cos(el * DEG) * Math.cos(az * DEG)).normalize();

export async function startFilm(canvas: HTMLCanvasElement, opts: FilmOptions = {}): Promise<Film> {
  const quality = pickQuality();
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    depth: true,
    stencil: false,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x000000, 1);
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 7000);
  const camUp = new THREE.Vector3(0, 1, 0);

  // ---- sky uniforms shared by every surface that shows or reflects the sky
  const sky: Record<string, THREE.IUniform> = {
    uSunDir: { value: new THREE.Vector3(0, 0.05, -1) },
    uSunColor: { value: new THREE.Color() },
    uSunSize: { value: 0.99955 },
    uSunDisk: { value: 12 },
    uEnvLift: { value: 0.8 },
    uMoonDir: { value: dirFrom(30, 205, new THREE.Vector3()) },
    uMoon: { value: 0 },
    uZenith: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uGlow: { value: new THREE.Color() },
    uSunInt: { value: 1 },
    uClouds: { value: 0.3 },
    uCloudDark: { value: 0 },
    uStars: { value: 0 },
    uTime: { value: 0 },
    uFlash: { value: 0 },
    uFlashDir: { value: new THREE.Vector3(0, 1, 0) },
    uSea: { value: new THREE.Color() },
  };
  const domeGeo = new THREE.SphereGeometry(3000, 64, 32);
  const domeMat = (mode: 'dome' | 'env' | 'occ') =>
    new THREE.ShaderMaterial({ uniforms: sky, vertexShader: SKY_VERT, fragmentShader: skyFragment(mode, quality.octaves), side: THREE.BackSide, depthWrite: false });
  const dome = new THREE.Mesh(domeGeo, domeMat('dome'));
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  scene.add(dome);

  // ---- reflections (one mirror for the sea and the lagoon, both sit on y = 0)
  const reflRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: true, generateMipmaps: false });
  const refl = { tex: { value: reflRT.texture }, matrix: { value: new THREE.Matrix4() }, on: { value: quality.reflections ? 1 : 0 } };
  const reflCam = new THREE.PerspectiveCamera();
  reflCam.layers.set(1);

  // ---- the set
  const island = createIsland(sky, refl, quality);
  scene.add(island.group);
  const ocean = createOcean(sky, refl, island.shore, quality);
  scene.add(ocean.mesh);
  const sats = createSats(quality.sats);
  scene.add(sats.mesh);
  const rain = createRain(quality.rain);
  scene.add(rain.mesh);
  const lightning = createLightning();
  scene.add(lightning.group);
  const flashLogo = createFlashLogo();
  scene.add(flashLogo.group);
  const beacons = createBeacons();
  scene.add(beacons.group);
  const stack = createStack(quality.transmission);
  scene.add(stack.group);
  // round 4 build: the worksite the stack rises out of, c 5.6 to 6 (construction.ts)
  const construction = createConstruction(stack, sky, quality.tier, island);
  scene.add(construction.group, construction.lights);

  const sun = new THREE.DirectionalLight(0xffffff, 1);
  // The cliffs, jungle and villages throw real shadows; low tier goes without.
  if (quality.tier !== 'low') {
    sun.castShadow = true;
    const S = 17;
    Object.assign(sun.shadow.camera, { left: -S, right: S, top: S, bottom: -S, near: 40, far: 125 });
    sun.shadow.mapSize.set(quality.tier === 'high' ? 2048 : 1024, quality.tier === 'high' ? 2048 : 1024);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    sun.shadow.camera.updateProjectionMatrix();
  }
  scene.add(sun, sun.target);

  // ---- live environment: the sky captured into a cube, prefiltered for the gold and glass
  const envScene = new THREE.Scene();
  const envDome = new THREE.Mesh(domeGeo, domeMat('env'));
  envScene.add(envDome);
  const cubeRT = new THREE.WebGLCubeRenderTarget(quality.envSize, { type: THREE.HalfFloatType, generateMipmaps: false });
  const cubeCam = new THREE.CubeCamera(1, 5000, cubeRT);
  cubeCam.position.set(0, 2, 0);
  scene.environment = cubeRT.texture;
  let envStamp = '';
  let envAt = -1;

  // ---- light shafts: the sun through gaps in clouds and around the island
  const occScene = new THREE.Scene();
  const occDome = new THREE.Mesh(domeGeo, domeMat('occ'));
  occDome.frustumCulled = false;
  occScene.add(occDome, island.occluder);

  const post = new Post(renderer, quality.msaa, quality.raySamples);
  const setQuality: SetQuality = { tier: quality.tier, octaves: quality.octaves, reflections: quality.reflections, reflScale: quality.reflScale, envSize: quality.envSize };
  const sets: Array<FilmSet | null> = SET_BUILDERS.map(() => null);
  function getSet(i: number) {
    let set = sets[i];
    if (!set) {
      set = SET_BUILDERS[i](renderer, setQuality);
      set.resize?.(width, height);
      sets[i] = set;
    }
    return set;
  }

  // ---- sizing
  let renderScale = 1;
  let width = 1;
  let height = 1;
  function resize() {
    const w = canvas.clientWidth || innerWidth;
    const h = canvas.clientHeight || innerHeight;
    const pr = Math.min(devicePixelRatio || 1, quality.dprCap) * renderScale;
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    width = Math.max(1, Math.floor(w * pr));
    height = Math.max(1, Math.floor(h * pr));
    post.setSize(width, height);
    reflRT.setSize(Math.ceil(width * quality.reflScale), Math.ceil(height * quality.reflScale));
    camera.aspect = w / h;
    sets.forEach((set) => set?.resize?.(width, height));
  }
  resize();

  // ---- camera framing: keyframes are composed for 16:9; tall screens keep the subject's width
  function frame(s: Sampled) {
    const aspect = camera.aspect;
    const vf = s.fov * DEG;
    const hf = 2 * Math.atan(Math.tan(vf / 2) * (16 / 9));
    let fov = vf;
    if (aspect < 16 / 9) {
      const keep = aspect >= 1 ? 1 : 0.8;
      const want = 2 * Math.atan(Math.tan((hf * keep) / 2) / aspect);
      fov = Math.min(want, 82 * DEG);
      if (aspect >= 1) fov = Math.max(vf, fov);
    }
    camera.fov = fov / DEG;
    camera.position.set(s.cam[0], s.cam[1], s.cam[2]);
    camera.up.copy(camUp);
    camera.lookAt(s.look[0], s.look[1], s.look[2]);
    camera.updateProjectionMatrix();
    const wide = THREE.MathUtils.smoothstep(aspect, 1.05, 1.45);
    camera.projectionMatrix.elements[8] = -s.shift * wide;
    camera.projectionMatrix.elements[9] = -s.tall * (1 - wide) * (1 - s.letterbox);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.updateMatrixWorld();
  }

  // ---- mirror camera across the water plane, with an oblique clip so nothing under water shows
  const rp = new THREE.Plane();
  const clipPlane = new THREE.Vector4();
  const q = new THREE.Vector4();
  const tmpV = new THREE.Vector3();
  const lookAtPos = new THREE.Vector3();
  const rotM = new THREE.Matrix4();
  const UP = new THREE.Vector3(0, 1, 0);
  function updateReflection() {
    const camPos = camera.position;
    if (camPos.y <= 0.05) return false;
    tmpV.copy(camPos);
    tmpV.y = -tmpV.y;
    rotM.extractRotation(camera.matrixWorld);
    lookAtPos.set(0, 0, -1).applyMatrix4(rotM).add(camPos);
    lookAtPos.y = -lookAtPos.y;
    reflCam.position.copy(tmpV);
    reflCam.up.set(0, 1, 0).applyMatrix4(rotM).reflect(UP);
    reflCam.lookAt(lookAtPos);
    reflCam.far = camera.far;
    reflCam.updateMatrixWorld();
    reflCam.projectionMatrix.copy(camera.projectionMatrix);
    const tm = refl.matrix.value as THREE.Matrix4;
    tm.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    tm.multiply(reflCam.projectionMatrix);
    tm.multiply(reflCam.matrixWorldInverse);
    rp.setFromNormalAndCoplanarPoint(UP, tmpV.set(0, 0, 0));
    rp.applyMatrix4(reflCam.matrixWorldInverse);
    clipPlane.set(rp.normal.x, rp.normal.y, rp.normal.z, rp.constant);
    const pm = reflCam.projectionMatrix;
    q.x = (Math.sign(clipPlane.x) + pm.elements[8]) / pm.elements[0];
    q.y = (Math.sign(clipPlane.y) + pm.elements[9]) / pm.elements[5];
    q.z = -1;
    q.w = (1 + pm.elements[10]) / pm.elements[14];
    clipPlane.multiplyScalar(2 / clipPlane.dot(q));
    pm.elements[2] = clipPlane.x;
    pm.elements[6] = clipPlane.y;
    pm.elements[10] = clipPlane.z + 1 - 0.003;
    pm.elements[14] = clipPlane.w;
    reflCam.projectionMatrixInverse.copy(pm).invert();
    return true;
  }

  // ---- state
  const still = opts.still ?? null;
  const debugOverride = !!opts.still || location.search.includes('debug');
  let target = still ? still.c : 0;
  let c = target;
  let introT = still || opts.skipIntro ? 1 : 0;
  let introStarted = false;
  let curtain = still ? 1 : 0;
  let time = still?.time ?? 0;
  let last = performance.now();
  let running = true;
  let raf = 0;
  const reduced = !!opts.reducedMotion;
  if (still && still.strikeAge !== undefined) lightning.freezeHero(still.strikeAge);

  const sunDir = sky.uSunDir.value as THREE.Vector3;
  const raysColor = new THREE.Color();
  const sunScreen = new THREE.Vector2();
  const tmpCol = new THREE.Color();
  const callouts: FrameInfo['callouts'] = [0, 1, 2, 3].map(() => ({ x: 0, y: 0, on: 0, side: 1 }));
  const anchors: THREE.Vector3[] = [];
  const preDawn = sampleKey(PRE_DAWN);
  const camFwd = new THREE.Vector3();

  // Frame pacing: watch the frame time and lower the resolution (then the mirror) if needed.
  let slowFrames = 0;
  let fastFrames = 0;
  let frameCount = 0;

  function apply(s: Sampled, dt: number) {
    dirFrom(s.sunEl, s.sunAz, sunDir);
    sky.uSunColor.value.setRGB(...s.sunColor);
    sky.uSunSize.value = Math.cos(0.03 * s.sunSize);
    sky.uSunDisk.value = s.sunDisk;
    sky.uEnvLift.value = s.envLift;
    sky.uZenith.value.setRGB(...s.zenith);
    sky.uHorizon.value.setRGB(...s.horizon);
    sky.uGlow.value.setRGB(...s.glow);
    sky.uSunInt.value = s.sunInt;
    sky.uClouds.value = s.clouds;
    sky.uCloudDark.value = s.cloudDark;
    sky.uStars.value = s.stars;
    sky.uMoon.value = s.moon;
    sky.uTime.value = time;
    (sky.uSea.value as THREE.Color).setRGB(...s.deep).lerp(tmpCol.setRGB(...s.shallow), 0.25);

    ocean.uniforms.uWaves.value = s.waves;
    (ocean.uniforms.uDeep.value as THREE.Color).setRGB(...s.deep);
    (ocean.uniforms.uShallowC.value as THREE.Color).setRGB(...s.shallow);
    ocean.uniforms.uBio.value = s.bio;
    const sunUp = THREE.MathUtils.smoothstep(s.sunEl, -6, 12);
    ocean.uniforms.uSunUp.value = sunUp;
    (island.lagoonAdd.uniforms.uShallow.value as THREE.Color).setRGB(...s.shallow);

    const morph = morphAt(c);
    island.update({ islandGlow: s.islandGlow, lagoonGlow: s.lagoonGlow, caustics: s.caustics * sunUp, coin: s.coin, time, electric: s.electric, sunUp, morph: morph ?? undefined });
    ocean.uniforms.uPanHole.value = morph ? morph.pan : 0;
    // The climb to orbit: haze the sea seen steeply from above (ocean.ts).
    ocean.uniforms.uClimbHaze.value = c > 4.48 && c < 4.8 ? THREE.MathUtils.smoothstep(c, 4.5, 4.56) * (1 - THREE.MathUtils.smoothstep(c, 4.72, 4.78)) : 0;

    // Sun by day, moon by night; the lightning brings its own light.
    const sv = THREE.MathUtils.smoothstep(s.sunEl, -3, 4);
    if (sv > 0.001) {
      sun.position.copy(sunDir).multiplyScalar(80);
      sun.color.setRGB(...s.sunColor);
      sun.intensity = (0.4 + 2.6 * s.sunInt) * sv;
    } else {
      sun.position.copy(sky.uMoonDir.value as THREE.Vector3).multiplyScalar(80);
      sun.color.setRGB(0.6, 0.7, 1.0);
      sun.intensity = 0.55 * s.moon;
    }
    sun.target.position.set(0, 0, 0);

    sats.update(dt, s.sats, s.satsSpeed, s.electric);
    rain.update(time, s.rain, lightning.flash);
    beacons.update(time, s.beacons);
    stack.update(time, s.stack, s.explode);
    construction.update(c, time, s, camera, height); // round 4 build: cranes, scaffolding, the stack's build
    flashLogo.update(c, time, camera, lightning.flash);
    // round 4 orbit: the rise leaves the island from c = 4.38; the wordmark shrinks away first.
    if (c > 4.38 && flashLogo.group.visible) flashLogo.group.scale.multiplyScalar(Math.max(1e-4, 1 - THREE.MathUtils.smoothstep(c, 4.38, 4.5)));
  }

  function updateEnv(now: number, force = false) {
    const s = sky;
    const stamp = [
      (s.uSunDir.value as THREE.Vector3).toArray().map((v) => v.toFixed(3)).join(),
      (s.uZenith.value as THREE.Color).getHexString(),
      (s.uHorizon.value as THREE.Color).getHexString(),
      (s.uGlow.value as THREE.Color).getHexString(),
      s.uClouds.value.toFixed(2),
      s.uStars.value.toFixed(2),
      s.uMoon.value.toFixed(2),
      s.uEnvLift.value.toFixed(2),
    ].join('|');
    if (!force && (stamp === envStamp || now - envAt < 0.12)) return;
    envStamp = stamp;
    envAt = now;
    const fl = s.uFlash.value;
    s.uFlash.value = 0;
    cubeCam.update(renderer, envScene);
    cubeRT.texture.needsPMREMUpdate = true;
    s.uFlash.value = fl;
  }

  function render(dt: number) {
    // Where in the day are we?
    if (!reduced) c += (target - c) * (1 - Math.exp(-dt * 5.5));
    else c = target;
    if (introStarted && introT < 1) {
      const speed = target > 0.03 ? 0.9 : 1 / 6.5;
      introT = Math.min(1, introT + dt * speed);
    }
    let s = sample(c);
    s = descend(c, s); // round 4 build: the camera comes down onto the worksite, c 5.6 to 6
    if (introT < 1) {
      const e = introT * introT * (3 - 2 * introT);
      s = mixSampled(preDawn, s, e);
    }
    if (debugOverride) s = { ...s, ...(window as unknown as { __filmOverride?: Partial<Sampled> }).__filmOverride };
    s = orbitIsland(c, s); // round 4 orbit: the island's camera and light for the rise and the landing
    s = panMatch(s);
    curtain = Math.min(1, curtain + dt / 1.4);

    frame(s);
    dome.position.copy(camera.position);
    occDome.position.copy(camera.position);
    lightning.update(time, s.storm, camera);
    sky.uFlash.value = lightning.flash * s.storm * 0.9;
    (sky.uFlashDir.value as THREE.Vector3).copy(lightning.flashDir);
    ocean.uniforms.uShock.value.copy(lightning.shock);
    apply(s, dt);

    // Which worlds are on screen: the island, a pillar set, or one opening into the next.
    const L = layersAt(c);
    const exposureK = 0.15 + 0.85 * curtain;
    let info = { clock: s.clock, name: s.name };
    // round 4 orbit: from the rise to the dive the orbit world renders in place of the island,
    // with a match dissolve at each end (sets/orbit.ts).
    const ow = orbitWindow(c);
    if (ow) {
      renderOrbit(ow.m, s, exposureK, dt);
      callouts.forEach((co) => (co.on = 0));
      opts.onFrame?.({ clock: s.clock, name: s.name, callouts });
      return;
    }
    if (L.b === NONE && L.a === ISLAND) {
      post.finish(renderIsland(s, exposureK));
    } else if (L.b === NONE) {
      const look = renderSet(L.a, dt);
      post.resolve(0, dofOf(L.a, look));
      post.finish(lookParams(look, exposureK), post.slots[0].texture);
      info = { clock: -1, name: sets[L.a]!.name };
    } else {
      let pa: PostParams;
      let pb: PostParams;
      let hand: [number, number] = [0.5, 0.5];
      let handColor: [number, number, number] = [1, 0.7, 0.35];
      if (L.a === ISLAND) {
        pa = renderIsland(s, exposureK);
        post.resolve(0, null);
      } else {
        const look = renderSet(L.a, dt);
        post.resolve(0, dofOf(L.a, look));
        pa = lookParams(look, exposureK);
        hand = look.hand;
        handColor = look.handColor;
      }
      if (L.b === ISLAND) {
        pb = renderIsland(s, exposureK);
        post.resolve(1, null);
      } else {
        const look = renderSet(L.b, dt);
        post.resolve(1, dofOf(L.b, look));
        pb = lookParams(look, exposureK);
        if (L.a === ISLAND) handColor = look.handColor;
      }
      mixHand.set(hand[0], hand[1]);
      mixColor.setRGB(...handColor);
      post.mix(L.m, mixHand, 1, mixColor, 1);
      post.finish(blendParams(pa, pb, L.m));
      const main = L.m < 0.5 ? L.a : L.b;
      if (main !== ISLAND) info = { clock: -1, name: sets[main]!.name };
    }

    // Callouts for the glass stack
    if (s.stack > 0.02 && L.a === ISLAND && L.b === NONE) {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const sides = w / h < 0.9 ? [-1, 1, -1, 1] : [1, 1, 1, 1];
      stack.anchors(anchors, camera, sides);
      anchors.forEach((a, i) => {
        tmpV.copy(a).project(camera);
        callouts[i].x = (tmpV.x * 0.5 + 0.5) * w;
        callouts[i].y = (-tmpV.y * 0.5 + 0.5) * h;
        callouts[i].on = s.stack * s.explode;
        callouts[i].side = sides[i];
      });
    } else callouts.forEach((co) => (co.on = 0));
    opts.onFrame?.({ clock: info.clock, name: info.name, callouts });
  }

  const mixHand = new THREE.Vector2(0.5, 0.5);
  const mixColor = new THREE.Color();

  // ---- Atoll to Community: the island lifts out of the sea and becomes the panyard's first pan.
  // Its camera ends on the hero pan's opening shot, scaled by PAN_K, so the two frames line up.
  const heroInv = HERO_PAN.quat.clone().invert();
  const panUp = new THREE.Vector3(0, 1, 0).applyQuaternion(heroInv);
  const matchV = new THREE.Vector3();
  const toIsland = (v: [number, number, number]): [number, number, number] => {
    matchV.set(v[0], v[1], v[2]).sub(HERO_PAN.pos).applyQuaternion(heroInv).multiplyScalar(PAN_K);
    return [matchV.x, matchV.y + PAN_RIM + PAN_RISE, matchV.z];
  };
  const sm = THREE.MathUtils.smoothstep;
  const nightKey = sampleKey(KEYS[7]);
  const finaleKey = sampleKey(KEYS[11]);
  function morphAt(v: number) {
    if (v < 6 || v > 6.75) return null;
    return { rise: sm(v, 6.1, 6.4), sink: sm(v, 6.03, 6.2), drain: sm(v, 6.06, 6.3), pan: sm(v, 6.08, 6.36), notes: sm(v, 6.3, 6.42), cam: sm(v, 6.02, 6.415) };
  }
  function panMatch(s: Sampled): Sampled {
    camUp.set(0, 1, 0);
    // Foundation to the finale: the island comes up from where the last bowl of gold was, then pulls back.
    if (c > 10.3 && c < 11) {
      const f = 0.62 + 0.38 * sm(c, 10.4, 11);
      const lk = finaleKey.look;
      const cm = finaleKey.cam;
      return {
        ...s,
        cam: [lk[0] + (cm[0] - lk[0]) * f, lk[1] + (cm[1] - lk[1]) * f, lk[2] + (cm[2] - lk[2]) * f],
        look: [lk[0], lk[1], lk[2]],
        fov: finaleKey.fov,
        shift: finaleKey.shift,
        tall: finaleKey.tall,
      };
    }
    const mo = morphAt(c);
    if (!mo) return s;
    // Night falls early here: the steel should come up dark, like the yard it is about to join.
    s = mixSampled(s, nightKey, sm(c, 6.1, 6.4) * 0.85);
    const shot = sampleShots(PANYARD_SHOTS, c - 7);
    const mc = toIsland(shot.cam);
    const ml = toIsland(shot.look);
    const w = mo.cam;
    const L = THREE.MathUtils.lerp;
    const fade = 1 - sm(c, 6.02, 6.15);
    camUp.lerp(panUp, w).normalize();
    return {
      ...s,
      cam: [L(s.cam[0], mc[0], w), L(s.cam[1], mc[1], w), L(s.cam[2], mc[2], w)],
      look: [L(s.look[0], ml[0], w), L(s.look[1], ml[1], w), L(s.look[2], ml[2], w)],
      fov: L(s.fov, shot.fov, w),
      shift: L(s.shift, shot.shift ?? 0, w),
      tall: L(s.tall, shot.tall ?? 0, w),
      stack: s.stack * fade,
      sats: s.sats * fade,
      beacons: s.beacons.map((b) => b * fade) as Sampled['beacons'],
    };
  }

  function layersAt(v: number): { a: number; b: number; m: number } {
    const ready = (i: number) => i < 0 || !!sets[i] || v > 5.6;
    for (let k = 0; k < SET_EDGES.length; k++) {
      const x = SET_EDGES[k];
      if (Math.abs(v - x) < BLEND) {
        const a = k === 0 ? ISLAND : k - 1;
        const b = k === SET_EDGES.length - 1 ? ISLAND : k;
        const t = (v - (x - BLEND)) / (2 * BLEND);
        if (!ready(a) || !ready(b)) break;
        return { a, b, m: t * t * (3 - 2 * t) };
      }
    }
    if (v < SET_EDGES[0] || v > SET_EDGES[SET_EDGES.length - 1]) return { a: ISLAND, b: NONE, m: 0 };
    const i = Math.min(SET_BUILDERS.length - 1, Math.floor(v - SET_EDGES[0]));
    return ready(i) ? { a: i, b: NONE, m: 0 } : { a: ISLAND, b: NONE, m: 0 };
  }

  // ---- round 4 orbit: the space sequence's world, built on first use or in the background warm-up.
  let orbit: OrbitSet | null = null;
  function getOrbit() {
    if (!orbit) orbit = createOrbit(renderer, setQuality);
    return orbit;
  }
  // The orbit world alone (m = 1) or rising through the island world, brightest first.
  function renderOrbit(m: number, s: Sampled, exposureK: number, dt: number) {
    const o = getOrbit();
    const look = o.update(c, time, dt, camera.aspect, s);
    const po: PostParams = { ...lookParams(look, exposureK), letterbox: look.letterbox, streak: look.streak };
    const draw = () => {
      o.prepare(renderer);
      renderer.setRenderTarget(post.hdr);
      renderer.setClearColor(0x000000, 1);
      renderer.clear();
      renderer.render(o.scene, o.camera);
    };
    if (m >= 0.999) {
      draw();
      post.resolve(0, null);
      post.finish(po, post.slots[0].texture);
      return;
    }
    const pi = renderIsland(s, exposureK);
    post.resolve(0, null);
    draw();
    post.resolve(1, null);
    mixHand.set(0.5, 0.5);
    mixColor.setRGB(1, 0.62, 0.3);
    post.mix(m, mixHand, 1, mixColor, 1);
    post.finish(blendParams(pi, po, m));
  }

  function renderSet(i: number, dt: number): SetLook {
    const set = getSet(i);
    const look = set.update(c - (FIRST_SET_KEY + i), time, dt, camera.aspect);
    set.prepare?.(renderer);
    renderer.setRenderTarget(post.hdr);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    renderer.render(set.scene, set.camera);
    return look;
  }

  function dofOf(i: number, look: SetLook) {
    const cam = sets[i]!.camera;
    return { focus: look.focus, aperture: look.aperture, near: cam.near, far: cam.far };
  }

  const blackSun = new THREE.Vector2(0.5, 0.5);
  function lookParams(look: SetLook, exposureK: number): PostParams {
    return {
      bloom: look.bloom,
      rays: 0,
      raysColor,
      sunScreen: blackSun,
      sunOnScreen: 0,
      exposure: look.exposure * exposureK,
      sat: look.sat,
      grain: look.grain,
      letterbox: 0,
      streak: 0,
      time,
      flash: 0,
    };
  }

  function blendParams(a: PostParams, b: PostParams, m: number): PostParams {
    const L = THREE.MathUtils.lerp;
    return {
      ...a,
      bloom: L(a.bloom, b.bloom, m),
      rays: a.rays * (1 - m) + b.rays * m,
      sunOnScreen: a.rays > 0 ? a.sunOnScreen : b.sunOnScreen,
      sunScreen: a.rays > 0 ? a.sunScreen : b.sunScreen,
      exposure: L(a.exposure, b.exposure, m),
      sat: L(a.sat, b.sat, m),
      grain: L(a.grain, b.grain, m),
      letterbox: L(a.letterbox, b.letterbox, m),
      streak: a.streak * (1 - m) + b.streak * m,
    };
  }

  // The island: environment, mirror, light shafts, then the scene into post.hdr.
  function renderIsland(s: Sampled, exposureK: number): PostParams {
    updateEnv(time, frameCount === 0);

    // Reflection pass
    if (quality.reflections && refl.on.value > 0.5 && updateReflection()) {
      renderer.setRenderTarget(reflRT);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(scene, reflCam);
      renderer.setClearColor(0x000000, 1);
    }

    // Light shafts
    camera.getWorldDirection(camFwd);
    tmpV.copy(camera.position).addScaledVector(sunDir, 1000).project(camera);
    const facing = sunDir.dot(camFwd);
    sunScreen.set(tmpV.x * 0.5 + 0.5, tmpV.y * 0.5 + 0.5);
    const off = Math.max(Math.abs(tmpV.x) - 1, Math.abs(tmpV.y) - 1, 0);
    const onScreen = facing > 0 ? THREE.MathUtils.clamp(1 - off * 1.6, 0, 1) * THREE.MathUtils.smoothstep(s.sunEl, -2.5, 1.5) : 0;
    const raysOn = s.rays * onScreen;
    if (raysOn > 0.003) {
      renderer.setRenderTarget(post.occlusion);
      renderer.render(occScene, camera);
      post.renderRays(sunScreen, raysOn);
    }

    // Main
    renderer.setRenderTarget(post.hdr);
    renderer.render(scene, camera);

    raysColor.setRGB(...s.sunColor);
    return {
      bloom: s.bloom,
      rays: s.rays,
      raysColor,
      sunScreen,
      sunOnScreen: onScreen,
      exposure: s.exposure * exposureK * (1 + lightning.flash * s.storm * 0.35),
      sat: s.sat,
      grain: s.grain,
      letterbox: s.letterbox,
      streak: Math.max(s.letterbox * onScreen, lightning.flash * s.storm),
      time,
      flash: lightning.flash,
    };
  }

  let paused = false;
  function loop(now: number) {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    if (paused) {
      last = now;
      return;
    }
    // A frame's timestamp can be older than `last`, which is read off the clock when the film
    // starts and when the tab comes back. Time never runs backwards here: a negative step took
    // the exposure below zero, so a slow device opened on black.
    const dt = Math.min(Math.max(0, now - last) / 1000, 0.1);
    last = now;
    if (!still) time += reduced ? dt * 0.35 : dt;
    frameCount++;
    // Resolution steps come before the frame is drawn: resizing the canvas clears it, and a
    // resize after the draw put one empty frame on screen (round 6, the blank frame he saw).
    if (skipAdapt > 0) skipAdapt--;
    else if (!still && frameCount > 40) {
      if (dt > 1 / 40) slowFrames++;
      else if (dt < 1 / 57) fastFrames++;
      if (slowFrames > 45) {
        slowFrames = 0;
        fastFrames = 0;
        if (renderScale > 0.62) {
          renderScale = Math.max(0.6, renderScale - 0.12);
          resize();
        } else if (refl.on.value > 0.5) {
          refl.on.value = 0;
        }
      } else if (fastFrames > 600 && renderScale < 1) {
        fastFrames = 0;
        slowFrames = 0;
        renderScale = Math.min(1, renderScale + 0.08);
        resize();
      }
    }
    render(dt);
    warmTick(now);
  }

  // ---- warm-up (round 6: his first run on an iPhone stuttered at every move, then jumped ahead).
  // The space sequence and the pillar worlds are built and compiled, and the Earth's textures
  // uploaded, one task at a time and only while the picture holds still: the title screen, the
  // opening shot, the holds between scenes. A move never shares its frames with a build. Play
  // asks readyFor() before each move and waits on the shot until the next world is warm.
  let orbitWarm = false;
  let mainDrawn = false;
  // per pillar world: 0 not built, 1 compiling, 2 compiled, 3 drawn once off screen (warm)
  const setStage = SET_BUILDERS.map(() => 0);
  const warmRT = new THREE.WebGLRenderTarget(64, 64, { type: post.hdr.texture.type, samples: post.hdr.samples });
  // Shows every hidden object of a world for one synchronous pass, then hides them again.
  function allShown(root: THREE.Object3D, fn: () => void) {
    const hidden: THREE.Object3D[] = [];
    root.traverse((o) => {
      if (!o.visible) {
        hidden.push(o);
        o.visible = true;
      }
    });
    try {
      fn();
    } finally {
      hidden.forEach((o) => (o.visible = false));
    }
  }
  // One small draw off screen also sends a world's shapes to the GPU, which compiling alone
  // leaves to its first real frame: the stalls at the panyard and the roots.
  function warmDraw(world: THREE.Scene, cam: THREE.Camera) {
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(warmRT);
    allShown(world, () => renderer.render(world, cam));
    renderer.setRenderTarget(prev);
  }
  let footageAsked = false;
  let warmBusy = false;
  let warmAt = 0;
  let stillC = Number.NaN;
  let stillSince = 0;
  let skipAdapt = 0;
  const settle = (p: Promise<unknown>, done: () => void) =>
    p.catch(() => undefined).then(() => {
      done();
      warmBusy = false;
    });
  function warmTick(now: number) {
    // the opening camera move counts as a move
    if (Math.abs(c - stillC) > 1e-4 || Number.isNaN(stillC) || introT < 1) {
      stillC = c;
      stillSince = now;
      return;
    }
    if (warmBusy || now - stillSince < 250 || now - warmAt < 120) return;
    warmAt = now;
    if (!mainDrawn) {
      mainDrawn = true;
      lightning.prime();
      try {
        warmDraw(scene, camera);
      } finally {
        lightning.unprime();
      }
    } else if (!orbitWarm) {
      warmBusy = true;
      const o = getOrbit();
      o.update(5, time, 0, camera.aspect, sample(5));
      o.prepare(renderer);
      settle(renderer.compileAsync(o.scene, o.camera), () => (orbitWarm = true));
    } else if (orbit?.uploadNext(renderer)) {
      // one texture per still moment
    } else if (!footageAsked && orbit?.texturesReady()) {
      footageAsked = true;
      orbit.preloadFootage();
    } else {
      const i = setStage.findIndex((st) => st !== 3);
      if (i < 0 || setStage[i] === 1) return;
      const set = getSet(i);
      set.update(0, time, 0, camera.aspect);
      if (setStage[i] === 0) {
        warmBusy = true;
        setStage[i] = 1;
        let compiling: Promise<unknown> = Promise.resolve();
        allShown(set.scene, () => (compiling = renderer.compileAsync(set.scene, set.camera)));
        settle(compiling, () => (setStage[i] = 2));
      } else {
        warmDraw(set.scene, set.camera);
        setStage[i] = 3;
      }
    }
    // the frame after a task is slow by design; keep it out of the resolution steps
    skipAdapt = 2;
  }

  // Compile everything up front so the first scroll never stutters.
  frame(sample(c));
  apply(introT < 1 ? preDawn : sample(c), 0);
  updateEnv(0, true);
  // compileAsync only visits visible objects: show every group for the pass so nothing
  // compiles mid-scroll (the glass, the beacons, the rain, a lightning bolt).
  const hidden: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if (!o.visible) {
      hidden.push(o);
      o.visible = true;
    }
  });
  lightning.prime();
  try {
    await renderer.compileAsync(scene, camera);
    await renderer.compileAsync(occScene, camera);
  } catch {
    /* compileAsync is an optimisation only */
  }
  hidden.forEach((o) => (o.visible = false));
  lightning.unprime();
  render(0);
  frameCount = 1;
  if (still) await orbitStillReady(c); // round 5 olb: a still of the logo footage waits for its frame
  opts.onReady?.();
  introStarted = true;
  last = performance.now();
  raf = requestAnimationFrame(loop);


  const onVis = () => {
    last = performance.now();
  };
  document.addEventListener('visibilitychange', onVis);

  if (still || location.search.includes('debug')) {
    (window as unknown as { __film: unknown }).__film = { renderer, scene, camera, lightning, island, ocean, sky, post, stack, beacons, sats, rain, refl, cubeRT, sample, sets, getSet, getOrbit, get c() { return c; } };
  }

  return {
    keyCount: KEYS.length,
    readyFor(k: number) {
      // The move to k passes the space sequence (4.38 to 5.7) or the pillar worlds (6.5 on).
      if (k === 5 || k === 6) return orbitWarm && !!orbit?.texturesReady();
      for (let i = 0; i < SET_BUILDERS.length; i++) {
        const from = SET_EDGES[i] - BLEND;
        const to = SET_EDGES[i + 1] + BLEND;
        if (to > k - 1 && from < k && setStage[i] !== 3) return false;
      }
      return true;
    },
    setTarget(v: number) {
      target = v;
    },
    setPaused(on: boolean) {
      paused = on;
    },
    resize() {
      resize();
      if (running) render(0);
    },
    destroy() {
      running = false;
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVis);
      post.dispose();
      sets.forEach((set) => set?.dispose());
      orbit?.dispose(); // round 4 orbit
      reflRT.dispose();
      cubeRT.dispose();
      warmRT.dispose();
      renderer.dispose();
    },
  };
}
