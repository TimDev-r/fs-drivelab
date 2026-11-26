import { Sky } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { metaFromRecording } from '../analysis/pretag';
import { createInputManager, type InputManager } from '../controls/manager';
import { NO_INPUT } from '../controls/types';
import { useHud } from '../game/hudStore';
import { createSim, type Sim } from '../sim/simulation';
import { createRecorder, type Recorder } from '../telemetry/recorder';
import { saveRun } from '../telemetry/runStore';
import type { Track } from '../tracks/types';
import type { VehicleParams } from '../vehicle/types';
import { Car } from './Car';
import { ConeField } from './ConeField';
import { lerpAngle } from './coords';

export interface InterpolatedPose {
  x: number;
  y: number;
  yaw: number;
  steerAngle: number;
}

const MAX_FRAME = 0.25; // avoid spiral of death after tab switches
/** Keep recording this long after the finish (braking / cool-down data), then save. */
const POST_FINISH_S = 2;

/** Saves a run (if it started) to IndexedDB and exposes it to the HUD (coach, export). */
function finalizeRun(sim: Sim, rec: Recorder, input: InputManager | null) {
  if (sim.run.status === 'staged' || rec.ticks < 50) return;
  const recording = rec.finish(sim, input?.usedDevices() ?? []);
  useHud.getState().set({ lastRecording: recording });
  saveRun(recording, metaFromRecording(recording)).catch((e) => console.warn('saveRun failed', e));
}

export function World({ track, vehicle }: { track: Track; vehicle: VehicleParams }) {
  const runNonce = useHud((s) => s.runNonce);
  const setHud = useHud((s) => s.set);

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

  // New sim + recorder per run. The seed is random per run and stored in the header.
  const run = useMemo(() => {
    const seed = (Math.random() * 2 ** 31) >>> 0;
    const sim = createSim({ track, vehicle, seed });
    input.current?.resetUsage();
    return { sim, recorder: createRecorder(sim), saved: false };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track, vehicle, runNonce]);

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
  const pose = useRef<InterpolatedPose>({ x: run.sim.car.x, y: run.sim.car.y, yaw: run.sim.car.yaw, steerAngle: 0 });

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
    <>
      <Environment track={track} />
      <ConeField sim={run.sim} />
      <Car pose={pose} params={vehicle} />
      <CameraRig pose={pose} />
    </>
  );
}

function Environment({ track }: { track: Track }) {
  const { paved, lines } = useMemo(() => {
    const shape = new THREE.Shape(track.paved.map((p) => new THREE.Vector2(p.x, p.y)));
    const paved = new THREE.ShapeGeometry(shape);
    return { paved, lines: track.timingLines };
  }, [track]);
  const xs = track.paved.map((p) => p.x);
  const ys = track.paved.map((p) => p.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));

  return (
    <>
      <Sky sunPosition={[80, 40, -60]} turbidity={6} rayleigh={1.2} />
      <fog attach="fog" args={['#cfd8e3', 120, 420]} />
      <hemisphereLight args={['#dfe9ff', '#4a5a3a', 0.6]} />
      <SunLight target={[cx, 0, -cy]} span={span} />

      {/* grass */}
      <mesh rotation-x={-Math.PI / 2} position={[cx, -0.02, -cy]} receiveShadow>
        <planeGeometry args={[span + 800, span + 800]} />
        <meshStandardMaterial color="#5d7a3a" roughness={1} />
      </mesh>
      {/* paved area: shape is in track (x, y); rotating -90° about x maps y -> -z, matching toThree */}
      <mesh rotation-x={-Math.PI / 2} geometry={paved} receiveShadow>
        <meshStandardMaterial color="#3b3d42" roughness={0.95} />
      </mesh>
      {lines.map((l, i) => {
        const mx = (l.a.x + l.b.x) / 2;
        const my = (l.a.y + l.b.y) / 2;
        const w = Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y);
        const ang = Math.atan2(l.b.y - l.a.y, l.b.x - l.a.x);
        return (
          <mesh key={i} rotation={[-Math.PI / 2, 0, ang - Math.PI / 2]} position={[mx, 0.005, -my]} receiveShadow>
            <planeGeometry args={[0.15, w]} />
            <meshStandardMaterial color="#f2f2f2" roughness={0.7} />
          </mesh>
        );
      })}
    </>
  );
}

function SunLight({ target, span }: { target: [number, number, number]; span: number }) {
  const light = useRef<THREE.DirectionalLight>(null);
  useEffect(() => {
    const l = light.current;
    if (!l) return;
    l.target.position.set(...target);
    l.target.updateMatrixWorld();
  }, [target]);
  const h = Math.min(160, span / 2 + 20);
  return (
    <directionalLight
      ref={light}
      position={[target[0] + 60, 80, target[2] - 40]}
      intensity={2.2}
      castShadow
      shadow-mapSize={[2048, 2048]}
      shadow-camera-left={-h}
      shadow-camera-right={h}
      shadow-camera-top={h}
      shadow-camera-bottom={-h}
      shadow-camera-far={400}
    />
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
    const fwd = new THREE.Vector3(c, 0, -s);
    const carPos = new THREE.Vector3(p.x, 0, -p.y);
    let k = 1 - Math.exp(-delta * 6);
    if (mode === 'chase') {
      want.copy(carPos).addScaledVector(fwd, -6.5).setY(2.6);
      look.copy(carPos).addScaledVector(fwd, 4).setY(0.6);
    } else if (mode === 'cockpit') {
      want.copy(carPos).addScaledVector(fwd, -0.1).setY(0.85);
      look.copy(carPos).addScaledVector(fwd, 20).setY(0.5);
      k = 1;
    } else {
      want.copy(carPos).setY(45).addScaledVector(fwd, 10);
      look.copy(carPos).addScaledVector(fwd, 10);
    }
    if (mode === 'top') camera.up.copy(fwd);
    else camera.up.set(0, 1, 0);
    if (first.current) {
      camera.position.copy(want);
      first.current = false;
    } else camera.position.lerp(want, k);
    camera.lookAt(look);
  });
  return null;
}
