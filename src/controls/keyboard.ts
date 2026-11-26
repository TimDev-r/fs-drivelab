import type { DriverInput, InputSource } from './types';

const RATES = {
  steerIn: 2.5, // full lock in 0.4 s
  steerOut: 5.0, // self-centering
  pedalIn: 5.0,
  pedalOut: 8.0,
};

function approach(cur: number, target: number, rateIn: number, rateOut: number, dt: number) {
  const towardZero = Math.abs(target) < Math.abs(cur) || Math.sign(target) !== Math.sign(cur);
  const rate = towardZero ? rateOut : rateIn;
  const d = target - cur;
  const max = rate * dt;
  return cur + Math.max(-max, Math.min(max, d));
}

/**
 * Keyboard input with ramping so digital keys produce analog-like signals.
 * Arrows or WASD. The smoothed values are what gets recorded, so replays are exact.
 */
export function createKeyboardInput(target: Window = window): InputSource {
  const down = new Set<string>();
  const onDown = (e: KeyboardEvent) => {
    down.add(e.code);
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  };
  const onUp = (e: KeyboardEvent) => down.delete(e.code);
  const onBlur = () => down.clear();
  target.addEventListener('keydown', onDown);
  target.addEventListener('keyup', onUp);
  target.addEventListener('blur', onBlur);

  const state: DriverInput = { steer: 0, throttle: 0, brake: 0 };
  const has = (...codes: string[]) => codes.some((c) => down.has(c));

  return {
    device: 'keyboard',
    sample(dt) {
      const left = has('ArrowLeft', 'KeyA');
      const right = has('ArrowRight', 'KeyD');
      const steerTarget = (left ? 1 : 0) - (right ? 1 : 0);
      state.steer = approach(state.steer, steerTarget, RATES.steerIn, RATES.steerOut, dt);
      state.throttle = approach(state.throttle, has('ArrowUp', 'KeyW') ? 1 : 0, RATES.pedalIn, RATES.pedalOut, dt);
      state.brake = approach(state.brake, has('ArrowDown', 'KeyS', 'Space') ? 1 : 0, RATES.pedalIn, RATES.pedalOut, dt);
      return { ...state };
    },
    dispose() {
      target.removeEventListener('keydown', onDown);
      target.removeEventListener('keyup', onUp);
      target.removeEventListener('blur', onBlur);
    },
  };
}
