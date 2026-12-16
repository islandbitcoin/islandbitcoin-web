# Architecture

## Pages

`src/pages/*.html` are plain HTML. `build.mjs` stitches in the partials from
`src/partials/` (`<!--#include name -->`), fills `{{css}}`, `{{js}}`, `{{root}}`,
`{{home}}` and `{{film}}`, and writes:

| Source | Served at |
| --- | --- |
| `index.html` | `/` |
| `investors.html` | `/investors/` |
| `privacy.html` | `/privacy/` |
| `terms.html` | `/terms/` |
| `404.html` | `/404.html` |

Asset paths are relative, so the build works from any folder. `public/` is copied as is.

## Scripts

- `src/scripts/chrome.ts`: the menu, the footer year, external links.
- `src/scripts/page.ts`: entry for the inner pages.
- `src/scripts/home.ts`: entry for the home page. It splits headlines into words for the
  reveals, maps the scroll position to a point in the day, drives chapter and beat states,
  the header clock and the Atoll labels, and loads the film after first paint.
- `src/styles/site.css`: one stylesheet for every page.

## The film (`src/scripts/film/`)

One continuous real-time scene, built with three.js and loaded as its own chunk.

- `timeline.ts`: twelve keyframes from dawn to midnight (sun, sky, sea, camera, effects).
  `ANCHORS` ties each keyframe to a scroll position inside a chapter. The camera follows a
  Catmull-Rom spline through the keyframes.
- `glsl.ts`: shared shader code. An analytic sky (gradient, sun and moon, clouds, stars)
  used by the dome, the reflections and the environment capture, plus AgX tone mapping.
- `island.ts`: the gold atoll, the lagoon, its floor and the bitcoin coin. The lagoon is two
  passes (a tint, then the surface) and the coin shows only when seen from above.
- `ocean.ts`: Gerstner waves on a polar grid, a planar mirror reflection, reef colour,
  foam, the lightning shock ring and night sparks.
- `effects.ts`: lightning, rain, the ring of sats and the four beacons.
- `stack.ts`: the four glass layers of the Atoll chapter.
- `post.ts`: HDR bloom, light shafts, chromatic aberration, a lens streak, AgX, grain and
  the letterbox.
- `index.ts`: renderer, quality tiers (`?q=high|medium|low`), adaptive resolution, the
  environment capture, the render loop and the debug hooks used for stills.

Quality starts from the device (memory, cores, screen) and steps down while frames run
slow. Without WebGL 2, with `prefers-reduced-motion`, or with data saver on, the home page
shows stills from the film (`public/stills/`), one per chapter, loaded only when shown.

## Proxy

`functions/[[path]].js` is a Cloudflare Pages Function that forwards the Lightning address
and API paths to the lightning server. See DEPLOYMENT.md.
