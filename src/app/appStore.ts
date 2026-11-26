import { create } from 'zustand';
import { DEFAULT_CONDITIONS, type Conditions } from '../env/conditions';
import { createAccelerationTrack } from '../tracks/acceleration';
import { generateProceduralTrack } from '../tracks/procedural';
import type { Track } from '../tracks/types';
import { DEFAULT_CAR } from '../vehicle/defaultCar';
import type { VehicleParams } from '../vehicle/types';

export type Screen = 'drive' | 'design' | 'data' | 'rules';
export type QualityLevel = 'low' | 'medium' | 'high';

const SAVED_KEY = 'fsdl.savedTracks.v1';
const CAR_KEY = 'fsdl.car.v1';
const CONDITIONS_KEY = 'fsdl.conditions.v1';
const RANDOMIZE_KEY = 'fsdl.randomizeConditions.v1';
const QUALITY_KEY = 'fsdl.quality.v1';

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

function defaultQuality(): QualityLevel {
  if (typeof window === 'undefined') return 'high';
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const small = window.innerWidth < 800;
  if (coarse && small) return 'low';
  if (!coarse && (window.devicePixelRatio || 1) <= 2) return 'high';
  return 'medium';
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
  conditions: Conditions;
  randomizeConditions: boolean;
  quality: QualityLevel;
  setScreen: (s: Screen) => void;
  setTrack: (t: Track) => void;
  saveTrack: (t: Track) => void;
  deleteTrack: (id: string) => void;
  setVehicle: (v: VehicleParams) => void;
  setConditions: (c: Conditions) => void;
  setRandomizeConditions: (r: boolean) => void;
  setQuality: (q: QualityLevel) => void;
}

function initialTrack(): Track {
  if (typeof window !== 'undefined') {
    const id = new URLSearchParams(window.location.search).get('track');
    if (id) {
      const match = BUILTIN_TRACKS.find((t) => t.id === id);
      if (match) return match;
    }
  }
  return BUILTIN_TRACKS[1];
}

export const useApp = create<AppState>((set, get) => ({
  screen: 'drive',
  track: initialTrack(),
  savedTracks: load<Track[]>(SAVED_KEY, []),
  vehicle: load<VehicleParams>(CAR_KEY, DEFAULT_CAR),
  conditions: { ...DEFAULT_CONDITIONS, ...load<Partial<Conditions>>(CONDITIONS_KEY, {}) },
  randomizeConditions: load<boolean>(RANDOMIZE_KEY, false),
  quality: load<QualityLevel>(QUALITY_KEY, defaultQuality()),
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
  setConditions: (conditions) => {
    save(CONDITIONS_KEY, conditions);
    set({ conditions });
  },
  setRandomizeConditions: (randomizeConditions) => {
    save(RANDOMIZE_KEY, randomizeConditions);
    set({ randomizeConditions });
  },
  setQuality: (quality) => {
    save(QUALITY_KEY, quality);
    set({ quality });
  },
}));

export function allTracks(saved: Track[]) {
  return [...BUILTIN_TRACKS, ...saved];
}
