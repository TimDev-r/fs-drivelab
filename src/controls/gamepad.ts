import { clamp, type DriverInput, type InputSource } from './types';

const DEADZONE = 0.08;
const dz = (v: number) => (Math.abs(v) < DEADZONE ? 0 : (v - Math.sign(v) * DEADZONE) / (1 - DEADZONE));

/**
 * Standard-mapping gamepad (Xbox / PlayStation / most wheels in "standard" mode):
 * left stick X = steer, right trigger = throttle, left trigger = brake. Fully analog, no assist.
 */
export function createGamepadInput(): InputSource {
  let last = 0;
  return {
    device: 'gamepad',
    sample(): DriverInput {
      const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
      const pad = Array.from(pads ?? []).find((p) => p && p.connected);
      if (!pad) return { steer: 0, throttle: 0, brake: 0 };
      const steer = clamp(-dz(pad.axes[0] ?? 0), -1, 1); // stick right (+) = steer right (-)
      const throttle = clamp(pad.buttons[7]?.value ?? 0, 0, 1);
      const brake = clamp(pad.buttons[6]?.value ?? 0, 0, 1);
      if (steer !== 0 || throttle > 0.02 || brake > 0.02) last = performance.now();
      return { steer, throttle, brake };
    },
    lastActivity: () => last,
    dispose() {},
  };
}
