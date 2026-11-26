import { create } from 'zustand';
import type { InputDevice } from '../controls/types';
import { DEFAULT_CONDITIONS, type Conditions } from '../env/conditions';
import type { RunStatus } from '../sim/simulation';
import type { RunRecording } from '../telemetry/recorder';

export type CameraMode = 'chase' | 'cockpit' | 'top';

export interface CoachTip {
  title: string;
  detail: string;
  /** estimated time gain [s] */
  gain?: number;
}

export interface CoachState {
  status: 'idle' | 'loading' | 'done' | 'error';
  source?: 'gemini' | 'offline';
  headline?: string;
  tips: CoachTip[];
  error?: string;
  /** run the tips belong to */
  runId?: string;
  reference?: 'personal-best' | 'none';
}

export interface HudState {
  status: RunStatus;
  speedKmh: number;
  /** elapsed run time (running) or raw time (finished) */
  runTime: number;
  totalTime: number | null;
  lapTimes: number[];
  coneHits: number;
  offTrackNow: boolean;
  valid: boolean;
  activeDevice: InputDevice;
  cameraMode: CameraMode;
  /** bump to restart the run */
  runNonce: number;
  lastRecording: RunRecording | null;
  activeConditions: Conditions;
  coach: CoachState;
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
  lapTimes: [],
  coneHits: 0,
  offTrackNow: false,
  valid: true,
  activeDevice: 'keyboard',
  cameraMode: 'chase',
  runNonce: 0,
  lastRecording: null,
  activeConditions: DEFAULT_CONDITIONS,
  coach: { status: 'idle', tips: [] },
  set: (p) => set(p),
  restart: () => set({ runNonce: get().runNonce + 1, coach: { status: 'idle', tips: [] } }),
  cycleCamera: () => set({ cameraMode: MODES[(MODES.indexOf(get().cameraMode) + 1) % MODES.length] }),
}));
