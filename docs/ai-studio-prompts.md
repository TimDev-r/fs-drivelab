# AI Studio prompts: realism, weather and time of day

Run these in **Google AI Studio → Chat**, one session per step, in order. Each step builds on the previous one.

**How to run each step**
1. Start a **new chat**, pick the strongest Gemini Pro model, and set temperature to about 0.3.
2. Attach the files listed under **Attach**, using `+` → upload. They're in your `fs-drivelab` folder.
3. Paste the **Shared context** block, then the step's prompt.
4. Copy every file Gemini returns into the repo, replacing the old ones.
5. Check the result:
   ```bash
   npm test && npm run build && npm run dev
   ```
   If something fails, paste the error back into the same chat and ask Gemini to return the fixed full files.
6. Commit: `git add -A && git commit -m "Step N: ..." && git push`

Step 1 must come first, because it defines the `Conditions` data that the other steps use. After Step 1, Steps 2, 3 and 4 can run in any order, and Step 5 (images) is optional.

---

## Shared context (paste at the top of EVERY session)

```text
You are a senior TypeScript / three.js engineer working on an EXISTING repo called FS DriveLab:
a browser 3D Formula Student Driverless simulator. Every run is recorded as deterministic telemetry
for training a driverless car's perception + control stack, so data correctness matters as much as looks.

Stack (do not change versions, do not add dependencies unless the step explicitly allows it):
- React 19 + TypeScript (strict, "verbatimModuleSyntax" → use `import type` for types, "erasableSyntaxOnly" → no enums,
  no parameter properties, no namespaces), Vite
- three r187, @react-three/fiber v9, @react-three/drei v10, zustand v5, vitest
- NOTE three r187: PCFSoftShadowMap was removed (use default PCF), THREE.Clock is deprecated.

Conventions you MUST keep:
- Track frame: x forward, y LEFT, z up, yaw counter-clockwise. Renderer maps track (x, y) -> three (x, 0, -y),
  rotation.y = yaw. Blue cones = left boundary, yellow = right.
- Units: meters, seconds, radians, m/s internally (km/h only in UI).
- Everything under src/sim, src/vehicle, src/tracks, src/telemetry, src/analysis is DETERMINISTIC:
  no Math.random(), no Date, no performance.now() there. Randomness only from the seeded PRNG in src/sim/prng.ts
  (createRng(seed), fnv1a(string)).
- Rendering must never influence simulation results. Visual randomness (scenery placement, rain drops) is seeded
  from the track hash and/or run seed so a replay re-renders the same world.
- Must run at >= 30 fps on a mid-range phone: use instancing, few draw calls, merged geometries, small textures,
  and a quality level ('low' | 'medium' | 'high') that scales shadows, particle counts and post effects.
- No network requests at runtime except files under /public of this app. No CDN HDRIs, no remote fonts/models.

Output rules:
- Return COMPLETE file contents (no diffs, no "...rest unchanged"), each in its own code block with the path as
  the first line comment, e.g. `// src/env/conditions.ts`.
- Only return files you created or changed. Keep all existing exports that other files import.
- After the code, list: files changed, anything I must do manually, and how to verify it in the browser.
```

---

## Step 1: Conditions data model, physics effect, recording

**Attach:** `src/sim/simulation.ts`, `src/vehicle/dynamicModel.ts`, `src/telemetry/recorder.ts`, `src/telemetry/runStore.ts`, `src/analysis/pretag.ts`, `src/ai/curator.ts`, `src/app/appStore.ts`, `src/render/World.tsx`, `src/sim/sim.test.ts`, `src/rules/fsConfig.ts`

```text
STEP 1: Add environmental CONDITIONS (weather + time of day) as first-class, recorded simulation input.

1. Create src/env/conditions.ts exporting:
   export type Precipitation = 'none' | 'drizzle' | 'rain' | 'heavy';
   export interface Conditions {
     timeOfDay: number;        // local solar time in hours, 0..24 (e.g. 13.5)
     dayOfYear: number;        // 1..365, for sun path
     latitudeDeg: number;      // default 48.2 (Vienna area), for sun elevation
     cloudCover: number;       // 0..1
     precipitation: Precipitation;
     trackWetness: number;     // 0 dry .. 1 standing water; may be > 0 after rain stopped
     fogVisibilityM: number;   // meteorological visibility, e.g. 20000 clear, 150 dense fog
     windSpeed: number;        // m/s
     windDirDeg: number;       // direction wind comes FROM, 0 = +x
     airTempC: number;
     trackTempC: number;
   }
   - DEFAULT_CONDITIONS (sunny 13:00, dry), and named PRESETS: sunny noon, overcast, golden hour, dusk,
     night (floodlit), light rain, heavy rain, dense fog, drying track (no rain, wetness 0.4).
   - sunPosition(c): { elevationDeg, azimuthDeg } using a standard solar position approximation
     (declination from dayOfYear, hour angle from timeOfDay, latitude). Pure function.
   - gripScale(c): number — tire-road friction multiplier. Use: dry 1.0, linearly down to 0.72 at wetness 0.6,
     and 0.55 at wetness 1.0 (standing water). Slightly lower grip when trackTempC < 10 (x0.95). Document the
     numbers as "plausible defaults, tune with team data".
   - randomConditions(rng): seeded domain-randomization sampler (weighted: 55% dry, 25% damp/wet, 10% fog,
     10% dusk/night) with consistent combinations (rain implies cloudCover >= 0.7 and wetness >= 0.5, etc.).
   - conditionsLabel(c): short human label, e.g. "Light rain · 17:40 · wet".
   - conditionsHash(c) using fnv1a.

2. Simulation: SimConfig gets `conditions: Conditions` (required). Surface grip in createSim's surfaceAt()
   multiplies the asphalt AND grass grip by gripScale(conditions) (grass additionally x0.85 when wet).
   Conditions are CONSTANT during a run. Bump SIM.physicsVersion in fsConfig.ts to 2.

3. Recording: RunHeader gets `conditions: Conditions` and `conditionsHash`. RunMeta (runStore.ts) gets
   `conditions: Conditions` and `conditionsLabel: string`, filled in metaFromRecording (pretag.ts).
   Add a rule-based tag 'wet_conditions' when trackWetness >= 0.3 and 'low_light' when sun elevation < 5°.

4. Dataset search (curator.ts): RunFilter gets optional `precipitation?: Precipitation[]`, `wetOnly?: boolean`,
   `timeOfDayRange?: [number, number]`; applyFilter supports them; the Gemini FILTER_SCHEMA and the offline
   keyword filter learn them ("rain", "wet", "night", "dusk", "fog", "morning", "evening").

5. App state (appStore.ts): `conditions: Conditions`, `setConditions`, and `randomizeConditions: boolean`
   (domain randomization: when true, each new run draws randomConditions(createRng(runSeed)) and that is what
   gets recorded). Persist the user's last conditions in localStorage like the car.

6. World.tsx: pass the run's conditions into createSim; expose the active run conditions to the HUD store so the
   renderer and UI show exactly what is being recorded.

7. Tests (vitest): update existing tests for the new required config field; add tests that
   (a) wet track (wetness 1) reduces achievable lateral acceleration vs dry by 30-50 %,
   (b) recording header contains conditions + hash, (c) randomConditions is deterministic for a seed and always
   returns internally consistent combinations, (d) sunPosition gives elevation > 50° at 13:00 on day 172 at
   latitude 48.2 and < 0° at 23:00.
```

---

## Step 2: Sky, light, weather visuals and the conditions panel

**Attach:** `src/env/conditions.ts` (from Step 1), `src/render/World.tsx`, `src/app/appStore.ts`, `src/game/hudStore.ts`, `src/App.tsx`, `src/index.css`

```text
STEP 2: Make lighting and weather look real, driven 100 % by the Conditions object (src/env/conditions.ts).

1. Create src/render/Atmosphere.tsx (replaces the Sky/fog/lights currently inside World.tsx's Environment):
   - Sun direction from sunPosition(conditions). drei <Sky> with sunPosition, turbidity/rayleigh/mie derived from
     cloudCover and fog. Directional sun light: color temperature shifts warm at low elevation, intensity scales
     with elevation and (1 - 0.8*cloudCover); shadow camera fitted to the track bounds; shadows softer/weaker when
     overcast. Hemisphere/ambient light tinted by sky.
   - Image-based lighting WITHOUT network: drei <Environment resolution={256} frames={1}> rendering the same <Sky>
     (and a ground color) as its children, so PBR materials get reflections that match the weather.
   - Night (sun < -4°): dark sky with stars (drei <Stars>), and 6-12 floodlight poles placed around the track
     bounds (seeded by track hash) with SpotLights (max 4 casting light on 'low', no shadows on 'low').
   - Fog: THREE.FogExp2 whose density is derived from fogVisibilityM (density ≈ 3.0 / visibility) and color
     matching the horizon; also tint the Sky toward the fog color in dense fog.
   - Clouds: drei <Clouds>/<Cloud> layer scaled by cloudCover (skip on 'low' quality).
   - Rain: instanced streaks (InstancedMesh of thin quads, count by precipitation: drizzle 1500 / rain 4000 /
     heavy 8000, halved on 'medium', quartered on 'low') in a box that follows the camera, falling with wind drift;
     ground splash sprites optional. Seeded positions.
   - Wet track: expose a `useWetness()` hook / context so materials can read trackWetness. Asphalt: darker albedo,
     roughness from ~0.9 (dry) down to ~0.25 (wet), and a puddle mask (procedural noise texture generated once on a
     canvas, seeded) where roughness goes ~0.05 at wetness > 0.6. Cones get slightly lower roughness when wet.
   - Tone mapping ACES Filmic, exposure adapted to sun elevation (night/dusk brighter exposure).

2. Quality: add `quality: 'low' | 'medium' | 'high'` to appStore (auto: 'low' for coarse pointer + small screen,
   'high' for desktop with devicePixelRatio <= 2), persisted, editable in the panel. Canvas dpr capped by quality.

3. Conditions panel (new src/ConditionsPanel.tsx, opened from a ☀️ button in the drive toolbar in App.tsx):
   preset buttons, time-of-day slider (0-24 h with live sun preview), cloud cover, precipitation select,
   track wetness, fog visibility (log slider), wind speed/direction, temperatures, quality select, and a
   "🎲 Randomize every run (domain randomization for the dataset)" toggle. Changing conditions restarts the run
   (they are constant per run). Show the active `conditionsLabel` in the HUD top-left panel so the player sees
   what is being recorded. Panel must work on phones (scrollable sheet) and must not steal keyboard driving keys.

4. Verify visually: noon sun, golden hour, dusk, night with floodlights, heavy rain + wet reflections, dense fog.
   Must stay >= 30 fps on 'low' in Chrome devtools mobile emulation with 4x CPU throttling.
```

---

## Step 3: Realistic surroundings (Formula Student event site)

**Attach:** `src/render/World.tsx`, `src/render/ConeField.tsx`, `src/render/Atmosphere.tsx` (from Step 2), `src/tracks/types.ts`, `src/sim/prng.ts`, `src/rules/fsConfig.ts`, `src/app/appStore.ts`

```text
STEP 3: Make the surroundings look like a real Formula Student event (they usually run on an airfield or a big
paved area: e.g. FSG at Hockenheim, FS Austria at the Red Bull Ring, FS East at an airfield). No brands/logos of real
events or companies.

1. Procedural textures, generated once on <canvas> at startup (no network), each 512px on low / 1024px otherwise,
   tileable, with a seeded noise generator (simplex/value noise implemented in a small src/render/noise.ts):
   - asphalt: aggregate speckle, subtle color variation, faint cracks, darker tire rubber marks along the track's
     centerline (draw onto a separate decal texture following track.centerline), plus roughness + normal maps.
   - painted lines (white start/finish, faded paddock markings), concrete slabs with joints for the paddock,
     grass (albedo + roughness, mowing stripes), gravel run-off.
   - If /public/textures/{asphalt,asphalt_normal,grass,concrete}.jpg exist, load them instead (useTexture with a
     fallback when the request 404s). This lets us drop in AI-generated textures later.

2. Ground: the paved polygon (track.paved) with the asphalt material (wetness-aware from Step 2), an outer apron of
   concrete, then grass to the horizon; low rolling hills and a tree line as instanced low-poly trees on a ring
   300-600 m away (impostor billboards on 'low'); a few distant buildings/hangars as simple boxes with PBR.

3. Event furniture placed deterministically from fnv1a(track.hash) via createRng, never overlapping the track
   (keep >= 8 m from boundaries; test against track.boundaries):
   - paddock: 6-12 team tents (pop-up gazebos with team-color canopies), a few trailers/vans, tool trolleys.
   - crowd barriers / temporary fencing (instanced segments) along one side, 2 grandstand blocks or spectator
     groups as instanced simple low-poly people (no faces), flags on poles moving with windSpeed/windDirDeg.
   - timing gantry over the start/finish line (truss + generic "START / FINISH" banner), timing beacons on tripods at
     every timing line (FS uses light barriers), marshal posts with flags, and a "DV area" sign.
   - Everything instanced/merged: target < 150 draw calls total on 'high', < 60 on 'low'.

4. Cones (ConeField.tsx): replace the cylinder with a realistic FS cone: LatheGeometry profile (slightly concave
   flanks, rounded tip, lip), square base plate with chamfered corners, reflective stripe as part of the texture
   (white stripe on blue and orange, black stripe on yellow; large orange cones have two white stripes), PBR plastic
   (roughness ~0.55, lower when wet), subtle dirt at the base. Keep the instancing and the knocked-over logic,
   keep the dimensions from fsConfig CONE.

5. Skid marks: when the car's slip is high (read the existing car state), draw fading dark marks on the asphalt decal
   (visual only; pool of quads).

6. Do not change any simulation code. Verify on the Acceleration track and on a generated autocross track.
```

---

## Step 4: Realistic Formula Student car

**Attach:** `src/render/Car.tsx`, `src/render/World.tsx`, `src/vehicle/types.ts`, `src/vehicle/defaultCar.ts`

```text
STEP 4: Replace the placeholder box car (src/render/Car.tsx) with a realistic Formula Student DRIVERLESS EV,
built procedurally (no external model required), PLUS optional loading of the team's real CAD model.

1. Extend InterpolatedPose in World.tsx with v (m/s), ax, ay (m/s^2), yawRate, and fill them by interpolation like
   the existing fields, so the car can animate (wheel spin, body roll/pitch, suspension). Visual only.

2. Procedural model, proportions from VehicleParams (wheelbase, trackWidth, length, width), origin at the CG on the
   ground, +x forward:
   - monocoque/chassis: smooth tapered tub built from ExtrudeGeometry/LatheGeometry or a lofted spline cross-section
     (not boxes), cockpit opening, headrest, front hoop and main hoop (tube geometry) with bracing.
   - nose cone, sidepods with radiator inlets (EV cooling), undertray/diffuser.
   - front wing: 3-element with endplates; rear wing: 3-element with endplates, mounted on the main hoop/rear frame.
   - 13" (or 10") wheels: tire via LatheGeometry with sidewall profile and slick tread, multi-spoke rim, brake disc
     and caliper, center lock nut. Wheels spin with v / tireRadius, front wheels steer with steerAngle (Ackermann
     look: inner wheel steers ~10 % more).
   - double-wishbone suspension: wishbones and push/pull rods as thin tubes between chassis and upright points,
     visible dampers. Body pitch from ax and roll from ay (small: ~1° per g), wheels stay on the ground.
   - driver with helmet, HANS, arms on a steering wheel that rotates with steerAngle * 6 (steering ratio).
   - DRIVERLESS hardware: LiDAR puck on the front wing or nose, stereo camera on the main hoop, GNSS antennas, and
     the FS "Autonomous System Status Indicators" (ASSI): blue/yellow LED panels on both sides and the rear,
     blinking according to run status (staged = yellow steady, running = yellow flashing, finished = blue steady);
     read status from the existing HUD store (useHud).
   - Materials: carbon fiber for wings/undertray (procedural twill normal + clearcoat MeshPhysicalMaterial),
     paint with clearcoat in the team color, aluminium/steel for suspension, rubber for tires.
   - Team livery: props `teamColor` (default '#c8102e') and `accentColor`; if /public/textures/livery.png exists,
     map it onto the sidepods and nose (UVs set up for a side-view decal), else draw number "1" + generic stripes on a
     canvas texture. No real sponsor logos.
   - LOD: 'high' full detail, 'medium' simplified suspension/rims, 'low' < 3k triangles. Merge static parts with
     BufferGeometryUtils.mergeGeometries to keep draw calls < 25 for the car.

3. Optional real CAD: if /public/models/car.glb exists, load it with drei useGLTF (fallback to the procedural car on
   404), auto-scale so its wheelbase matches VehicleParams.wheelbase, auto-detect wheel nodes by name containing
   "wheel" + "fl/fr/rl/rr" (document the naming convention), and animate those nodes the same way. Write a short
   section for docs/car-model.md: how a team exports CAD -> Blender -> glTF (decimate to < 150k tris, Draco
   compression, naming wheels), and where to put the file.

4. Keep the export name `Car` and its props compatible with World.tsx. Do not change simulation code.
```

---

## Step 5 (optional): textures and livery with AI Studio image generation

In AI Studio, pick the image-generation model (Gemini image / Imagen), generate each image, download it, and save it under `public/textures/` with the file name shown. The Step 3 and Step 4 code picks these files up automatically if they exist.

| File | Prompt |
|---|---|
| `asphalt.jpg` | `Seamless tileable texture, top-down orthographic photo of fine-grain airfield asphalt, dark grey with small light aggregate stones, very subtle color variation, faint hairline cracks, no markings, no shadows, no perspective, even diffuse lighting, 2048x2048, photorealistic PBR albedo map` |
| `asphalt_normal.jpg` | Upload `asphalt.jpg` and ask: `Create the matching tangent-space normal map (purple-blue, OpenGL convention) for this exact seamless asphalt texture, same framing, tileable, 2048x2048` |
| `concrete.jpg` | `Seamless tileable top-down photo of light grey concrete paddock slabs with thin expansion joints every 4 meters, slight stains, no perspective, even lighting, 2048x2048, PBR albedo` |
| `grass.jpg` | `Seamless tileable top-down photo of short mown grass field, natural green with slight yellow patches, no flowers, no perspective, even overcast lighting, 2048x2048, PBR albedo` |
| `livery.png` | `Flat side-view livery design for a Formula Student race car body panel, transparent background, team colors <YOUR COLORS>, bold car number "<NUMBER>", abstract speed stripes, a generic university team wordmark "<YOUR TEAM NAME>", no real brand or sponsor logos, vector style, 2048x1024` |

Tip: if a texture shows visible seams when it tiles, ask the model to *"make it perfectly seamless on all edges"*, or run it through any free "make seamless" tool.

---

## After all steps: check the data

1. Drive a run in heavy rain at dusk. Open the **Dataset** tab, search "wet runs at dusk", and check that the run is found.
2. Export the run and open the JSON. Check that `header.conditions` and `header.conditionsHash` are there and match the HUD.
3. Turn on **Randomize every run**, drive 5 short runs, and check that each run has different, sensible conditions stored.
