import { approach, steerAuthority, type DriverInput, type InputSource } from './types';

const RATES = { steerIn: 2.5, steerOut: 5.0, pedalIn: 5.0, pedalOut: 8.0 };
const KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyA', 'KeyD', 'KeyW', 'KeyS', 'Space'];

/**
 * Keyboard input with ramping so digital keys produce analog-like signals.
 * Arrows or WASD. The smoothed values are what gets recorded, so replays are exact.
 */
export function createKeyboardInput(target: Window = window): InputSource {
  const down = new Set<string>();
  let last = 0;
  const onDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (!KEYS.includes(e.code)) return;
    down.add(e.code);
    last = performance.now();
    e.preventDefault();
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
    sample(dt, ctx) {
      const steerTarget = ((has('ArrowLeft', 'KeyA') ? 1 : 0) - (has('ArrowRight', 'KeyD') ? 1 : 0)) * steerAuthority(ctx.speed);
      state.steer = approach(state.steer, steerTarget, RATES.steerIn, RATES.steerOut, dt);
      state.throttle = approach(state.throttle, has('ArrowUp', 'KeyW') ? 1 : 0, RATES.pedalIn, RATES.pedalOut, dt);
      state.brake = approach(state.brake, has('ArrowDown', 'KeyS', 'Space') ? 1 : 0, RATES.pedalIn, RATES.pedalOut, dt);
      return { ...state };
    },
    lastActivity: () => last,
    dispose() {
      target.removeEventListener('keydown', onDown);
      target.removeEventListener('keyup', onUp);
      target.removeEventListener('blur', onBlur);
    },
  };
}
