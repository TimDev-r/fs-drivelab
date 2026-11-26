import { describe, expect, it } from 'vitest';
import { SIM } from '../rules/fsConfig';
import { DEFAULT_CAR, parseCarJson } from './defaultCar';
import { ASPHALT, initialState, stepDynamic } from './dynamicModel';

const dt = SIM.dt;
const G = 9.81;

describe('dynamic vehicle model', () => {
  it('accelerates 0-100 km/h in a plausible FS time (2-4 s)', () => {
    let s = initialState(0, 0, 0);
    let t = 0;
    while (s.v < 100 / 3.6 && t < 10) {
      s = stepDynamic(s, { steer: 0, throttle: 1, brake: 0 }, DEFAULT_CAR, ASPHALT, dt);
      t += dt;
    }
    expect(t).toBeGreaterThan(2.0);
    expect(t).toBeLessThan(4);
    expect(Math.abs(s.y)).toBeLessThan(1e-6);
  });

  it('reaches roughly 1.4-2.2 g lateral in steady cornering at 15 m/s', () => {
    let s = { ...initialState(0, 0, 0), v: 15 };
    let maxAy = 0;
    for (let i = 0; i < 4 * SIM.hz; i++) {
      // keep speed roughly constant with partial throttle
      const throttle = s.v < 15 ? 0.6 : 0;
      s = stepDynamic(s, { steer: 0.6, throttle, brake: 0 }, DEFAULT_CAR, ASPHALT, dt);
      if (i > SIM.hz) maxAy = Math.max(maxAy, Math.abs(s.v * s.yawRate));
    }
    expect(maxAy / G).toBeGreaterThan(1.2);
    expect(maxAy / G).toBeLessThan(2.3);
    expect(Number.isFinite(s.x)).toBe(true);
  });

  it('stays numerically stable under abusive inputs and stops when braking', () => {
    let s = initialState(0, 0, 0);
    for (let i = 0; i < 20 * SIM.hz; i++) {
      const phase = Math.floor(i / 300) % 4;
      const u =
        phase === 0
          ? { steer: 0, throttle: 1, brake: 0 }
          : phase === 1
            ? { steer: 1, throttle: 1, brake: 0 }
            : phase === 2
              ? { steer: -1, throttle: 0, brake: 1 }
              : { steer: 0.3 * Math.sin(i), throttle: 0.5, brake: 0 };
      s = stepDynamic(s, u, DEFAULT_CAR, ASPHALT, dt);
      expect(Number.isFinite(s.x + s.y + s.v + s.vy + s.yawRate)).toBe(true);
    }
    for (let i = 0; i < 10 * SIM.hz; i++) s = stepDynamic(s, { steer: 0, throttle: 0, brake: 1 }, DEFAULT_CAR, ASPHALT, dt);
    expect(s.v).toBe(0);
    expect(s.yawRate).toBe(0);
  });

  it('has less grip on grass', () => {
    const run = (grip: number) => {
      let s = { ...initialState(0, 0, 0), v: 15 };
      for (let i = 0; i < 2 * SIM.hz; i++) s = stepDynamic(s, { steer: 1, throttle: 0.5, brake: 0 }, DEFAULT_CAR, { front: grip, rear: grip, extraRolling: 0 }, dt);
      return Math.abs(s.yaw);
    };
    expect(run(0.55)).toBeLessThan(run(1));
  });

  it('parses and validates car JSON', () => {
    expect(parseCarJson('{"mass": 250}').mass).toBe(250);
    expect(() => parseCarJson('{"mass": -1}')).toThrow(/mass/);
    expect(() => parseCarJson('{"weightDistFront": 2}')).toThrow(/weightDistFront/);
  });
});
