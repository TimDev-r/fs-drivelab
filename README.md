# FS DriveLab

A browser-based 3D Formula Student driving simulator. Anyone can drive on rule-compliant cone tracks, and every run is recorded as compact, **deterministic** telemetry. The goal is to replay runs and re-render them into synthetic camera footage with automatic labels, to train a Formula Student **Driverless** perception and control stack.

![Acceleration event](docs/screenshot-acceleration.png)

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # track + determinism tests
npm run build    # production build in dist/
```

Controls: **W/↑** throttle · **S/↓/Space** brake · **A/D/←/→** steer · **R** restart · **C** camera (chase / cockpit / top).

## Core principle: store inputs and state, not video

The physics runs at a fixed 200 Hz, independent of frame rate, and all randomness comes from a seeded PRNG. Each run stores a header (app version, physics version, track hash, vehicle hash, seed, input device) plus the input stream. Replaying that stream through a fresh sim reproduces the run **bit-exactly**, and `src/sim/sim.test.ts` checks this. Any run can later be rendered from any virtual sensor.

## Project layout

| Folder | Purpose | Status |
|---|---|---|
| `src/rules/` | `fsConfig.ts`: every FS rule number (cones, geometry, penalties) | ✅ Phase 1 |
| `src/tracks/` | Track types + generators (acceleration ✅; skidpad, autocross, TUM import in Phase 3) | 🟡 |
| `src/sim/` | Fixed-timestep deterministic sim, timing lines, cone hits (DOO), off-track detection | ✅ |
| `src/vehicle/` | Vehicle params + **placeholder kinematic model** (dynamic model + tires in Phase 2) | 🟡 |
| `src/controls/` | Unified normalized input; keyboard ✅, gamepad/touch/tilt in Phase 2 | 🟡 |
| `src/render/` | three.js scene (react-three-fiber), instanced FS cones, cameras | ✅ basic |
| `src/telemetry/` | Run header + input recording + replay; binary state channels + dataset export in Phase 4 | 🟡 |
| `src/game/` | HUD store; leaderboard, ghosts, challenges in Phase 5 | 🟡 |
| `src/coach/` | Gemini race engineer, Phase 5 (interfaces only) | ⬜ |
| `src/compute/` | Opt-in background sims (setup sweeps / RL), Phase 6 (interfaces only) | ⬜ |

**Coordinate frame:** x forward, y **left**, z up (ISO 8855), yaw counter-clockwise. The renderer maps `(x, y)` to three.js `(x, 0, -y)`. Blue cones are on the left, yellow on the right.

## ⚠️ Rule values

All numbers in `src/rules/fsConfig.ts` are config values written from earlier rulebooks. **Verify them against the current FS Rules and your event's competition handbook.**

## Roadmap

1. ✅ Skeleton, FS config, acceleration track, 3D scene, placeholder car, keyboard, timing + penalties, determinism test
2. Dynamic bicycle model + Pacejka tires in a Web Worker; gamepad / touch / tilt controls; HUD polish
3. Skidpad, procedural autocross/trackdrive (validated against FS rules), TUM racetrack-database import, realistic environment
4. Full telemetry channels, binary encoding, replay UI, virtual camera rig, auto-labelled dataset export (YOLO / COCO)
5. Leaderboards, ghost cars, daily challenge, QR join, Gemini race engineer
6. Opt-in background compute (setup sweeps, RL) in Web Workers
