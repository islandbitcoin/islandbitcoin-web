import * as THREE from 'three';
import { NOISE, TONEMAP } from './glsl';

// Post: HDR bloom (prefilter, five-level down/up chain), light shafts from an occlusion
// buffer, and one composite pass that grades, tone maps (AgX) and writes the screen.

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

function triangle() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
  return g;
}

const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

class Pass {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  constructor(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, geo: THREE.BufferGeometry) {
    this.material = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
  }
  get u() {
    return this.material.uniforms;
  }
  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null) {
    renderer.setRenderTarget(target);
    renderer.render(this.mesh, camera);
  }
}

const rt = (w: number, h: number, samples = 0, depth = false) =>
  new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
    type: THREE.HalfFloatType,
    samples,
    depthBuffer: depth,
    stencilBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
  });

export interface PostParams {
  bloom: number;
  rays: number;
  raysColor: THREE.Color;
  sunScreen: THREE.Vector2;
  sunOnScreen: number;
  exposure: number;
  sat: number;
  grain: number;
  letterbox: number;
  streak: number;
  time: number;
  flash: number;
}

export class Post {
  hdr: THREE.WebGLRenderTarget;
  occlusion: THREE.WebGLRenderTarget;
  rays: THREE.WebGLRenderTarget;
  down: THREE.WebGLRenderTarget[] = [];
  up: THREE.WebGLRenderTarget[] = [];
  private prefilter: Pass;
  private downPass: Pass;
  private upPass: Pass;
  private raysPass: Pass;
  private composite: Pass;
  private levels = 5;
  private w = 1;
  private h = 1;

  constructor(private renderer: THREE.WebGLRenderer, private msaa: number, raySamples: number) {
    const geo = triangle();
    this.hdr = rt(1, 1, msaa, true);
    this.occlusion = rt(1, 1);
    this.rays = rt(1, 1);
    for (let i = 0; i < this.levels; i++) {
      this.down.push(rt(1, 1));
      this.up.push(rt(1, 1));
    }
    this.prefilter = new Pass(
      /* glsl */ `
      uniform sampler2D tIn;
      uniform vec2 uTexel;
      uniform float uThreshold;
      varying vec2 vUv;
      void main() {
        vec3 c = texture2D(tIn, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
        c += texture2D(tIn, vUv + uTexel * vec2(1.0, -1.0)).rgb;
        c += texture2D(tIn, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
        c += texture2D(tIn, vUv + uTexel * vec2(1.0, 1.0)).rgb;
        c *= 0.25;
        float br = max(c.r, max(c.g, c.b));
        float knee = uThreshold * 0.6;
        float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
        soft = soft * soft / (4.0 * knee + 1e-4);
        c *= max(soft, br - uThreshold) / max(br, 1e-4);
        gl_FragColor = vec4(min(c, vec3(48.0)), 1.0);
      }`,
      { tIn: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 1.1 } },
      geo,
    );
    this.downPass = new Pass(
      /* glsl */ `
      uniform sampler2D tIn;
      uniform vec2 uTexel;
      varying vec2 vUv;
      void main() {
        vec3 c = texture2D(tIn, vUv).rgb * 0.5;
        c += texture2D(tIn, vUv + uTexel * vec2(-1.0, -1.0)).rgb * 0.125;
        c += texture2D(tIn, vUv + uTexel * vec2(1.0, -1.0)).rgb * 0.125;
        c += texture2D(tIn, vUv + uTexel * vec2(-1.0, 1.0)).rgb * 0.125;
        c += texture2D(tIn, vUv + uTexel * vec2(1.0, 1.0)).rgb * 0.125;
        gl_FragColor = vec4(c, 1.0);
      }`,
      { tIn: { value: null }, uTexel: { value: new THREE.Vector2() } },
      geo,
    );
    this.upPass = new Pass(
      /* glsl */ `
      uniform sampler2D tLow;
      uniform sampler2D tHigh;
      uniform vec2 uTexel;
      uniform float uRadius;
      varying vec2 vUv;
      void main() {
        vec2 d = uTexel * uRadius;
        vec3 c = texture2D(tLow, vUv).rgb * 4.0;
        c += texture2D(tLow, vUv + vec2(-d.x, 0.0)).rgb * 2.0;
        c += texture2D(tLow, vUv + vec2(d.x, 0.0)).rgb * 2.0;
        c += texture2D(tLow, vUv + vec2(0.0, -d.y)).rgb * 2.0;
        c += texture2D(tLow, vUv + vec2(0.0, d.y)).rgb * 2.0;
        c += texture2D(tLow, vUv + vec2(-d.x, -d.y)).rgb;
        c += texture2D(tLow, vUv + vec2(d.x, -d.y)).rgb;
        c += texture2D(tLow, vUv + vec2(-d.x, d.y)).rgb;
        c += texture2D(tLow, vUv + vec2(d.x, d.y)).rgb;
        c /= 16.0;
        gl_FragColor = vec4(texture2D(tHigh, vUv).rgb + c, 1.0);
      }`,
      { tLow: { value: null }, tHigh: { value: null }, uTexel: { value: new THREE.Vector2() }, uRadius: { value: 1 } },
      geo,
    );
    this.raysPass = new Pass(
      /* glsl */ `
      #define FBM_OCTAVES 1
      ${NOISE}
      uniform sampler2D tOcc;
      uniform vec2 uSun;
      uniform float uDensity;
      uniform float uDecay;
      uniform float uWeight;
      varying vec2 vUv;
      void main() {
        const int N = ${raySamples};
        vec2 delta = (vUv - uSun) * uDensity / float(N);
        float j = hash12(vUv * 913.7);
        vec2 uv = vUv - delta * j;
        float illum = 1.0;
        vec3 acc = vec3(0.0);
        for (int i = 0; i < N; i++) {
          uv -= delta;
          acc += texture2D(tOcc, uv).rgb * illum * uWeight;
          illum *= uDecay;
        }
        gl_FragColor = vec4(acc, 1.0);
      }`,
      { tOcc: { value: null }, uSun: { value: new THREE.Vector2(0.5, 0.5) }, uDensity: { value: 0.92 }, uDecay: { value: 0.965 }, uWeight: { value: 0.07 } },
      geo,
    );
    this.composite = new Pass(
      /* glsl */ `
      #define FBM_OCTAVES 1
      ${NOISE}
      ${TONEMAP}
      uniform sampler2D tScene;
      uniform sampler2D tBloom;
      uniform sampler2D tStreak;
      uniform sampler2D tRays;
      uniform float uBloom;
      uniform float uRays;
      uniform vec3 uRaysColor;
      uniform float uExposure;
      uniform float uSat;
      uniform float uGrain;
      uniform float uLetterbox;
      uniform float uStreak;
      uniform float uTime;
      uniform float uAspect;
      uniform vec2 uRes;
      varying vec2 vUv;
      void main() {
        vec2 uv = vUv;
        vec2 dir = uv - 0.5;
        float ca = dot(dir, dir) * 0.0055;
        vec3 col;
        col.r = texture2D(tScene, uv - dir * ca).r;
        col.g = texture2D(tScene, uv).g;
        col.b = texture2D(tScene, uv + dir * ca).b;
        col += texture2D(tBloom, uv).rgb * uBloom * 0.14;
        if (uStreak > 0.01) {
          vec3 s = vec3(0.0);
          for (int i = -6; i <= 6; i++) {
            float fi = float(i);
            s += texture2D(tStreak, uv + vec2(fi * 0.028, 0.0)).rgb * exp(-abs(fi) * 0.32);
          }
          col += s * vec3(0.55, 0.72, 1.0) * uStreak * 0.05;
        }
        col += texture2D(tRays, uv).rgb * uRays * uRaysColor;
        col *= uExposure;
        col = agx(col);
        col = agxPunchy(col, uSat);
        col = encodeSRGB(col);
        col = mix(col, col * col * (3.0 - 2.0 * col), 0.2);
        vec2 vd = dir * vec2(max(uAspect, 1.0), max(1.0 / uAspect, 1.0));
        float vig = smoothstep(1.15, 0.25, length(vd));
        col *= mix(0.62, 1.0, vig);
        float n = hash12(uv * uRes + fract(uTime * 7.31) * 517.0) - 0.5;
        col += n * uGrain;
        float bar = uLetterbox * (uAspect >= 1.0 ? max(0.11, (1.0 - uAspect / 2.76) * 0.5) : 0.17);
        float edge = 1.5 / uRes.y;
        float lb = smoothstep(bar - edge, bar + edge, uv.y) * smoothstep(bar - edge, bar + edge, 1.0 - uv.y);
        col *= lb;
        col += (hash12(uv * uRes * 1.37 + 11.0) - 0.5) / 255.0;
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }`,
      {
        tScene: { value: null },
        tBloom: { value: null },
        tStreak: { value: null },
        tRays: { value: null },
        uBloom: { value: 1 },
        uRays: { value: 0 },
        uRaysColor: { value: new THREE.Color(1, 0.8, 0.5) },
        uExposure: { value: 1 },
        uSat: { value: 1 },
        uGrain: { value: 0.04 },
        uLetterbox: { value: 0 },
        uStreak: { value: 0 },
        uTime: { value: 0 },
        uAspect: { value: 1 },
        uRes: { value: new THREE.Vector2(1, 1) },
      },
      geo,
    );
  }

  setSize(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.hdr.setSize(w, h);
    this.occlusion.setSize(Math.ceil(w / 4), Math.ceil(h / 4));
    this.rays.setSize(Math.ceil(w / 4), Math.ceil(h / 4));
    let dw = Math.ceil(w / 2);
    let dh = Math.ceil(h / 2);
    for (let i = 0; i < this.levels; i++) {
      this.down[i].setSize(dw, dh);
      this.up[i].setSize(dw, dh);
      dw = Math.max(1, Math.ceil(dw / 2));
      dh = Math.max(1, Math.ceil(dh / 2));
    }
  }

  renderRays(sun: THREE.Vector2, strength: number) {
    if (strength <= 0.001) return;
    const p = this.raysPass;
    p.u.tOcc.value = this.occlusion.texture;
    p.u.uSun.value.copy(sun);
    p.render(this.renderer, this.rays);
  }

  finish(params: PostParams) {
    const r = this.renderer;
    // bloom
    const pf = this.prefilter;
    pf.u.tIn.value = this.hdr.texture;
    pf.u.uTexel.value.set(1 / this.w, 1 / this.h);
    pf.render(r, this.down[0]);
    for (let i = 1; i < this.levels; i++) {
      const dp = this.downPass;
      dp.u.tIn.value = this.down[i - 1].texture;
      dp.u.uTexel.value.set(1 / this.down[i - 1].width, 1 / this.down[i - 1].height);
      dp.render(r, this.down[i]);
    }
    let low = this.down[this.levels - 1];
    for (let i = this.levels - 2; i >= 0; i--) {
      const up = this.upPass;
      up.u.tLow.value = low.texture;
      up.u.tHigh.value = this.down[i].texture;
      up.u.uTexel.value.set(1 / low.width, 1 / low.height);
      up.u.uRadius.value = 1;
      up.render(r, this.up[i]);
      low = this.up[i];
    }
    const c = this.composite;
    c.u.tScene.value = this.hdr.texture;
    c.u.tBloom.value = this.up[0].texture;
    c.u.tStreak.value = this.down[2].texture;
    c.u.tRays.value = this.rays.texture;
    c.u.uBloom.value = params.bloom;
    c.u.uRays.value = params.rays * params.sunOnScreen;
    c.u.uRaysColor.value.copy(params.raysColor);
    c.u.uExposure.value = params.exposure;
    c.u.uSat.value = params.sat;
    c.u.uGrain.value = params.grain;
    c.u.uLetterbox.value = params.letterbox;
    c.u.uStreak.value = params.streak;
    c.u.uTime.value = params.time;
    c.u.uAspect.value = this.w / this.h;
    c.u.uRes.value.set(this.w, this.h);
    c.render(r, null);
  }

  dispose() {
    [this.hdr, this.occlusion, this.rays, ...this.down, ...this.up].forEach((t) => t.dispose());
  }
}
