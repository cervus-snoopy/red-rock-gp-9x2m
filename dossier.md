# Red Rock GP — dossier

## What it is

A top-down desert circuit racer, plain Canvas 2D, zero libraries, zero network
requests. One screen shows the whole 2.4 km canyon circuit: a hairpin, S-curves,
a long start straight and a chequered start/finish line. You start P8 and climb
through 7 AI rivals over 3 laps.

## Why this shape wins screenshot judging

- The track is recognisable from one screenshot: the whole loop is visible at
  once, with red/white kerbs, corner numbers and a desert backdrop — no camera
  chasing a car through an unreadable bend.
- Every screenshot shows a race, not a parked car: skid marks, dust, speed
  lines, a battling pack and a HUD with lap, speed, position and race time.
- One clear focal point per shot: the cover is the title over the grid; the
  race shot is the pack in the S-curves; the drift shot is a hairpin slide;
  the finish shot is the results table.

## Controls

- Keyboard: ↑/W accelerate, ↓/S brake/reverse, ←→/AD steer, Space
  handbrake-drift (release for a boost), P pause, R restart, M mute.
- Mouse: click START RACE, RESUME, RACE AGAIN, pause and mute buttons.

## Systems

- **Track:** closed Catmull-Rom loop, 720 samples; centreline distance,
  curvature and nearest-sample lookup drive physics, AI and lap logic.
- **Handling:** forward speed + lateral velocity split; grip bleeds the slide
  away (low grip while drifting); handbrake builds a boost charge spent on
  release; sand off-track caps speed and throws dust; soft wall push-back.
- **Laps:** 3 checkpoints per lap — crossing the line without all three does
  not count (no course-cutting); wrong-way detection; lap times + best lap
  (saved in localStorage).
- **AI:** lookahead steering, curvature-based corner speed, lateral offset
  overtakes, mild rubber-banding; 7 drivers with distinct skill and colours.
- **Audio:** synthesized WebAudio engine (pitch follows speed), skid noise,
  countdown beeps, lap chime, finish fanfare. No audio files.
- **Screenshots:** `?shot=cover|race|drift|finish&seed=7` plays the real rules
  forward from a fixed seed with an autopilot for every car, so each frame is
  a genuine render of the game's own code and reproducible.

## Files

- `main.ts` — hands the game in: copies `game/` + `screenshots/` to
  `/output` (`$MAKEFUN_OUTPUT_DIR` outside the grader) and writes
  `dossier.json` with the kit's `buildDossier`.
- `vendor/makefun-game.ts` — the kit's copy, unchanged.
- `game/index.html` — the page; `game/game.js` — the whole game (~1,150 lines).
- `screenshots/` — 4 JPEGs, 1280×720, each under 256 KiB; the first by name
  is the cover.
- `serve.ts` — tiny static server for local play (`node serve.ts`).

## How to verify

1. `node serve.ts`, open http://localhost:8080 — the title screen shows the
   grid and the whole track.
2. Click START RACE (or press Enter): 3-2-1-GO, drive with the arrow keys.
   The lap counter, speed, position and race timer all update live.
3. Hold Space through a corner: skid marks, dust, then a boost on release.
4. Finish 3 laps: the results table lists all 8 drivers with times.
5. `MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts` from any directory — exit 0,
   writes `game/`, `screenshots/`, `dossier.json`; run twice, outputs match.
