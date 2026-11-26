import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { VehicleParams } from '../vehicle/types';
import type { InterpolatedPose } from './World';

const MAX_MARKS = 420;
const _mat = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3();

/**
 * Pool of fading rubber skid-mark quads dropped on asphalt when tire slip or hard braking occurs.
 * Purely visual; never touches simulation state.
 */
export function SkidMarks({
  pose,
  params,
  runNonce,
}: {
  pose: React.RefObject<InterpolatedPose>;
  params: VehicleParams;
  runNonce: number;
}) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const head = useRef(0);
  const lastDrop = useRef({ x: 0, y: 0, initialized: false });

  const tex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 64, 0);
    g.addColorStop(0, 'rgba(14,15,18,0)');
    g.addColorStop(0.25, 'rgba(14,15,18,0.52)');
    g.addColorStop(0.75, 'rgba(14,15,18,0.52)');
    g.addColorStop(1, 'rgba(14,15,18,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  }, []);

  useEffect(() => () => tex.dispose(), [tex]);

  // Clear pool on restart
  useEffect(() => {
    const m = meshRef.current;
    if (!m) return;
    _scale.set(0, 0, 0);
    _mat.compose(_pos.set(0, -10, 0), _quat.identity(), _scale);
    for (let i = 0; i < MAX_MARKS; i++) m.setMatrixAt(i, _mat);
    m.instanceMatrix.needsUpdate = true;
    head.current = 0;
    lastDrop.current.initialized = false;
  }, [runNonce]);

  const lr = params.wheelbase * params.weightDistFront;
  const ht = params.trackWidth / 2;

  useFrame(() => {
    const m = meshRef.current;
    const p = pose.current;
    if (!m || !p || p.v < 2.5) return;

    const slip = Math.max(Math.abs(p.slipFront), Math.abs(p.slipRear));
    const heavyAccel = Math.abs(p.ax) > 10.5 || Math.abs(p.ay) > 11.5;
    if (slip < 0.14 && !heavyAccel) return;

    if (!lastDrop.current.initialized) {
      lastDrop.current = { x: p.x, y: p.y, initialized: true };
      return;
    }
    const dist = Math.hypot(p.x - lastDrop.current.x, p.y - lastDrop.current.y);
    if (dist < 0.35) return;
    lastDrop.current.x = p.x;
    lastDrop.current.y = p.y;

    const cos = Math.cos(p.yaw);
    const sin = Math.sin(p.yaw);
    const len = Math.min(0.85, dist * 1.15);

    _euler.set(-Math.PI / 2, 0, p.yaw);
    _quat.setFromEuler(_euler);
    _scale.set(len, 0.22, 1);

    for (const side of [-1, 1]) {
      const wx = p.x - lr * cos - side * ht * sin;
      const wy = p.y - lr * sin + side * ht * cos;
      _pos.set(wx, 0.004, -wy);
      _mat.compose(_pos, _quat, _scale);
      m.setMatrixAt(head.current, _mat);
      head.current = (head.current + 1) % MAX_MARKS;
    }
    m.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, MAX_MARKS]} frustumCulled={false}>
      <planeGeometry args={[1, 1]} />
      <meshBasicMaterial
        map={tex}
        transparent
        opacity={0.75}
        depthWrite={false}
        polygonOffset
        polygonOffsetFactor={-1}
        polygonOffsetUnits={-1}
      />
    </instancedMesh>
  );
}
