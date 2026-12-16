# Island Bitcoin Web

The website for **Island Bitcoin**: the circular Bitcoin economy in the Caribbean.

**Live site:** [https://islandbitcoin.com](https://islandbitcoin.com)

The home page is one day on the island, from dawn to midnight, rendered in real time with
three.js as you scroll. Each chapter of the page is a time of day: the mission at morning,
Flash in a storm, One Love Bitcoin at sunset, Atoll at blue hour, the four pillars as four
beams of light at night. Visitors who prefer reduced motion, and devices without WebGL 2,
get stills from the same film.

## Stack

- Static HTML pages with shared partials, built by a small script (`build.mjs`)
- TypeScript and CSS bundled by [esbuild](https://esbuild.github.io/)
- [three.js](https://threejs.org/) for the film, loaded after the page has painted
- [Inter](https://rsms.me/inter/) (SIL Open Font License, `public/fonts/OFL.txt`)

## Develop

```bash
npm ci
npm run dev        # builds into out/, rebuilds on change, serves http://localhost:4173
npm run build      # production build into out/
npm run typecheck
```

Handy URLs while working on the film:

- `/?shot=5` freezes the film at a point in the day (0 is dawn, 11 is midnight) and scrolls
  the page to match. Add `&strike=0.12` to freeze a lightning strike, `&q=low` to force a
  quality tier.
- `/?film=0` shows the stills version; `/?film=1` forces the film even with reduced motion.

## Documentation

- [Architecture](./docs/ARCHITECTURE.md): how the pages and the film are built
- [Deployment](./docs/DEPLOYMENT.md): Cloudflare Pages and the droplet
- [Design](./docs/DESIGN.md): colours, type, motion and copy rules
