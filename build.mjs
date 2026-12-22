// Static build for islandbitcoin.com.
//   node build.mjs            production build into out/
//   node build.mjs --watch    rebuild on change
//   node build.mjs --serve    also serve out/ on http://localhost:4173
// Bundles TypeScript and CSS with esbuild (three.js lands in its own chunk, loaded after
// first paint), stitches HTML partials, and copies public/ as is.

import * as esbuild from 'esbuild';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createReadStream, watch as fsWatch } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize } from 'node:path';

const OUT = 'out';
const args = new Set(process.argv.slice(2));
const serve = args.has('--serve');
const watching = args.has('--watch') || serve;
const PORT = Number(process.env.PORT || 4173);

const PAGES = [
  { src: 'index.html', out: 'index.html', root: './', home: '', entry: 'home' },
  { src: 'privacy.html', out: 'privacy/index.html', root: '../', home: '../', entry: 'page' },
  { src: 'terms.html', out: 'terms/index.html', root: '../', home: '../', entry: 'page' },
  { src: '404.html', out: '404.html', root: '/', home: '/', entry: 'page' },
];

/** The Content-Security-Policy, which public/_headers and docker/security-headers.conf both send. */
async function readPolicy() {
  const pages = (await readFile('public/_headers', 'utf8')).match(/Content-Security-Policy: (.+)/)?.[1];
  const nginx = (await readFile('docker/security-headers.conf', 'utf8')).match(/Content-Security-Policy "(.+)"/)?.[1];
  if (!pages || pages !== nginx) throw new Error('The policies in public/_headers and docker/security-headers.conf differ.');
  return pages;
}

/** A browser runs an inline script only when the policy lists its hash. */
function checkInlineScripts(html, policy, page) {
  for (const [, attrs, code] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (/\bsrc=|application\/ld\+json/.test(attrs)) continue;
    const hash = `'sha256-${createHash('sha256').update(code).digest('base64')}'`;
    if (!policy.includes(hash)) throw new Error(`${page}: an inline script is not in the Content-Security-Policy. Add ${hash}.`);
  }
}

async function readPartials() {
  const dir = 'src/partials';
  const map = {};
  for (const f of await readdir(dir)) map[f.replace(/\.html$/, '')] = await readFile(join(dir, f), 'utf8');
  return map;
}

function outputsByEntry(metafile) {
  const found = {};
  for (const [file, info] of Object.entries(metafile.outputs)) {
    const rel = file.replace(`${OUT}/`, '');
    if (info.entryPoint?.endsWith('src/scripts/home.ts')) found.home = rel;
    else if (info.entryPoint?.endsWith('src/scripts/page.ts')) found.page = rel;
    else if (info.entryPoint?.endsWith('src/styles/site.css')) found.css = rel;
    else if (info.entryPoint?.endsWith('src/scripts/film/index.ts')) found.film = rel;
  }
  return found;
}

async function writePages(found) {
  const partials = await readPartials();
  const policy = await readPolicy();
  for (const p of PAGES) {
    let html = await readFile(join('src/pages', p.src), 'utf8');
    html = html.replace(/<!--#include (\w+) -->/g, (_, name) => partials[name] ?? '');
    html = html.replace(/<!--#include (\w+) -->/g, (_, name) => partials[name] ?? '');
    const vars = {
      root: p.root,
      home: p.home,
      css: p.root + found.css,
      js: p.root + found[p.entry],
      film: found.film ? p.root + found.film : '',
    };
    html = html.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '');
    if (!found.film) html = html.replace(/<link rel="modulepreload" href="">\n?/, '');
    checkInlineScripts(html, policy, p.src);
    const target = join(OUT, p.out);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, html);
  }
}

const pagesPlugin = {
  name: 'pages',
  setup(build) {
    build.onEnd(async (result) => {
      if (result.errors.length || !result.metafile) return;
      const found = outputsByEntry(result.metafile);
      await writePages(found);
      if (!watching) {
        const sizes = Object.entries(result.metafile.outputs)
          .map(([f, o]) => `  ${f.replace(`${OUT}/`, '').padEnd(44)} ${(o.bytes / 1024).toFixed(1).padStart(7)} KB`)
          .join('\n');
        console.log(sizes);
      } else console.log(`[build] ${new Date().toLocaleTimeString()} ok`);
    });
  },
};

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
await cp('public', OUT, { recursive: true });

const ctx = await esbuild.context({
  entryPoints: {
    home: 'src/scripts/home.ts',
    page: 'src/scripts/page.ts',
    site: 'src/styles/site.css',
  },
  bundle: true,
  splitting: true,
  format: 'esm',
  outdir: join(OUT, 'assets'),
  entryNames: '[name]-[hash]',
  chunkNames: '[name]-[hash]',
  assetNames: '[name]-[hash]',
  minify: !watching,
  sourcemap: watching ? 'linked' : false,
  target: ['es2020', 'safari15', 'chrome100', 'firefox100'],
  metafile: true,
  legalComments: 'none',
  logLevel: 'warning',
  // Files in public/ that the CSS points at: copied as they are, never bundled.
  external: ['../fonts/*', '../stills/*', '../*.webp', '../*.jpg', '../*.svg', '../*.png'],
  plugins: [pagesPlugin],
});

if (watching) {
  await ctx.watch();
  let timer;
  const again = () => {
    clearTimeout(timer);
    timer = setTimeout(() => ctx.rebuild().catch(() => {}), 60);
  };
  for (const d of ['src/pages', 'src/partials']) fsWatch(d, again);
  fsWatch('public', { recursive: true }, () => cp('public', OUT, { recursive: true }).catch(() => {}));
} else {
  await ctx.rebuild();
  await ctx.dispose();
}

if (serve) {
  const policy = await readPolicy();
  const types = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json', '.mp4': 'video/mp4', '.woff2': 'font/woff2', '.json': 'application/json',
    '.txt': 'text/plain', '.xml': 'application/xml', '.map': 'application/json', '.ico': 'image/x-icon',
  };
  createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    let file = join(OUT, path);
    try {
      const s = await stat(file);
      if (s.isDirectory()) file = join(file, 'index.html');
      await stat(file);
    } catch {
      file = join(OUT, '404.html');
      res.statusCode = 404;
    }
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', policy); // the live policy, so a block shows up here first
    createReadStream(file).pipe(res);
  }).listen(PORT, () => console.log(`[serve] http://localhost:${PORT}`));
}
