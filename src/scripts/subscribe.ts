// The subscribe pill in the last chapter. A tap opens it into an email field in place; a send
// posts to /subscribe (a Cloudflare Pages Function that adds the address to the newsletter)
// and the pill closes back to gold with a thank-you. Without script the form shows open and
// posts normally; the function then redirects back with ?subscribed=1 or 0.
// A page with data-endpoint="" (the private preview) runs the whole flow and sends nothing.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const THANKS = 'Watch your inbox for the next dispatch.';
const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

export function initSubscribe() {
  const form = document.querySelector<HTMLFormElement>('[data-sub]');
  if (!form) return;
  const box = form.querySelector<HTMLElement>('.sub__box');
  const open = form.querySelector<HTMLButtonElement>('.sub__open');
  const email = form.querySelector<HTMLInputElement>('.sub__email');
  const trap = form.querySelector<HTMLInputElement>('.sub__hp');
  const go = form.querySelector<HTMLButtonElement>('.sub__go');
  const note = form.querySelector<HTMLElement>('.sub__note');
  const done = form.querySelector<HTMLElement>('.sub__done');
  if (!box || !open || !email || !trap || !go || !note || !done) return;
  const endpoint = form.dataset.endpoint ?? form.getAttribute('action') ?? '/subscribe';
  form.classList.add('is-js');

  // The closed pill is exactly as wide as the gold Subscribe button.
  const fit = () => {
    open.style.position = 'static';
    open.style.width = 'auto';
    const w = Math.ceil(open.getBoundingClientRect().width);
    open.style.position = '';
    open.style.width = '';
    if (w > 0) box.style.setProperty('--w0', `${w}px`);
  };
  fit();
  document.fonts?.ready.then(fit).catch(() => undefined);

  const setOpen = (on: boolean) => {
    form.classList.toggle('is-open', on);
    open.setAttribute('aria-expanded', String(on));
    open.tabIndex = on ? -1 : 0;
    email.tabIndex = go.tabIndex = on ? 0 : -1;
    if (on) window.setTimeout(() => email.focus({ preventScroll: true }), 140);
  };
  const finish = () => {
    form.classList.remove('is-open', 'is-error', 'is-busy');
    form.classList.add('is-done');
    open.tabIndex = email.tabIndex = go.tabIndex = -1;
    email.blur();
    done.removeAttribute('aria-hidden');
    note.textContent = THANKS;
  };
  const fail = (msg: string) => {
    form.classList.remove('is-error');
    void box.offsetWidth; // restart the shake
    form.classList.add('is-error');
    note.textContent = msg;
    email.focus({ preventScroll: true });
  };

  setOpen(false);
  open.addEventListener('click', () => setOpen(true));
  email.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !email.value) {
      setOpen(false);
      open.focus({ preventScroll: true });
    }
  });
  email.addEventListener('input', () => {
    if (!form.classList.contains('is-error')) return;
    form.classList.remove('is-error');
    note.textContent = '';
  });

  let busy = false;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy || form.classList.contains('is-done')) return;
    if (!form.classList.contains('is-open')) return setOpen(true);
    const value = email.value.trim();
    if (!EMAIL.test(value) || value.length > 254) return fail('Check the address and try again.');
    busy = true;
    form.classList.remove('is-error');
    form.classList.add('is-busy');
    note.textContent = '';
    let ok = false;
    try {
      if (!endpoint) {
        await wait(900);
        ok = true;
      } else {
        const r = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ email: value, company: trap.value }),
        });
        ok = r.ok;
      }
    } catch {
      ok = false;
    }
    busy = false;
    form.classList.remove('is-busy');
    if (ok) finish();
    else fail('That did not go through. Try again in a moment.');
  });

  // Coming back from the no-script post.
  const back = new URLSearchParams(location.search).get('subscribed');
  if (back === '1') finish();
  else if (back === '0') {
    setOpen(true);
    note.textContent = 'That did not go through. Try again in a moment.';
    form.classList.add('is-error');
  }
}
