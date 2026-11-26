import type { DriverInput, InputDevice } from '../controls/types';
import { conditionsHash, type Conditions } from '../env/conditions';
import { SIM } from '../rules/fsConfig';
import type { Sim, SimEvent } from '../sim/simulation';
import { vehicleHash } from '../vehicle/defaultCar';
import type { VehicleParams } from '../vehicle/types';
import type { Track } from '../tracks/types';

export const APP_VERSION = '0.2.0';

/** State channels logged at STATE_HZ. Order matters: it is the column order in `states`. */
export const STATE_CHANNELS = [
  't', 'x', 'y', 'yaw', 'v', 'vy', 'yawRate', 'steerAngle', 'ax', 'ay', 'slipFront', 'slipRear',
  'steer', 'throttle', 'brake', 's', 'lateral',
] as const;
export type StateChannel = (typeof STATE_CHANNELS)[number];
export const STATE_HZ = 50;

/** Everything needed to reproduce a run exactly. Phase 4 adds binary encoding + more channels. */
export interface RunHeader {
  runId: string;
  appVersion: string;
  physicsVersion: number;
  physicsHz: number;
  stateHz: number;
  channels: readonly StateChannel[];
  trackId: string;
  trackName: string;
  trackHash: string;
  vehicleHash: string;
  conditions: Conditions;
  conditionsHash: string;
  seed: number;
  devices: InputDevice[];
  createdAt: string;
}

export interface RunResult {
  status: Sim['run']['status'];
  valid: boolean;
  rawTime: number | null;
  totalTime: number | null;
  lapTimes: number[];
  coneHits: number;
  offCourse: boolean;
}

export interface RunRecording {
  header: RunHeader;
  /** Interleaved [steer, throttle, brake] per physics tick (exact replay source). */
  inputs: Float32Array;
  ticks: number;
  /** Row-major state log, STATE_CHANNELS.length columns per row (for analysis, ghosts, ML). */
  states: Float32Array;
  events: SimEvent[];
  result: RunResult;
  /** Full definitions, so a recording is self-contained. */
  track: Track;
  vehicle: VehicleParams;
}

function newRunId() {
  const rnd = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2);
  return rnd.slice(0, 8);
}

export function createRecorder(sim: Sim) {
  const header: RunHeader = {
    runId: newRunId(),
    appVersion: APP_VERSION,
    physicsVersion: SIM.physicsVersion,
    physicsHz: SIM.hz,
    stateHz: STATE_HZ,
    channels: STATE_CHANNELS,
    trackId: sim.config.track.id,
    trackName: sim.config.track.name,
    trackHash: sim.config.track.hash,
    vehicleHash: vehicleHash(sim.config.vehicle),
    conditions: sim.config.conditions,
    conditionsHash: conditionsHash(sim.config.conditions),
    seed: sim.config.seed,
    devices: [],
    createdAt: new Date().toISOString(),
  };
  const decim = Math.round(SIM.hz / STATE_HZ);
  const nCh = STATE_CHANNELS.length;
  let inputs: Float32Array = new Float32Array(3 * SIM.hz * 60);
  let states: Float32Array = new Float32Array(nCh * STATE_HZ * 60);
  let ticks = 0;
  let rows = 0;
  let lastInput: DriverInput = { steer: 0, throttle: 0, brake: 0 };

  const grow = (a: Float32Array, need: number) => {
    if (need <= a.length) return a;
    const b = new Float32Array(Math.max(need, a.length * 2));
    b.set(a);
    return b;
  };

  return {
    header,
    /** Record the input exactly as it is fed to sim.step(); returns the float32-rounded input to feed. */
    push(u: DriverInput): DriverInput {
      inputs = grow(inputs, (ticks + 1) * 3);
      const o = ticks * 3;
      inputs[o] = u.steer;
      inputs[o + 1] = u.throttle;
      inputs[o + 2] = u.brake;
      ticks++;
      lastInput = { steer: inputs[o], throttle: inputs[o + 1], brake: inputs[o + 2] };
      return lastInput;
    },
    /** Call after every sim.step(). Logs a state row every `decim` ticks. */
    afterStep(s: Sim) {
      if (s.tick % decim !== 0) return;
      states = grow(states, (rows + 1) * nCh);
      const c = s.car;
      const row = [s.time, c.x, c.y, c.yaw, c.v, c.vy, c.yawRate, c.steerAngle, c.ax, c.ay, c.slipFront, c.slipRear,
        lastInput.steer, lastInput.throttle, lastInput.brake, s.progress.s, s.progress.lateral];
      states.set(row, rows * nCh);
      rows++;
    },
    get ticks() {
      return ticks;
    },
    finish(s: Sim, devices: InputDevice[]): RunRecording {
      const r = s.run;
      return {
        header: { ...header, devices },
        inputs: inputs.slice(0, ticks * 3),
        ticks,
        states: states.slice(0, rows * nCh),
        events: [...s.events],
        result: {
          status: r.status,
          valid: r.valid,
          rawTime: r.finishTime !== null && r.startTime !== null ? r.finishTime - r.startTime : null,
          totalTime: s.totalTime(),
          lapTimes: [...r.lapTimes],
          coneHits: r.coneHits,
          offCourse: r.offCourse,
        },
        track: s.config.track,
        vehicle: s.config.vehicle,
      };
    },
  };
}
export type Recorder = ReturnType<typeof createRecorder>;

/** Feed a recording back through a fresh sim. */
export function replayInto(sim: Sim, rec: Pick<RunRecording, 'inputs' | 'ticks'>, untilTick = rec.ticks) {
  const i = rec.inputs;
  for (let t = sim.tick; t < untilTick; t++) sim.step({ steer: i[t * 3], throttle: i[t * 3 + 1], brake: i[t * 3 + 2] });
}

/** Column accessor for the state log. */
export function channel(rec: Pick<RunRecording, 'states'>, name: StateChannel): number[] {
  const n = STATE_CHANNELS.length;
  const k = STATE_CHANNELS.indexOf(name);
  const out: number[] = [];
  for (let i = k; i < rec.states.length; i += n) out.push(rec.states[i]);
  return out;
}

/** JSON-safe export (typed arrays -> plain arrays). */
export function recordingToJson(rec: RunRecording): string {
  return JSON.stringify({ ...rec, inputs: Array.from(rec.inputs), states: Array.from(rec.states) });
}

export function recordingFromJson(text: string): RunRecording {
  const o = JSON.parse(text);
  return { ...o, inputs: new Float32Array(o.inputs), states: new Float32Array(o.states) };
}
