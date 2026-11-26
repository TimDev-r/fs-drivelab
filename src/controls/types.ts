/** Normalized driver input, identical for every device. Sampled once per physics tick. */
export interface DriverInput {
  /** -1 (full right) .. +1 (full left) — positive = left, matches the y-left track frame */
  steer: number;
  /** 0..1 */
  throttle: number;
  /** 0..1 */
  brake: number;
}

export type InputDevice = 'keyboard' | 'gamepad' | 'touch' | 'tilt';

export interface InputSource {
  device: InputDevice;
  /** Called once per physics tick with the fixed dt. Returns the processed (smoothed) input. */
  sample(dt: number): DriverInput;
  dispose(): void;
}

export const NO_INPUT: DriverInput = { steer: 0, throttle: 0, brake: 0 };
