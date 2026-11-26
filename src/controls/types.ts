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

export interface SampleContext {
  /** current car speed [m/s], used for speed-sensitive steering assist */
  speed: number;
}

export interface InputSource {
  device: InputDevice;
  /** Called once per physics tick with the fixed dt. Returns the processed (smoothed) input. */
  sample(dt: number, ctx: SampleContext): DriverInput;
  /** performance.now() of the last real user action on this device (0 = never) */
  lastActivity(): number;
  dispose(): void;
}

export const NO_INPUT: DriverInput = { steer: 0, throttle: 0, brake: 0 };

/**
 * Speed-sensitive steering authority for digital / coarse devices, so keyboard & phone players
 * are not flicking 25° of lock at 100 km/h. Recorded inputs are AFTER this assist, so replays stay exact.
 */
export function steerAuthority(speed: number): number {
  return Math.max(0.3, 1 / (1 + (speed / 18) ** 2));
}

export function approach(cur: number, target: number, rateIn: number, rateOut: number, dt: number) {
  const towardZero = Math.abs(target) < Math.abs(cur) || Math.sign(target) !== Math.sign(cur);
  const rate = towardZero ? rateOut : rateIn;
  const max = rate * dt;
  return cur + Math.max(-max, Math.min(max, target - cur));
}

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
