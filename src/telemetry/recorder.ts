import type { DriverInput, InputDevice } from '../controls/types';
import { SIM } from '../rules/fsConfig';
import type { Sim } from '../sim/simulation';
import { vehicleHash } from '../vehicle/defaultCar';

export const APP_VERSION = '0.1.0';

/** Everything needed to reproduce a run exactly. Phase 4 adds the full state channels + binary encoding. */
export interface RunHeader {
  appVersion: string;
  physicsVersion: number;
  physicsHz: number;
  trackId: string;
  trackHash: string;
  vehicleHash: string;
  seed: number;
  device: InputDevice;
  createdAt: string;
}

export interface RunRecording {
  header: RunHeader;
  /** Interleaved [steer, throttle, brake] per physics tick. */
  inputs: Float32Array;
  ticks: number;
}

export function createRecorder(sim: Sim, device: InputDevice) {
  const header: RunHeader = {
    appVersion: APP_VERSION,
    physicsVersion: SIM.physicsVersion,
    physicsHz: SIM.hz,
    trackId: sim.config.track.id,
    trackHash: sim.config.track.hash,
    vehicleHash: vehicleHash(sim.config.vehicle),
    seed: sim.config.seed,
    device,
    createdAt: new Date().toISOString(),
  };
  let buf = new Float32Array(3 * 200 * 60); // 1 min, grows
  let ticks = 0;
  return {
    header,
    /** Record the input exactly as it is fed to sim.step(). */
    push(u: DriverInput) {
      if ((ticks + 1) * 3 > buf.length) {
        const nb = new Float32Array(buf.length * 2);
        nb.set(buf);
        buf = nb;
      }
      // Store as float32 AND feed the sim the float32-rounded values, so replay is bit-exact.
      buf[ticks * 3] = u.steer;
      buf[ticks * 3 + 1] = u.throttle;
      buf[ticks * 3 + 2] = u.brake;
      ticks++;
      return { steer: buf[(ticks - 1) * 3], throttle: buf[(ticks - 1) * 3 + 1], brake: buf[(ticks - 1) * 3 + 2] };
    },
    finish(): RunRecording {
      return { header, inputs: buf.slice(0, ticks * 3), ticks };
    },
  };
}

/** Feed a recording back through a fresh sim. */
export function replayInto(sim: Sim, rec: RunRecording, untilTick = rec.ticks) {
  const i = rec.inputs;
  for (let t = sim.tick; t < untilTick; t++) {
    sim.step({ steer: i[t * 3], throttle: i[t * 3 + 1], brake: i[t * 3 + 2] });
  }
}
