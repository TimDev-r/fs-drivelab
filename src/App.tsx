import { Canvas } from '@react-three/fiber';
import { useEffect, useRef, useState } from 'react';
import { isGeminiConfigured } from './ai/gemini';
import { allTracks, useApp, type Screen } from './app/appStore';
import { ErrorBoundary } from './components/ErrorBoundary';
import { JoinQrModal } from './components/JoinQrModal';
import { ConditionsPanel } from './ConditionsPanel';
import { Hud } from './Hud';
import { World } from './render/World';
import { DataScreen } from './screens/DataScreen';
import { DesignScreen } from './screens/DesignScreen';
import { RulesScreen } from './screens/RulesScreen';
import { initCloudSync, useCloudSync } from './telemetry/cloudSync';
import { TouchControls } from './TouchControls';
import { DEFAULT_CAR, parseCarJson } from './vehicle/defaultCar';

const TABS: { id: Screen; label: string }[] = [
  { id: 'drive', label: '🏎 Drive' },
  { id: 'design', label: '✦ Track Designer' },
  { id: 'data', label: '✦ Dataset' },
  { id: 'rules', label: '✦ Rules' },
];

function shouldAutoShowQr(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('joined') !== '1';
}

export default function App() {
  const { screen, setScreen, track, vehicle, quality } = useApp();
  const [condOpen, setCondOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState<boolean>(shouldAutoShowQr);
  const dpr: number | [number, number] = quality === 'low' ? 1 : quality === 'medium' ? [1, 1.5] : [1, 2];

  useEffect(() => {
    initCloudSync();
  }, []);

  return (
    <ErrorBoundary>
      <div className="app">
        <nav className="topnav">
          <span className="brand">FS DriveLab</span>
          {TABS.map((t) => (
            <button key={t.id} className={`tab ${screen === t.id ? 'active' : ''}`} onClick={() => setScreen(t.id)}>
              {t.label}
            </button>
          ))}
          <div className="nav-right">
            <button
              className={`btn nav-cloud ${qrOpen ? 'primary' : ''}`}
              onClick={() => setQrOpen((v) => !v)}
              title="Show QR code for others to scan and join"
            >
              📱 Join QR
            </button>
            <CloudStatusControl />
            <span className={`badge ${isGeminiConfigured() ? 'gemini' : 'offline'}`}>{isGeminiConfigured() ? '✦ Gemini on' : 'Gemini offline'}</span>
          </div>
        </nav>
        {screen === 'drive' ? (
          <div className="drive">
            <Canvas shadows dpr={dpr} camera={{ fov: 60, near: 0.1, far: 1200, position: [-10, 3, 0] }}>
              <World key={track.id + vehicle.name} track={track} vehicle={vehicle} />
            </Canvas>
            <Hud />
            <DriveToolbar onToggleConditions={() => setCondOpen((v) => !v)} condOpen={condOpen} />
            <TouchControls />
            {condOpen && <ConditionsPanel onClose={() => setCondOpen(false)} />}
          </div>
        ) : (
          <div className="scroll">
            {screen === 'design' && <DesignScreen />}
            {screen === 'data' && <DataScreen />}
            {screen === 'rules' && <RulesScreen />}
          </div>
        )}
        {qrOpen && <JoinQrModal onClose={() => setQrOpen(false)} />}
      </div>
    </ErrorBoundary>
  );
}

function CloudStatusControl() {
  const { ready, syncStatus, cloudMetas, lastError } = useCloudSync();
  if (!ready && syncStatus !== 'syncing') {
    return (
      <span className="badge cloud" title="Automatically uploading finished runs to Firestore">
        ☁️ DB auto
      </span>
    );
  }
  return (
    <span
      className={`badge ${syncStatus === 'error' ? 'offline' : 'cloud'}`}
      title={lastError ?? 'All finished rides upload automatically to Firestore without login'}
    >
      {syncStatus === 'syncing' ? '☁️ Uploading…' : syncStatus === 'error' ? '☁️ Sync error' : `☁️ DB (${cloudMetas.length})`}
    </span>
  );
}

function DriveToolbar({ onToggleConditions, condOpen }: { onToggleConditions: () => void; condOpen: boolean }) {
  const { track, setTrack, savedTracks, vehicle, setVehicle, randomizeConditions } = useApp();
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
      <button className={`btn ${condOpen ? 'primary' : ''}`} onClick={onToggleConditions} title="Weather, time of day & graphics quality">
        ☀️ {randomizeConditions ? '🎲' : ''}
      </button>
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
