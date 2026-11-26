import { Canvas } from '@react-three/fiber';
import { useMemo } from 'react';
import { Hud } from './Hud';
import { World } from './render/World';
import { createAccelerationTrack } from './tracks/acceleration';
import { DEFAULT_CAR } from './vehicle/defaultCar';

export default function App() {
  const track = useMemo(() => createAccelerationTrack(), []);
  return (
    <div className="app">
      <Canvas shadows dpr={[1, 2]} camera={{ fov: 60, near: 0.1, far: 1000, position: [-10, 3, 0] }}>
        <World track={track} vehicle={DEFAULT_CAR} />
      </Canvas>
      <Hud />
    </div>
  );
}
