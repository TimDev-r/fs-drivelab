import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import type * as THREE from 'three';
import type { VehicleParams } from '../vehicle/types';
import type { InterpolatedPose } from './World';

/** PHASE 1 placeholder car: blocky FS-proportioned body + wheels, front wheels steer. */
export function Car({ pose, params }: { pose: React.RefObject<InterpolatedPose>; params: VehicleParams }) {
  const root = useRef<THREE.Group>(null);
  const fl = useRef<THREE.Group>(null);
  const fr = useRef<THREE.Group>(null);
  const wheelR = 0.23;
  const hw = params.wheelbase / 2;
  const ht = params.trackWidth / 2;

  useFrame(() => {
    const p = pose.current;
    if (!root.current || !p) return;
    root.current.position.set(p.x, 0, -p.y);
    root.current.rotation.y = p.yaw;
    if (fl.current) fl.current.rotation.y = p.steerAngle;
    if (fr.current) fr.current.rotation.y = p.steerAngle;
  });

  const wheel = (
    <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
      <cylinderGeometry args={[wheelR, wheelR, 0.2, 20]} />
      <meshStandardMaterial color="#151515" roughness={0.9} />
    </mesh>
  );

  return (
    <group ref={root}>
      {/* monocoque */}
      <mesh position={[0, 0.3, 0]} castShadow>
        <boxGeometry args={[2.2, 0.35, 0.7]} />
        <meshStandardMaterial color="#c8102e" roughness={0.4} metalness={0.2} />
      </mesh>
      {/* nose */}
      <mesh position={[1.25, 0.24, 0]} castShadow>
        <boxGeometry args={[0.5, 0.2, 0.45]} />
        <meshStandardMaterial color="#c8102e" roughness={0.4} />
      </mesh>
      {/* front wing */}
      <mesh position={[1.4, 0.1, 0]} castShadow>
        <boxGeometry args={[0.3, 0.03, params.width]} />
        <meshStandardMaterial color="#222" />
      </mesh>
      {/* rear wing */}
      <mesh position={[-1.3, 0.95, 0]} castShadow>
        <boxGeometry args={[0.35, 0.04, 1.0]} />
        <meshStandardMaterial color="#222" />
      </mesh>
      {/* main hoop / helmet */}
      <mesh position={[-0.2, 0.62, 0]} castShadow>
        <sphereGeometry args={[0.15, 16, 12]} />
        <meshStandardMaterial color="#f5f5f5" />
      </mesh>
      {/* wheels: left = -z in three */}
      <group ref={fl} position={[hw, wheelR, -ht]}>{wheel}</group>
      <group ref={fr} position={[hw, wheelR, ht]}>{wheel}</group>
      <group position={[-hw, wheelR, -ht]}>{wheel}</group>
      <group position={[-hw, wheelR, ht]}>{wheel}</group>
    </group>
  );
}
