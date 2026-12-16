import { initChrome } from './chrome';

initChrome();
const path = location.pathname;
document.querySelectorAll<HTMLAnchorElement>('.bar__nav a').forEach((a) => {
  if (a.pathname !== '/' && path.startsWith(a.pathname)) a.classList.add('is-active');
});
