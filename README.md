# FS DriveLab

A browser-based 3D Formula Student driving simulator. Anyone can drive on rule-compliant cone tracks from a laptop, a phone or a gamepad. Every run is recorded as compact, **deterministic** telemetry, so it can be replayed and re-rendered into synthetic, auto-labelled camera footage to train a Formula Student **Driverless** perception and control stack.

**Gemini** (via Firebase AI Logic) handles the parts that need understanding:

| Feature | What Gemini does | Without Gemini |
|---|---|---|
| 🎧 **Race engineer** | Compares your run with your reference (best) run and gives 2–3 specific tips (sector, corner, braking point, estimated gain) | Rule-based tips |
| ✦ **Track designer** | Designs a track from text or a **sketch / photo** (multimodal), returns control points as structured JSON. Our FS validator checks it and **sends violations back to Gemini** to fix (up to 3 attempts) | Random rule-valid procedural track |
| ✦ **Dataset curator** | Tags every run with behaviours and time ranges (oversteer correction, recovery, late braking…), and turns plain-language requests into dataset filters for export | Heuristic tags + keyword search |
| ✦ **Rulebook checker** | Reads the official FS Rules / handbook PDF and extracts every constant the sim uses, with rule references, then diffs them against `fsConfig.ts` | — (needs Gemini) |

Every AI result is labelled **✦ Gemini** or **offline** in the UI, and the Rules tab shows a log of all AI calls in the session.

![Acceleration event](docs/screenshot-acceleration.png)

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # physics, tracks, determinism, AI-loop tests (Gemini mocked)
npm run build    # production build in dist/
```

**Controls:** keyboard (W/↑ throttle · S/↓/Space brake · A/D/←/→ steer · R restart · C camera), any standard gamepad (left stick, RT/LT), or on phones the on-screen steering pad + pedals, with optional **tilt steering**. The device that was used most recently drives, and the devices used are stored with each run.

## Enable Gemini (Firebase AI Logic)

1. In the [Firebase console](https://console.firebase.google.com), create or select a project, open **AI Logic**, click **Get started** and choose the **Gemini Developer API**.
2. Register a **Web app** and copy its config.
3. `cp .env.example .env.local` and fill in `VITE_FIREBASE_*`. Optionally set `VITE_GEMINI_MODEL`.
4. Before sharing the URL publicly, enable **App Check** (reCAPTCHA Enterprise) and set `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY`, so only your site can use your Gemini quota.

For deploys from GitHub Actions, the `VITE_*` values must exist at build time. Firebase web config isn't secret, so you can commit them as `.env.production` or add them as `env:` in the workflow. App Check is what protects the quota.

## Core principle: store inputs and state, not video

The physics runs at a fixed 200 Hz, independent of frame rate, and all randomness comes from a seeded PRNG. Each run stores:

- a **header**: versions, physics rate, track hash, vehicle hash, seed, input devices
- the **input stream** at 200 Hz, the exact replay source
- a **state log** at 50 Hz: pose, velocities, accelerations, slip angles, inputs, track progress
- **events**: start, laps, finish, cone hits, off-track
- the full **track and vehicle definitions**, so each file is self-contained

`src/sim/sim.test.ts` checks that replaying the inputs reproduces a run **bit-exactly** in the same JS engine. The state log is kept anyway, because `Math.sin` and similar can differ in the last bits between browser engines.

## Simulation

- **Vehicle:** dynamic single-track model with simplified Pacejka tires, friction-ellipse coupling, static + longitudinal load transfer, aero downforce/drag with balance, power cap (80 kW) + motor force limit, drive split, brake balance, and a kinematic blend at low speed. Grass has reduced grip. Load your team's car via **🚗 → JSON** (same fields as `src/vehicle/defaultCar.ts`).
- **Tracks:** acceleration (per rules), a daily challenge (same procedural track for everyone each day), AI-designed tracks, and random valid tracks. Closed tracks get cones placed with curvature-dependent spacing, timing at the start/finish line, and lap counting.
- **Rules:** timing lines (forward crossings only), +2 s per cone down/out, off-track when all four wheels are outside (run invalid, recording continues).

## Project layout

| Folder | Purpose |
|---|---|
| `src/rules/` | `fsConfig.ts`: every FS rule number (cones, geometry, penalties) |
| `src/tracks/` | Acceleration generator, closed-track builder (spline → cones), FS layout validator, procedural generator |
| `src/sim/` | Deterministic sim, timing, laps, cones, off-track, surface grip |
| `src/vehicle/` | Vehicle params, dynamic model, car JSON import |
| `src/controls/` | Keyboard, gamepad, touch, tilt → one normalized input; input manager |
| `src/render/` | three.js scene (react-three-fiber), instanced FS cones, cameras |
| `src/telemetry/` | Recorder (inputs + 50 Hz state log + events), replay, IndexedDB run store |
| `src/analysis/` | Run summaries (sectors, corners, braking points), rule-based tagger |
| `src/ai/` | Gemini client (Firebase AI Logic), track designer, curator, rulebook checker |
| `src/coach/` | Race engineer (Gemini + offline) |
| `src/screens/` | Track Designer, Dataset, Rules pages |

**Coordinate frame:** x forward, y **left**, z up (ISO 8855), yaw counter-clockwise. Blue cones are on the left, yellow on the right.

## ⚠️ Rule values

All numbers in `src/rules/fsConfig.ts` are config values written from earlier rulebooks. Use the **Rules** tab (Gemini rulebook checker) or check them by hand against the current FS Rules and your event's competition handbook.

## Roadmap

1. ✅ Skeleton, FS config, acceleration track, 3D scene, timing + penalties, determinism test
2. ✅ Dynamic vehicle model, gamepad / touch / tilt, car JSON, closed tracks + laps, daily challenge
3. ✅ Gemini: race engineer, track designer (text/image + validation loop), dataset curator, rulebook checker
4. Skidpad, TUM racetrack-database import, realistic environment (PBR, weather, time of day)
5. Binary telemetry, replay UI, virtual camera rig, auto-labelled dataset export (YOLO / COCO)
6. Leaderboards, ghost cars, QR join; opt-in background compute (setup sweeps, RL)
