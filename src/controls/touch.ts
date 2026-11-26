import { approach, clamp, steerAuthority, type DriverInput, type InputSource } from './types';

/**
 * Shared raw state written by the on-screen <TouchControls/> and by the tilt sensor,
 * read once per physics tick by the touch / tilt input sources.
 */
export const touchState = {
  /** -1..1 from the on-screen steering pad (+ = left) */
  steer: 0,
  throttle: false,
  brake: false,
  last: 0,
  /** tilt */
  tiltEnabled: false,
  tiltSteer: 0,
  tiltLast: 0,
};

const RATES = { pedalIn: 6, pedalOut: 10, steerIn: 6, steerOut: 8 };

export function createTouchInput(): InputSource {
  const s: DriverInput = { steer: 0, throttle: 0, brake: 0 };
  return {
    device: 'touch',
    sample(dt, ctx) {
      const target = clamp(touchState.steer, -1, 1) * steerAuthority(ctx.speed);
      s.steer = approach(s.steer, target, RATES.steerIn, RATES.steerOut, dt);
      s.throttle = approach(s.throttle, touchState.throttle ? 1 : 0, RATES.pedalIn, RATES.pedalOut, dt);
      s.brake = approach(s.brake, touchState.brake ? 1 : 0, RATES.pedalIn, RATES.pedalOut, dt);
      return { ...s };
    },
    lastActivity: () => touchState.last,
    dispose() {},
  };
}

/** Tilt steering uses the phone like a wheel; pedals still come from the on-screen buttons. */
export function createTiltInput(): InputSource {
  const s: DriverInput = { steer: 0, throttle: 0, brake: 0 };
  return {
    device: 'tilt',
    sample(dt, ctx) {
      const target = clamp(touchState.tiltSteer, -1, 1) * steerAuthority(ctx.speed);
      s.steer = approach(s.steer, target, 8, 8, dt);
      s.throttle = approach(s.throttle, touchState.throttle ? 1 : 0, RATES.pedalIn, RATES.pedalOut, dt);
      s.brake = approach(s.brake, touchState.brake ? 1 : 0, RATES.pedalIn, RATES.pedalOut, dt);
      return { ...s };
    },
    // tilt wins over touch whenever it is enabled and pedals are being used
    lastActivity: () => (touchState.tiltEnabled ? Math.max(touchState.tiltLast, touchState.last) + 1 : 0),
    dispose() {},
  };
}

const TILT_RANGE_DEG = 35;
let tiltCenter = 0;
let tiltHandler: ((e: DeviceOrientationEvent) => void) | null = null;

function rawTilt(e: DeviceOrientationEvent): number {
  const angle = (screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0) as number;
  // Landscape: the phone is held like a steering wheel, rotation shows up in beta.
  if (angle === 90) return -(e.beta ?? 0);
  if (angle === 270 || angle === -90) return e.beta ?? 0;
  return -(e.gamma ?? 0); // portrait fallback
}

/** Must be called from a user gesture (iOS permission prompt). Returns false if denied/unsupported. */
export async function enableTilt(): Promise<boolean> {
  if (typeof DeviceOrientationEvent === 'undefined') return false;
  const D = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<'granted' | 'denied'> };
  if (typeof D.requestPermission === 'function') {
    try {
      if ((await D.requestPermission()) !== 'granted') return false;
    } catch {
      return false;
    }
  }
  let calibrated = false;
  tiltHandler = (e) => {
    const raw = rawTilt(e);
    if (!calibrated) {
      tiltCenter = raw;
      calibrated = true;
    }
    touchState.tiltSteer = clamp((raw - tiltCenter) / TILT_RANGE_DEG, -1, 1);
    touchState.tiltLast = performance.now();
  };
  window.addEventListener('deviceorientation', tiltHandler);
  touchState.tiltEnabled = true;
  return true;
}

export function disableTilt() {
  if (tiltHandler) window.removeEventListener('deviceorientation', tiltHandler);
  tiltHandler = null;
  touchState.tiltEnabled = false;
  touchState.tiltSteer = 0;
}

/** Re-center tilt on the current phone position. */
export function recenterTilt() {
  tiltCenter += touchState.tiltSteer * TILT_RANGE_DEG;
  touchState.tiltSteer = 0;
}
