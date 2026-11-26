import { createGamepadInput } from './gamepad';
import { createKeyboardInput } from './keyboard';
import { createTiltInput, createTouchInput } from './touch';
import { NO_INPUT, type DriverInput, type InputDevice, type InputSource, type SampleContext } from './types';

/**
 * Combines all input devices. The device with the most recent user activity drives the car.
 * Every source is sampled every tick (so ramps stay continuous), only the active one is used.
 */
export function createInputManager() {
  const sources: InputSource[] = [createKeyboardInput(), createGamepadInput(), createTouchInput(), createTiltInput()];
  let active: InputDevice = 'keyboard';
  const used = new Set<InputDevice>();

  return {
    get active() {
      return active;
    },
    /** Devices that actually drove the car since the last reset (stored in the run header). */
    usedDevices(): InputDevice[] {
      return [...used];
    },
    resetUsage() {
      used.clear();
    },
    sample(dt: number, ctx: SampleContext): DriverInput {
      let best: InputSource | null = null;
      let bestT = 0;
      let out: DriverInput = NO_INPUT;
      const samples = sources.map((s) => s.sample(dt, ctx));
      sources.forEach((s) => {
        const t = s.lastActivity();
        if (t > bestT) {
          bestT = t;
          best = s;
        }
      });
      if (best) {
        const idx = sources.indexOf(best);
        out = samples[idx];
        active = (best as InputSource).device;
        if (out.throttle > 0 || out.brake > 0 || out.steer !== 0) used.add(active);
      }
      return out;
    },
    dispose() {
      sources.forEach((s) => s.dispose());
    },
  };
}
export type InputManager = ReturnType<typeof createInputManager>;
