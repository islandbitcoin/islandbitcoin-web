// The Subscribe button in the last chapter opens beehiiv's own sign-up form (the newsletter's
// embedded form) in a sheet over the film. The site holds no key and runs no server code for
// it, and the form loads from beehiiv only when a visitor opens the sheet. Without script the
// button opens the same form in a new tab.

import { overlay } from './chrome';

export function initSubscribe() {
  const open = document.querySelector<HTMLAnchorElement>('[data-sub-open]');
  const sheet = document.querySelector<HTMLDialogElement>('[data-subsheet]');
  const frame = sheet?.querySelector<HTMLIFrameElement>('iframe');
  if (!open || !sheet || !frame || typeof sheet.showModal !== 'function') return;
  const html = document.documentElement;

  open.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (!frame.getAttribute('src')) frame.src = open.href;
    sheet.showModal();
    // the same lock the menu uses: the film holds still and the swipe and arrow keys rest
    html.style.overflow = 'hidden';
    overlay(true);
  });
  frame.addEventListener('load', () => sheet.classList.add('is-loaded'));
  sheet.addEventListener('close', () => {
    html.style.overflow = '';
    overlay(false);
    open.focus({ preventScroll: true });
  });
  sheet.querySelector('[data-sub-close]')?.addEventListener('click', () => sheet.close());
  // a tap outside the card (on the backdrop) closes it
  sheet.addEventListener('click', (e) => {
    if (e.target === sheet) sheet.close();
  });
}
