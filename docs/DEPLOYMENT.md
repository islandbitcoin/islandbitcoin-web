# Deployment Guide

## Server Infrastructure

- **Provider:** DigitalOcean Droplet
- **IP:** `206.189.139.60`
- **Domain:** `islandbitcoin.com`
- **OS:** Ubuntu / Docker

## Architecture

The server runs a **Caddy** reverse proxy that routes traffic to various Docker containers:

```mermaid
graph TD
    User --> Caddy[Caddy Proxy (80/443)]
    Caddy -->|islandbitcoin.com| Web[islandbitcoin-web:3000]
    Caddy -->|/.well-known/lnurlp| LN[lightning-server (App Platform)]
```

## Deployment Process

1.  **Commit Changes:**
    Push changes to the `main` branch on GitHub.

2.  **SSH into Server:**
    ```bash
    ssh root@islandbitcoin.com
    ```

3.  **Pull & Rebuild:**
    ```bash
    cd /opt/islandbitcoin-web
    git pull origin main
    
    # Rebuild Docker Image
    docker build -t islandbitcoin-web:latest .
    
    # Restart Container
    docker stop islandbitcoin-web
    docker rm islandbitcoin-web
    docker run -d \
      --name islandbitcoin-web \
      --network stack_edge \
      -p 3000:3000 \
      islandbitcoin-web:latest
    ```

## Docker Configuration

The `Dockerfile` builds the static site with Node 22 and serves `out/` with nginx on
port 3000, the port Caddy already proxies to. Caddy keeps routing the Lightning address
paths (`/.well-known/lnurlp/*`, `/.well-known/nostr.json`, `/api/*`) to the lightning
server, so the container only serves files. The run command above is unchanged.

## SSL / HTTPS

SSL is handled automatically by **Caddy**. No manual cert management is required on the Next.js container.

---

## 2026-10-22: Migration to Cloudflare Pages

The site is now built as a **static export** (`output: 'export'`) and deployed via
**Cloudflare Pages** (GitHub-connected, auto-deploys from `main`).

- Build command: `npm ci && npm run build` → output directory `out/`
- Dynamic OG/Twitter/icon image routes are prerendered at build time and shipped
  as static PNGs (`functions/` survives Pages builds untouched).
- `functions/[[path]].js` (Pages Function) proxies:
  - `/.well-known/lnurlp/*`
  - `/.well-known/nostr.json`
  - `/api/*`
  to `lightning-server-sx3u4.ondigitalocean.app` (matches the old Caddy rules).
- All other requests fall through to static assets via `env.ASSETS.fetch`.

The old Docker/Caddy path (below) is retained for reference only. The droplet
container no longer needs rebuilding for site updates.

---

## 2026-12-16: Static rebuild

The Next.js app was replaced by a static build (`build.mjs`, esbuild, three.js). Both
paths still work:

- **Cloudflare Pages:** unchanged. `npm ci && npm run build`, output directory `out/`.
  `functions/[[path]].js` is kept as it was. `public/_headers` sets long caching for
  hashed assets.
- **Droplet:** rebuild the image with the new `Dockerfile` as described above.

As of 2026-12-16 the domain is answered by the droplet (`via: Caddy`,
`x-powered-by: Next.js`), so the release step decides which path serves it.

Newsletter sign-ups use beehiiv's embedded form (an iframe from `subscribe-forms.beehiiv.com`),
so neither path needs a beehiiv key, a Pages secret or a Caddy rule for them.
