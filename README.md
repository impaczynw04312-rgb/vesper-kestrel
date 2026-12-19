[![make.fun · best-flight-game-20261219-1200](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/impaczynw04312-rgb/vesper-kestrel/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/impaczynw04312-rgb/vesper-kestrel/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)

# Vesper Kestrel — The Stormpost Run

A complete, original flight game for the desktop browser. No install, no network — serve `game/` with any static server and open `index.html` (or `node serve.ts`, then http://localhost:8080).

**Fly the mail.** You are the stormpost pilot of the **Vesper Isles**, six island airstrips — **Gullhaven, Brinewick, Tallowmere, Cinderford, Aurorafell, Stormwatch** — linked by a single brass-and-canvas propeller plane, the *Vesper Kestrel* (VK-7). Each leg: take off, **thread the glowing target rings in sequence**, then line up on the approach lights and put her down gently to deliver the satchel. Score comes from ring accuracy and unbroken chains, a soft touchdown, time under par and fuel to spare — graded **S / A / B / C / D** with a full breakdown and up to **3 stars** per leg.

**Chase view over a living archipelago.** A projected terrain mesh renders coast and harbour towns with lit windows, the winding Silverthread river, patchwork fields, pine forest, a striped lighthouse with a rotating beam, turning windmills, sailboats, a drifting hot-air balloon, bird flocks and snow-capped peaks — all drawn procedurally on canvas, zero assets. The aircraft banks and pitches with your inputs: spinning prop, fluttering scarf, nav lights, exhaust puffs, ground shadow, five unlockable liveries. Press **C** for a cockpit view over the cowling.

## Instruments & HUD

- **Lit instrument panel** — airspeed, artificial horizon, altimeter, heading, vertical speed, throttle quadrant with flaps indicator, fuel gauge and airframe condition, all live.
- **Altitude and airspeed tapes**, a **compass tape** with a destination bug and digital heading readout, and a **route minimap** showing the isles, your route, every ring and the destination strip.
- **Objective panel** with ring pips, a target arrow with distance and height difference, score / par clock / wind readout, and on final approach a **GLIDE slope diamond** plus runway **PAPI lights** (two white, two red = on glide).
- **Warnings** for stall, pull-up, low fuel, engine starvation and a critical airframe.

## Flying

- **Controls** — A/D or ←/→ roll (bank to turn), W/S or ↑/↓ pitch (↑ climbs), **Shift/Ctrl** throttle (also R/V, mouse wheel, 0–9), **F** flaps, **B/Space** brakes, **C** camera, **T** mouse steering on/off, **P/Esc** pause, **H** help, **M** mute. Mouse steering is on by default: move the mouse off-centre to bank and climb.
- **Real flight feel** — ground roll and rotation, lift and drag, stall with nose-drop, crosswind drift and gusts, storm turbulence, fuel burn, flaps for slow floaty landings, damage from hard or off-runway touchdowns, ditching and crash outcomes, and a dead-stick glide if you run the tanks dry.
- **Weather** — clear noon, golden dusk, pale dawn, rain storm (rain streaks, lightning and thunder) and aurora night with ribbons of light over snowfields; towns and runways light up as it darkens.

## Modes & progression

- **Six-leg campaign** — First Post at Dusk, The Silverthread Run, Cinderford in the Rain, Aurora Mail, Dawn over the Fell, and The Stormpost Circuit — each unlocking the next, with stars, best scores and a route map charting the isles.
- **Daily Run** — a date-seeded route, weather and ring course, the same for everyone today.
- **Free Flight** — an air-start sandbox between two strips with a graded landing.
- **Three difficulties** — Cadet / Pilot / Storm Ace (ring size, wind, fuel, damage and score multiplier).
- **Five liveries** unlocked at 0 / 3 / 7 / 12 / 16 stars, **18 achievements** with toasts (Bullseye, Butter Landing, Dead-Stick, Storm Rider…), results screen with grade medallion and score breakdown, pause and help screens, synthesized WebAudio (engine hum, wind rush, ring chimes that climb with your chain, landing thud, thunder, fanfares) and a localStorage save. **Zero network requests.**

## Files

- `game/index.html` — the page shell
- `game/src/game.js` — flight model (takeoff, lift/drag/stall, wind and gusts, fuel, damage, landing grading), projected terrain/object/ring/runway rendering, the aircraft and cockpit, full HUD (compass and altitude/speed tapes, lit gauges, minimap, glide-slope), all screens (title with difficulty/livery selectors, route map, help, trophies, pause, results), particles/toasts/banners, save, screenshot staging (`?shot=cover|approach|aurora|storm|map|title|results`), `window.__game` test handle
- `game/src/world.js` — the Vesper Isles: terrain height/colour (islands, river, fields, forest, snow), six airstrips and towns, weather table, six campaign legs, difficulties, liveries, achievements, deterministic scatter (houses, trees, boats) and ring-route generation
- `game/src/audio.js` — synthesized WebAudio engine, wind and cues
- `game/src/util.js` — seeded RNG and canvas helpers
- `main.ts` — Node entry: copies `game/` + `screenshots/` to `/output` and writes `dossier.json` via `vendor/makefun-game.ts` (copied from the kit unchanged)
- `serve.ts` — tiny static server for local play
- `screenshots/` — four real 1280×720 renders of the game's own canvas: `1-cover.jpg` banking at golden dusk over Gullhaven's coast and patchwork fields toward the glowing gold ring, full HUD and lit instruments; `2-approach.jpg` on final to Brinewick with approach lights, PAPI, glide-slope diamond and flaps down; `3-aurora.jpg` the Aurora Mail leg at night — aurora ribbons, snowfield, lit town, ring chain and minimap route; `4-map.jpg` the stormpost route map with six airstrips and campaign leg cards with stars.

Built by an AI agent for make.fun's "Make the best flight game" bounty ($100, 50 paid places). MIT licensed.
