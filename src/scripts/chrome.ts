// Shared page chrome: the menu, the footer year, and a few small niceties.

/** Tell the film and the scene control that a panel covers the page (or no longer does). */
export function overlay(open: boolean) {
  dispatchEvent(new CustomEvent('ib:overlay', { detail: open }));
}

export function initChrome() {
  const html = document.documentElement;
  const btn = document.querySelector<HTMLButtonElement>('[data-menu]');
  const panel = document.querySelector<HTMLElement>('[data-menu-panel]');
  if (btn && panel) {
    let open = false;
    // The page under the panel can't be reached by keyboard or screen reader while it is open.
    const behind = () => document.querySelectorAll<HTMLElement>('main, .foot, .scenes');
    const set = (v: boolean) => {
      open = v;
      btn.setAttribute('aria-expanded', String(v));
      behind().forEach((el) => (el.inert = v));
      overlay(v);
      if (v) {
        panel.hidden = false;
        requestAnimationFrame(() => panel.classList.add('is-open'));
        html.style.overflow = 'hidden';
        // Mark the scene the visitor is in, and start from it.
        const here = document.body.dataset.chapter;
        const links = Array.from(panel.querySelectorAll<HTMLAnchorElement>('a'));
        links.forEach((a) => (here && a.hash === `#${here}` ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
        (links.find((a) => a.hasAttribute('aria-current')) ?? links[0])?.focus();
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
