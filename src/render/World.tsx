import { Sky } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { createKeyboardInput } from '../controls/keyboard';
import { NO_INPUT, type InputSource } from '../controls/types';
import { useHud } from '../game/hudStore';
import { createSim, type Sim } from '../sim/simulation';
import { createRecorder } from '../telemetry/recorder';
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

export function World({ track, vehicle }: { track: Track; vehicle: VehicleParams }) {
  const runNonce = useHud((s) => s.runNonce);
  const setHud = useHud((s) => s.set);

  // New sim + recorder per run. Seed is derived from the run nonce (Phase 4: random seed stored in header).
  const { sim, recorder } = useMemo(() => {
    const sim = createSim({ track, vehicle, seed: 1000 + runNonce });
    return { sim, recorder: createRecorder(sim, 'keyboard') };
  }, [track, vehicle, runNonce]);

  // Created in an effect (not useMemo) so React StrictMode's mount/unmount/mount cycle re-attaches listeners.
  const input = useRef<InputSource | null>(null);
  useEffect(() => {
    const src = createKeyboardInput();
    input.current = src;
    return () => {
      src.dispose();
      input.current = null;
    };
  }, []);

  // Save the recording when the run is replaced (restart) or unmounted.
  useEffect(
    () => () => {
      if (sim.tick > 0) useHud.getState().set({ lastRecording: recorder.finish() });
    },
    [sim, recorder],
  );

  const acc = useRef(0);
  const hudTimer = useRef(0);
  const pose = useRef<InterpolatedPose>({ x: sim.car.x, y: sim.car.y, yaw: sim.car.yaw, steerAngle: 0 });

  useFrame((_, delta) => {
    acc.current += Math.min(delta, MAX_FRAME);
    while (acc.current >= sim.dt) {
      sim.step(recorder.push(input.current ? input.current.sample(sim.dt) : NO_INPUT));
      acc.current -= sim.dt;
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
      pushHud(sim, setHud);
    }
  });

  return (
    <>
      <Environment track={track} />
      <ConeField sim={sim} />
      <Car pose={pose} params={vehicle} />
      <CameraRig pose={pose} />
    </>
  );
}

function pushHud(sim: Sim, set: ReturnType<typeof useHud.getState>['set']) {
  const r = sim.run;
  const runTime =
    r.status === 'running' && r.startTime !== null
      ? sim.time - r.startTime
      : r.status === 'finished'
        ? r.finishTime! - r.startTime!
        : 0;
  set({
    status: r.status,
    speedKmh: sim.car.v * 3.6,
    runTime,
    totalTime: sim.totalTime(),
    coneHits: r.coneHits,
    offTrackNow: r.offTrackNow,
    valid: r.valid,
  });
}

function Environment({ track }: { track: Track }) {
  const xs = track.cones.map((c) => c.x);
  const minX = Math.min(...xs) - 40;
  const maxX = Math.max(...xs) + 40;
  const len = maxX - minX;
  const cx = (minX + maxX) / 2;

  return (
    <>
      <Sky sunPosition={[80, 40, -60]} turbidity={6} rayleigh={1.2} />
      <fog attach="fog" args={['#cfd8e3', 120, 420]} />
      <hemisphereLight args={['#dfe9ff', '#4a5a3a', 0.6]} />
      <SunLight target={[cx, 0, 0]} />

      {/* grass */}
      <mesh rotation-x={-Math.PI / 2} position={[cx, -0.02, 0]} receiveShadow>
        <planeGeometry args={[len + 600, 800]} />
        <meshStandardMaterial color="#5d7a3a" roughness={1} />
      </mesh>
      {/* asphalt paddock area (FS events often run on airfields / large paved areas) */}
      <mesh rotation-x={-Math.PI / 2} position={[cx, 0, 0]} receiveShadow>
        <planeGeometry args={[len, 40]} />
        <meshStandardMaterial color="#3b3d42" roughness={0.95} />
      </mesh>
      {/* timing lines */}
      {track.timingLines.map((l, i) => {
        const mx = (l.a.x + l.b.x) / 2;
        const my = (l.a.y + l.b.y) / 2;
        const w = Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y);
        return (
          <mesh key={i} rotation-x={-Math.PI / 2} position={[mx, 0.005, -my]} receiveShadow>
            <planeGeometry args={[0.15, w]} />
            <meshStandardMaterial color="#f2f2f2" roughness={0.7} />
          </mesh>
        );
      })}
    </>
  );
}

function SunLight({ target }: { target: [number, number, number] }) {
  const light = useRef<THREE.DirectionalLight>(null);
  useEffect(() => {
    const l = light.current;
    if (!l) return;
    l.target.position.set(...target);
    l.target.updateMatrixWorld();
  }, [target]);
  return (
    <directionalLight
      ref={light}
      position={[target[0] + 60, 80, target[2] - 40]}
      intensity={2.2}
      castShadow
      shadow-mapSize={[2048, 2048]}
      shadow-camera-left={-120}
      shadow-camera-right={120}
      shadow-camera-top={30}
      shadow-camera-bottom={-30}
      shadow-camera-far={300}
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
    // three coords: track (x, y) -> (x, -y)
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
    // top view: driving direction points up on screen; other modes: world up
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
