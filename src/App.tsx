import { Canvas } from '@react-three/fiber';
import { useRef, useState } from 'react';
import { isGeminiConfigured } from './ai/gemini';
import { allTracks, useApp, type Screen } from './app/appStore';
import { Hud } from './Hud';
import { World } from './render/World';
import { DataScreen } from './screens/DataScreen';
import { DesignScreen } from './screens/DesignScreen';
import { RulesScreen } from './screens/RulesScreen';
import { TouchControls } from './TouchControls';
import { DEFAULT_CAR, parseCarJson } from './vehicle/defaultCar';

const TABS: { id: Screen; label: string }[] = [
  { id: 'drive', label: '🏎 Drive' },
  { id: 'design', label: '✦ Track Designer' },
  { id: 'data', label: '✦ Dataset' },
  { id: 'rules', label: '✦ Rules' },
];

export default function App() {
  const { screen, setScreen, track, vehicle } = useApp();
  return (
    <div className="app">
      <nav className="topnav">
        <span className="brand">FS DriveLab</span>
        {TABS.map((t) => (
          <button key={t.id} className={`tab ${screen === t.id ? 'active' : ''}`} onClick={() => setScreen(t.id)}>
            {t.label}
          </button>
        ))}
        <span className={`badge ${isGeminiConfigured() ? 'gemini' : 'offline'} nav-badge`}>{isGeminiConfigured() ? '✦ Gemini on' : 'Gemini offline'}</span>
      </nav>
      {screen === 'drive' ? (
        <div className="drive">
          <Canvas shadows dpr={[1, 2]} camera={{ fov: 60, near: 0.1, far: 1000, position: [-10, 3, 0] }}>
            <World key={track.id + vehicle.name} track={track} vehicle={vehicle} />
          </Canvas>
          <Hud />
          <DriveToolbar />
          <TouchControls />
        </div>
      ) : (
        <div className="scroll">
          {screen === 'design' && <DesignScreen />}
          {screen === 'data' && <DataScreen />}
          {screen === 'rules' && <RulesScreen />}
        </div>
      )}
    </div>
  );
}

function DriveToolbar() {
  const { track, setTrack, savedTracks, vehicle, setVehicle } = useApp();
  const file = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const tracks = allTracks(savedTracks);
  return (
    <div className="toolbar">
      <select value={track.id} onChange={(e) => setTrack(tracks.find((t) => t.id === e.target.value)!)}>
        {tracks.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name} ({t.discipline})
          </option>
        ))}
      </select>
      <button className="btn" onClick={() => file.current?.click()} title="Load your team's car parameters (JSON)">
        🚗 {vehicle.name}
      </button>
      {vehicle !== DEFAULT_CAR && vehicle.name !== DEFAULT_CAR.name && (
        <button className="btn" onClick={() => setVehicle(DEFAULT_CAR)}>
          reset car
        </button>
      )}
      <input
        ref={file}
        type="file"
        accept="application/json"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          try {
            setVehicle(parseCarJson(await f.text()));
            setMsg('Car loaded');
          } catch (err) {
            setMsg(`Invalid car JSON: ${(err as Error).message}`);
          }
          setTimeout(() => setMsg(null), 3000);
        }}
      />
      {msg && <span className="small">{msg}</span>}
    </div>
  );
}
