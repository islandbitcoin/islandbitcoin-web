import * as THREE from 'three';
import { NOISE, SKY, SKY_UNIFORMS } from './glsl';
import { KEYS, PRE_DAWN, mixSampled, sample, sampleKey, type Sampled } from './timeline';
import { createIsland } from './island';
import { createOcean } from './ocean';
import { createBeacons, createLightning, createRain, createSats } from './effects';
import { createStack } from './stack';
import { Post } from './post';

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
  destroy(): void;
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

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 7000);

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
  const skyFrag = (mode: 'dome' | 'env' | 'occ') => /* glsl */ `
    #define FBM_OCTAVES ${quality.octaves}
    ${SKY_UNIFORMS}
    ${NOISE}
    ${SKY}
    varying vec3 vDir;
    void main() {
      vec3 d = normalize(vDir);
      ${
        mode === 'occ'
          ? `if (d.y < 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
             float mu = dot(d, uSunDir);
             float disk = smoothstep(uSunSize - 0.0006, uSunSize + 0.0002, mu);
             float glow = pow(max(mu, 0.0), 260.0) * 0.5;
             vec4 cl = cloudLayer(d);
             gl_FragColor = vec4(uSunColor * (disk * 2.6 + glow) * (1.0 - cl.a * 0.94) * smoothstep(0.0, 0.01, d.y), 1.0);`
          : mode === 'env'
            ? `vec3 c = skyColor(d, 0.0);
               // A soft studio band that only reflections see: the gold always has light to show.
               float band = exp(-pow((d.y - 0.16) / 0.24, 2.0)) + 0.35 * smoothstep(-0.1, 0.7, d.y);
               vec3 warm = mix(vec3(1.0, 0.93, 0.82), normalize(uSunColor + 1e-3) * 1.6, 0.5);
               c += warm * band * uEnvLift;
               gl_FragColor = vec4(clamp(c, 0.0, 400.0), 1.0);`
            : `gl_FragColor = vec4(clamp(skyColor(d, 1.0), 0.0, 400.0), 1.0);`
      }
    }`;
  const skyVert = /* glsl */ `
    varying vec3 vDir;
    void main() {
      vDir = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`;
  const domeGeo = new THREE.SphereGeometry(3000, 64, 32);
  const domeMat = (mode: 'dome' | 'env' | 'occ') =>
    new THREE.ShaderMaterial({ uniforms: sky, vertexShader: skyVert, fragmentShader: skyFrag(mode), side: THREE.BackSide, depthWrite: false });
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
  const beacons = createBeacons();
  scene.add(beacons.group);
  const stack = createStack(quality.transmission);
  scene.add(stack.group);

  const sun = new THREE.DirectionalLight(0xffffff, 1);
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
    camera.up.set(0, 1, 0);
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

    island.update({ islandGlow: s.islandGlow, lagoonGlow: s.lagoonGlow, caustics: s.caustics * sunUp, coin: s.coin, time, electric: s.electric, sunUp });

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
    if (introT < 1) {
      const e = introT * introT * (3 - 2 * introT);
      s = mixSampled(preDawn, s, e);
    }
    if (debugOverride) s = { ...s, ...(window as unknown as { __filmOverride?: Partial<Sampled> }).__filmOverride };
    curtain = Math.min(1, curtain + dt / 1.4);

    frame(s);
    dome.position.copy(camera.position);
    occDome.position.copy(camera.position);
    lightning.update(time, s.storm, camera);
    sky.uFlash.value = lightning.flash * s.storm * 0.9;
    (sky.uFlashDir.value as THREE.Vector3).copy(lightning.flashDir);
    ocean.uniforms.uShock.value.copy(lightning.shock);
    apply(s, dt);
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
    post.finish({
      bloom: s.bloom,
      rays: s.rays,
      raysColor,
      sunScreen,
      sunOnScreen: onScreen,
      exposure: s.exposure * (0.15 + 0.85 * curtain) * (1 + lightning.flash * s.storm * 0.35),
      sat: s.sat,
      grain: s.grain,
      letterbox: s.letterbox,
      streak: Math.max(s.letterbox * onScreen, lightning.flash * s.storm),
      time,
      flash: lightning.flash,
    });

    // Callouts for the glass stack
    if (s.stack > 0.02) {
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
    opts.onFrame?.({ clock: s.clock, name: s.name, callouts });
  }

  function loop(now: number) {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (!still) time += reduced ? dt * 0.35 : dt;
    render(dt);
    frameCount++;
    if (!still && frameCount > 40) {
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
  opts.onReady?.();
  introStarted = true;
  last = performance.now();
  raf = requestAnimationFrame(loop);

  const onVis = () => {
    last = performance.now();
  };
  document.addEventListener('visibilitychange', onVis);

  if (still || location.search.includes('debug')) {
    (window as unknown as { __film: unknown }).__film = { renderer, scene, camera, lightning, island, ocean, sky, post, stack, beacons, sats, rain, refl, cubeRT, sample, get c() { return c; } };
  }

  return {
    keyCount: KEYS.length,
    setTarget(v: number) {
      target = v;
    },
    resize,
    destroy() {
      running = false;
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVis);
      post.dispose();
      reflRT.dispose();
      cubeRT.dispose();
      renderer.dispose();
    },
  };
}
