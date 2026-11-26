import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { CONE } from '../rules/fsConfig';
import type { ConeState, Sim } from '../sim/simulation';
import type { ConeColor } from '../tracks/types';
import { useWetness } from './Atmosphere';
import { toThree } from './coords';
import { createConeTexture } from './textures';

/** Chamfered square base plate + LatheGeometry FS cone profile (slightly concave flanks, rounded tip, collar). */
function coneGeometries(base: number, height: number) {
  const plateH = 0.022;
  const half = base / 2;
  const ch = base * 0.14;
  const plateShape = new THREE.Shape();
  plateShape.moveTo(-half + ch, -half);
  plateShape.lineTo(half - ch, -half);
  plateShape.lineTo(half, -half + ch);
  plateShape.lineTo(half, half - ch);
  plateShape.lineTo(half - ch, half);
  plateShape.lineTo(-half + ch, half);
  plateShape.lineTo(-half, half - ch);
  plateShape.lineTo(-half, -half + ch);
  plateShape.closePath();

  const plate = new THREE.ExtrudeGeometry(plateShape, {
    depth: plateH,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 1,
  });
  plate.rotateX(-Math.PI / 2);
  plate.translate(0, 0.004, 0);

  const rBottom = base * 0.39;
  const rTop = base * 0.078;
  const bodyH = height - plateH;

  // LatheGeometry profile: v=0 at bottom, v=1 at tip
  const profile: THREE.Vector2[] = [];
  const steps = 12;
  profile.push(new THREE.Vector2(rBottom * 1.06, plateH));
  profile.push(new THREE.Vector2(rBottom * 1.06, plateH + 0.015));
  profile.push(new THREE.Vector2(rBottom, plateH + 0.018));
  for (let i = 1; i <= steps; i++) {
    const f = i / steps;
    // Slight inward concavity for authentic traffic/FS cone silhouette
    const concave = 1 - 0.12 * Math.sin(f * Math.PI);
    const r = (rBottom + (rTop - rBottom) * f) * concave;
    profile.push(new THREE.Vector2(Math.max(0.006, r), plateH + 0.018 + (bodyH - 0.03) * f));
  }
  // Rounded tip
  profile.push(new THREE.Vector2(rTop * 0.55, height - 0.004));
  profile.push(new THREE.Vector2(0, height));

  const body = new THREE.LatheGeometry(profile, 20);
  body.computeVertexNormals();

  return { plate, body, lyingLift: rBottom * 0.88 };
}

const PLATE_COLOR: Record<ConeColor, string> = {
  blue: '#163f94',
  yellow: '#c29c00',
  orange: '#cc5200',
  bigOrange: '#cc5200',
};

function ConeColorGroup({
  sim,
  cones,
  color,
  size,
}: {
  sim: Sim;
  cones: ConeState[];
  color: ConeColor;
  size: 'small' | 'large';
}) {
  const { trackWetness } = useWetness();
  const dims = size === 'small' ? CONE.small : CONE.large;
  const geo = useMemo(() => coneGeometries(dims.base, dims.height), [dims]);
  const tex = useMemo(() => createConeTexture(color), [color]);

  const bodyMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.55,
        metalness: 0.04,
      }),
    [tex],
  );
  const plateMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: PLATE_COLOR[color],
        roughness: 0.82,
        metalness: 0.02,
      }),
    [color],
  );

  useEffect(() => {
    bodyMat.roughness = 0.55 - trackWetness * 0.34;
    plateMat.roughness = 0.82 - trackWetness * 0.35;
  }, [bodyMat, plateMat, trackWetness]);

  useEffect(
    () => () => {
      geo.plate.dispose();
      geo.body.dispose();
      tex.dispose();
      bodyMat.dispose();
      plateMat.dispose();
    },
    [geo, tex, bodyMat, plateMat],
  );

  const plateMeshRef = useRef<THREE.InstancedMesh>(null);
  const bodyMeshRef = useRef<THREE.InstancedMesh>(null);
  const lastHits = useRef(-1);

  const tmp = useMemo(
    () => ({
      m: new THREE.Matrix4(),
      q: new THREE.Quaternion(),
      e: new THREE.Euler(),
      p: new THREE.Vector3(),
      s: new THREE.Vector3(1, 1, 1),
    }),
    [],
  );

  const writeMatrices = () => {
    const pm = plateMeshRef.current;
    const bm = bodyMeshRef.current;
    if (!pm || !bm) return;
    cones.forEach((c, i) => {
      if (!c.down) {
        tmp.p.set(...toThree(c.x, c.y));
        tmp.q.identity();
      } else {
        tmp.p.set(...toThree(c.x + c.dx, c.y + c.dy, geo.lyingLift));
        tmp.e.set(0, c.tipYaw, -Math.PI / 2, 'YXZ');
        tmp.q.setFromEuler(tmp.e);
      }
      tmp.m.compose(tmp.p, tmp.q, tmp.s);
      pm.setMatrixAt(i, tmp.m);
      bm.setMatrixAt(i, tmp.m);
    });
    pm.instanceMatrix.needsUpdate = true;
    bm.instanceMatrix.needsUpdate = true;
    pm.computeBoundingSphere();
    bm.computeBoundingSphere();
  };

  useEffect(() => {
    writeMatrices();
    lastHits.current = -1;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cones, geo]);

  useFrame(() => {
    if (sim.run.coneHits !== lastHits.current) {
      lastHits.current = sim.run.coneHits;
      writeMatrices();
    }
  });

  if (cones.length === 0) return null;

  return (
    <>
      <instancedMesh ref={plateMeshRef} args={[geo.plate, plateMat, cones.length]} castShadow receiveShadow />
      <instancedMesh ref={bodyMeshRef} args={[geo.body, bodyMat, cones.length]} castShadow receiveShadow />
    </>
  );
}

export function ConeField({ sim }: { sim: Sim }) {
  const grouped = useMemo(
    () => ({
      blue: sim.cones.filter((c) => c.color === 'blue'),
      yellow: sim.cones.filter((c) => c.color === 'yellow'),
      orange: sim.cones.filter((c) => c.color === 'orange'),
      bigOrange: sim.cones.filter((c) => c.color === 'bigOrange'),
    }),
    [sim],
  );

  return (
    <>
      <ConeColorGroup sim={sim} cones={grouped.blue} color="blue" size="small" />
      <ConeColorGroup sim={sim} cones={grouped.yellow} color="yellow" size="small" />
      <ConeColorGroup sim={sim} cones={grouped.orange} color="orange" size="small" />
      <ConeColorGroup sim={sim} cones={grouped.bigOrange} color="bigOrange" size="large" />
    </>
  );
}
