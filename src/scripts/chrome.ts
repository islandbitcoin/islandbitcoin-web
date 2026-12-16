// Shared page chrome: the menu, the footer year, and a few small niceties.

export function initChrome() {
  const html = document.documentElement;
  const btn = document.querySelector<HTMLButtonElement>('[data-menu]');
  const panel = document.querySelector<HTMLElement>('[data-menu-panel]');
  if (btn && panel) {
    let open = false;
    const set = (v: boolean) => {
      open = v;
      btn.setAttribute('aria-expanded', String(v));
      if (v) {
        panel.hidden = false;
        requestAnimationFrame(() => panel.classList.add('is-open'));
        html.style.overflow = 'hidden';
        panel.querySelector<HTMLElement>('a')?.focus({ preventScroll: true });
      } else {
        panel.classList.remove('is-open');
        html.style.overflow = '';
        setTimeout(() => {
          if (!open) panel.hidden = true;
        }, 450);
      }
    };
    btn.addEventListener('click', () => set(!open));
    panel.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('a')) set(false);
    });
    addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && open) {
        set(false);
        btn.focus();
      }
    });
  }
  document.querySelectorAll('[data-year]').forEach((el) => (el.textContent = String(new Date().getFullYear())));
  // External links open in a new tab and never pass the opener.
  document.querySelectorAll<HTMLAnchorElement>('a[href^="http"]').forEach((a) => {
    if (a.host !== location.host) {
      a.target = '_blank';
      a.rel = 'noopener';
    }
  });
}
