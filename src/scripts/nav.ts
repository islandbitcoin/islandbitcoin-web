// More ways through the day than scrolling: a sideways swipe, the arrow and page keys, the
// chapter rail, and a small control that steps through the scenes or plays them as a film.
// A scene is one of the film's twelve keys (ANCHORS in film/timeline.ts). Travel between
// scenes is a scroll at an even pace, so the film plays the transition on the way.
import { ANCHORS } from './film/timeline';

export interface NavHooks {
  /** Scroll position of each film key, as home.ts measures it. */
  anchors: () => number[];
  /** Film position for a scroll position, as home.ts maps it. */
  cAt: (y: number) => number;
  /** Whether the film has everything for the move to scene k (a first visit may still be
   *  building it). Play waits on the current shot until it does. */
  ready?: (k: number) => boolean;
}

interface SoundApi {
  setOn(on: boolean): void;
}

const SWIPE_MIN = 50;
const SWIPE_RATIO = 1.4;
// Play: one scene's trip takes PLAY_TRAVEL times its weight, then the film holds there.
const PLAY_TRAVEL = 4800;
const PLAY_HOLD = 1900;
/** The longest play waits on a shot for the next world before moving on anyway, ms. */
const READY_WAIT = 8000;
/** The most a move's clock advances in one frame, ms: a slow frame pauses the move
 *  instead of skipping part of it (round 6, his first run on an iPhone). */
const MAX_STEP = 40;
// Longer holds where there is something to stay for: the One Love spin and its theme (5), and
// the panyard's players and calypso (7).
const HOLD: Record<number, number> = { 5: 5200, 7: 3200 };
// How much longer the trip into scene k takes than a plain one, by what happens on the way:
// the lightning (4), the climb to space (5), the dive and the build (6), the island turning
// into the pan (7), the halo into the sun (8), and the dissolves into the pillar worlds.
const WEIGHT = [1, 1, 1, 1, 1.2, 1.5, 1.5, 1.25, 1.2, 1.1, 1.15, 1.1];
// Stretches of film he asked to watch for longer (round 6): [from, to, times as long]. The
// pace elsewhere is unchanged; a trip through one of these just takes longer.
const LINGER: Array<[number, number, number]> = [
  [4.66, 4.95, 3.2], // the Earth zoom-out: over the clouds, the horizon curves, the whole globe
  [5.6, 5.97, 2.2], // the Atoll's construction time-lapse
  [9.36, 9.64, 3], // out of the sea into the roots
];
// Share of a trip spent speeding up, and again slowing down; the rest is an even cruise.
const RAMP = 0.22;
// The opening shot holds this long after Play before the film moves on, so it can breathe.
const OPENING_HOLD = 3800;
const SOUND_KEY = 'ib:sound';

const ICONS = {
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 5.5 16 12l-6.5 6.5"/></svg>',
  play: '<svg class="icon-play" viewBox="0 0 24 24" aria-hidden="true"><path class="is-solid" d="M8 5.6v12.8a1 1 0 0 0 1.53.85l10.1-6.4a1 1 0 0 0 0-1.7L9.53 4.75A1 1 0 0 0 8 5.6z"/></svg>',
  pause: '<svg class="icon-pause" viewBox="0 0 24 24" aria-hidden="true"><rect class="is-solid" x="6.5" y="5" width="4" height="14" rx="1.2"/><rect class="is-solid" x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>',
  sound: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z"/><path class="icon-waves" d="M15.5 9.2a4 4 0 0 1 0 5.6M18.2 6.6a7.6 7.6 0 0 1 0 10.8"/><path class="icon-mute" d="m16 10 4 4m0-4-4 4"/></svg>',
  full: '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="icon-grow" d="M5 9.5V5h4.5M19 9.5V5h-4.5M5 14.5V19h4.5M19 14.5V19h-4.5"/><path class="icon-shrink" d="M9.5 5v4.5H5M14.5 5v4.5H19M9.5 19v-4.5H5M14.5 19v-4.5H19"/></svg>',
  ring: '<svg class="scenes__ring" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="20" pathLength="1"/></svg>',
};

/** Share of the trip covered at time share t: speed rises smoothly to an even cruise, holds it,
 *  and eases off at the end. A transition anywhere in the trip plays at the cruise speed,
 *  about 1.3 times the average (an ease-in-out curve peaked at 3 times, mid-trip, which is
 *  where the scene edges are). */
function cruise(t: number) {
  const v = 1 / (1 - RAMP);
  const up = (x: number) => v * (x / 2 - (RAMP / (2 * Math.PI)) * Math.sin((Math.PI * x) / RAMP));
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  if (t < RAMP) return up(t);
  if (t > 1 - RAMP) return 1 - up(1 - t);
  return v * (t - RAMP / 2);
}
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Watching time for film position u: one per unit of film, more inside the LINGER stretches. */
function filmTime(u: number) {
  let t = u;
  for (const [a, b, f] of LINGER) t += (f - 1) * clamp(u - a, 0, b - a);
  return t;
}
/** The film position at watching time t (the inverse of filmTime). */
function filmPos(t: number) {
  let extra = 0;
  for (const [a, b, f] of LINGER) {
    const ta = a + extra;
    if (t <= ta) break;
    const tb = ta + f * (b - a);
    if (t < tb) return a + (t - ta) / f;
    extra += (f - 1) * (b - a);
  }
  return t - extra;
}

function stored(kind: 'local' | 'session', key: string, value?: string): string | null {
  try {
    const s = kind === 'local' ? localStorage : sessionStorage;
    if (value === undefined) return s.getItem(key);
    s.setItem(key, value);
  } catch {
    // Storage can be blocked (private modes, strict settings). Everything still works without it.
  }
  return null;
}

export function initNav(hooks: NavHooks) {
  const html = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const last = ANCHORS.length - 1;

  // ---- the control
  const dock = document.createElement('div');
  dock.className = 'scenes';
  dock.setAttribute('role', 'group');
  dock.setAttribute('aria-label', 'Scenes');
  dock.innerHTML =
    `<button type="button" data-scene-prev aria-label="Previous scene" title="Previous scene (left arrow)">${ICONS.prev}</button>` +
    `<button type="button" data-scene-play aria-pressed="false" aria-label="Play the film" title="Play or pause (space)">${ICONS.ring}${ICONS.play}${ICONS.pause}</button>` +
    `<button type="button" data-scene-next aria-label="Next scene" title="Next scene (right arrow)">${ICONS.next}</button>` +
    `<span class="scenes__sep" aria-hidden="true"></span>` +
    `<button type="button" data-sound aria-pressed="false" aria-label="Sound" title="Sound (M)">${ICONS.sound}</button>` +
    (document.fullscreenEnabled ? `<button type="button" data-full aria-pressed="false" aria-label="Full screen" title="Full screen (F)">${ICONS.full}</button>` : '');
  document.body.append(dock);
  html.classList.add('has-scenes');
  const playBtn = dock.querySelector<HTMLButtonElement>('[data-scene-play]')!;
  const soundBtn = dock.querySelector<HTMLButtonElement>('[data-sound]')!;
  const ring = dock.querySelector<SVGCircleElement>('.scenes__ring circle')!;
  // The ring round the play button fills as the day goes by.
  const drawRing = () => (ring.style.strokeDashoffset = (1 - clamp(hooks.cAt(scrollY) / last, 0, 1)).toFixed(4));
  drawRing();
  addEventListener('scroll', drawRing, { passive: true });

  // Screen readers hear which scene a key, a swipe or the control has arrived at.
  const teller = document.createElement('p');
  teller.className = 'sr-only';
  teller.setAttribute('role', 'status');
  document.body.append(teller);
  const tell = (k: number) => {
    const name = document.querySelector(`#${ANCHORS[k][0]} :is(h1, h2)`)?.textContent?.trim();
    if (name && teller.textContent !== name) teller.textContent = name;
  };

  const inDock = (t: EventTarget | null) => t instanceof Node && dock.contains(t);
  const menuOpen = () => html.style.overflow === 'hidden';

  // ---- the title screen (round 6): the film waits on the opening shot with the wordmark and one
  // Play film button. The button goes for good once the film moves; a later pause leaves it gone.
  const titleBtn = document.querySelector<HTMLButtonElement>('[data-film-play]');
  let titled = !!titleBtn && hooks.cAt(scrollY) < 0.05 && (!location.hash || location.hash === '#dawn');
  html.classList.toggle('is-title', titled);
  function endTitle() {
    if (!titled) return;
    titled = false;
    html.classList.remove('is-title');
  }

  // ---- the header fades while the film plays and comes back on a pause, a tap, the mouse or a key
  let chromeTimer = 0;
  function reveal() {
    html.classList.add('is-chrome');
    clearTimeout(chromeTimer);
    const hide = () => {
      if (menuOpen()) chromeTimer = window.setTimeout(hide, 1500);
      else html.classList.remove('is-chrome');
    };
    chromeTimer = window.setTimeout(hide, 2600);
  }

  // ---- travel
  let raf = 0;
  let heading = -1; // the scene a running tween is heading for
  let playing = false;
  let holdTimer = 0;

  // The film holds key 0 from the top of the page down to its anchor, so the first scene
  // starts at the top, where the wordmark shows.
  const sceneY = (k: number) => (k <= 0 ? 0 : hooks.anchors()[k]);
  const here = () => hooks.cAt(scrollY);

  function stopTween() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    heading = -1;
  }

  // The trip runs in film position, so every stretch of the film passes at the same pace
  // however tall its chapter is on the page. u is the film position, carried on linearly
  // above the first scene and below the last.
  function uAt(y: number) {
    const a = hooks.anchors();
    const n = a.length - 1;
    if (y <= a[0]) return (y - a[0]) / (a[1] - a[0]);
    if (y >= a[n]) return n + (y - a[n]) / (a[n] - a[n - 1]);
    return hooks.cAt(y);
  }
  function yAt(u: number) {
    const a = hooks.anchors();
    const n = a.length - 1;
    if (u <= 0) return Math.max(0, a[0] + u * (a[1] - a[0]));
    if (u >= n) return a[n] + (u - n) * (a[n] - a[n - 1]);
    const i = Math.floor(u);
    return a[i] + (u - i) * (a[i + 1] - a[i]);
  }

  /** Scroll to scene k in about ms (more when the trip passes a LINGER stretch, unless
   *  linger is off, as for long jumps). */
  function travel(k: number, ms: number, done?: () => void, linger = true): boolean {
    stopTween();
    const to = sceneY(k);
    if (Math.abs(to - scrollY) < 2) {
      done?.();
      return false;
    }
    if (reduced || ms <= 0) {
      scrollTo({ top: to, behavior: 'instant' });
      done?.();
      return true;
    }
    heading = k;
    endTitle();
    const u0 = uAt(scrollY);
    const u1 = uAt(to);
    const w0 = linger ? filmTime(u0) : u0;
    const w1 = linger ? filmTime(u1) : u1;
    const span = Math.abs(u1 - u0);
    const total = span > 1e-6 ? (ms * Math.abs(w1 - w0)) / span : ms;
    let prev = performance.now();
    let elapsed = 0;
    const frame = (now: number) => {
      elapsed += Math.min(Math.max(0, now - prev), MAX_STEP);
      prev = now;
      const t = Math.min(1, elapsed / total);
      const w = w0 + (w1 - w0) * cruise(t);
      scrollTo({ top: t < 1 ? yAt(linger ? filmPos(w) : w) : to, behavior: 'instant' });
      if (t < 1) {
        raf = requestAnimationFrame(frame);
      } else {
        raf = 0;
        heading = -1;
        done?.();
      }
    };
    raf = requestAnimationFrame(frame);
    return true;
  }

  /** Travel to scene k. One scene takes 2.2 s times that scene's weight; a long jump takes up
   *  to 4.8 s. */
  function go(k: number) {
    const dist = Math.abs(k - here());
    // Half the speed of round 3 (owner, round 4); round 5 adds the even pace and the weights.
    const ms = dist <= 1.2 ? 2200 * WEIGHT[Math.max(k, Math.ceil(here() - 0.01))] : 2200 + 2600 * clamp((dist - 1) / 4, 0, 1);
    return travel(k, ms, () => tell(k), dist <= 1.2);
  }

  /** One scene forward or back from `aim` (the scene a tween was heading for), or from here.
   *  Returns false when there is nowhere to go, so keys keep their usual job. */
  function step(dir: 1 | -1, aim = heading) {
    const pastEnd = scrollY > sceneY(last) + 2;
    const base = aim >= 0 ? aim : pastEnd ? last + 0.5 : here();
    const k = dir > 0 ? Math.floor(base + 0.08) + 1 : Math.ceil(base - 0.08) - 1;
    if (k > last) return false;
    return go(Math.max(0, k));
  }

  // ---- play: the day as a film, scene by scene with a hold on each
  // The screen stays on while the film plays (a phone would dim part way through).
  let wake: WakeLockSentinel | null = null;
  function keepAwake(on: boolean) {
    if (!on) {
      void wake?.release().catch(() => undefined);
      wake = null;
    } else if (!wake && 'wakeLock' in navigator) {
      navigator.wakeLock.request('screen').then(
        (w) => {
          if (playing && !wake) wake = w;
          else void w.release().catch(() => undefined);
        },
        () => undefined, // refused on low battery: the film plays all the same
      );
    }
  }

  let waited = 0;
  function setPlaying(on: boolean) {
    playing = on;
    waited = 0;
    playBtn.setAttribute('aria-pressed', String(on));
    html.classList.toggle('is-playing', on);
    if (on) reveal();
    keepAwake(on);
    clearTimeout(holdTimer);
    if (!on) stopTween();
  }
  function advance() {
    if (!playing) return;
    const k = Math.floor(here() + 0.08) + 1;
    if (k > last) {
      setPlaying(false);
      return;
    }
    if (hooks.ready && !hooks.ready(k) && waited < READY_WAIT) {
      waited += 250;
      holdTimer = window.setTimeout(advance, 250);
      return;
    }
    waited = 0;
    travel(k, PLAY_TRAVEL * WEIGHT[k], () => {
      const hold = HOLD[k] ?? PLAY_HOLD;
      if (playing) holdTimer = window.setTimeout(advance, reduced ? PLAY_TRAVEL + hold : hold);
    });
  }
  function play() {
    if (here() >= last - 0.05) scrollTo({ top: 0, behavior: 'instant' });
    endTitle();
    setPlaying(true);
    // From the top, the opening shot holds first; the opening line fades in where the button was.
    if (here() < 0.05) holdTimer = window.setTimeout(advance, reduced ? 0 : OPENING_HOLD);
    else advance();
  }

  /** Any input from the visitor takes over from a tween or from play. */
  function interrupt() {
    if (playing) setPlaying(false);
    stopTween();
  }

  dock.querySelector('[data-scene-prev]')!.addEventListener('click', () => {
    const aim = heading;
    if (playing) setPlaying(false);
    step(-1, aim);
  });
  dock.querySelector('[data-scene-next]')!.addEventListener('click', () => {
    const aim = heading;
    if (playing) setPlaying(false);
    step(1, aim);
  });
  playBtn.addEventListener('click', () => (playing ? setPlaying(false) : play()));
  // The title's Play film also turns the sound on, unless the visitor turned it off earlier.
  function start() {
    if (titled && stored('session', SOUND_KEY) !== '0') setSound(true);
    play();
  }
  titleBtn?.addEventListener('click', start);
  /** Carry on playing from here, after a key that only changes the sound or the screen. */
  function resume() {
    setPlaying(true);
    advance();
  }
  addEventListener(
    'scroll',
    () => {
      if (titled && scrollY > 30) endTitle();
    },
    { passive: true },
  );
  addEventListener('keydown', reveal);
  let mx = -1;
  let my = -1;
  addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType !== 'mouse') return;
      if (mx >= 0 && Math.abs(e.clientX - mx) + Math.abs(e.clientY - my) > 6) reveal();
      mx = e.clientX;
      my = e.clientY;
    },
    { passive: true },
  );

  // The Chapters panel or the sign-up sheet opening takes over from play as well.
  addEventListener('ib:overlay', (e) => {
    if ((e as CustomEvent<boolean>).detail) interrupt();
  });

  // ---- full screen, where the browser has it (iPhones do not)
  const fullBtn = dock.querySelector<HTMLButtonElement>('[data-full]');
  function toggleFull() {
    if (!fullBtn) return;
    const p = document.fullscreenElement ? document.exitFullscreen() : html.requestFullscreen({ navigationUI: 'hide' });
    p.catch(() => undefined);
  }
  fullBtn?.addEventListener('click', toggleFull);
  document.addEventListener('fullscreenchange', () => fullBtn?.setAttribute('aria-pressed', String(!!document.fullscreenElement)));

  // ---- input
  addEventListener('wheel', interrupt, { passive: true });
  addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType !== 'touch' && !inDock(e.target)) interrupt();
      else if (e.pointerType === 'touch') reveal();
    },
    { passive: true },
  );
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) interrupt();
  });

  addEventListener('keydown', (e) => {
    if (inDock(e.target) && (e.key === 'Enter' || e.key === ' ')) return;
    const aim = heading; // repeated presses keep counting from where the last one was going
    const wasPlaying = playing;
    interrupt();
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || menuOpen()) return;
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (el && (el.isContentEditable || el.closest('input, textarea, select'))) return;
    let moved = false;
    // Space plays and pauses, unless it belongs to the button or link that has the focus.
    if (e.key === ' ' && !el?.closest('a, button, summary, [role="button"]')) {
      if (!e.repeat && !wasPlaying) start();
      moved = true;
    } else if ((e.key === 'm' || e.key === 'M') && !e.repeat) {
      setSound(!soundOn);
      if (wasPlaying) resume();
    } else if ((e.key === 'f' || e.key === 'F') && !e.repeat) {
      toggleFull();
      if (wasPlaying) resume();
    } else if (e.key === 'ArrowRight' || e.key === 'PageDown') moved = step(1, aim);
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') moved = step(-1, aim);
    else if (e.key === 'Home') moved = go(0);
    else if (e.key === 'End') moved = go(last);
    if (moved) e.preventDefault();
  });

  // A sideways swipe moves one scene. Vertical swipes stay the browser's own scroll.
  let sx = 0;
  let sy = 0;
  let swipeAim = -1;
  let tracking = false;
  let touchMoved = false;
  addEventListener(
    'touchstart',
    (e) => {
      if (inDock(e.target)) {
        tracking = false;
        return;
      }
      swipeAim = heading;
      // A tap only brings the header back (the pointerdown handler); a drag, a swipe or a
      // second finger takes over from play.
      touchMoved = false;
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      tracking = e.touches.length === 1 && !menuOpen();
      if (e.touches.length > 1) interrupt();
    },
    { passive: true },
  );
  addEventListener(
    'touchmove',
    (e) => {
      if (touchMoved || inDock(e.target)) return;
      const t = e.touches[0];
      if (Math.abs(t.clientX - sx) + Math.abs(t.clientY - sy) > 10) {
        touchMoved = true;
        interrupt();
      }
    },
    { passive: true },
  );
  addEventListener(
    'touchend',
    (e) => {
      if (!tracking || e.touches.length) return;
      tracking = false;
      const t = e.changedTouches[0];
      const dx = t.clientX - sx;
      const dy = t.clientY - sy;
      if (Math.abs(dx) > SWIPE_MIN && Math.abs(dx) > SWIPE_RATIO * Math.abs(dy)) step(dx < 0 ? 1 : -1, swipeAim);
    },
    { passive: true },
  );
  addEventListener('touchcancel', () => (tracking = false), { passive: true });

  // The chapter rail travels the same way, so the film plays between chapters.
  document.querySelectorAll<HTMLAnchorElement>('[data-rail] a[data-for]').forEach((a) => {
    const k = ANCHORS.findIndex(([id]) => id === a.dataset.for);
    if (k < 0) return;
    a.addEventListener('click', (e) => {
      e.preventDefault();
      interrupt();
      go(k);
    });
  });

  // The top bar's and the menu's chapter links travel the same way. Left to the browser they
  // would land at the top of a section, part way into the transition before its scene.
  document.querySelectorAll<HTMLAnchorElement>('[data-bar] a[href^="#"], [data-menu-panel] a[href^="#"]').forEach((a) => {
    const k = ANCHORS.findIndex(([id]) => '#' + id === a.getAttribute('href'));
    if (k < 0) return;
    a.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      interrupt();
      go(k);
    });
  });

  // ---- sound, loaded only once the visitor turns it on
  let sound: SoundApi | null = null;
  let loading: Promise<SoundApi | null> | null = null;
  let soundOn = stored('session', SOUND_KEY) === '1';

  function ensureSound(): Promise<SoundApi | null> {
    if (sound) return Promise.resolve(sound);
    if (!loading) {
      // The context is made inside the gesture itself, which browsers require before audio can start.
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return Promise.resolve(null);
      const ctx = new Ctx();
      void ctx.resume();
      loading = import('./sound')
        .then((m) => (sound = m.createSound(ctx, () => hooks.cAt(scrollY))))
        .catch((err) => {
          console.error('[sound]', err);
          return null;
        });
    }
    return loading;
  }
  function setSound(on: boolean) {
    soundOn = on;
    soundBtn.setAttribute('aria-pressed', String(on));
    stored('session', SOUND_KEY, on ? '1' : '0');
    if (on || sound) void ensureSound().then((s) => s?.setOn(soundOn));
  }
  soundBtn.addEventListener('click', () => setSound(!soundOn));
  if (soundOn) {
    // Sound was on earlier in this session: show it as on, and start it with the first gesture.
    soundBtn.setAttribute('aria-pressed', 'true');
    const kinds = ['pointerdown', 'pointerup', 'keydown', 'touchend'];
    const wake = (e: Event) => {
      if (inDock(e.target) && soundBtn.contains(e.target as Node)) return;
      kinds.forEach((k) => removeEventListener(k, wake, true));
      if (soundOn) setSound(true);
    };
    kinds.forEach((k) => addEventListener(k, wake, true));
  }
}
