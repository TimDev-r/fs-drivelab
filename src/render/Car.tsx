import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { useApp, type QualityLevel } from '../app/appStore';
import { useHud } from '../game/hudStore';
import type { VehicleParams } from '../vehicle/types';
import { createCarbonNormalTexture, createFallbackLiveryTexture, tryLoadPublicTexture } from './textures';
import type { InterpolatedPose } from './World';

const WHEEL_R = 0.23; // ~13" FS tire outer radius
const WHEEL_W = 0.21;
const G = 9.81;

/** Builds a smooth lofted monocoque tub BufferGeometry along X (x=rear -> nose) with side-projection UVs. */
function buildLoftedTub(length: number, halfW: number, frontAxleX: number, rearAxleX: number): THREE.BufferGeometry {
  // Cross-section stations: [x, yBottom, yTop, halfWidth, uCoord]
  const xRear = rearAxleX - 0.18;
  const xCockpitBack = rearAxleX + 0.28;
  const xCockpitFront = frontAxleX - 0.32;
  const xBulkhead = frontAxleX + 0.08;
  const xNose = Math.min(length * 0.5, frontAxleX + 0.62);

  const stations: [number, number, number, number, number][] = [
    [xRear, 0.09, 0.56, halfW * 0.34, 0.05],
    [xCockpitBack, 0.06, 0.58, halfW * 0.45, 0.28],
    [(xCockpitBack + xCockpitFront) * 0.5, 0.06, 0.46, halfW * 0.48, 0.5],
    [xCockpitFront, 0.07, 0.52, halfW * 0.42, 0.68],
    [xBulkhead, 0.09, 0.44, halfW * 0.30, 0.84],
    [xNose, 0.11, 0.22, halfW * 0.14, 0.98],
  ];

  // 12-point super-ellipse cross section per station
  const ringN = 12;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let s = 0; s < stations.length; s++) {
    const [sx, yBot, yTop, hw, u] = stations[s];
    const cy = (yBot + yTop) / 2;
    const ry = (yTop - yBot) / 2;
    for (let j = 0; j < ringN; j++) {
      const a = (j / ringN) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Slight flat bottom & rounded upper shoulders
      const z = Math.sign(ca) * Math.pow(Math.abs(ca), 0.78) * hw;
      const y = cy + (sa >= 0 ? Math.pow(sa, 0.85) : -Math.pow(-sa, 0.55)) * ry;
      positions.push(sx, y, z);
      const v = Math.max(0, Math.min(1, (y - 0.05) / 0.58));
      uvs.push(u, v);
    }
  }

  for (let s = 0; s < stations.length - 1; s++) {
    const row0 = s * ringN;
    const row1 = (s + 1) * ringN;
    for (let j = 0; j < ringN; j++) {
      const jn = (j + 1) % ringN;
      const a = row0 + j;
      const b = row1 + j;
      const c = row1 + jn;
      const d = row0 + jn;
      indices.push(a, c, b, a, d, c);
    }
  }

  // Cap rear & nose
  const rearCenterIdx = positions.length / 3;
  positions.push(xRear, 0.32, 0);
  uvs.push(0.02, 0.5);
  for (let j = 0; j < ringN; j++) {
    indices.push(rearCenterIdx, j, (j + 1) % ringN);
  }
  const noseCenterIdx = positions.length / 3;
  const lastRow = (stations.length - 1) * ringN;
  positions.push(xNose + 0.04, 0.16, 0);
  uvs.push(1.0, 0.25);
  for (let j = 0; j < ringN; j++) {
    indices.push(noseCenterIdx, lastRow + ((j + 1) % ringN), lastRow + j);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Airfoil cross-section extruded along span (Three.js Z axis after centering). */
function buildAirfoilWing(chord: number, span: number, thickness: number, camber: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-chord / 2, 0);
  shape.quadraticCurveTo(0, camber + thickness, chord / 2, -camber * 0.3);
  shape.quadraticCurveTo(0, camber - thickness * 0.45, -chord / 2, 0);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: span,
    bevelEnabled: false,
    curveSegments: 6,
  });
  geo.translate(0, 0, -span / 2);
  geo.computeVertexNormals();
  return geo;
}

/** Slick racing tire profile via LatheGeometry (axis = Y, rotated to Z for wheel). */
function buildTireGeometry(radius: number, width: number, radialSegs: number): THREE.BufferGeometry {
  const hw = width / 2;
  const rimR = radius * 0.62;
  const pts = [
    new THREE.Vector2(rimR, -hw * 0.88),
    new THREE.Vector2(radius * 0.92, -hw),
    new THREE.Vector2(radius, -hw * 0.82),
    new THREE.Vector2(radius, hw * 0.82),
    new THREE.Vector2(radius * 0.92, hw),
    new THREE.Vector2(rimR, hw * 0.88),
  ];
  const geo = new THREE.LatheGeometry(pts, radialSegs);
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/** Multi-spoke alloy rim + center lock nut (rotated to Z axis). */
function buildRimGeometry(radius: number, width: number, spokes: number): THREE.BufferGeometry {
  const rimR = radius * 0.63;
  const barrel = new THREE.CylinderGeometry(rimR, rimR, width * 0.72, spokes * 2, 1, true);
  barrel.rotateX(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(rimR * 0.28, rimR * 0.3, width * 0.55, 10);
  hub.rotateX(Math.PI / 2);
  const nut = new THREE.CylinderGeometry(rimR * 0.14, rimR * 0.14, width * 0.68, 6);
  nut.rotateX(Math.PI / 2);

  const parts: THREE.BufferGeometry[] = [barrel.toNonIndexed(), hub.toNonIndexed(), nut.toNonIndexed()];
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2;
    const sp = new THREE.BoxGeometry(rimR * 0.76, 0.022, 0.024);
    sp.translate(rimR * 0.56, 0, width * 0.18);
    sp.rotateZ(a);
    parts.push(sp.toNonIndexed());
  }
  const merged = mergeGeometries(parts, false)!;
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  return merged;
}

/** Normalizes any BufferGeometry so mergeGeometries never mismatches indexed vs non-indexed attributes. */
function normGeo(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const ni = g.index ? g.toNonIndexed() : g;
  if (!ni.attributes.uv) {
    const count = ni.attributes.position.count;
    ni.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (!ni.attributes.normal) ni.computeVertexNormals();
  return ni;
}

function mergeSafe(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const prepped = geos.map(normGeo);
  const out = mergeGeometries(prepped, false)!;
  prepped.forEach((p) => p.dispose());
  return out;
}

interface ProceduralCarAssets {
  paintGeo: THREE.BufferGeometry;
  carbonGeo: THREE.BufferGeometry;
  metalGeo: THREE.BufferGeometry;
  darkGeo: THREE.BufferGeometry;
  helmetGeo: THREE.BufferGeometry;
  steerWheelGeo: THREE.BufferGeometry;
  tireGeo: THREE.BufferGeometry;
  rimGeo: THREE.BufferGeometry;
  uprightGeo: THREE.BufferGeometry;
  caliperGeo: THREE.BufferGeometry;
}

function buildProceduralCarAssets(params: VehicleParams, quality: QualityLevel): ProceduralCarAssets {
  const L = params.wheelbase;
  const frontX = L * (1 - params.weightDistFront);
  const rearX = -L * params.weightDistFront;
  const hw = params.trackWidth / 2;
  const wingW = Math.max(params.width, params.trackWidth + 0.18);
  const isLow = quality === 'low';

  // ---- Painted body (monocoque + sidepods + headrest)
  const tub = buildLoftedTub(params.length, params.width * 0.5, frontX, rearX);
  const podLen = L * 0.56;
  const podX = (frontX + rearX) * 0.5 - 0.1;
  const podZ = params.width * 0.30;
  const podL = new THREE.BoxGeometry(podLen, 0.27, 0.25).translate(podX, 0.24, -podZ);
  const podR = new THREE.BoxGeometry(podLen, 0.27, 0.25).translate(podX, 0.24, podZ);
  const headRest = new THREE.BoxGeometry(0.18, 0.22, 0.24).translate(rearX + 0.34, 0.62, 0);
  const paintGeo = mergeSafe([tub, podL, podR, headRest]);

  // ---- Carbon fiber parts (undertray, diffuser, front wing, rear wing, endplates, sidepod splitters)
  const carbonParts: THREE.BufferGeometry[] = [];
  const trayLen = Math.min(params.length * 0.86, frontX - rearX + 0.85);
  const trayCx = (frontX + rearX) * 0.5 + 0.05;
  carbonParts.push(new THREE.BoxGeometry(trayLen, 0.026, params.width * 0.82).translate(trayCx, 0.055, 0));

  // Rear diffuser ramp + 3 strakes
  carbonParts.push(new THREE.BoxGeometry(0.45, 0.022, params.width * 0.64).rotateZ(0.22).translate(rearX - 0.24, 0.11, 0));
  if (!isLow) {
    for (const sz of [-0.24, 0, 0.24]) {
      carbonParts.push(new THREE.BoxGeometry(0.42, 0.11, 0.015).translate(rearX - 0.22, 0.09, sz));
    }
  }

  // Front wing (3 elements on med/high, 1 on low)
  const fwX = frontX + 0.56;
  const fwElements = isLow ? 1 : 3;
  for (let e = 0; e < fwElements; e++) {
    const af = buildAirfoilWing(0.22 - e * 0.04, wingW, 0.016, 0.02);
    af.rotateZ(-0.12 - e * 0.14);
    af.translate(fwX - e * 0.11, 0.09 + e * 0.055, 0);
    carbonParts.push(af);
  }
  // Front wing endplates
  for (const side of [-1, 1]) {
    carbonParts.push(new THREE.BoxGeometry(0.38, 0.22, 0.018).translate(fwX - 0.08, 0.16, side * (wingW / 2)));
  }

  // Rear wing (3 elements on med/high, 1 on low)
  const rwX = rearX - 0.30;
  const rwSpan = params.width * 0.78;
  const rwElements = isLow ? 1 : 3;
  for (let e = 0; e < rwElements; e++) {
    const af = buildAirfoilWing(0.26 - e * 0.05, rwSpan, 0.018, 0.025);
    af.rotateZ(-0.2 - e * 0.16);
    af.translate(rwX - e * 0.11, 0.94 + e * 0.095, 0);
    carbonParts.push(af);
  }
  // Rear wing endplates + twin swan-neck pylons
  for (const side of [-1, 1]) {
    carbonParts.push(new THREE.BoxGeometry(0.48, 0.38, 0.018).translate(rwX - 0.06, 1.0, side * (rwSpan / 2)));
    carbonParts.push(new THREE.BoxGeometry(0.18, 0.56, 0.02).rotateZ(-0.18).translate(rwX + 0.14, 0.68, side * 0.16));
  }
  const carbonGeo = mergeSafe(carbonParts);

  // ---- Metal parts (main roll hoop, front hoop, bracing, double wishbone suspension, pushrods)
  const metalParts: THREE.BufferGeometry[] = [];
  const mainHoopCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(rearX + 0.28, 0.52, -0.22),
    new THREE.Vector3(rearX + 0.25, 0.96, -0.15),
    new THREE.Vector3(rearX + 0.25, 1.02, 0),
    new THREE.Vector3(rearX + 0.25, 0.96, 0.15),
    new THREE.Vector3(rearX + 0.28, 0.52, 0.22),
  ]);
  metalParts.push(new THREE.TubeGeometry(mainHoopCurve, isLow ? 10 : 18, 0.022, isLow ? 5 : 8, false));

  const frontHoopCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(frontX - 0.28, 0.42, -0.21),
    new THREE.Vector3(frontX - 0.28, 0.63, -0.13),
    new THREE.Vector3(frontX - 0.28, 0.63, 0.13),
    new THREE.Vector3(frontX - 0.28, 0.42, 0.21),
  ]);
  metalParts.push(new THREE.TubeGeometry(frontHoopCurve, isLow ? 8 : 12, 0.018, isLow ? 5 : 8, false));

  // Bracing + wishbones (skip fine wishbones on low LOD to stay < 3k tris)
  const addStrut = (a: THREE.Vector3, b: THREE.Vector3, r: number) => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    const cyl = new THREE.CylinderGeometry(r, r, len, isLow ? 4 : 6);
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    cyl.applyQuaternion(quat);
    cyl.translate(mid.x, mid.y, mid.z);
    metalParts.push(cyl);
  };

  // Main hoop rear braces
  addStrut(new THREE.Vector3(rearX + 0.25, 0.96, -0.14), new THREE.Vector3(rearX - 0.12, 0.48, -0.15), 0.014);
  addStrut(new THREE.Vector3(rearX + 0.25, 0.96, 0.14), new THREE.Vector3(rearX - 0.12, 0.48, 0.15), 0.014);

  if (!isLow) {
    for (const [axX, side] of [
      [frontX, -1],
      [frontX, 1],
      [rearX, -1],
      [rearX, 1],
    ] as const) {
      const chZ = side * 0.2;
      const upZ = side * (hw - 0.12);
      // Upper wishbone
      addStrut(new THREE.Vector3(axX + 0.15, 0.31, chZ), new THREE.Vector3(axX, WHEEL_R + 0.08, upZ), 0.01);
      addStrut(new THREE.Vector3(axX - 0.15, 0.31, chZ), new THREE.Vector3(axX, WHEEL_R + 0.08, upZ), 0.01);
      // Lower wishbone
      addStrut(new THREE.Vector3(axX + 0.16, 0.14, chZ), new THREE.Vector3(axX, WHEEL_R - 0.08, upZ), 0.011);
      addStrut(new THREE.Vector3(axX - 0.16, 0.14, chZ), new THREE.Vector3(axX, WHEEL_R - 0.08, upZ), 0.011);
      // Pushrod + damper
      addStrut(new THREE.Vector3(axX, 0.38, chZ * 0.8), new THREE.Vector3(axX, WHEEL_R - 0.06, upZ), 0.009);
    }
  }
  const metalGeo = mergeSafe(metalParts);

  // ---- Dark trim (radiator inlets, cockpit interior, driver suit/arms, DV LiDAR puck, stereo camera, GNSS domes)
  const darkParts: THREE.BufferGeometry[] = [];
  // Sidepod radiator intakes
  darkParts.push(new THREE.BoxGeometry(0.06, 0.21, 0.21).translate(podX + podLen / 2 - 0.01, 0.24, -podZ));
  darkParts.push(new THREE.BoxGeometry(0.06, 0.21, 0.21).translate(podX + podLen / 2 - 0.01, 0.24, podZ));
  // Cockpit dark tub + driver torso/shoulders
  const driverX = (rearX + frontX) * 0.5 + 0.04;
  darkParts.push(new THREE.BoxGeometry(0.68, 0.14, 0.38).translate(driverX, 0.42, 0));
  darkParts.push(new THREE.CylinderGeometry(0.14, 0.16, 0.3, 8).translate(driverX - 0.05, 0.46, 0));
  // Driver arms reaching toward steering wheel
  darkParts.push(new THREE.BoxGeometry(0.32, 0.07, 0.07).rotateZ(-0.2).translate(driverX + 0.18, 0.51, -0.15));
  darkParts.push(new THREE.BoxGeometry(0.32, 0.07, 0.07).rotateZ(-0.2).translate(driverX + 0.18, 0.51, 0.15));

  // DV LiDAR puck on nose/front bulkhead
  darkParts.push(new THREE.CylinderGeometry(0.055, 0.055, 0.075, isLow ? 8 : 14).translate(frontX + 0.42, 0.27, 0));
  // DV Stereo camera bar on main hoop
  darkParts.push(new THREE.BoxGeometry(0.09, 0.065, 0.28).translate(rearX + 0.25, 1.055, 0));
  // Twin GNSS antennas
  darkParts.push(new THREE.CylinderGeometry(0.045, 0.04, 0.03, 8).translate(frontX - 0.05, 0.47, -0.09));
  darkParts.push(new THREE.CylinderGeometry(0.045, 0.04, 0.03, 8).translate(frontX - 0.05, 0.47, 0.09));
  const darkGeo = mergeSafe(darkParts);

  // ---- Helmet + visor
  const helmet = new THREE.SphereGeometry(0.135, isLow ? 10 : 16, isLow ? 8 : 12).translate(driverX - 0.03, 0.70, 0);
  const hans = new THREE.TorusGeometry(0.11, 0.03, 6, 12).rotateX(Math.PI / 2).translate(driverX - 0.04, 0.58, 0);
  const helmetGeo = mergeSafe([helmet, hans]);

  // ---- Formula steering wheel (centered at origin so it rotates cleanly)
  const swRing = new THREE.BoxGeometry(0.025, 0.15, 0.24);
  const swDash = new THREE.BoxGeometry(0.032, 0.07, 0.12);
  const steerWheelGeo = mergeSafe([swRing, swDash]);

  // ---- Tire, Rim, Brake Disc/Upright
  const tireGeo = buildTireGeometry(WHEEL_R, WHEEL_W, isLow ? 14 : 24);
  const rimGeo = buildRimGeometry(WHEEL_R, WHEEL_W, isLow ? 5 : 8);
  const disc = new THREE.CylinderGeometry(WHEEL_R * 0.46, WHEEL_R * 0.46, 0.022, isLow ? 10 : 16).rotateX(Math.PI / 2);
  const uprightGeo = normGeo(disc);
  const caliperGeo = new THREE.BoxGeometry(0.08, 0.11, 0.055).translate(-0.07, 0.04, 0);

  return {
    paintGeo,
    carbonGeo,
    metalGeo,
    darkGeo,
    helmetGeo,
    steerWheelGeo,
    tireGeo,
    rimGeo,
    uprightGeo,
    caliperGeo,
  };
}

/** Auto-detects wheel nodes by name ("wheel" + fl/fr/rl/rr) and normalizes GLTF car to VehicleParams.wheelbase. */
function OptionalCadCar({
  pose,
  params,
  url,
  onFail,
}: {
  pose: React.RefObject<InterpolatedPose>;
  params: VehicleParams;
  url: string;
  onFail: () => void;
}) {
  const [scene, setScene] = useState<THREE.Group | null>(null);
  const wheelsRef = useRef<{ fl?: THREE.Object3D; fr?: THREE.Object3D; rl?: THREE.Object3D; rr?: THREE.Object3D }>({});
  const spin = useRef(0);

  useEffect(() => {
    let alive = true;
    fetch(url)
      .then((r) => {
        if (!r.ok || (r.headers.get('content-type') || '').includes('text/html')) throw new Error('missing');
        return r.arrayBuffer();
      })
      .then((buf) => {
        if (!alive) return;
        const loader = new GLTFLoader();
        loader.parse(
          buf,
          '',
          (gltf) => {
            if (!alive) return;
            const model = gltf.scene;
            const found: { fl?: THREE.Object3D; fr?: THREE.Object3D; rl?: THREE.Object3D; rr?: THREE.Object3D } = {};
            model.traverse((obj) => {
              if ((obj as THREE.Mesh).isMesh) {
                obj.castShadow = true;
                obj.receiveShadow = true;
              }
              const n = obj.name.toLowerCase();
              if (n.includes('wheel')) {
                if (n.includes('fl')) found.fl = obj;
                else if (n.includes('fr')) found.fr = obj;
                else if (n.includes('rl')) found.rl = obj;
                else if (n.includes('rr')) found.rr = obj;
              }
            });

            // Scale so wheelbase (or length*0.55 fallback) matches params.wheelbase
            const box = new THREE.Box3().setFromObject(model);
            const size = new THREE.Vector3();
            box.getSize(size);
            let modelWb = size.x * 0.56;
            if (found.fl && found.rl) {
              const pf = new THREE.Vector3();
              const pr = new THREE.Vector3();
              found.fl.getWorldPosition(pf);
              found.rl.getWorldPosition(pr);
              const d = Math.abs(pf.x - pr.x);
              if (d > 0.2) modelWb = d;
            }
            const scale = params.wheelbase / Math.max(0.2, modelWb);
            model.scale.setScalar(scale);

            const box2 = new THREE.Box3().setFromObject(model);
            const center = new THREE.Vector3();
            box2.getCenter(center);
            model.position.set(-center.x, -box2.min.y, -center.z);

            wheelsRef.current = found;
            setScene(model);
          },
          () => alive && onFail(),
        );
      })
      .catch(() => alive && onFail());
    return () => {
      alive = false;
    };
  }, [url, params.wheelbase, onFail]);

  const root = useRef<THREE.Group>(null);
  useFrame((_, delta) => {
    const p = pose.current;
    if (!root.current || !p) return;
    root.current.position.set(p.x, 0, -p.y);
    root.current.rotation.y = p.yaw;
    spin.current += (p.v / WHEEL_R) * delta;
    const w = wheelsRef.current;
    if (w.fl) w.fl.rotation.set(0, p.steerAngle, -spin.current);
    if (w.fr) w.fr.rotation.set(0, p.steerAngle, -spin.current);
    if (w.rl) w.rl.rotation.z = -spin.current;
    if (w.rr) w.rr.rotation.z = -spin.current;
  });

  if (!scene) return null;
  return (
    <group ref={root}>
      <primitive object={scene} />
    </group>
  );
}

/**
 * Formula Student Driverless EV (procedural multi-material merged LOD model,
 * or optional /public/models/car.glb when present).
 */
export function Car({
  pose,
  params,
  teamColor = '#c8102e',
  accentColor = '#f8fafc',
}: {
  pose: React.RefObject<InterpolatedPose>;
  params: VehicleParams;
  teamColor?: string;
  accentColor?: string;
}) {
  const quality: QualityLevel = useApp((s) => s.quality);
  const status = useHud((s) => s.status);
  const [cadAvailable, setCadAvailable] = useState<'checking' | 'yes' | 'no'>('checking');

  useEffect(() => {
    let alive = true;
    fetch('/models/car.glb', { method: 'HEAD' })
      .then((r) => {
        if (!alive) return;
        const ct = r.headers.get('content-type') || '';
        setCadAvailable(r.ok && !ct.includes('text/html') ? 'yes' : 'no');
      })
      .catch(() => alive && setCadAvailable('no'));
    return () => {
      alive = false;
    };
  }, []);

  if (cadAvailable === 'yes') {
    return <OptionalCadCar pose={pose} params={params} url="/models/car.glb" onFail={() => setCadAvailable('no')} />;
  }

  return <ProceduralCar pose={pose} params={params} teamColor={teamColor} accentColor={accentColor} quality={quality} status={status} />;
}

function ProceduralCar({
  pose,
  params,
  teamColor,
  accentColor,
  quality,
  status,
}: {
  pose: React.RefObject<InterpolatedPose>;
  params: VehicleParams;
  teamColor: string;
  accentColor: string;
  quality: QualityLevel;
  status: string;
}) {
  const root = useRef<THREE.Group>(null);
  const sprung = useRef<THREE.Group>(null);
  const steerFl = useRef<THREE.Group>(null);
  const steerFr = useRef<THREE.Group>(null);
  const spinFl = useRef<THREE.Group>(null);
  const spinFr = useRef<THREE.Group>(null);
  const spinRl = useRef<THREE.Group>(null);
  const spinRr = useRef<THREE.Group>(null);
  const steerWheel = useRef<THREE.Mesh>(null);

  const frontX = params.wheelbase * (1 - params.weightDistFront);
  const rearX = -params.wheelbase * params.weightDistFront;
  const ht = params.trackWidth / 2;
  const driverX = (rearX + frontX) * 0.5 + 0.04;

  const assets = useMemo(() => buildProceduralCarAssets(params, quality), [params, quality]);
  const carbonNorm = useMemo(() => createCarbonNormalTexture(), []);
  const fallbackLivery = useMemo(() => createFallbackLiveryTexture(teamColor, accentColor), [teamColor, accentColor]);
  const [customLivery, setCustomLivery] = useState<THREE.Texture | null>(null);
  const liveryMap = customLivery ?? fallbackLivery;

  useEffect(() => {
    let alive = true;
    tryLoadPublicTexture('/textures/livery.png', true, 4).then((tex) => {
      if (alive && tex) setCustomLivery(tex);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(
    () => () => {
      assets.paintGeo.dispose();
      assets.carbonGeo.dispose();
      assets.metalGeo.dispose();
      assets.darkGeo.dispose();
      assets.helmetGeo.dispose();
      assets.steerWheelGeo.dispose();
      assets.tireGeo.dispose();
      assets.rimGeo.dispose();
      assets.uprightGeo.dispose();
      assets.caliperGeo.dispose();
    },
    [assets],
  );

  useEffect(
    () => () => {
      carbonNorm.dispose();
      fallbackLivery.dispose();
    },
    [carbonNorm, fallbackLivery],
  );

  const spinAngle = useRef(0);
  const blinkElapsed = useRef(0);
  const roll = useRef(0);
  const pitch = useRef(0);

  useFrame((_, delta) => {
    const p = pose.current;
    if (!root.current || !p) return;

    root.current.position.set(p.x, 0, -p.y);
    root.current.rotation.y = p.yaw;

    // Smooth body roll & pitch (~1 deg per g, visual only)
    const targetRoll = THREE.MathUtils.clamp((p.ay / G) * (Math.PI / 180) * 1.1, -0.05, 0.05);
    const targetPitch = THREE.MathUtils.clamp((-p.ax / G) * (Math.PI / 180) * 0.9, -0.04, 0.04);
    roll.current = THREE.MathUtils.damp(roll.current, targetRoll, 12, delta);
    pitch.current = THREE.MathUtils.damp(pitch.current, targetPitch, 12, delta);
    if (sprung.current) {
      sprung.current.rotation.x = roll.current;
      sprung.current.rotation.z = pitch.current;
    }

    // Ackermann-like front steering (+10% on inner wheel)
    const dL = p.steerAngle > 0 ? p.steerAngle * 1.05 : p.steerAngle * 0.95;
    const dR = p.steerAngle < 0 ? p.steerAngle * 1.05 : p.steerAngle * 0.95;
    if (steerFl.current) steerFl.current.rotation.y = dL;
    if (steerFr.current) steerFr.current.rotation.y = dR;

    // Spin all 4 wheels
    spinAngle.current += (p.v / WHEEL_R) * delta;
    const s = -spinAngle.current;
    if (spinFl.current) spinFl.current.rotation.z = s;
    if (spinFr.current) spinFr.current.rotation.z = s;
    if (spinRl.current) spinRl.current.rotation.z = s;
    if (spinRr.current) spinRr.current.rotation.z = s;

    if (steerWheel.current) steerWheel.current.rotation.x = -p.steerAngle * 6;

    // ASSI status indicator lights (shared material across left, right, rear)
    blinkElapsed.current += delta;
    if (status === 'finished') {
      assiMat.color.set('#3b82f6');
      assiMat.emissive.set('#2563eb');
      assiMat.emissiveIntensity = 2.4;
    } else if (status === 'running') {
      const on = Math.sin(blinkElapsed.current * Math.PI * 4) > 0;
      assiMat.color.set('#facc15');
      assiMat.emissive.set('#eab308');
      assiMat.emissiveIntensity = on ? 2.6 : 0.2;
    } else {
      assiMat.color.set('#facc15');
      assiMat.emissive.set('#eab308');
      assiMat.emissiveIntensity = 2.0;
    }
  });

  const paintMat = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        map: liveryMap,
        roughness: 0.34,
        metalness: 0.12,
        clearcoat: 0.95,
        clearcoatRoughness: 0.08,
      }),
    [liveryMap],
  );
  const carbonMat = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color: '#1b1f26',
        normalMap: carbonNorm,
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughness: 0.38,
        metalness: 0.08,
        clearcoat: 0.7,
        clearcoatRoughness: 0.14,
      }),
    [carbonNorm],
  );
  const metalMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#b8c2ce', metalness: 0.85, roughness: 0.28 }),
    [],
  );
  const darkMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#14171c', roughness: 0.72, metalness: 0.12 }),
    [],
  );
  const tireMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#18191c', roughness: 0.86, metalness: 0.02 }),
    [],
  );
  const rimMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#2b303a', metalness: 0.78, roughness: 0.28 }),
    [],
  );
  const discMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#78828e', metalness: 0.82, roughness: 0.32 }),
    [],
  );
  const caliperMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.4, metalness: 0.3 }),
    [],
  );
  const assiMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#facc15',
        emissive: '#eab308',
        emissiveIntensity: 2.0,
        toneMapped: false,
      }),
    [],
  );

  useEffect(
    () => () => {
      paintMat.dispose();
      carbonMat.dispose();
      metalMat.dispose();
      darkMat.dispose();
      tireMat.dispose();
      rimMat.dispose();
      discMat.dispose();
      caliperMat.dispose();
      assiMat.dispose();
    },
    [paintMat, carbonMat, metalMat, darkMat, tireMat, rimMat, discMat, caliperMat, assiMat],
  );

  const renderWheel = (
    spinRef: React.RefObject<THREE.Group | null>,
    side: -1 | 1,
  ) => (
    <>
      {/* Non-spinning brake disc & caliper */}
      <mesh geometry={assets.uprightGeo} material={discMat} position={[0, 0, side * -0.02]} />
      <mesh geometry={assets.caliperGeo} material={caliperMat} position={[0, 0, side * -0.02]} />
      <group ref={spinRef}>
        <mesh geometry={assets.tireGeo} material={tireMat} castShadow />
        <mesh geometry={assets.rimGeo} material={rimMat} scale={[1, 1, side]} />
      </group>
    </>
  );

  return (
    <group ref={root}>
      {/* Sprung chassis + aero + driver + DV hardware */}
      <group ref={sprung}>
        <mesh geometry={assets.paintGeo} material={paintMat} castShadow receiveShadow />
        <mesh geometry={assets.carbonGeo} material={carbonMat} castShadow receiveShadow />
        <mesh geometry={assets.metalGeo} material={metalMat} castShadow={quality !== 'low'} />
        <mesh geometry={assets.darkGeo} material={darkMat} castShadow={quality !== 'low'} />

        {/* Driver helmet */}
        <mesh geometry={assets.helmetGeo} castShadow>
          <meshPhysicalMaterial color="#f4f6fa" roughness={0.18} clearcoat={1} />
        </mesh>

        {/* Rotating steering wheel */}
        <mesh
          ref={steerWheel}
          geometry={assets.steerWheelGeo}
          material={carbonMat}
          position={[driverX + 0.31, 0.52, 0]}
          rotation={[0, 0, -0.3]}
        />

        {/* ASSI (Autonomous System Status Indicators) — left, right, rear */}
        <mesh position={[rearX + 0.38, 0.40, -(params.width * 0.30 + 0.13)]} material={assiMat}>
          <boxGeometry args={[0.16, 0.055, 0.02]} />
        </mesh>
        <mesh position={[rearX + 0.38, 0.40, params.width * 0.30 + 0.13]} material={assiMat}>
          <boxGeometry args={[0.16, 0.055, 0.02]} />
        </mesh>
        <mesh position={[rearX - 0.19, 0.50, 0]} material={assiMat}>
          <boxGeometry args={[0.02, 0.06, 0.16]} />
        </mesh>
      </group>

      {/* Unsprung wheels: left = -z in Three.js */}
      <group ref={steerFl} position={[frontX, WHEEL_R, -ht]}>
        {renderWheel(spinFl, -1)}
      </group>
      <group ref={steerFr} position={[frontX, WHEEL_R, ht]}>
        {renderWheel(spinFr, 1)}
      </group>
      <group position={[rearX, WHEEL_R, -ht]}>
        {renderWheel(spinRl, -1)}
      </group>
      <group position={[rearX, WHEEL_R, ht]}>
        {renderWheel(spinRr, 1)}
      </group>
    </group>
  );
}
