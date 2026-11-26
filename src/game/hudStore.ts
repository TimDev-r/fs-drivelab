import { create } from 'zustand';
import type { RunStatus } from '../sim/simulation';
import type { RunRecording } from '../telemetry/recorder';

export type CameraMode = 'chase' | 'cockpit' | 'top';

export interface HudState {
  status: RunStatus;
  speedKmh: number;
  /** elapsed run time (running) or raw time (finished) */
  runTime: number;
  totalTime: number | null;
  coneHits: number;
  offTrackNow: boolean;
  valid: boolean;
  cameraMode: CameraMode;
  /** bump to restart the run */
  runNonce: number;
  lastRecording: RunRecording | null;
  set: (p: Partial<HudState>) => void;
  restart: () => void;
  cycleCamera: () => void;
}

const MODES: CameraMode[] = ['chase', 'cockpit', 'top'];

export const useHud = create<HudState>((set, get) => ({
  status: 'staged',
  speedKmh: 0,
  runTime: 0,
  totalTime: null,
  coneHits: 0,
  offTrackNow: false,
  valid: true,
  cameraMode: 'chase',
  runNonce: 0,
  lastRecording: null,
  set: (p) => set(p),
  restart: () => set({ runNonce: get().runNonce + 1 }),
  cycleCamera: () => set({ cameraMode: MODES[(MODES.indexOf(get().cameraMode) + 1) % MODES.length] }),
}));
