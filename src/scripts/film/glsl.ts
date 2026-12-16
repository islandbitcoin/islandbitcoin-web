// Shared GLSL: hashing, noise and the analytic sky. The sky function is used by the sky
// dome, the ocean and lagoon reflections, and the environment capture, so every surface
// agrees on what the sky looks like at each moment of the day.

export const NOISE = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < FBM_OCTAVES; i++) {
    s += a * vnoise(p);
    p = m * p;
    a *= 0.5;
  }
  return s;
}
`;

export const SKY_UNIFORMS = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunSize;
uniform float uSunDisk;
uniform float uEnvLift;
uniform vec3 uMoonDir;
uniform float uMoon;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGlow;
uniform float uSunInt;
uniform float uClouds;
uniform float uCloudDark;
uniform float uStars;
uniform float uTime;
uniform float uFlash;
uniform vec3 uFlashDir;
uniform vec3 uSea;
`;

export const SKY = /* glsl */ `
float sunVisibility() {
  return smoothstep(-0.22, 0.03, uSunDir.y);
}

vec3 skyGradient(vec3 d) {
  float y = d.y;
  float h = max(y, 0.0);
  vec3 col = mix(uHorizon, uZenith, pow(smoothstep(0.0, 0.3, h), 0.55));
  col += uHorizon * 0.22 * exp(-h * 16.0);
  col = mix(col, uSea, smoothstep(0.0, -0.22, y));
  float m = max(dot(d, uSunDir), 0.0);
  float sv = sunVisibility();
  col += uGlow * uSunInt * sv * (0.018 * pow(m, 6.0) + 0.22 * pow(m, 64.0) + 1.3 * pow(m, 420.0));
  vec2 dh = normalize(d.xz + vec2(1e-4));
  vec2 sh = normalize(uSunDir.xz + vec2(1e-4));
  float side = dot(dh, sh) * 0.5 + 0.5;
  float low = 1.0 - smoothstep(0.0, 0.45, abs(uSunDir.y));
  col += uGlow * uSunInt * low * exp(-abs(y) * 8.0) * pow(clamp(side, 0.0, 1.0), 3.0) * 0.38;
  // Away from a low sun the sky stays cool and dark, which gives the metal something to contrast.
  vec3 anti = mix(uZenith, uHorizon, 0.3);
  col = mix(col, anti, (1.0 - clamp(side, 0.0, 1.0)) * low * 0.7 * (1.0 - smoothstep(0.0, 0.45, h)) * step(-0.05, y));
  return col;
}

vec4 cloudLayer(vec3 d) {
  if (d.y < 0.0 || uClouds < 0.01) return vec4(0.0);
  vec2 p = d.xz / (d.y + 0.12);
  p = p * 1.15 + vec2(uTime * 0.012, uTime * 0.004);
  float n = fbm(p);
  float cov = mix(0.78, 0.22, uClouds);
  float a = smoothstep(cov, cov + 0.22, n) * smoothstep(0.0, 0.06, d.y);
  float n2 = fbm(p * 2.3 + vec2(7.3, 1.7));
  float dens = smoothstep(cov - 0.05, cov + 0.55, n * 0.65 + n2 * 0.45);
  float mu = max(dot(d, uSunDir), 0.0);
  float sv = sunVisibility();
  vec3 lit = mix(uHorizon * 1.05, uGlow * 1.3, 0.1 + 0.9 * pow(mu, 5.0) * sv) * (0.55 + 0.45 * sv);
  lit += uGlow * uSunInt * sv * pow(mu, 10.0) * (1.0 - dens) * 1.6;
  vec3 dark = mix(uZenith * 0.65, uHorizon * 0.38, 0.35);
  vec3 c = mix(lit, dark, clamp(dens * 0.85 + uCloudDark * 0.8, 0.0, 1.0));
  float fl = uFlash * (0.3 + 2.6 * pow(max(dot(d, uFlashDir), 0.0), 5.0));
  c += vec3(0.7, 0.78, 1.0) * fl * (0.35 + dens);
  return vec4(c, clamp(a, 0.0, 1.0));
}

vec3 starField(vec3 d) {
  if (uStars < 0.01 || d.y < -0.02) return vec3(0.0);
  vec3 p = d * 240.0;
  vec3 i = floor(p);
  vec3 f = fract(p) - 0.5;
  float h = hash13(i);
  float s = step(0.9962, h);
  float core = smoothstep(0.45, 0.0, length(f));
  float tw = 0.65 + 0.35 * sin(uTime * (0.7 + h * 4.0) + h * 91.0);
  vec3 tint = mix(vec3(0.72, 0.82, 1.0), vec3(1.0, 0.86, 0.72), fract(h * 37.0));
  float bright = 0.7 + 7.0 * pow(fract(h * 123.4), 6.0);
  vec3 stars = tint * s * core * tw * bright;
  vec3 mwN = normalize(vec3(0.42, 0.5, -0.76));
  float bd = dot(d, mwN) * 3.0;
  float band = exp(-bd * bd);
  float dust = fbm(vec2(atan(d.z, d.x) * 5.0, d.y * 9.0));
  vec3 mw = mix(vec3(0.38, 0.42, 0.72), vec3(0.8, 0.62, 0.7), dust) * band * (0.2 + 0.8 * dust) * 0.2;
  vec3 q = d * 620.0;
  float h2 = hash13(floor(q));
  float s2 = step(0.9955 - band * 0.012, h2) * smoothstep(0.45, 0.0, length(fract(q) - 0.5));
  return (stars + mw + vec3(0.8, 0.86, 1.0) * s2 * 0.9) * uStars * smoothstep(-0.02, 0.12, d.y);
}

vec3 moonDisk(vec3 d) {
  if (uMoon < 0.01) return vec3(0.0);
  float mu = dot(d, uMoonDir);
  float disk = smoothstep(0.99968, 0.9998, mu);
  vec3 off = normalize(uMoonDir + vec3(0.011, 0.005, 0.004));
  float shade = smoothstep(0.99972, 0.99984, dot(d, off));
  float m = max(mu, 0.0);
  float glow = pow(m, 500.0) * 0.5 + pow(m, 30.0) * 0.05;
  return vec3(0.86, 0.9, 1.0) * uMoon * (disk * (1.0 - shade * 0.94) * 7.0 + glow);
}

// withDisks: 1 draws the sun and moon disks (dome, ocean glitter), 0 leaves them out
// (environment capture, where the directional light already carries the sun).
vec3 skyColor(vec3 d, float withDisks) {
  vec3 col = skyGradient(d);
  vec4 cl = cloudLayer(d);
  col += (starField(d) + moonDisk(d) * withDisks) * (1.0 - cl.a);
  if (withDisks > 0.5) {
    float mu = dot(d, uSunDir);
    float disk = smoothstep(uSunSize, uSunSize + 0.00012, mu) * smoothstep(-0.01, 0.004, d.y);
    col += uSunColor * disk * uSunDisk * mix(1.0, 2.5, smoothstep(0.02, 0.3, uSunDir.y)) * (1.0 - cl.a * 0.9);
  }
  return mix(col, cl.rgb, cl.a);
}
`;

// Shared helpers for AgX-style tone mapping and small grading tools used by the composite pass.
export const TONEMAP = /* glsl */ `
vec3 agxContrast(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
// Scene-linear sRGB in, display-linear sRGB out. The AgX transform as three.js ships it
// (after Filament and Blender), inset and outset both, so colours keep their saturation.
vec3 agx(vec3 color) {
  const mat3 toRec2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
  const mat3 toLinearSRGB = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
  const mat3 inset = mat3(
    vec3(0.856627153315983, 0.137318972929847, 0.11189821299995),
    vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
    vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
  const mat3 outset = mat3(
    vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
    vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
    vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
  color = inset * (toRec2020 * color);
  color = clamp((log2(max(color, vec3(1e-10))) + 12.47393) / 16.500999, 0.0, 1.0);
  color = agxContrast(color);
  color = outset * color;
  color = pow(max(color, vec3(0.0)), vec3(2.2));
  return clamp(toLinearSRGB * color, 0.0, 1.0);
}
// The look: extra saturation in display-linear space.
vec3 agxPunchy(vec3 v, float sat) {
  float luma = dot(v, vec3(0.2126, 0.7152, 0.0722));
  return max(luma + sat * (v - luma), 0.0);
}
vec3 encodeSRGB(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
`;

// The sky as a dome, as the light the gold and glass reflect (env), or as the sun alone (occ).
export const skyFragment = (mode: 'dome' | 'env' | 'occ', octaves: number) => /* glsl */ `
  #define FBM_OCTAVES ${octaves}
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
export const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
