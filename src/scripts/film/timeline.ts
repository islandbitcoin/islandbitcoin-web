// The film's script: one day on the island as a list of keyframes. Scroll position maps to a
// continuous keyframe coordinate c (0 = first key, 1 = second, ...). Every value in the film
// is interpolated from here, so the scene is a pure function of c plus ambient time.

export type V3 = [number, number, number];

export interface Key {
  name: string;
  clock: number; // minutes after midnight, shown in the header clock
  sunEl: number; // degrees above the horizon
  sunAz: number; // degrees, 0 = -Z, 90 = +X
  sunSize: number; // angular radius scale (1 = default disk)
  sunDisk: number; // brightness of the sun's disk near the horizon (it rises with the sun)
  envLift: number; // soft studio light that only reflections see, so the gold reads as gold in dim light
  sunColor: string;
  sunInt: number;
  moon: number;
  zenith: string;
  horizon: string;
  glow: string;
  clouds: number;
  cloudDark: number;
  stars: number;
  fog: number;
  exposure: number;
  sat: number;
  waves: number;
  deep: string;
  shallow: string;
  bio: number;
  cam: V3;
  look: V3;
  fov: number; // vertical fov on a 16:9 screen
  shift: number; // horizontal lens shift on wide screens (positive moves the subject right)
  tall: number; // vertical lens shift on tall screens, in NDC (positive moves the subject up)
  islandGlow: number;
  lagoonGlow: number;
  caustics: number;
  coin: number; // how much the bitcoin in the lagoon glows
  sats: number;
  satsSpeed: number;
  electric: number;
  rain: number;
  storm: number;
  letterbox: number;
  stack: number;
  explode: number;
  beacons: [number, number, number, number];
  bloom: number;
  rays: number;
  grain: number;
}

const base: Key = {
  name: 'Dawn',
  clock: 370,
  sunEl: 2.2,
  sunAz: -13,
  sunSize: 1,
  sunDisk: 12,
  envLift: 0.6,
  sunColor: '#ffb347',
  sunInt: 1.25,
  moon: 0,
  zenith: '#24185a',
  horizon: '#b2507c',
  glow: '#ffa63a',
  clouds: 0.22,
  cloudDark: 0.3,
  stars: 0.12,
  fog: 1,
  exposure: 0.9,
  sat: 1.12,
  waves: 0.55,
  deep: '#070a24',
  shallow: '#2f4f86',
  bio: 0,
  cam: [0, 4.8, 42],
  look: [0, 6.3, 0],
  fov: 30,
  shift: 0,
  tall: 0.4,
  islandGlow: 0,
  lagoonGlow: 0,
  caustics: 0.25,
  coin: 0,
  sats: 0,
  satsSpeed: 0.5,
  electric: 0,
  rain: 0,
  storm: 0,
  letterbox: 0,
  stack: 0,
  explode: 0,
  beacons: [0, 0, 0, 0],
  bloom: 1.2,
  rays: 1,
  grain: 0.045,
};

const k = (o: Partial<Key>): Key => ({ ...base, ...o });

// Shown only during the opening, before the first scroll.
export const PRE_DAWN: Key = k({
  name: 'Before dawn',
  clock: 338,
  sunEl: -5.5,
  sunAz: -13,
  sunInt: 0.9,
  zenith: '#0b0a22',
  horizon: '#4b2d6e',
  glow: '#d0607a',
  stars: 0.85,
  clouds: 0.3,
  exposure: 0.95,
  waves: 0.5,
  deep: '#04040f',
  shallow: '#1b1f42',
  cam: [0, 3.0, 56],
  look: [0, 5.6, 0],
  rays: 0,
  bloom: 0.8,
  tall: 0,
});

export const KEYS: Key[] = [
  // 0 · Dawn: the logo, alive. The sun climbs out of the sea behind the island.
  k({ tall: 0 }),
  // 1 · Morning: the loop of sats lights up around the island.
  k({
    name: 'Morning',
    envLift: 0.45,
    clock: 505,
    sunEl: 22,
    sunAz: 38,
    sunColor: '#fff0d2',
    sunInt: 1.1,
    zenith: '#2a66b0',
    horizon: '#a8d6ef',
    glow: '#fff0c4',
    clouds: 0.3,
    cloudDark: 0,
    stars: 0,
    sat: 1.08,
    deep: '#05304a',
    shallow: '#1ab3c2',
    waves: 0.5,
    cam: [5.5, 23.4, 33.2],
    look: [0.6, -0.4, 0.4],
    fov: 33,
    shift: 0.3,
    caustics: 0.8,
    sats: 0.85,
    satsSpeed: 0.55,
    rays: 0.12,
    bloom: 0.7,
  }),
  // 2 · Late morning, from above: the island is a coin.
  k({
    name: 'Late morning',
    envLift: 0.22,
    clock: 640,
    sunEl: 44,
    sunAz: 150,
    sunColor: '#fff6e2',
    sunInt: 1,
    zenith: '#2d72bd',
    horizon: '#b6def3',
    glow: '#fff6dc',
    clouds: 0.22,
    cloudDark: 0,
    stars: 0,
    sat: 1.1,
    deep: '#043a56',
    shallow: '#26c7d2',
    waves: 0.45,
    cam: [0.01, 50, 7],
    look: [0, 0, 0.6],
    fov: 36,
    shift: 0.16,
    caustics: 1,
    coin: 0.35,
    sats: 1,
    satsSpeed: 0.6,
    rays: 0,
    bloom: 0.65,
    tall: 0,
  }),
  // 3 · Afternoon: a storm builds over the sea.
  k({
    name: 'Storm',
    envLift: 0.42,
    clock: 880,
    sunEl: 38,
    sunAz: 70,
    sunColor: '#c9d3e6',
    sunInt: 0.25,
    zenith: '#353e50',
    horizon: '#76808f',
    glow: '#c3cfe4',
    clouds: 0.86,
    cloudDark: 0.55,
    stars: 0,
    exposure: 0.92,
    sat: 0.82,
    deep: '#08161f',
    shallow: '#2a6670',
    waves: 1.25,
    cam: [-27, 6.2, 25],
    look: [0, 2.2, 0],
    fov: 38,
    shift: 0.32,
    caustics: 0.3,
    sats: 0.4,
    satsSpeed: 0.7,
    rain: 0.45,
    storm: 0.45,
    rays: 0,
    bloom: 0.8,
  }),
  // 4 · The strike. Lightning charges the lagoon; the loop turns electric.
  k({
    name: 'Storm',
    envLift: 0.42,
    clock: 920,
    sunEl: 36,
    sunAz: 72,
    sunColor: '#aebbd6',
    sunInt: 0.08,
    zenith: '#1d2230',
    horizon: '#454e60',
    glow: '#98a9cf',
    clouds: 1,
    cloudDark: 0.82,
    stars: 0,
    exposure: 0.96,
    sat: 0.8,
    deep: '#050d14',
    shallow: '#1d4f5c',
    waves: 1.75,
    cam: [-9, 5, 50],
    look: [0, 9, 0],
    fov: 42,
    shift: 0.3,
    lagoonGlow: 0.9,
    caustics: 0.2,
    coin: 0.8,
    sats: 0.95,
    satsSpeed: 1.25,
    electric: 1,
    rain: 1,
    storm: 1,
    rays: 0,
    bloom: 1,
  }),
  // 5 · Sunset, letterboxed: One Love Bitcoin.
  k({
    name: 'Sunset',
    envLift: 0.42,
    clock: 1085,
    sunEl: 0.3,
    sunAz: 92,
    sunSize: 1.9,
    sunDisk: 1.8,
    sunColor: '#ff7426',
    sunInt: 0.9,
    zenith: '#231c55',
    horizon: '#d65a34',
    glow: '#ff8c2a',
    clouds: 0.5,
    cloudDark: 0,
    stars: 0,
    exposure: 0.78,
    sat: 1.25,
    deep: '#170b20',
    shallow: '#6a3446',
    waves: 0.55,
    cam: [-52, 1.7, 7],
    look: [0, 2.4, 0.5],
    fov: 20,
    shift: 0,
    lagoonGlow: 0,
    caustics: 0.2,
    coin: 0,
    sats: 0.2,
    satsSpeed: 0.5,
    letterbox: 1,
    rays: 0.3,
    bloom: 0.85,
    grain: 0.05,
  }),
  // 6 · Blue hour: Atoll, an exploded stack of glass above the lagoon.
  k({
    name: 'Blue hour',
    envLift: 0.55,
    clock: 1125,
    sunEl: -4.5,
    sunAz: 104,
    sunColor: '#ff9a6a',
    sunInt: 0.7,
    zenith: '#121848',
    horizon: '#6b4c9c',
    glow: '#ff8a6e',
    clouds: 0.28,
    cloudDark: 0.1,
    stars: 0.3,
    exposure: 1.05,
    sat: 1.1,
    deep: '#080a22',
    shallow: '#213d72',
    waves: 0.45,
    cam: [14, 15.5, 18.5],
    look: [0, 5.4, 0],
    fov: 34,
    shift: 0.38,
    islandGlow: 0.45,
    lagoonGlow: 0.25,
    caustics: 0.15,
    coin: 0.25,
    sats: 0.25,
    stack: 1,
    explode: 1,
    rays: 0.15,
    bloom: 0.95,
    tall: 0.24,
  }),
];

// 7–10 · Night: four beacons for the four pillars, one at a time.
const NIGHT: Partial<Key> = {
  name: 'Night',
  envLift: 0.16,
  sunEl: -26,
  sunAz: 120,
  sunColor: '#9fb4ff',
  sunInt: 0,
  moon: 1,
  zenith: '#03040e',
  horizon: '#111a3e',
  glow: '#22306a',
  clouds: 0.14,
  cloudDark: 0.3,
  stars: 1,
  exposure: 1.1,
  sat: 1.08,
  deep: '#010309',
  shallow: '#05283a',
  waves: 0.45,
  bio: 1,
  islandGlow: 1,
  lagoonGlow: 0.35,
  caustics: 0,
  coin: 0.55,
  sats: 0.45,
  satsSpeed: 0.45,
  rays: 0,
  bloom: 1.05,
};
const beaconCam = (angleDeg: number, dist: number, height: number): { cam: V3; look: V3 } => {
  const a = (angleDeg * Math.PI) / 180;
  const bx = Math.cos(a) * 12;
  const bz = Math.sin(a) * 12;
  // Stand outside the beacon, a little to its side, looking back across the island.
  const side = a + 0.5;
  return {
    cam: [bx + Math.cos(side) * dist, height, bz + Math.sin(side) * dist],
    look: [bx * 0.55, 6.5, bz * 0.55],
  };
};
export const BEACON_ANGLES = [100, 10, 280, 190];
KEYS.push(
  k({ ...NIGHT, clock: 1270, ...beaconCam(BEACON_ANGLES[0], 26, 7), fov: 38, shift: 0.18, beacons: [1, 0, 0, 0] }),
  k({ ...NIGHT, clock: 1305, ...beaconCam(BEACON_ANGLES[1], 26, 7.5), fov: 38, shift: 0.18, beacons: [1, 1, 0, 0] }),
  k({ ...NIGHT, clock: 1340, ...beaconCam(BEACON_ANGLES[2], 26, 8), fov: 38, shift: 0.18, beacons: [1, 1, 1, 0] }),
  k({ ...NIGHT, clock: 1375, ...beaconCam(BEACON_ANGLES[3], 26, 8.5), fov: 38, shift: 0.18, beacons: [1, 1, 1, 1] }),
  // 11 · Finale: high above the island under the stars.
  k({
    ...NIGHT,
    name: 'Midnight',
    clock: 1419,
    cam: [0.01, 74, 30],
    look: [0, -2, 2],
    fov: 40,
    shift: 0.42,
    coin: 1,
    lagoonGlow: 0.34,
    sats: 1,
    satsSpeed: 0.5,
    beacons: [1, 1, 1, 1],
    bloom: 0.95,
    // On phones the island sits low so the words above it stay clear of the coin.
    tall: -0.24,
  }),
);

// Which DOM anchor each key sits on: [section id, local progress through the section's stuck span].
export const ANCHORS: Array<[string, number]> = [
  ['dawn', 0.55],
  ['mission', 0.18],
  ['mission', 0.86],
  ['flash', 0.15],
  ['flash', 0.72],
  ['film', 0.5],
  ['atoll', 0.5],
  ['pillars', 0.5],
  ['energy', 0.5],
  ['rails', 0.5],
  ['foundation', 0.5],
  ['updates', 0.75],
];

// ---------------------------------------------------------------------------------------------

export interface Sampled {
  name: string;
  clock: number;
  sunEl: number;
  sunAz: number;
  sunSize: number;
  sunDisk: number;
  envLift: number;
  sunColor: V3;
  sunInt: number;
  moon: number;
  zenith: V3;
  horizon: V3;
  glow: V3;
  clouds: number;
  cloudDark: number;
  stars: number;
  fog: number;
  exposure: number;
  sat: number;
  waves: number;
  deep: V3;
  shallow: V3;
  bio: number;
  cam: V3;
  look: V3;
  fov: number;
  shift: number;
  tall: number;
  islandGlow: number;
  lagoonGlow: number;
  caustics: number;
  coin: number;
  sats: number;
  satsSpeed: number;
  electric: number;
  rain: number;
  storm: number;
  letterbox: number;
  stack: number;
  explode: number;
  beacons: [number, number, number, number];
  bloom: number;
  rays: number;
  grain: number;
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const colorCache = new Map<string, V3>();
function hexLinear(hex: string): V3 {
  let v = colorCache.get(hex);
  if (!v) {
    const n = parseInt(hex.slice(1), 16);
    v = [toLinear(((n >> 16) & 255) / 255), toLinear(((n >> 8) & 255) / 255), toLinear((n & 255) / 255)];
    colorCache.set(hex, v);
  }
  return v;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerp3 = (a: V3, b: V3, t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const ease = (t: number) => t * t * (3 - 2 * t);

function catmull(p0: V3, p1: V3, p2: V3, p3: V3, t: number): V3 {
  const t2 = t * t;
  const t3 = t2 * t;
  const out: V3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    out[i] =
      0.5 *
      (2 * p1[i] +
        (-p0[i] + p2[i]) * t +
        (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2 +
        (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3);
  }
  return out;
}

const NUMERIC: Array<keyof Key> = [
  'clock', 'sunEl', 'sunAz', 'sunSize', 'sunDisk', 'envLift', 'sunInt', 'moon', 'clouds', 'cloudDark', 'stars', 'fog', 'exposure',
  'sat', 'waves', 'bio', 'fov', 'shift', 'tall', 'islandGlow', 'lagoonGlow', 'caustics', 'coin', 'sats', 'satsSpeed',
  'electric', 'rain', 'storm', 'letterbox', 'stack', 'explode', 'bloom', 'rays', 'grain',
];
const COLORS: Array<keyof Key> = ['sunColor', 'zenith', 'horizon', 'glow', 'deep', 'shallow'];

function blendKeys(a: Key, b: Key, t: number, camA?: V3, camB?: V3, lookA?: V3, lookB?: V3): Sampled {
  const e = ease(t);
  const s = {} as Record<string, unknown>;
  s.name = t < 0.5 ? a.name : b.name;
  for (const f of NUMERIC) s[f] = lerp(a[f] as number, b[f] as number, e);
  for (const f of COLORS) s[f] = lerp3(hexLinear(a[f] as string), hexLinear(b[f] as string), e);
  s.cam = camA && camB ? lerp3(camA, camB, e) : lerp3(a.cam, b.cam, e);
  s.look = lookA && lookB ? lerp3(lookA, lookB, e) : lerp3(a.look, b.look, e);
  s.beacons = a.beacons.map((v, i) => lerp(v, b.beacons[i], e)) as [number, number, number, number];
  return s as unknown as Sampled;
}

export function sample(c: number): Sampled {
  const n = KEYS.length;
  const x = Math.min(Math.max(c, 0), n - 1);
  const i = Math.min(Math.floor(x), n - 2);
  const t = x - i;
  const out = blendKeys(KEYS[i], KEYS[i + 1], t);
  // Camera rides a Catmull-Rom spline through every key so the move never stops dead.
  const P = (j: number) => KEYS[Math.min(Math.max(j, 0), n - 1)];
  const te = ease(t) * 0.35 + t * 0.65;
  out.cam = catmull(P(i - 1).cam, P(i).cam, P(i + 1).cam, P(i + 2).cam, te);
  out.look = catmull(P(i - 1).look, P(i).look, P(i + 1).look, P(i + 2).look, te);
  return out;
}

export function mixSampled(a: Sampled, b: Sampled, t: number): Sampled {
  const s = {} as Record<string, unknown>;
  s.name = t < 0.5 ? a.name : b.name;
  for (const f of NUMERIC) s[f] = lerp(a[f as keyof Sampled] as number, b[f as keyof Sampled] as number, t);
  for (const f of COLORS) s[f] = lerp3(a[f as keyof Sampled] as V3, b[f as keyof Sampled] as V3, t);
  s.cam = lerp3(a.cam, b.cam, t);
  s.look = lerp3(a.look, b.look, t);
  s.beacons = a.beacons.map((v, i) => lerp(v, b.beacons[i], t)) as [number, number, number, number];
  return s as unknown as Sampled;
}

export function sampleKey(key: Key): Sampled {
  return blendKeys(key, key, 0);
}

/** Round 4 hand-off between the orbit sequence and the construction descent: the island-world
 *  frame at c = 5.6. The orbit builder owns these numbers; the descent reads them. */
// Round 4 orbit: 38 degrees down, as from a plane, so the dark sea below the camera stays out of a phone's frame.
export const ORBIT_HANDOFF = { c: 5.6, cam: [0, 115, 147] as [number, number, number], look: [0, 0, 0] as [number, number, number], fov: 40 };
