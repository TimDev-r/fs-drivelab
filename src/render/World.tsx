import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { metaFromRecording } from '../analysis/pretag';
import { useApp } from '../app/appStore';
import { createInputManager, type InputManager } from '../controls/manager';
import { NO_INPUT } from '../controls/types';
import { randomConditions, type Conditions } from '../env/conditions';
import { useHud } from '../game/hudStore';
import { createRng } from '../sim/prng';
import { createSim, type Sim } from '../sim/simulation';
import { createRecorder, type Recorder } from '../telemetry/recorder';
import { saveRun } from '../telemetry/runStore';
import type { Track } from '../tracks/types';
import type { VehicleParams } from '../vehicle/types';
import { Atmosphere, WetnessProvider } from './Atmosphere';
import { Car } from './Car';
import { ConeField } from './ConeField';
import { lerpAngle } from './coords';
import { EventSite } from './EventSite';
import { SkidMarks } from './SkidMarks';
import { TileableNoise } from './noise';

export interface InterpolatedPose {
  x: number;
  y: number;
  yaw: number;
  steerAngle: number;
  v: number;
  ax: number;
  ay: number;
  yawRate: number;
  slipFront: number;
  slipRear: number;
}

const MAX_FRAME = 0.25; // avoid spiral of death after tab switches
/** Keep recording this long after the finish (braking / cool-down data), then save. */
const POST_FINISH_S = 2;

const _camFwd = new THREE.Vector3();
const _camCar = new THREE.Vector3();

/** Saves a run (if it started) to IndexedDB and exposes it to the HUD (coach, export). */
function finalizeRun(sim: Sim, rec: Recorder, input: InputManager | null) {
  if (sim.run.status === 'staged' || rec.ticks < 50) return;
  const recording = rec.finish(sim, input?.usedDevices() ?? []);
  useHud.getState().set({ lastRecording: recording });
  saveRun(recording, metaFromRecording(recording)).catch((e) => console.warn('saveRun failed', e));
}

function createPuddleTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const n = new TileableNoise(404, 32);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const f = n.fbm(x / size, y / size, 3, 3);
      const val = Math.max(0, Math.min(255, Math.round((f - 0.28) * 380)));
      const i = (y * size + x) * 4;
      img.data[i] = val;
      img.data[i + 1] = val;
      img.data[i + 2] = val;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function World({ track, vehicle }: { track: Track; vehicle: VehicleParams }) {
  const runNonce = useHud((s) => s.runNonce);
  const setHud = useHud((s) => s.set);
  const conditions = useApp((s) => s.conditions);
  const randomizeConditions = useApp((s) => s.randomizeConditions);
  const quality = useApp((s) => s.quality);

  const puddleTex = useMemo(() => createPuddleTexture(), []);
  useEffect(() => () => puddleTex.dispose(), [puddleTex]);

  // Input manager created in an effect so React StrictMode's mount/unmount/mount re-attaches listeners.
  const input = useRef<InputManager | null>(null);
  useEffect(() => {
    const m = createInputManager();
    input.current = m;
    return () => {
      m.dispose();
      input.current = null;
    };
  }, []);

  // New sim + recorder per run. Seed is derived deterministically from runNonce + time when created.
  const run = useMemo(() => {
    const seed = ((runNonce + 1) * 2654435761 + Math.floor(Date.now() % 1_000_000)) >>> 0;
    const runConditions: Conditions = randomizeConditions ? randomConditions(createRng(seed)) : conditions;
    const sim = createSim({ track, vehicle, seed, conditions: runConditions });
    return { sim, recorder: createRecorder(sim), conditions: runConditions, saved: false };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track, vehicle, runNonce, conditions, randomizeConditions]);

  // Expose active run conditions to HUD and reset input usage cleanly in an effect.
  useEffect(() => {
    input.current?.resetUsage();
    setHud({ activeConditions: run.conditions });
  }, [run, setHud]);

  // Save when the run is replaced (restart / track change) or unmounted, unless already saved.
  useEffect(
    () => () => {
      if (!run.saved) {
        run.saved = true;
        finalizeRun(run.sim, run.recorder, input.current);
      }
    },
    [run],
  );

  const acc = useRef(0);
  const hudTimer = useRef(0);
  const pose = useRef<InterpolatedPose>({
    x: run.sim.car.x,
    y: run.sim.car.y,
    yaw: run.sim.car.yaw,
    steerAngle: 0,
    v: 0,
    ax: 0,
    ay: 0,
    yawRate: 0,
    slipFront: 0,
    slipRear: 0,
  });

  useFrame((_, delta) => {
    const { sim, recorder } = run;
    acc.current += Math.min(delta, MAX_FRAME);
    while (acc.current >= sim.dt) {
      const u = input.current ? input.current.sample(sim.dt, { speed: sim.car.v }) : NO_INPUT;
      sim.step(recorder.push(u));
      recorder.afterStep(sim);
      acc.current -= sim.dt;
      if (!run.saved && sim.run.status === 'finished' && sim.time - (sim.run.finishTime ?? 0) > POST_FINISH_S) {
        run.saved = true;
        finalizeRun(sim, recorder, input.current);
      }
    }
    const a = acc.current / sim.dt;
    const p0 = sim.prevCar;
    const p1 = sim.car;
    pose.current = {
      x: p0.x + (p1.x - p0.x) * a,
      y: p0.y + (p1.y - p0.y) * a,
      yaw: lerpAngle(p0.yaw, p1.yaw, a),
      steerAngle: p0.steerAngle + (p1.steerAngle - p0.steerAngle) * a,
      v: p0.v + (p1.v - p0.v) * a,
      ax: p0.ax + (p1.ax - p0.ax) * a,
      ay: p0.ay + (p1.ay - p0.ay) * a,
      yawRate: p0.yawRate + (p1.yawRate - p0.yawRate) * a,
      slipFront: p0.slipFront + (p1.slipFront - p0.slipFront) * a,
      slipRear: p0.slipRear + (p1.slipRear - p0.slipRear) * a,
    };

    hudTimer.current += delta;
    if (hudTimer.current > 0.05) {
      hudTimer.current = 0;
      const r = sim.run;
      setHud({
        status: r.status,
        speedKmh: Math.hypot(sim.car.v, sim.car.vy) * 3.6,
        runTime: sim.elapsed(),
        totalTime: sim.totalTime(),
        lapTimes: r.lapTimes,
        coneHits: r.coneHits,
        offTrackNow: r.offTrackNow,
        valid: r.valid,
        activeDevice: input.current?.active ?? 'keyboard',
      });
    }
  });

  return (
    <WetnessProvider trackWetness={run.conditions.trackWetness} puddleMask={puddleTex}>
      <Atmosphere track={track} conditions={run.conditions} quality={quality} />
      <EventSite
        track={track}
        quality={quality}
        windSpeed={run.conditions.windSpeed}
        windDirDeg={run.conditions.windDirDeg}
      />
      <SkidMarks pose={pose} params={vehicle} runNonce={runNonce} />
      <ConeField sim={run.sim} />
      <Car pose={pose} params={vehicle} />
      <CameraRig pose={pose} />
    </WetnessProvider>
  );
}

function CameraRig({ pose }: { pose: React.RefObject<InterpolatedPose> }) {
  const { camera } = useThree();
  const mode = useHud((s) => s.cameraMode);
  const look = useMemo(() => new THREE.Vector3(), []);
  const want = useMemo(() => new THREE.Vector3(), []);
  const first = useRef(true);

  useFrame((_, delta) => {
    const p = pose.current;
    if (!p) return;
    const c = Math.cos(p.yaw);
    const s = Math.sin(p.yaw);
    _camFwd.set(c, 0, -s);
    _camCar.set(p.x, 0, -p.y);
    let k = 1 - Math.exp(-delta * 6);
    if (mode === 'chase') {
      want.copy(_camCar).addScaledVector(_camFwd, -6.5).setY(2.6);
      look.copy(_camCar).addScaledVector(_camFwd, 4).setY(0.6);
    } else if (mode === 'cockpit') {
      want.copy(_camCar).addScaledVector(_camFwd, -0.1).setY(0.85);
      look.copy(_camCar).addScaledVector(_camFwd, 20).setY(0.5);
      k = 1;
    } else {
      want.copy(_camCar).setY(45).addScaledVector(_camFwd, 10);
      look.copy(_camCar).addScaledVector(_camFwd, 10);
    }
    if (mode === 'top') camera.up.copy(_camFwd);
    else camera.up.set(0, 1, 0);
    if (first.current) {
      camera.position.copy(want);
      first.current = false;
    } else camera.position.lerp(want, k);
    camera.lookAt(look);
  });
  return null;
}
