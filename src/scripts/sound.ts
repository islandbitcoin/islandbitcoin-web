// Optional sound for the home page, made with WebAudio alone (no audio files). nav.ts loads it
// the first time the visitor turns sound on. Each part of the day has its own bed: the ocean
// from dawn to night with rain in the storm, a steelpan motif in the panyard, an airy pad for
// energy, a low drone under the sea and glassy chimes for the foundation. Beds crossfade over
// about a second as the film position moves.
//
// The film can also send cues as window events named 'ib:cue':
//   { name: 'strike' }            thunder
//   { name: 'pan', midi, vel }    one steelpan note (vel 0 to 1)
// While pan cues are arriving, the built-in motif stays quiet.

export interface Sound {
  setOn(on: boolean): void;
}

const MASTER = 0.5;
const SIXTEENTH = 0.15; // 100 beats a minute
const LOOP = 48 * SIXTEENTH; // two bars of phrase, one bar of rest
const CUE_QUIET = 6; // seconds the motif waits after the last pan cue

// An original motif for this site: [sixteenth, midi note, velocity]. A calypso lilt in C,
// melody on the tenor pan and a few low notes underneath.
const MOTIF: Array<[number, number, number]> = [
  [0, 76, 0.8], [0, 60, 0.42], [3, 79, 0.6], [6, 81, 0.72], [6, 55, 0.34], [8, 79, 0.55], [8, 57, 0.38],
  [11, 76, 0.6], [14, 74, 0.52], [14, 55, 0.32], [16, 72, 0.74], [16, 53, 0.42], [19, 74, 0.58],
  [22, 76, 0.7], [22, 55, 0.34], [24, 79, 0.56], [24, 60, 0.38], [27, 74, 0.55], [30, 72, 0.78], [30, 48, 0.44],
];
const CHIMES = [84, 86, 88, 91, 93, 96];

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
/** 1 inside [a, b], fading to 0 over `e` on either side. */
const span = (c: number, a: number, b: number, e = 0.3) => (c < a ? clamp(1 - (a - c) / e, 0, 1) : c > b ? clamp(1 - (c - b) / e, 0, 1) : 1);

function noise(ctx: BaseAudioContext, seconds: number, brown: boolean) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let v = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) {
        v = (v + 0.02 * w) / 1.02;
        d[i] = v * 3.5;
      } else d[i] = w;
    }
    if (brown) {
      // Level the drift so the loop point joins without a click.
      const drift = d[len - 1] - d[0];
      for (let i = 0; i < len; i++) d[i] -= (drift * i) / (len - 1);
    }
  }
  return buf;
}

/** Reverb impulse response: stereo noise with an exponential-ish decay. */
function impulse(ctx: BaseAudioContext, seconds: number, decay: number) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

export function createSound(ctx: AudioContext, getC: () => number): Sound {
  // ---- master bus: a gentle compressor, and a reverb fed from every bed
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -20;
  comp.knee.value = 18;
  comp.ratio.value = 3;
  comp.attack.value = 0.008;
  comp.release.value = 0.3;
  comp.connect(ctx.destination);
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(comp);
  const verb = ctx.createConvolver();
  verb.buffer = impulse(ctx, 3.2, 3.4);
  const verbOut = ctx.createGain();
  verbOut.gain.value = 0.42;
  verb.connect(verbOut).connect(master);

  const white = noise(ctx, 3, false);
  const brown = noise(ctx, 6, true);

  const gain = (v: number) => {
    const g = ctx.createGain();
    g.gain.value = v;
    return g;
  };
  const filter = (type: BiquadFilterType, freq: number, q: number) => {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  };
  const loop = (buf: AudioBuffer) => {
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.start(0, Math.random() * buf.duration);
    return s;
  };
  const lfo = (rate: number, depth: number, target: AudioParam, type: OscillatorType = 'sine') => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = rate;
    o.connect(gain(depth)).connect(target);
    o.start();
  };
  /** A bed: its gain follows the scene, then a dry path and a reverb send. */
  const bus = (level: number, wet: number) => {
    const g = gain(0);
    g.connect(gain(level)).connect(master);
    g.connect(gain(level * wet)).connect(verb);
    return g;
  };

  // ---- ocean: two slow swells of filtered noise, left and right, with a little foam
  const ocean = bus(0.34, 0.22);
  for (const [pos, rate, drift] of [[-0.55, 0.083, 0.051], [0.55, 0.067, 0.043]]) {
    const side = ctx.createStereoPanner();
    side.pan.value = pos;
    side.connect(ocean);
    const lp = filter('lowpass', 520, 0.4);
    const swell = gain(0.55);
    loop(brown).connect(lp).connect(swell).connect(side);
    lfo(rate, 0.38, swell.gain);
    lfo(drift, 0.12, swell.gain);
    lfo(rate, 320, lp.frequency);
    const foam = gain(0.025);
    loop(white).connect(filter('bandpass', 2600, 0.6)).connect(foam).connect(side);
    lfo(rate, 0.02, foam.gain);
  }

  // ---- rain for the storm
  const rain = bus(0.16, 0.35);
  loop(white).connect(filter('highpass', 1400, 0.5)).connect(filter('lowpass', 7800, 0.3)).connect(rain);
  const patter = gain(0.45);
  loop(white).connect(filter('bandpass', 4200, 1.2)).connect(patter).connect(rain);
  lfo(5.3, 0.25, patter.gain, 'triangle');

  // ---- energy: an airy pad
  const pad = bus(0.06, 0.6);
  const padLp = filter('lowpass', 1500, 0.7);
  padLp.connect(pad);
  lfo(0.07, 600, padLp.frequency);
  for (const m of [53, 60, 64, 67, 72]) {
    for (const cents of [-7, 7]) {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = mtof(m);
      o.detune.value = cents;
      o.connect(gain(0.18)).connect(padLp);
      o.start();
    }
  }
  const air = gain(0.06);
  loop(white).connect(filter('highpass', 6500, 0.4)).connect(air).connect(pad);
  lfo(0.11, 0.03, air.gain);

  // ---- under the sea: a muffled low drone
  const drone = bus(0.22, 0.3);
  const droneLp = filter('lowpass', 190, 1.6);
  droneLp.connect(drone);
  lfo(0.05, 70, droneLp.frequency);
  for (const [f, type, level] of [[55, 'sine', 0.6], [55.4, 'sawtooth', 0.12], [82.4, 'sine', 0.25], [110.3, 'triangle', 0.08]] as Array<[number, OscillatorType, number]>) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.connect(gain(level)).connect(droneLp);
    o.start();
  }
  const deep = gain(0.5);
  loop(brown).connect(filter('lowpass', 320, 0.5)).connect(deep).connect(drone);
  lfo(0.09, 0.2, deep.gain);

  // ---- note buses: the panyard motif follows the scene; film cues and thunder play at a fixed level
  const motif = bus(0.2, 0.35);
  const chimes = bus(0.1, 0.8);
  const cues = bus(0.2, 0.35);
  cues.gain.value = 1;
  const fx = bus(0.5, 0.5);
  fx.gain.value = 1;

  /** One steelpan note: partials near 1x, 2x and 3x, a fast attack and a decay of about 1.2 s. */
  function pan(midi: number, vel: number, when: number, dest: AudioNode) {
    const f = mtof(midi);
    const ring = 1 + clamp((72 - midi) / 36, -0.3, 0.6); // low notes ring longer
    const partials: Array<[number, number, number]> = [
      [1, 1, 1.2],
      [1.0031, 0.32, 1.05], // a close neighbour for the shimmer
      [2.004, 0.5, 0.75],
      [3.013, 0.24, 0.42],
      [4.18, 0.1, 0.14], // the stick's ping
    ];
    for (const [ratio, amp, decay] of partials) {
      const o = ctx.createOscillator();
      o.frequency.value = f * ratio;
      const g = ctx.createGain();
      const end = when + decay * ring;
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, 0.22 * amp * vel), when + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, end);
      o.connect(g).connect(dest);
      o.start(when);
      o.stop(end + 0.05);
    }
  }

  /** A soft glass chime: bell-like partials, slow to fade. */
  function chime(when: number) {
    const f = mtof(CHIMES[Math.floor(Math.random() * CHIMES.length)]);
    for (const [ratio, amp, decay] of [[1, 1, 2.6], [2.76, 0.35, 1.4], [5.4, 0.14, 0.7]]) {
      const o = ctx.createOscillator();
      o.frequency.value = f * ratio;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(0.12 * amp, when + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, when + decay);
      o.connect(g).connect(chimes);
      o.start(when);
      o.stop(when + decay + 0.05);
    }
  }

  /** Thunder: a short crack, then a low rumble that rolls twice. */
  function thunder() {
    const t = ctx.currentTime + 0.03;
    const crack = ctx.createBufferSource();
    crack.buffer = white;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.0001, t);
    cg.gain.exponentialRampToValueAtTime(0.32, t + 0.012);
    cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    crack.connect(filter('bandpass', 1600, 0.6)).connect(cg).connect(fx);
    crack.start(t, Math.random() * 2);
    crack.stop(t + 0.6);
    const rumble = ctx.createBufferSource();
    rumble.buffer = brown;
    const lp = filter('lowpass', 260, 0.8);
    lp.frequency.setValueAtTime(260, t);
    lp.frequency.exponentialRampToValueAtTime(70, t + 4.5);
    const rg = ctx.createGain();
    rg.gain.setValueAtTime(0.0001, t);
    rg.gain.exponentialRampToValueAtTime(0.9, t + 0.12);
    rg.gain.exponentialRampToValueAtTime(0.3, t + 0.7);
    rg.gain.linearRampToValueAtTime(0.7, t + 1.15);
    rg.gain.exponentialRampToValueAtTime(0.0001, t + 5.2);
    rumble.connect(lp).connect(rg).connect(fx);
    rumble.start(t, Math.random() * 1.5);
    rumble.stop(t + 5.4);
  }

  // ---- the mix follows the film position
  const beds: Array<[GainNode, (c: number) => number]> = [
    [ocean, (c) => Math.max(span(c, -99, 6.35), 0.6 * span(c, 10.65, 99))],
    [rain, (c) => span(c, 3, 4.5)],
    [motif, (c) => span(c, 6.65, 7.35)],
    [pad, (c) => span(c, 7.65, 8.35)],
    [drone, (c) => span(c, 8.65, 9.35)],
    [chimes, (c) => span(c, 9.65, 10.35)],
  ];
  let lastCue = -99;
  let loopStart = -1;
  let nextEvent = 0;
  let nextChime = 0;

  function scheduleMotif(now: number) {
    if (loopStart < 0) {
      loopStart = now + 0.1;
      nextEvent = 0;
    }
    const horizon = now + 0.4;
    for (;;) {
      if (nextEvent >= MOTIF.length) {
        loopStart += LOOP;
        nextEvent = 0;
      }
      const [pos, midi, vel] = MOTIF[nextEvent];
      const t = loopStart + pos * SIXTEENTH + (Math.random() - 0.5) * 0.012;
      if (t > horizon) break;
      if (t >= now) pan(midi, clamp(vel + (Math.random() - 0.5) * 0.12, 0.1, 1), t, motif);
      nextEvent++;
    }
  }

  function tick() {
    const c = getC();
    const now = ctx.currentTime;
    for (const [node, weight] of beds) node.gain.setTargetAtTime(weight(c), now, 0.33);
    if (span(c, 6.65, 7.35) > 0.02 && now - lastCue > CUE_QUIET) scheduleMotif(now);
    else loopStart = -1;
    if (span(c, 9.65, 10.35) > 0.05 && now >= nextChime) {
      chime(now + 0.05);
      nextChime = now + 0.8 + Math.random() * 1.6;
    }
  }

  let on = false;
  let timer = 0;
  let sleepTimer = 0;

  addEventListener('ib:cue', (e) => {
    if (!on) return;
    const d = (e as CustomEvent<{ name?: string; midi?: number; vel?: number }>).detail;
    if (!d) return;
    if (d.name === 'strike') thunder();
    else if (d.name === 'pan' && typeof d.midi === 'number' && Number.isFinite(d.midi)) {
      lastCue = ctx.currentTime;
      const vel = typeof d.vel === 'number' && Number.isFinite(d.vel) ? d.vel : 0.7;
      pan(clamp(d.midi, 36, 108), clamp(vel, 0, 1), ctx.currentTime + 0.01, cues);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!on) return;
    clearInterval(timer);
    if (document.hidden) void ctx.suspend();
    else {
      void ctx.resume();
      timer = window.setInterval(tick, 100);
    }
  });

  return {
    setOn(v: boolean) {
      if (v === on) return;
      on = v;
      clearTimeout(sleepTimer);
      clearInterval(timer);
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(master.gain.value, now);
      if (on) {
        void ctx.resume();
        master.gain.linearRampToValueAtTime(MASTER, now + 1.2);
        tick();
        timer = window.setInterval(tick, 100);
      } else {
        master.gain.linearRampToValueAtTime(0, now + 0.5);
        sleepTimer = window.setTimeout(() => void ctx.suspend(), 700);
      }
    },
  };
}
