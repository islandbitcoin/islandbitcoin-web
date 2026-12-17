import * as THREE from 'three';
import { NOISE, SKY, SKY_UNIFORMS } from './glsl';
import { SHORE_GLSL } from './island';

// The sea around the island: a polar grid that is dense near the island and sparse at the
// horizon, displaced by Gerstner swell, shaded with the same analytic sky as the dome.

function buildOceanGeometry(radial: number, angular: number) {
  const r0 = 9.4;
  const r1 = 4200;
  const pos: number[] = [];
  for (let j = 0; j <= angular; j++) {
    const th = (j / angular) * Math.PI * 2;
    const c = Math.cos(th);
    const s = Math.sin(th);
    for (let i = 0; i <= radial; i++) {
      const r = r0 + (r1 - r0) * Math.pow(i / radial, 2.6);
      pos.push(c * r, 0, s * r);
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
  g.setIndex(idx);
  return g;
}

export interface Ocean {
  mesh: THREE.Mesh;
  uniforms: Record<string, THREE.IUniform>;
}

export function createOcean(
  sky: Record<string, THREE.IUniform>,
  refl: { tex: THREE.IUniform; matrix: THREE.IUniform; on: THREE.IUniform },
  shore: THREE.Texture,
  quality: { octaves: number; oceanRadial: number; oceanAngular: number },
): Ocean {
  const uniforms: Record<string, THREE.IUniform> = {
    ...sky,
    uShore: { value: shore },
    uReflTex: refl.tex,
    uReflMatrix: refl.matrix,
    uReflOn: refl.on,
    uWaves: { value: 0.5 },
    uDeep: { value: new THREE.Color() },
    uShallowC: { value: new THREE.Color() },
    uBio: { value: 0 },
    uFogDensity: { value: 0.0016 },
    uClimbHaze: { value: 0 },
    uShock: { value: new THREE.Vector4(0, 0, 99, 0) },
    uPanHole: { value: 0 },
    uSunUp: { value: 1 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uWaves;
      uniform mat4 uReflMatrix;
      varying vec3 vW;
      varying vec3 vN;
      varying vec4 vRefl;
      varying float vCrest;

      vec3 gerstner(vec2 dir, float steep, float wl, float speed, vec3 p, inout vec3 tg, inout vec3 bn) {
        float k = 6.2831853 / wl;
        float c = sqrt(9.8 / k) * speed;
        vec2 d = normalize(dir);
        float f = k * (dot(d, p.xz) - c * uTime);
        float a = steep / k;
        float sf = sin(f);
        float cf = cos(f);
        tg += vec3(-d.x * d.x * steep * sf, d.x * steep * cf, -d.x * d.y * steep * sf);
        bn += vec3(-d.x * d.y * steep * sf, d.y * steep * cf, -d.y * d.y * steep * sf);
        return vec3(d.x * a * cf, a * sf, d.y * a * cf);
      }

      void main() {
        vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
        float r = length(p.xz);
        float calm = 0.3 + 0.7 * smoothstep(13.0, 30.0, r);
        float far = 1.0 - smoothstep(500.0, 1500.0, r);
        float amp = uWaves * calm * far;
        vec3 tg = vec3(1.0, 0.0, 0.0);
        vec3 bn = vec3(0.0, 0.0, 1.0);
        vec3 disp = vec3(0.0);
        disp += gerstner(vec2(1.0, 0.35), 0.11 * amp, 34.0, 1.0, p, tg, bn);
        disp += gerstner(vec2(0.6, 1.0), 0.09 * amp, 21.0, 1.0, p, tg, bn);
        disp += gerstner(vec2(-0.4, 1.0), 0.07 * amp, 13.0, 1.0, p, tg, bn);
        disp += gerstner(vec2(1.0, -0.7), 0.06 * amp, 8.5, 1.0, p, tg, bn);
        p += disp;
        vCrest = disp.y;
        vN = normalize(cross(bn, tg));
        vW = p;
        vRefl = uReflMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      #define FBM_OCTAVES ${quality.octaves}
      ${SKY_UNIFORMS}
      ${NOISE}
      ${SKY}
      ${SHORE_GLSL}
      uniform sampler2D uReflTex;
      uniform float uReflOn;
      uniform float uWaves;
      uniform vec3 uDeep;
      uniform vec3 uShallowC;
      uniform float uBio;
      uniform float uFogDensity;
      uniform float uClimbHaze;
      uniform vec4 uShock;
      uniform float uPanHole;
      uniform float uSunUp;
      varying vec3 vW;
      varying vec3 vN;
      varying vec4 vRefl;
      varying float vCrest;

      vec2 ripples(vec2 p, float t) {
        vec2 g = vec2(0.0);
        g += vec2(0.92, 0.39) * cos(dot(p, vec2(0.92, 0.39)) * 0.9 + t * 1.6) * 0.6;
        g += vec2(-0.31, 0.95) * cos(dot(p, vec2(-0.31, 0.95)) * 1.4 + t * 1.9) * 0.45;
        g += vec2(0.68, -0.73) * cos(dot(p, vec2(0.68, -0.73)) * 2.3 + t * 2.6) * 0.3;
        g += vec2(-0.86, -0.51) * cos(dot(p, vec2(-0.86, -0.51)) * 3.7 + t * 3.3) * 0.2;
        g += vec2(0.17, 0.98) * cos(dot(p, vec2(0.17, 0.98)) * 5.9 + t * 4.1) * 0.13;
        g += vec2(0.99, -0.12) * cos(dot(p, vec2(0.99, -0.12)) * 9.1 + t * 5.2) * 0.08;
        return g;
      }

      // Round sparks on a jittered grid, each twinkling on its own phase. One tap per cell:
// a spark stays inside its cell, so there are no seams to hide.
float sparks(vec2 p, float t) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  float h1 = hash12(i);
  float h2 = hash12(i + 17.31);
  vec2 o = 0.28 + 0.44 * vec2(h1, h2) - f;
  float life = 0.5 + 0.5 * sin(t * (0.8 + 2.2 * h1) + h2 * 40.0);
  return exp(-dot(o, o) * 70.0) * life * life * life * step(0.72, h2);
}
void main() {
        vec2 sr = shoreRadii(vW.xz);
        // When the island becomes a pan the sea closes round its skirt.
        sr.x = mix(sr.x, 13.3, uPanHole);
        float r = length(vW.xz);
        if (r < sr.x - 0.6) discard;

        float dist = length(cameraPosition - vW);
        vec3 V = (cameraPosition - vW) / dist;
        float detailFade = exp(-dist / 160.0);
        vec2 g = ripples(vW.xz, uTime) * (0.05 + 0.06 * uWaves) * detailFade;
        vec3 N = normalize(vN + vec3(-g.x, 0.0, -g.y));

        // Lightning shockwave travelling out across the water.
        float sd = length(vW.xz - uShock.xy);
        float front = uShock.z * 22.0;
        float rq = (sd - front) / 1.6;
        float ring = exp(-rq * rq) * uShock.w * exp(-uShock.z * 1.4);
        N = normalize(N + vec3((vW.x - uShock.x), 0.0, (vW.z - uShock.y)) / max(sd, 0.001) * ring * 0.6);

        float NdV = max(dot(N, V), 0.0);
        float F = 0.02 + 0.98 * pow(clamp(1.0 - NdV, 0.0, 1.0), 5.0);
        vec3 R = reflect(-V, N);
        R.y = abs(R.y) + 0.002;
        vec3 refl = skyColor(R, 1.0);
        if (uReflOn > 0.5) {
          vec4 rc = vRefl;
          rc.xy += N.xz * rc.w * 0.04;
          vec4 ro = texture2DProj(uReflTex, rc);
          // Rough storm water breaks the island's reflection up instead of mirroring it.
          float calm = 1.0 - 0.8 * smoothstep(0.45, 0.85, uClouds);
          refl = refl * (1.0 - ro.a * calm) + ro.rgb * calm;
        }

        float sv = sunVisibility();
        float rs = max(dot(R, uSunDir), 0.0);
        // Overcast skies take the sun's glitter off the water.
        vec3 spec = uSunColor * (pow(rs, 1200.0) * 70.0 + pow(rs, 90.0) * 0.35) * sv * uSunInt * (1.0 - smoothstep(0.45, 0.85, uClouds));
        float rm = max(dot(R, uMoonDir), 0.0);
        spec += vec3(0.75, 0.82, 1.0) * (pow(rm, 900.0) * 18.0 + pow(rm, 60.0) * 0.25) * uMoon;

        // The reef shelf: turquoise close in, deep blue further out.
        float shelf = 1.0 - smoothstep(sr.x + 0.5, sr.x + 11.0, r);
        vec3 body = mix(uDeep, uShallowC, shelf * shelf);
        body += uShallowC * clamp(vCrest * 0.6, 0.0, 1.0) * 0.25 * (0.3 + 0.7 * uSunUp);
        vec3 col = mix(body, refl, F) + spec;

        // Foam where the swell meets the reef.
        float n = vnoise(vW.xz * 1.7 + vec2(uTime * 0.35, -uTime * 0.2)) * 0.6 + vnoise(vW.xz * 4.3 - uTime * 0.5) * 0.4;
        float foamBand = smoothstep(sr.x + 1.6 + n * 0.8, sr.x - 0.2, r);
        float lace = smoothstep(0.44, 0.5, n) * (1.0 - smoothstep(0.56, 0.66, n));
        float foam = foamBand * (lace * 0.85 + smoothstep(0.62, 0.8, n + foamBand * 0.25) * 0.6);
        vec3 foamCol = mix(uHorizon, vec3(1.0), 0.55) * (0.25 + 0.95 * uSunUp) + vec3(0.1, 0.55, 0.7) * uBio * 0.6;
        // Foam fades at night, so the shore is a soft glow instead of a ragged ring.
        col = mix(col, foamCol, foam * 0.9 * (0.3 + 0.7 * uSunUp));

        // Bioluminescence: blue sparks where the water moves, like Jamaica's luminous lagoon.
        if (uBio > 0.01) {
          float sp = sparks(vW.xz * 2.4, uTime) * 2.4 + sparks(vW.xz * 5.3 + 9.1, uTime * 1.3) * 1.1;
          float crest = smoothstep(-0.05, 0.4, vCrest);
          float nearShore = 1.0 - smoothstep(sr.x, sr.x + 16.0, r);
          col += vec3(0.1, 0.65, 1.0) * uBio * (sp * (0.3 + crest) * (0.25 + nearShore) + foam * 0.55) * detailFade;
        }

        col += vec3(0.65, 0.85, 1.0) * ring * 6.0;

        // Fade to the exact sky colour at the horizon.
        vec3 hz = skyGradient(normalize(vec3(-V.x, 0.012, -V.z)));
        float fog = 1.0 - exp(-dist * uFogDensity);
        if (uClimbHaze > 0.0) {
          // The climb to orbit. Seen steeply from above, the view's compass direction collapses
          // (the haze would take the zenith's colour) and the sea right below is near enough to
          // show through as a dark patch. Toward straight down, use the horizon colour averaged
          // round the compass, and keep the sea inside the haze.
          float steep = smoothstep(0.35, 0.8, V.y) * uClimbHaze;
          vec3 avgHz = vec3(0.0);
          for (int i = 0; i < 8; i++) {
            float a = float(i) * 0.7853982;
            avgHz += skyGradient(normalize(vec3(cos(a), 0.012, sin(a))));
          }
          hz = mix(hz, avgHz * 0.125, steep);
          fog = max(fog, steep);
        }
        col = mix(col, hz, fog);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(buildOceanGeometry(quality.oceanRadial, quality.oceanAngular), material);
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}
