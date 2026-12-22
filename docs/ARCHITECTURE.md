# Architecture

## Pages

`src/pages/*.html` are plain HTML. `build.mjs` stitches in the partials from
`src/partials/` (`<!--#include name -->`), fills `{{css}}`, `{{js}}`, `{{root}}`,
`{{home}}` and `{{film}}`, and writes:

| Source | Served at |
| --- | --- |
| `index.html` | `/` |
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
- `src/scripts/nav.ts`: ways to move besides scrolling. Swipe left and right, arrow and page
  keys, a glass dock (previous, play, next) and the chapter rail all travel to the next
  scene with an eased scroll; play walks the film on its own until touched.
- `src/scripts/sound.ts`: an optional score, off until the dock's sound button is pressed.
  It loads on that press and plays the film's `ib:cue` events (lightning strikes, pan notes).
- `src/styles/site.css`: one stylesheet for every page.

## The film (`src/scripts/film/`)

One continuous real-time scene, built with three.js and loaded as its own chunk.

- `timeline.ts`: twelve keyframes from dawn to midnight (sun, sky, sea, camera, effects).
  `ANCHORS` ties each keyframe to a scroll position inside a chapter. The camera follows a
  Catmull-Rom spline through the keyframes.
- `glsl.ts`: shared shader code. An analytic sky (gradient, sun and moon, clouds, stars)
  used by the dome, the reflections and the environment capture, plus AgX tone mapping.
- `island.ts`: a ring of cliffs round a lagoon with a ₿-shaped island in it: jungle,
  palms, villages, waterfalls. The ₿ is a signed-distance map baked at load. Between keys 6
  and 6.5 the island lifts out of the sea and morphs into a steel pan (the panyard's hero
  pan scaled by `PAN_K`): cliffs to skirt, clifftop to rim, lagoon and ₿ to the bowl.
- `logos.ts`: the Flash wordmark in glossy tubes, lit by the storm's hero strike, and the
  One Love Bitcoin emblem (a NASA Blue Marble Earth in a ring of fire, a spinning gold ₿,
  chrome lettering) over the sunset.
- `ocean.ts`: Gerstner waves on a polar grid, a planar mirror reflection, reef colour,
  foam, the lightning shock ring and night sparks.
- `effects.ts`: lightning, rain, the ring of sats and the four beacons.
- `stack.ts`: the four glass layers of the Atoll chapter.
- `post.ts`: HDR bloom, light shafts, chromatic aberration, a lens streak, AgX, grain and
  the letterbox. It also does depth of field (a single-pass bokeh at half resolution, read
  from the depth of the HDR target) and the match dissolve that blends one world into the
  next, brightest parts first.
- `sets/`: the four pillars, each its own world with its own scene, camera, light and lens.
  `panyard.ts` (Community: chrome steelpans in a ring at night, a player at each, sticks
  timed to every note), `solar.ts` (Energy and
  mining: a solar flower on a palm islet at noon, chrome petals with solar-cell faces), `undersea.ts` (Infrastructure:
  two cables across a sunlit seabed, a repeater station, a school of fish) and `cascade.ts`
  (Foundation: glass bowls passing liquid gold in a white studio). `kit.ts` holds what they
  share: the `FilmSet` contract, shot sampling and framing, the planar mirror, sky and
  environment helpers, bump and caustic shader code. A set is built the first time it is
  needed, or in the background once the page is idle.
- `index.ts`: renderer, quality tiers (`?q=high|medium|low`), adaptive resolution, the
  environment capture, the render loop and the debug hooks used for stills. Between
  scroll keys 6.5 and 10.5 it renders the pillar worlds in place of the island; at each
  edge it renders both sides and dissolves between shots composed to line up: the island
  pan into the hero pan, the ring of pans into the islet, the jewel into the sun seen from
  under water, the gold-filled bowl into the night island's gold ₿.

Quality starts from the device (memory, cores, screen) and steps down while frames run
slow. Without WebGL 2, with `prefers-reduced-motion`, or with data saver on, the home page
shows stills from the film (`public/stills/`), one per chapter, loaded only when shown.

## Proxy

`functions/[[path]].js` is a Cloudflare Pages Function that forwards the Lightning address
and API paths to the lightning server. See DEPLOYMENT.md.

## Round 4 additions

- `film/sets/orbit.ts`: the space sequence, c 4.45 to 5.6. The island rises through a sunset cloud deck to the Earth from orbit (ray traced in one pass: atmosphere, NASA day and night maps with a sharper Caribbean crop, clouds drawn in the shader), then the One Love Bitcoin emblem (outlines traced from the show's own animation, `public/textures/olb-outlines.json`) with its ring of fire, then the dive back. It renders in place of the island between `orbitWindow` edges with a match dissolve at each end; `orbitIsland` drives the island's camera for the rise and the landing. `ORBIT_HANDOFF` in `timeline.ts` is the frame where the dive hands over. Its textures upload in idle time as they load.
- `film/construction.ts`: the Atoll time-lapse, c 5.6 to 6.0. `descend` flies from `ORBIT_HANDOFF` to the key 6 camera while lattice cranes lift the four glass layers of `stack.ts` off barges; the site clears trees with `island.clearing` and packs away by c 5.99.
- `film/flash-logo.ts`: the Flash wordmark, traced from the 5120 px artwork in the flash-mobile repo, extruded as pearl glass with a neon bolt; the lightning strike forms it.
- `film/sets/roots.ts`: Foundation. The island in cutaway: a village above, layered earth below, and a gold root network that lights homes, gardens and boats, with pulses running both ways. Replaces the bowls of round 3.
- `film/sets/kit.ts`: one high-definition coconut palm (`coconutPalm`, `palmMaterials`) for the island, Energy and Foundation; `island.ts` grows a leaf-card broadleaf jungle.
- `film/sets/solar.ts`: wind turbines among the palms; the opening shot carries the panyard's ring of light into a 22 degree halo round the sun. `film/sets/undersea.ts`: a humpback passes over the cables.
- `scripts/subscribe.ts`: until round 6 the inline form posted to `POST /subscribe` and the beehiiv API. Round 6 replaced both with beehiiv's embedded form (below).
- `scripts/nav.ts`: scene travel takes 2.2 s for one scene, up to 4.8 s for a long jump.

## Round 5 additions

- **Travel** (`nav.ts`): trips run in film position at an even cruise (`cruise()`: a smooth speed-up over 22% of the trip, an even pace, a smooth slow-down), so a transition anywhere in a trip plays at about 1.3 times the average speed. `WEIGHT[k]` lengthens the trip into scene k where a lot happens; `HOLD[k]` lengthens play's pause on One Love and the panyard.
- **Music** (`music.ts`, `sound.ts`): `TRACK_WINDOWS` holds the film windows of two recorded tracks. Both are decoded once and played from buffers, so they need no streaming support from the server: the One Love theme (`public/audio/olb-theme.mp4`, from the show's S4 E1 intro) plays from its top on each arrival; the panyard calypso (`public/audio/calypso.mp4`, "Island Meet and Greet" by Kevin MacLeod, CC BY 4.0, credited in the footer) loops without a seam and carries on where it left off. Both load only with sound on and near their window; the beds duck under them. `music.get(name)` gives the film a track's clock.
- **One Love footage** (`sets/orbit.ts`): the show's real logo spin (`public/video/olb-1080.mp4` and `olb-720.mp4`, upscaled 2x with Apple's low-latency super resolution) on a VideoTexture, keyed over the stars and matched to the Earth's disk; it dissolves in at c 4.952 to 4.99 and out at 5.068 to 5.1, restarts on entering the theme's window and loops a 7.5 s turn. Stills wait for their frame (`orbitStillReady`). A still of the footage's first frame (`public/video/olb-poster.jpg`) shows until the video has frames of its own, and stays when a browser holds the video back (Low Power Mode on an iPhone, data savers). The cloud deck is rounded cumulus.
- **Panyard players** (`sets/panfolk.ts`): twelve procedural players on skinned 17-bone rigs; every pose is a function of the beat, so scrubbing never pops. The beat clock follows the calypso while it plays and runs at 100 BPM otherwise.
- **Cliffs** (`island.ts`, `kit.ts`): shrubs, fern clumps and creeper curtains on the cliff faces using the trees' shader; rock strata, moss on ledges and wet rock at the waterline.
- **Fish** (`sets/undersea.ts`): about 320 silver jacks with a vertex-shader swim; every fish's motion is a smooth function of film position, time and the whale's pose; the school parts around the whale.
- **Roots** (`sets/roots.ts`): the pull-back surfaces among the boats around c 9.66; roots have hot cores, bloom and two-way pulses.
- **Chapter links** (`nav.ts`): the top bar's and the menu's links to a scene travel like the chapter rail, so they land on the scene and play the film on the way; left to the browser they landed at the top of a section, part way into the transition before its scene. Cmd- and Ctrl-clicks keep the browser's behaviour.
- **Climb haze** (`ocean.ts`, `index.ts`): during the climb to orbit only (c 4.5 to 4.78), the sea seen steeply from above takes the horizon colour averaged round the compass and stays inside the haze, so the patch straight below never shows as a dark spot.
- **Depth of field** (`post.ts`): interleaved gradient noise for the gather's start angles plus a five-tap tent in the resolve pass.

## Round 6 additions

- **Lingering stretches** (`nav.ts`, `LINGER`): play and the arrows travel in watching time, so three stretches take longer without changing the pace elsewhere: the Earth zoom-out (c 4.66 to 4.95, 3.2 times), the Atoll's construction (5.6 to 5.97, 2.2 times) and the way out of the sea into the roots (9.36 to 9.64, 3 times). Long jumps (the top links, Home and End) skip it.
- **No empty frame on a resolution step** (`film/index.ts`): the frame-rate guard changes the render scale before the frame is drawn. Resizing the canvas clears it, and the old order (draw, then resize) put one empty frame on screen at each step. `film.resize()` also draws at once.
- **Sign-up** (`scripts/subscribe.ts`, `index.html`): the Subscribe button opens beehiiv's own embedded form (`subscribe-forms.beehiiv.com/<form id>`, the form the old site linked to) in a `<dialog>` sheet. The iframe loads only when the sheet opens; without script the button opens the form in a new tab. The site holds no beehiiv key, and `functions/[[path]].js` no longer handles `/subscribe`. The form's words and colours are set in beehiiv's form editor.
- **Stat labels** (`site.css`): the Flash stats' labels at 16 to 20 px (15.5 px on phones, side by side); the One Love labels at 14 to 17 px (12.5 px on phones).
- **Title screen** (`index.html`, `nav.ts`, `site.css`): a visit that starts at the top waits on the opening shot with the wordmark and one Play film button (`html.is-title`). Nothing plays and no audio starts until a press. Play film turns the sound on (unless the visitor turned it off earlier in the session), holds the opening for 3.8 s while the opening line fades in where the button was, then plays. The button goes for good once the film moves (play, a key, a swipe, a scroll or a chapter), so a later pause never brings it back.
- **Header** (`partials/header.html`, `nav.ts`): the logo and one Chapters button; the scene links (and Opening and Credits) live in the Chapters panel. While the film plays the header fades (`html.is-playing`); a pause, a tap on the film, the mouse moving or the keyboard brings it back (`html.is-chrome`, 2.6 s), and focus inside it keeps it shown. A tap on a phone no longer stops play; a drag, a swipe or a second finger still takes over. The clock, the chapter rail and the one-time swipe hint are gone.
- **End credits** (`index.html`, last chapter): the outside links left the scenes. Flash, Atoll, One Love Bitcoin and the meetups, the press logos, Get updates (the beehiiv sheet) and the media credits sit on one dark panel over the final shot. The media credits moved there from the footer.
- **First visit without stutter** (`film/index.ts` warm-up, `nav.ts`, `film/sets/orbit.ts`): on his iPhone the first run stuttered at every move and jumped ahead, because the later worlds were built, compiled and uploaded in the background while the film moved. Now each of those tasks (the island drawn once off screen with every hidden part shown, the space sequence, the Earth textures one at a time, the One Love footage fetch, then each pillar world compiled and drawn once off screen) runs only while the picture holds still: the title screen, the opening shot, the holds between scenes. In play, `readyFor(k)` tells nav whether the move to scene k would build anything; if so the shot holds, up to 8 s, until it is warm. A move's clock advances at most 40 ms per frame, so any slow frame left pauses the move instead of skipping part of it.

## Round 7 additions

- **Time never runs backwards** (`film/index.ts`): a frame's timestamp can be older than the clock reading taken when the film starts. On a slow device that gave a negative step of up to several seconds, which took the exposure below zero and opened the film on black. The step is now zero or more.
- **Links to a scene** (`index.html`, `site.css`, `home.ts`): each chapter's `--at` is where its first key sits in `ANCHORS`, and `scroll-margin-top` uses it, so `/#flash` and the inner pages' menu land on the scene with its words up. Change the two together. The address follows the scene, for sharing.
- **Chapters panel** (`partials/header.html`, `chrome.ts`): ten scenes, each with a still (`stills/thumb-*.webp`, fetched when the panel first opens). It marks the current scene, and the page behind is inert.
- **Covered film** (`ib:overlay`): the panel and the sign-up sheet announce themselves with this event. Play stops and the film draws nothing until they close.
- **Falling back** (`home.ts`): a film that loads after the 7 s limit takes over from the stills. A lost WebGL context hands over to the stills at the same scene.
- **Turning a phone** (`home.ts`): a resize puts the page back on the film position it had.
- **Control** (`nav.ts`): a ring round play shows progress through the day; full screen where the browser has it. Space plays and pauses, M is sound, F is full screen. The screen stays awake while the film plays. A status line tells screen readers the scene.
- **Framing** (`timeline.ts`): `shift` is larger at keys 1, 3, 4, 6 and 11, so the subject stands clear of the words on wide screens. The credits stand left and the finale's island has the right. Phones are unchanged (`shift` is off there).
- **Stills** are WebP, about half the size.
