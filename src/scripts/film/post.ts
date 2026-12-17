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

export interface DofParams {
  focus: number;
  aperture: number;
  near: number;
  far: number;
}

export class Post {
  hdr: THREE.WebGLRenderTarget;
  // Resolved full-size buffers for the sets: [A, B] while one world opens into the next.
  slots: THREE.WebGLRenderTarget[] = [];
  dofRT: THREE.WebGLRenderTarget;
  private dofPass: Pass;
  private resolvePass: Pass;
  private mixPass: Pass;
  private maxBlur = 18;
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
    this.hdr.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    this.slots = [rt(1, 1), rt(1, 1)];
    this.dofRT = rt(1, 1);
    // Depth of field in one gather pass at half size (after Gustafsson's single-pass bokeh):
    // samples spiral out by the golden angle, bright points become discs.
    this.dofPass = new Pass(
      /* glsl */ `
      #define FBM_OCTAVES 1
      ${NOISE}
      uniform sampler2D tColor;
      uniform sampler2D tDepth;
      uniform vec2 uTexel;
      uniform float uNear;
      uniform float uFar;
      uniform float uFocus;
      uniform float uAperture;
      uniform float uMaxBlur;
      uniform float uStep;
      varying vec2 vUv;
      float linZ(float d) {
        float z = d * 2.0 - 1.0;
        return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
      }
      float blurSize(float z) {
        return clamp(uAperture * abs(1.0 - uFocus / z), 0.0, uMaxBlur);
      }
      void main() {
        float zc = linZ(texture2D(tDepth, vUv).r);
        float cs = blurSize(zc);
        vec3 col = texture2D(tColor, vUv).rgb;
        float tot = 1.0;
        // Interleaved gradient noise: an even, structured spread of start angles that the
        // resolve pass's small filter averages away (white noise left hairy edges on fish).
        float ang = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
        float radius = 1.0;
        for (int i = 0; i < 72; i++) {
          if (radius >= uMaxBlur) break;
          vec2 tc = vUv + vec2(cos(ang), sin(ang)) * uTexel * radius;
          vec3 sc = min(texture2D(tColor, tc).rgb, vec3(60.0));
          float sz = linZ(texture2D(tDepth, tc).r);
          float ss = blurSize(sz);
          if (sz > zc) ss = clamp(ss, 0.0, cs * 2.0);
          float m = smoothstep(radius - 0.5, radius + 0.5, ss);
          col += mix(col / tot, sc, m);
          tot += 1.0;
          ang += 2.39996323;
          radius += uStep / radius;
        }
        gl_FragColor = vec4(col / tot, cs);
      }`,
      {
        tColor: { value: null },
        tDepth: { value: null },
        uTexel: { value: new THREE.Vector2() },
        uNear: { value: 0.1 },
        uFar: { value: 100 },
        uFocus: { value: 5 },
        uAperture: { value: 0 },
        uMaxBlur: { value: 18 },
        uStep: { value: 2.5 },
      },
      geo,
    );
    this.resolvePass = new Pass(
      /* glsl */ `
      uniform sampler2D tSharp;
      uniform sampler2D tDof;
      uniform vec2 uDofTexel;
      uniform float uOn;
      varying vec2 vUv;
      void main() {
        vec3 s = texture2D(tSharp, vUv).rgb;
        // A five-tap tent over the half-size blur smooths the gather's sampling noise.
        vec4 d = texture2D(tDof, vUv) * 0.36
          + (texture2D(tDof, vUv + uDofTexel * vec2(0.9, 0.9)) + texture2D(tDof, vUv + uDofTexel * vec2(-0.9, 0.9))
          + texture2D(tDof, vUv + uDofTexel * vec2(0.9, -0.9)) + texture2D(tDof, vUv + uDofTexel * vec2(-0.9, -0.9))) * 0.16;
        float k = uOn * smoothstep(0.5, 1.8, d.a);
        gl_FragColor = vec4(mix(s, d.rgb, k), 1.0);
      }`,
      { tSharp: { value: null }, tDof: { value: null }, uDofTexel: { value: new THREE.Vector2(1, 1) }, uOn: { value: 0 } },
      geo,
    );
    // One world opens into the next: an iris from a point the two shots share, with a ragged edge.
    this.mixPass = new Pass(
      /* glsl */ `
      #define FBM_OCTAVES 3
      ${NOISE}
      uniform sampler2D tA;
      uniform sampler2D tB;
      uniform float uMix;
      uniform vec2 uCenter;
      uniform float uAspect;
      uniform float uGlow;
      uniform vec3 uGlowColor;
      uniform float uMatch;
      varying vec2 vUv;
      void main() {
        vec3 a = texture2D(tA, vUv).rgb;
        vec3 b = texture2D(tB, vUv).rgb;
        vec2 d = (vUv - uCenter) * vec2(max(uAspect, 1.0), max(1.0 / uAspect, 1.0));
        float r = length(d) / 1.2;
        float n = (fbm(vUv * vec2(uAspect, 1.0) * 3.0 + uMix * 1.7) - 0.5) * 0.3;
        float edge = uMix * 1.75;
        float m = 1.0 - smoothstep(edge - 0.32, edge, r + n);
        float rim = exp(-pow((r + n - (edge - 0.16)) / 0.09, 2.0)) * (1.0 - smoothstep(0.85, 1.0, uMix)) * smoothstep(0.0, 0.08, uMix);
        // A match cut: the shots line up, so the new world simply rises through the old, brightest first.
        float lb = clamp(dot(b, vec3(0.3, 0.55, 0.15)), 0.0, 2.0);
        float md = smoothstep(0.0, 1.0, clamp(uMix * 1.5 - 0.25 + (lb - 0.4) * 0.3, 0.0, 1.0));
        m = mix(m, md, uMatch);
        float g = uGlow * (1.0 - uMatch);
        vec3 c = mix(a, b, m);
        c += uGlowColor * rim * g;
        c *= 1.0 + g * 0.6 * sin(3.14159 * clamp(uMix, 0.0, 1.0));
        gl_FragColor = vec4(c, 1.0);
      }`,
      {
        tA: { value: null },
        tB: { value: null },
        uMix: { value: 0 },
        uCenter: { value: new THREE.Vector2(0.5, 0.5) },
        uAspect: { value: 1 },
        uGlow: { value: 1 },
        uGlowColor: { value: new THREE.Color(1, 0.7, 0.35) },
        uMatch: { value: 0 },
      },
      geo,
    );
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
    this.slots.forEach((t) => t.setSize(w, h));
    this.dofRT.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
    // Bokeh reach scales with the picture: about 2.6% of the width at most.
    this.maxBlur = Math.max(6, Math.min(30, Math.ceil(w / 2) * 0.026));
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

  // Copy what is in hdr into a slot, with depth of field when the shot asks for it.
  resolve(slot: 0 | 1, dof: DofParams | null) {
    const r = this.renderer;
    const on = !!dof && dof.aperture > 0.05;
    if (on && dof) {
      const p = this.dofPass;
      p.u.tColor.value = this.hdr.texture;
      p.u.tDepth.value = this.hdr.depthTexture;
      p.u.uTexel.value.set(1 / this.dofRT.width, 1 / this.dofRT.height);
      p.u.uNear.value = dof.near;
      p.u.uFar.value = dof.far;
      p.u.uFocus.value = dof.focus;
      p.u.uAperture.value = dof.aperture * this.maxBlur;
      p.u.uMaxBlur.value = this.maxBlur;
      p.u.uStep.value = (this.maxBlur * this.maxBlur) / (2 * 60);
      p.render(r, this.dofRT);
    }
    const rp = this.resolvePass;
    rp.u.tSharp.value = this.hdr.texture;
    rp.u.tDof.value = this.dofRT.texture;
    rp.u.uDofTexel.value.set(1 / this.dofRT.width, 1 / this.dofRT.height);
    rp.u.uOn.value = on ? 1 : 0;
    rp.render(r, this.slots[slot]);
  }

  // Blend slot A into slot B through an iris; the result lands in hdr for the usual finish.
  mix(m: number, center: THREE.Vector2, glow: number, glowColor: THREE.Color, match = 0) {
    const p = this.mixPass;
    p.u.tA.value = this.slots[0].texture;
    p.u.tB.value = this.slots[1].texture;
    p.u.uMix.value = m;
    p.u.uCenter.value.copy(center);
    p.u.uAspect.value = this.w / this.h;
    p.u.uGlow.value = glow;
    p.u.uGlowColor.value.copy(glowColor);
    p.u.uMatch.value = match;
    p.render(this.renderer, this.hdr);
  }

  finish(params: PostParams, source?: THREE.Texture) {
    const r = this.renderer;
    const src = source ?? this.hdr.texture;
    // bloom
    const pf = this.prefilter;
    pf.u.tIn.value = src;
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
    c.u.tScene.value = src;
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
    [this.hdr, this.occlusion, this.rays, this.dofRT, ...this.slots, ...this.down, ...this.up].forEach((t) => t.dispose());
  }
}
