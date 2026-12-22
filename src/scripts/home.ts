import { ANCHORS } from './film/timeline';
import { initChrome } from './chrome';
import { initNav } from './nav';
import { initSubscribe } from './subscribe';
import type { Film, FrameInfo } from './film/index';

const html = document.documentElement;
const body = document.body;
const params = new URLSearchParams(location.search);
const shotParam = params.get('shot');
const shot = shotParam !== null ? parseFloat(shotParam) : null;
const strikeParam = params.get('strike');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

initChrome();
initSubscribe();
if (shot !== null) html.classList.add('is-shot');

// ---- words that rise into place
document.querySelectorAll<HTMLElement>('[data-split]').forEach((el) => {
  const words = (el.textContent || '').trim().split(/\s+/);
  el.textContent = '';
  words.forEach((w, i) => {
    const outer = document.createElement('span');
    outer.className = 'w';
    const inner = document.createElement('i');
    inner.textContent = w;
    inner.style.setProperty('--i', String(i));
    outer.append(inner);
    el.append(outer);
    if (i < words.length - 1) el.append(' ');
  });
});

// ---- chapters and the scroll-to-film map
interface Chapter {
  el: HTMLElement;
  id: string;
  top: number;
  stuck: number;
  copy: HTMLElement | null;
  win: [number, number];
  link: HTMLElement | null;
}
let chapters: Chapter[] = [];
let anchors: number[] = [];
let lastWidth = 0;
let lastHeight = 0;

function measure() {
  const stage = document.querySelector<HTMLElement>('.ch__stage');
  const vh = stage?.offsetHeight || innerHeight;
  chapters = Array.from(document.querySelectorAll<HTMLElement>('.ch')).map((el) => {
    const top = el.getBoundingClientRect().top + scrollY;
    const stuck = Math.max(1, el.offsetHeight - vh);
    const [a, b] = (el.dataset.window || '0 1').split(' ').map(Number);
    return {
      el,
      id: el.id,
      top,
      stuck,
      copy: el.querySelector<HTMLElement>('[data-copy]'),
      win: [a, b] as [number, number],
      link: document.querySelector<HTMLElement>(`[data-rail] [data-for="${el.dataset.railFor || el.id}"]`),
    };
  });
  anchors = ANCHORS.map(([id, local]) => {
    const ch = chapters.find((c) => c.id === id)!;
    return ch.top + local * ch.stuck;
  });
  lastWidth = innerWidth;
  lastHeight = innerHeight;
}

function cFromScroll(y: number) {
  if (y <= anchors[0]) return 0;
  for (let i = 0; i < anchors.length - 1; i++) {
    if (y < anchors[i + 1]) return i + (y - anchors[i]) / (anchors[i + 1] - anchors[i]);
  }
  return anchors.length - 1;
}
function scrollForC(c: number) {
  const i = Math.max(0, Math.min(Math.floor(c), anchors.length - 2));
  return anchors[i] + (c - i) * (anchors[i + 1] - anchors[i]);
}

// ---- counters that run up when their chapter arrives
const counted = new WeakSet<Element>();
function runCounters(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>('[data-count]').forEach((el) => {
    if (counted.has(el)) return;
    counted.add(el);
    const final = el.textContent || '';
    const to = Number(el.dataset.count);
    const plus = final.includes('+');
    if (reduced || shot !== null || !to) return;
    const t0 = performance.now();
    const dur = 1500;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(2, -10 * k);
      el.textContent = Math.round(to * e).toLocaleString('en-US') + (plus ? '+' : '');
      if (k < 1) requestAnimationFrame(step);
      else el.textContent = final;
    };
    requestAnimationFrame(step);
  });
}

// ---- header clock and chapter
const clockEl = document.querySelector<HTMLElement>('[data-clock]');
const ampmEl = document.querySelector<HTMLElement>('[data-ampm]');
const chapterEl = document.querySelector<HTMLElement>('[data-hud-chapter]');
let lastMinute = -1;
let lastName = '';
function setClock(minutes: number, name: string) {
  html.classList.toggle('is-world', minutes < 0);
  if (minutes < 0) minutes = lastMinute < 0 ? 0 : lastMinute;
  const m = Math.round(minutes) % 1440;
  if (m !== lastMinute && clockEl && ampmEl) {
    lastMinute = m;
    const h = Math.floor(m / 60);
    const mm = String(m % 60).padStart(2, '0');
    clockEl.textContent = `${((h + 11) % 12) + 1}:${mm}`;
    ampmEl.textContent = h >= 12 ? 'PM' : 'AM';
  }
  if (name !== lastName && chapterEl) {
    lastName = name;
    chapterEl.textContent = name;
  }
}
// Without the film, keep the clock roughly in step from the keyframe coordinate.
const CLOCKS = [370, 505, 640, 880, 920, 1085, 1125, 1270, 1305, 1340, 1375, 1419];
const NAMES = ['Dawn', 'Morning', 'Late morning', 'Storm', 'Storm', 'Sunset', 'Blue hour', 'Community', 'Energy and mining', 'Infrastructure', 'Foundation', 'Midnight'];

// ---- Atoll callouts, positioned from the film each frame
const callouts = Array.from(document.querySelectorAll<HTMLElement>('[data-callout]'));
const stills = Array.from(document.querySelectorAll<HTMLElement>('[data-still]'));
let calloutsOn = false;

let film: Film | null = null;
let heroReady = false;
let current = '';
let lastC = 0;

function update() {
  ticking = false;
  const y = scrollY;
  const c = cFromScroll(y);
  if (!resized()) lastC = c; // between a resize and its re-measure, c is wrong
  film?.setTarget(c);
  let active = chapters[0];
  for (const ch of chapters) {
    const p = (y - ch.top) / ch.stuck;
    if (y + innerHeight * 0.5 >= ch.top) active = ch;
    if (ch.copy) {
      let state = p >= ch.win[0] && p <= ch.win[1] ? 'in' : p > ch.win[1] ? 'out' : 'before';
      if (ch.id === 'dawn' && !heroReady) state = 'before';
      if (ch.copy.dataset.state !== state) {
        ch.copy.dataset.state = state;
        ch.copy.classList.toggle('is-in', state === 'in');
        ch.copy.classList.toggle('is-out', state === 'out');
        if (state === 'in') runCounters(ch.copy);
      }
    }
  }
  if (active && active.id !== current) {
    const arrived = current !== '';
    current = active.id;
    if (arrived) keepAddress();
    body.dataset.chapter = current;
    stills.forEach((el) => el.classList.toggle('is-on', el.dataset.still === current));
    chapters.forEach((ch) => ch.link?.classList.toggle('is-active', ch.link === active.link));
  }
  html.classList.toggle('is-scrolled', y > 60);
  if (!film) {
    const i = Math.min(Math.floor(c), CLOCKS.length - 2);
    const t = c - i;
    const k = Math.round(c);
    setClock(k >= 7 && k <= 10 ? -1 : CLOCKS[i] + (CLOCKS[i + 1] - CLOCKS[i]) * t, NAMES[k] || 'Night');
  }
}

let ticking = false;
addEventListener(
  'scroll',
  () => {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(update);
    }
  },
  { passive: true },
);

// Phones resize the viewport as the address bar slides; only re-measure on real changes.
const resized = () => innerWidth !== lastWidth || Math.abs(innerHeight - lastHeight) > 160;

let resizeTimer = 0;
let resizeC = -1;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  // Chapters are measured in screen heights, so a turned phone or a resized window moves every
  // scene. Remember the film position and put the page back on it once the new sizes are in.
  // The browser may have moved the scroll by now to suit itself, so this is the last frame's.
  if (resizeC < 0) resizeC = lastC;
  resizeTimer = window.setTimeout(() => {
    if (resized()) {
      const c = resizeC;
      measure();
      if (shot === null && c > 0 && c < anchors.length - 1) scrollTo({ top: scrollForC(c), behavior: 'instant' });
      film?.resize();
      update();
    }
    resizeC = -1;
  }, 120);
});

function onFrame(info: FrameInfo) {
  setClock(info.clock, info.name);
  const on = info.callouts.some((c) => c.on > 0.01);
  if (on || calloutsOn) {
    calloutsOn = on;
    callouts.forEach((el) => {
      const co = info.callouts[Number(el.dataset.callout)];
      el.style.setProperty('--x', `${co.x.toFixed(1)}px`);
      el.style.setProperty('--y', `${co.y.toFixed(1)}px`);
      el.style.setProperty('--on', co.on.toFixed(3));
      // Labels sit on the side of the dot with more room, so they never leave the screen.
      el.classList.toggle('is-left', co.side < 0);
    });
  }
}

function revealWithoutFilm() {
  html.classList.add('is-ready', 'no-film');
  heroReady = true;
  update();
}

function webgl2() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext(); // browsers cap the contexts a page may hold
    return !!gl;
  } catch {
    return false;
  }
}

// Nothing is drawn while the Chapters panel or the sign-up sheet covers the film.
let covered = false;
let lost = false;
addEventListener('ib:overlay', (e) => {
  covered = (e as CustomEvent<boolean>).detail;
  if (!lost) film?.setPaused(covered);
});

// The address follows the scene, so a copied link opens on it (each chapter's --at in
// index.html is where its scene sits).
let addressTimer = 0;
function keepAddress() {
  if (shot !== null) return;
  clearTimeout(addressTimer);
  addressTimer = window.setTimeout(() => {
    const hash = current === 'dawn' ? '' : `#${current}`;
    if (hash === location.hash || (!hash && location.hash === '#dawn')) return;
    try {
      history.replaceState(history.state, '', location.pathname + location.search + hash);
    } catch {
      // Safari limits how often a page may do this. The next scene tries again.
    }
  }, 500);
}

async function loadFilm() {
  const canvas = document.querySelector<HTMLCanvasElement>('[data-film]');
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  // Reduced motion gets the stills: the film's camera moves with the scroll, which is motion.
  const wantStills = (reduced && params.get('film') !== '1') || params.get('film') === '0' || saveData;
  if (!canvas || wantStills || !webgl2()) return revealWithoutFilm();
  const skipIntro = shot !== null || scrollY > 80 || reduced;
  const safety = window.setTimeout(revealWithoutFilm, 7000);
  try {
    const { startFilm } = await import('./film/index');
    film = await startFilm(canvas, {
      onFrame,
      skipIntro,
      reducedMotion: reduced,
      still: shot !== null ? { c: shot, time: Number(params.get('t') || 14), strikeAge: strikeParam !== null ? Number(strikeParam) : undefined } : null,
      onReady() {
        clearTimeout(safety);
        // On a slow connection the stills may be up already: the film takes over from them.
        html.classList.remove('no-film');
        html.classList.add('is-film', 'is-ready');
        window.setTimeout(() => {
          heroReady = true;
          update();
        }, skipIntro ? 0 : 2600);
      },
    });
    // The graphics driver can take the canvas away (a sleeping laptop, a phone short of memory).
    // The stills carry on from the same scene.
    canvas.addEventListener('webglcontextlost', () => {
      film?.setPaused(true);
      lost = true;
      html.classList.remove('is-film');
      html.classList.add('no-film');
    });
    if (covered) film.setPaused(true);
    update();
  } catch (err) {
    console.error('[film]', err);
    clearTimeout(safety);
    revealWithoutFilm();
  }
}

measure();
if (shot !== null) {
  html.style.scrollBehavior = 'auto';
  scrollTo(0, shot <= 0 ? 0 : scrollForC(shot));
  heroReady = true;
}
update();
// Swipe, keys, the rail and the scene control. Stills for review (?shot=) leave it out.
if (shot === null) initNav({ anchors: () => anchors, cAt: cFromScroll, ready: (k) => !film || film.readyFor(k) });
// Let the page paint first, then bring in the film.
requestAnimationFrame(() => setTimeout(loadFilm, 30));
