import { create } from 'zustand';
import { createAccelerationTrack } from '../tracks/acceleration';
import { generateProceduralTrack } from '../tracks/procedural';
import type { Track } from '../tracks/types';
import { DEFAULT_CAR } from '../vehicle/defaultCar';
import type { VehicleParams } from '../vehicle/types';

export type Screen = 'drive' | 'design' | 'data' | 'rules';

const SAVED_KEY = 'fsdl.savedTracks.v1';
const CAR_KEY = 'fsdl.car.v1';

function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage full / private mode: ignore */
  }
}

/** Seed for the daily challenge: same track for everyone on the same UTC day. */
export function dailySeed(d = new Date()) {
  return Number(`${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`);
}

export const BUILTIN_TRACKS: Track[] = [
  createAccelerationTrack(),
  { ...generateProceduralTrack(dailySeed(), { name: 'Daily challenge' }), id: `daily-${dailySeed()}` },
];

interface AppState {
  screen: Screen;
  track: Track;
  savedTracks: Track[];
  vehicle: VehicleParams;
  setScreen: (s: Screen) => void;
  setTrack: (t: Track) => void;
  saveTrack: (t: Track) => void;
  deleteTrack: (id: string) => void;
  setVehicle: (v: VehicleParams) => void;
}

export const useApp = create<AppState>((set, get) => ({
  screen: 'drive',
  track: BUILTIN_TRACKS[0],
  savedTracks: load<Track[]>(SAVED_KEY, []),
  vehicle: load<VehicleParams>(CAR_KEY, DEFAULT_CAR),
  setScreen: (screen) => set({ screen }),
  setTrack: (track) => set({ track }),
  saveTrack: (t) => {
    const savedTracks = [t, ...get().savedTracks.filter((x) => x.id !== t.id)].slice(0, 30);
    save(SAVED_KEY, savedTracks);
    set({ savedTracks });
  },
  deleteTrack: (id) => {
    const savedTracks = get().savedTracks.filter((x) => x.id !== id);
    save(SAVED_KEY, savedTracks);
    set({ savedTracks });
  },
  setVehicle: (vehicle) => {
    save(CAR_KEY, vehicle);
    set({ vehicle });
  },
}));

export function allTracks(saved: Track[]) {
  return [...BUILTIN_TRACKS, ...saved];
}
