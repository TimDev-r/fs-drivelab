import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { CONE } from '../rules/fsConfig';
import type { ConeState, Sim } from '../sim/simulation';
import type { ConeColor } from '../tracks/types';
import { toThree } from './coords';

const BODY_COLOR: Record<ConeColor, string> = {
  blue: '#1f5fd6',
  yellow: '#f2c400',
  orange: '#ff6a00',
  bigOrange: '#ff6a00',
};
// FS cones: blue & orange have white stripes, yellow has a black stripe
const STRIPE_COLOR: Record<ConeColor, string> = {
  blue: '#ffffff',
  yellow: '#111111',
  orange: '#ffffff',
  bigOrange: '#ffffff',
};

/** Builds base plate, tapered body and stripe band for one cone size. Origin = center of base on the ground. */
function coneGeometries(base: number, height: number) {
  const plateH = 0.02;
  const rBottom = base * 0.4;
  const rTop = base * 0.08;
  const bodyH = height - plateH;
  const plate = new THREE.BoxGeometry(base, plateH, base).translate(0, plateH / 2, 0);
  const body = new THREE.CylinderGeometry(rTop, rBottom, bodyH, 20).translate(0, plateH + bodyH / 2, 0);
  // stripe between 45% and 65% of body height, slightly larger radius than the body there
  const r = (f: number) => rBottom + (rTop - rBottom) * f;
  const s0 = 0.45;
  const s1 = 0.65;
  const stripe = new THREE.CylinderGeometry(r(s1) * 1.03, r(s0) * 1.03, bodyH * (s1 - s0), 20, 1, true).translate(
    0,
    plateH + bodyH * ((s0 + s1) / 2),
    0,
  );
  return { plate, body, stripe, lyingLift: rBottom * 0.9 };
}

function ConeGroup({ sim, cones, size }: { sim: Sim; cones: ConeState[]; size: 'small' | 'large' }) {
  const dims = size === 'small' ? CONE.small : CONE.large;
  const geo = useMemo(() => coneGeometries(dims.base, dims.height), [dims]);
  const meshes = useMemo(() => {
    const n = Math.max(cones.length, 1);
    const mk = (g: THREE.BufferGeometry, roughness: number) => {
      const m = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ roughness }), n);
      m.castShadow = true;
      m.receiveShadow = true;
      m.count = cones.length;
      return m;
    };
    return {
      plate: mk(geo.plate, 0.8),
      body: mk(geo.body, 0.5),
      stripe: mk(geo.stripe, 0.3),
    };
  }, [geo, cones.length]);

  const lastHits = useRef(-1);
  const tmp = useMemo(
    () => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(), p: new THREE.Vector3(), s: new THREE.Vector3(1, 1, 1), c: new THREE.Color() }),
    [],
  );

  const writeMatrices = () => {
    cones.forEach((c, i) => {
      if (!c.down) {
        tmp.p.set(...toThree(c.x, c.y));
        tmp.q.identity();
      } else {
        tmp.p.set(...toThree(c.x + c.dx, c.y + c.dy, geo.lyingLift));
        // lay the cone on its side, pointing along tipYaw
        tmp.e.set(0, c.tipYaw, -Math.PI / 2, 'YXZ');
        tmp.q.setFromEuler(tmp.e);
      }
      tmp.m.compose(tmp.p, tmp.q, tmp.s);
      meshes.plate.setMatrixAt(i, tmp.m);
      meshes.body.setMatrixAt(i, tmp.m);
      meshes.stripe.setMatrixAt(i, tmp.m);
    });
    meshes.plate.instanceMatrix.needsUpdate = true;
    meshes.body.instanceMatrix.needsUpdate = true;
    meshes.stripe.instanceMatrix.needsUpdate = true;
  };

  useMemo(() => {
    cones.forEach((c, i) => {
      meshes.plate.setColorAt(i, tmp.c.set(BODY_COLOR[c.color]).multiplyScalar(0.7));
      meshes.body.setColorAt(i, tmp.c.set(BODY_COLOR[c.color]));
      meshes.stripe.setColorAt(i, tmp.c.set(STRIPE_COLOR[c.color]));
    });
    writeMatrices();
    lastHits.current = -1;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meshes, cones]);

  useFrame(() => {
    if (sim.run.coneHits !== lastHits.current) {
      lastHits.current = sim.run.coneHits;
      writeMatrices();
    }
  });

  return (
    <>
      <primitive object={meshes.plate} />
      <primitive object={meshes.body} />
      <primitive object={meshes.stripe} />
    </>
  );
}

export function ConeField({ sim }: { sim: Sim }) {
  const small = useMemo(() => sim.cones.filter((c) => c.color !== 'bigOrange'), [sim]);
  const large = useMemo(() => sim.cones.filter((c) => c.color === 'bigOrange'), [sim]);
  return (
    <>
      <ConeGroup sim={sim} cones={small} size="small" />
      <ConeGroup sim={sim} cones={large} size="large" />
    </>
  );
}
