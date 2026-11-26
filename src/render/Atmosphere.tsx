import { Environment, Sky, Stars } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import * as THREE from 'three';
import type { QualityLevel } from '../app/appStore';
import { sunPosition, type Conditions, type Precipitation } from '../env/conditions';
import { signedDistanceToPolyline } from '../sim/geometry';
import { createRng, fnv1a } from '../sim/prng';
import type { Track } from '../tracks/types';
import { createCloudPuffTexture } from './textures';

export interface WetnessInfo {
  trackWetness: number;
  puddleMask: THREE.Texture | null;
}

const WetnessContext = createContext<WetnessInfo>({ trackWetness: 0, puddleMask: null });

export function useWetness(): WetnessInfo {
  return useContext(WetnessContext);
}

export function WetnessProvider({
  trackWetness,
  puddleMask,
  children,
}: {
  trackWetness: number;
  puddleMask: THREE.Texture | null;
  children: ReactNode;
}) {
  const val = useMemo(() => ({ trackWetness, puddleMask }), [trackWetness, puddleMask]);
  return <WetnessContext.Provider value={val}>{children}</WetnessContext.Provider>;
}

const DEG = Math.PI / 180;

function sunDirection(elevationDeg: number, azimuthDeg: number): [number, number, number] {
  const el = elevationDeg * DEG;
  const az = azimuthDeg * DEG;
  const cosEl = Math.cos(el);
  // Map azimuth to Three.js XZ plane
  return [cosEl * Math.sin(az) * 100, Math.sin(el) * 100, -cosEl * Math.cos(az) * 100];
}

function clamp01(v: number) {
  return Math.max(0, Math.min(1, v));
}

function computeAtmosphereColors(c: Conditions, elevDeg: number) {
  const dayT = clamp01((elevDeg + 4) / 24); // 0 at night, 1 in full day
  const goldenT = clamp01(1 - Math.abs(elevDeg - 4) / 12); // peaks around sunset/sunrise
  const fogFactor = clamp01(1 - Math.log10(Math.max(50, c.fogVisibilityM) / 50) / Math.log10(20000 / 50));

  const nightHorizon = new THREE.Color('#0b111c');
  const dayClear = new THREE.Color('#bdd2ea');
  const overcastCol = new THREE.Color('#98a4b2');
  const goldenCol = new THREE.Color('#e09b6c');
  const fogTint = new THREE.Color('#cad4de');

  const horizon = nightHorizon.clone().lerp(dayClear, dayT);
  horizon.lerp(overcastCol, c.cloudCover * 0.72 * dayT);
  horizon.lerp(goldenCol, goldenT * (1 - c.cloudCover * 0.65) * 0.65);
  horizon.lerp(fogTint, fogFactor * (0.35 + 0.65 * dayT));

  const sunCol = new THREE.Color('#fff7ea');
  const warmSun = new THREE.Color('#ff8e48');
  const moonCol = new THREE.Color('#809bc2');
  const lightCol =
    elevDeg >= -1
      ? sunCol.clone().lerp(warmSun, clamp01(1 - Math.max(0, elevDeg) / 20))
      : moonCol;

  const skyFill =
    elevDeg >= -2
      ? new THREE.Color('#cfe0ff').lerp(overcastCol, c.cloudCover * 0.6).lerp(goldenCol, goldenT * 0.35)
      : new THREE.Color('#1d2c44');

  const groundFill = new THREE.Color('#273124').lerp(new THREE.Color('#4d5b3e'), dayT);

  return { horizon, lightCol, skyFill, groundFill, dayT, fogFactor };
}

export function Atmosphere({
  track,
  conditions,
  quality,
}: {
  track: Track;
  conditions: Conditions;
  quality: QualityLevel;
}) {
  const { gl } = useThree();
  const sun = useMemo(() => sunPosition(conditions), [conditions]);
  const sunVec = useMemo(() => sunDirection(sun.elevationDeg, sun.azimuthDeg), [sun.elevationDeg, sun.azimuthDeg]);
  const colors = useMemo(() => computeAtmosphereColors(conditions, sun.elevationDeg), [conditions, sun.elevationDeg]);

  const xs = useMemo(() => track.paved.map((p) => p.x), [track]);
  const ys = useMemo(() => track.paved.map((p) => p.y), [track]);
  const bounds = useMemo(() => {
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const span = Math.max(maxX - minX, maxY - minY);
    return { cx, cy, minX, maxX, minY, maxY, span };
  }, [xs, ys]);

  // Tone mapping + elevation-adapted exposure
  useEffect(() => {
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    const elev = sun.elevationDeg;
    const baseExp = elev < -4 ? 1.55 : elev < 5 ? 1.32 : 1.05;
    gl.toneMappingExposure = baseExp + (conditions.cloudCover > 0.7 ? 0.08 : 0);
  }, [gl, sun.elevationDeg, conditions.cloudCover]);

  const isNight = sun.elevationDeg < -4;
  const sunElevRad = Math.max(0, sun.elevationDeg) * DEG;
  const sunIntensity = isNight
    ? 0.22
    : Math.max(0.15, Math.sin(sunElevRad) * 2.8) * (1 - 0.76 * conditions.cloudCover);

  const hemiIntensity = isNight ? 0.35 : 0.45 + 0.35 * (1 - conditions.cloudCover * 0.4);
  const fogDensity = Math.min(0.032, 3.0 / Math.max(50, conditions.fogVisibilityM));

  const shadowRes = quality === 'low' ? 512 : quality === 'medium' ? 1024 : 2048;
  const castSunShadow = !isNight && (quality !== 'low' || sun.elevationDeg > 8);

  const lightRef = useRef<THREE.DirectionalLight>(null);
  useEffect(() => {
    const l = lightRef.current;
    if (!l) return;
    l.target.position.set(bounds.cx, 0, -bounds.cy);
    l.target.updateMatrixWorld();
  }, [bounds.cx, bounds.cy]);

  const shadowHalf = Math.min(180, bounds.span / 2 + 25);
  const sunLightPos: [number, number, number] = isNight
    ? [bounds.cx - 40, 70, -bounds.cy + 30]
    : [bounds.cx + sunVec[0] * 1.4, Math.max(12, sunVec[1] * 1.4), -bounds.cy + sunVec[2] * 1.4];

  // Quantized key so IBL Environment re-renders cleanly on meaningful lighting/weather changes without thrashing
  const envKey = `${Math.round(sun.elevationDeg / 4)}_${Math.round(sun.azimuthDeg / 15)}_${Math.round(conditions.cloudCover * 4)}_${Math.round(colors.fogFactor * 4)}`;

  const skyTurbidity = 2.5 + conditions.cloudCover * 10 + colors.fogFactor * 12;
  const skyRayleigh = sun.elevationDeg < 10 ? 2.4 : Math.max(0.3, 1.3 * (1 - 0.55 * conditions.cloudCover));
  const skyMieCoeff = 0.004 + colors.fogFactor * 0.035 + conditions.cloudCover * 0.012;
  const skyMieG = 0.82 - conditions.cloudCover * 0.25;

  return (
    <>
      <color attach="background" args={[colors.horizon.getStyle()]} />
      <fogExp2 attach="fog" args={[colors.horizon.getStyle(), fogDensity]} />

      {sun.elevationDeg > -5.5 && (
        <Sky
          sunPosition={sunVec}
          turbidity={skyTurbidity}
          rayleigh={skyRayleigh}
          mieCoefficient={skyMieCoeff}
          mieDirectionalG={skyMieG}
        />
      )}

      {sun.elevationDeg < 1.5 && (
        <Stars radius={320} depth={80} count={quality === 'low' ? 600 : 1800} factor={3.2} saturation={0.2} fade />
      )}

      <hemisphereLight args={[colors.skyFill.getStyle(), colors.groundFill.getStyle(), hemiIntensity]} />

      <directionalLight
        ref={lightRef}
        position={sunLightPos}
        color={colors.lightCol.getStyle()}
        intensity={sunIntensity}
        castShadow={castSunShadow}
        shadow-mapSize={[shadowRes, shadowRes]}
        shadow-camera-left={-shadowHalf}
        shadow-camera-right={shadowHalf}
        shadow-camera-top={shadowHalf}
        shadow-camera-bottom={-shadowHalf}
        shadow-camera-near={5}
        shadow-camera-far={420}
        shadow-bias={-0.0005}
        shadow-normalBias={0.02}
      />

      {/* Local procedural IBL matching the weather/sky without any network HDRIs */}
      <Environment key={envKey} resolution={quality === 'low' ? 128 : 256} frames={1}>
        {!isNight ? (
          <>
            <Sky
              sunPosition={sunVec}
              turbidity={skyTurbidity}
              rayleigh={skyRayleigh}
              mieCoefficient={skyMieCoeff}
              mieDirectionalG={skyMieG}
            />
            <mesh rotation-x={-Math.PI / 2} position={[0, -5, 0]}>
              <circleGeometry args={[500, 24]} />
              <meshBasicMaterial color={colors.groundFill.getStyle()} />
            </mesh>
          </>
        ) : (
          <>
            <color attach="background" args={['#090e18']} />
            {/* Overhead floodlight reflection panels so wet paint & carbon still gleam at night */}
            {[0, 1, 2, 3].map((i) => {
              const ang = (i / 4) * Math.PI * 2 + 0.4;
              return (
                <mesh
                  key={i}
                  position={[Math.cos(ang) * 18, 12, Math.sin(ang) * 18]}
                  rotation={[Math.PI / 3, -ang + Math.PI / 2, 0]}
                >
                  <planeGeometry args={[8, 2.5]} />
                  <meshBasicMaterial color="#e8f1ff" side={THREE.DoubleSide} />
                </mesh>
              );
            })}
            <mesh rotation-x={-Math.PI / 2} position={[0, -5, 0]}>
              <circleGeometry args={[200, 16]} />
              <meshBasicMaterial color="#1a212b" />
            </mesh>
          </>
        )}
      </Environment>

      {quality !== 'low' && conditions.cloudCover > 0.15 && (
        <CloudLayer
          center={[bounds.cx, -bounds.cy]}
          cloudCover={conditions.cloudCover}
          isNight={isNight}
          windSpeed={conditions.windSpeed}
          windDirDeg={conditions.windDirDeg}
          quality={quality}
        />
      )}

      {isNight && <NightFloodlights track={track} bounds={bounds} quality={quality} />}

      {conditions.precipitation !== 'none' && (
        <RainField
          precipitation={conditions.precipitation}
          windSpeed={conditions.windSpeed}
          windDirDeg={conditions.windDirDeg}
          quality={quality}
          seedStr={track.hash}
        />
      )}
    </>
  );
}

/** Procedural soft cloud clusters using a canvas radial puff texture (zero network requests). */
function CloudLayer({
  center,
  cloudCover,
  isNight,
  windSpeed,
  windDirDeg,
  quality,
}: {
  center: [number, number];
  cloudCover: number;
  isNight: boolean;
  windSpeed: number;
  windDirDeg: number;
  quality: QualityLevel;
}) {
  const tex = useMemo(() => createCloudPuffTexture(), []);
  useEffect(() => () => tex.dispose(), [tex]);

  const count = Math.round((quality === 'high' ? 42 : 22) * cloudCover);
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const items = useMemo(() => {
    const rng = createRng(9123);
    return Array.from({ length: 48 }, () => ({
      x: rng.range(-260, 260),
      y: rng.range(62, 115),
      z: rng.range(-260, 260),
      sx: rng.range(45, 110),
      sy: rng.range(16, 36),
      rot: rng.range(0, Math.PI * 2),
    }));
  }, []);

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const offsetRef = useRef({ x: 0, z: 0 });
  const { camera } = useThree();

  const color = isNight ? '#1b2230' : cloudCover > 0.75 ? '#8f9aa6' : '#f4f7fb';

  useFrame((_, delta) => {
    const m = meshRef.current;
    if (!m) return;
    // Wind blows FROM windDirDeg (track frame: 0 = +x, 90 = +y/-z)
    const toRad = (windDirDeg + 180) * DEG;
    const vx = Math.cos(toRad) * windSpeed * 0.35;
    const vz = -Math.sin(toRad) * windSpeed * 0.35;
    offsetRef.current.x = (offsetRef.current.x + vx * delta) % 520;
    offsetRef.current.z = (offsetRef.current.z + vz * delta) % 520;

    for (let i = 0; i < count; i++) {
      const it = items[i];
      let px = it.x + offsetRef.current.x;
      let pz = it.z + offsetRef.current.z;
      if (px > 260) px -= 520;
      if (px < -260) px += 520;
      if (pz > 260) pz -= 520;
      if (pz < -260) pz += 520;
      dummy.position.set(center[0] + px, it.y, center[1] + pz);
      dummy.lookAt(camera.position.x, it.y * 0.4, camera.position.z);
      dummy.rotateZ(it.rot);
      dummy.scale.set(it.sx, it.sy, 1);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
    }
    m.count = count;
    m.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, items.length]} frustumCulled={false}>
      <planeGeometry args={[1, 1]} />
      <meshBasicMaterial
        map={tex}
        color={color}
        transparent
        opacity={0.25 + cloudCover * 0.5}
        depthWrite={false}
        fog
      />
    </instancedMesh>
  );
}

interface FloodPole {
  x: number;
  y: number;
  tx: number;
  ty: number;
  yaw: number;
}

function NightFloodlights({
  track,
  bounds,
  quality,
}: {
  track: Track;
  bounds: { cx: number; cy: number; minX: number; maxX: number; minY: number; maxY: number; span: number };
  quality: QualityLevel;
}) {
  const poles = useMemo<FloodPole[]>(() => {
    const rng = createRng(Number.parseInt(fnv1a(track.hash + 'floodlights'), 16) || 77);
    const out: FloodPole[] = [];
    const targetCount = 8;
    const rx = (bounds.maxX - bounds.minX) / 2 + 16;
    const ry = (bounds.maxY - bounds.minY) / 2 + 16;
    for (let i = 0; i < targetCount * 3 && out.length < targetCount; i++) {
      const ang = (out.length / targetCount) * Math.PI * 2 + rng.range(-0.18, 0.18);
      const px = bounds.cx + Math.cos(ang) * (rx + rng.range(4, 14));
      const py = bounds.cy + Math.sin(ang) * (ry + rng.range(4, 14));
      const dLeft = Math.abs(signedDistanceToPolyline({ x: px, y: py }, track.boundaries.left));
      const dRight = Math.abs(signedDistanceToPolyline({ x: px, y: py }, track.boundaries.right));
      if (Math.min(dLeft, dRight) < 9) continue;
      // Aim toward a nearby centerline point
      const cl = track.centerline;
      let bestP = cl[0];
      let bd = Infinity;
      for (let k = 0; k < cl.length; k += Math.max(1, Math.floor(cl.length / 24))) {
        const d = Math.hypot(cl[k].x - px, cl[k].y - py);
        if (d < bd) {
          bd = d;
          bestP = cl[k];
        }
      }
      out.push({
        x: px,
        y: py,
        tx: bestP.x,
        ty: bestP.y,
        yaw: Math.atan2(bestP.y - py, bestP.x - px),
      });
    }
    return out;
  }, [track, bounds]);

  const maxLights = quality === 'low' ? 4 : 6;
  const activeLights = poles.slice(0, maxLights);

  return (
    <group>
      {poles.map((p, i) => (
        <group key={i} position={[p.x, 0, -p.y]} rotation={[0, p.yaw, 0]}>
          {/* Steel mast */}
          <mesh position={[0, 6.5, 0]} castShadow={quality === 'high'}>
            <cylinderGeometry args={[0.1, 0.16, 13, 8]} />
            <meshStandardMaterial color="#64748b" metalness={0.7} roughness={0.4} />
          </mesh>
          {/* Lamp housing */}
          <mesh position={[0.25, 13, 0]} rotation={[0, 0, -0.35]}>
            <boxGeometry args={[0.3, 0.45, 1.4]} />
            <meshStandardMaterial color="#1e293b" metalness={0.5} roughness={0.5} />
          </mesh>
          {/* Emissive LED bank */}
          <mesh position={[0.42, 12.92, 0]} rotation={[0, 0, -0.35]}>
            <boxGeometry args={[0.05, 0.36, 1.25]} />
            <meshBasicMaterial color="#f5f9ff" />
          </mesh>
        </group>
      ))}
      {activeLights.map((p, i) => (
        <FloodSpotLight key={i} pole={p} castShadow={quality === 'high' && i < 2} />
      ))}
    </group>
  );
}

function FloodSpotLight({ pole, castShadow }: { pole: FloodPole; castShadow: boolean }) {
  const ref = useRef<THREE.SpotLight>(null);
  useEffect(() => {
    const l = ref.current;
    if (!l) return;
    l.target.position.set(pole.tx, 0, -pole.ty);
    l.target.updateMatrixWorld();
  }, [pole.tx, pole.ty]);

  return (
    <spotLight
      ref={ref}
      position={[pole.x, 12.8, -pole.y]}
      color="#e8f2ff"
      intensity={190}
      distance={140}
      angle={0.78}
      penumbra={0.55}
      decay={1.45}
      castShadow={castShadow}
      shadow-mapSize={[512, 512]}
      shadow-bias={-0.001}
    />
  );
}

const _rainMat = new THREE.Matrix4();
const _rainPos = new THREE.Vector3();
const _rainQuat = new THREE.Quaternion();
const _rainScale = new THREE.Vector3(1, 1, 1);
const _rainUp = new THREE.Vector3(0, 1, 0);
const _rainDir = new THREE.Vector3();

function RainField({
  precipitation,
  windSpeed,
  windDirDeg,
  quality,
  seedStr,
}: {
  precipitation: Precipitation;
  windSpeed: number;
  windDirDeg: number;
  quality: QualityLevel;
  seedStr: string;
}) {
  const baseCount = precipitation === 'heavy' ? 8000 : precipitation === 'rain' ? 4000 : 1500;
  const qScale = quality === 'low' ? 0.25 : quality === 'medium' ? 0.5 : 1;
  const count = Math.round(baseCount * qScale);

  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dropsRef = useRef<Float32Array>(new Float32Array(0));
  useEffect(() => {
    const rng = createRng(Number.parseInt(fnv1a(seedStr + 'rain'), 16) || 4096);
    const arr = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      arr[i * 4] = rng.range(-22, 22);
      arr[i * 4 + 1] = rng.range(0, 20);
      arr[i * 4 + 2] = rng.range(-22, 22);
      arr[i * 4 + 3] = rng.range(15, 22);
    }
    dropsRef.current = arr;
  }, [count, seedStr]);

  const { camera } = useThree();
  const boxW = 44;
  const boxH = 20;

  useFrame((_, delta) => {
    const m = meshRef.current;
    const drops = dropsRef.current;
    if (!m || drops.length < count * 4) return;
    const dt = Math.min(delta, 0.05);
    const toRad = (windDirDeg + 180) * DEG;
    const wx = Math.cos(toRad) * windSpeed * 0.85;
    const wz = -Math.sin(toRad) * windSpeed * 0.85;

    // Tilt rain streaks along fall + wind velocity
    _rainDir.set(-wx, 18, -wz).normalize();
    _rainQuat.setFromUnitVectors(_rainUp, _rainDir);

    const cx = camera.position.x;
    const cz = camera.position.z;

    for (let i = 0; i < count; i++) {
      const idx = i * 4;
      let x = drops[idx] + wx * dt;
      let y = drops[idx + 1] - drops[idx + 3] * dt;
      let z = drops[idx + 2] + wz * dt;

      if (y < 0) y += boxH;
      if (x > 22) x -= boxW;
      else if (x < -22) x += boxW;
      if (z > 22) z -= boxW;
      else if (z < -22) z += boxW;

      drops[idx] = x;
      drops[idx + 1] = y;
      drops[idx + 2] = z;

      _rainPos.set(cx + x, y, cz + z);
      _rainMat.compose(_rainPos, _rainQuat, _rainScale);
      m.setMatrixAt(i, _rainMat);
    }
    m.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, count]} frustumCulled={false}>
      <planeGeometry args={[0.016, precipitation === 'heavy' ? 0.95 : 0.7]} />
      <meshBasicMaterial
        color="#d4e4f7"
        transparent
        opacity={precipitation === 'heavy' ? 0.42 : 0.3}
        side={THREE.DoubleSide}
        depthWrite={false}
      />
    </instancedMesh>
  );
}
