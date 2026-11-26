import { describe, expect, it } from 'vitest';
import type { DriverInput } from '../controls/types';
import {
  conditionsHash,
  DEFAULT_CONDITIONS,
  randomConditions,
  sunPosition,
} from '../env/conditions';
import { ACCELERATION, MAX_CONE_SPACING_STRAIGHT, PENALTY } from '../rules/fsConfig';
import { createRecorder, replayInto } from '../telemetry/recorder';
import { createAccelerationTrack } from '../tracks/acceleration';
import { DEFAULT_CAR } from '../vehicle/defaultCar';
import { createRng } from './prng';
import { createSim } from './simulation';

const track = createAccelerationTrack();

describe('acceleration track', () => {
  it('has start and finish 75 m apart', () => {
    const s = track.timingLines.find((l) => l.kind === 'start')!;
    const f = track.timingLines.find((l) => l.kind === 'finish')!;
    expect(f.a.x - s.a.x).toBeCloseTo(ACCELERATION.length);
  });
  it('keeps boundary cone spacing within the limit', () => {
    for (const color of ['blue', 'yellow'] as const) {
      const xs = track.cones.filter((c) => c.color === color).map((c) => c.x).sort((a, b) => a - b);
      for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeLessThanOrEqual(MAX_CONE_SPACING_STRAIGHT + 1e-9);
    }
  });
  it('puts blue on the left (+y) and yellow on the right (-y)', () => {
    expect(track.cones.filter((c) => c.color === 'blue').every((c) => c.y > 0)).toBe(true);
    expect(track.cones.filter((c) => c.color === 'yellow').every((c) => c.y < 0)).toBe(true);
  });
});

function scriptedInput(tick: number): DriverInput {
  // full throttle, small steering wobble, brake after ~6 s
  return {
    steer: 0.02 * Math.sin(tick / 50),
    throttle: tick < 1200 ? 1 : 0,
    brake: tick < 1200 ? 0 : 1,
  };
}

describe('simulation', () => {
  it('times a straight full-throttle run and finishes clean', () => {
    const sim = createSim({ track, vehicle: DEFAULT_CAR, seed: 1, conditions: DEFAULT_CONDITIONS });
    for (let t = 0; t < 2000; t++) {
      const done = sim.run.status === 'finished';
      sim.step({ steer: 0, throttle: done ? 0 : 1, brake: done ? 1 : 0 });
    }
    // car must stop inside the braking zone
    expect(sim.car.v).toBe(0);
    expect(sim.car.x).toBeLessThan(ACCELERATION.length + ACCELERATION.brakingZoneLength);
    expect(sim.run.status).toBe('finished');
    const time = sim.totalTime()!;
    // plausible FS acceleration times are ~3.5–5 s
    expect(time).toBeGreaterThan(3);
    expect(time).toBeLessThan(6);
    expect(sim.run.coneHits).toBe(0);
    expect(sim.run.valid).toBe(true);
  });

  it('adds DOO penalties when hitting cones', () => {
    const sim = createSim({ track, vehicle: DEFAULT_CAR, seed: 1, conditions: DEFAULT_CONDITIONS });
    for (let t = 0; t < 1500; t++) sim.step({ steer: t > 200 && t < 260 ? 1 : 0, throttle: 1, brake: 0 });
    expect(sim.run.coneHits).toBeGreaterThan(0);
    if (sim.run.status === 'finished') {
      const raw = sim.run.finishTime! - sim.run.startTime!;
      expect(sim.totalTime()! - raw).toBeCloseTo(sim.run.coneHits * PENALTY.coneDownOrOut);
    }
  });

  it('is deterministic: replaying a recording reproduces the run bit-exactly', () => {
    const a = createSim({ track, vehicle: DEFAULT_CAR, seed: 42, conditions: DEFAULT_CONDITIONS });
    const rec = createRecorder(a);
    for (let t = 0; t < 2000; t++) {
      a.step(rec.push(scriptedInput(t)));
      rec.afterStep(a);
    }
    const recording = rec.finish(a, ['keyboard']);
    expect(recording.states.length).toBe((2000 / 4) * 17);
    expect(recording.header.conditions).toEqual(DEFAULT_CONDITIONS);
    expect(recording.header.conditionsHash).toBe(conditionsHash(DEFAULT_CONDITIONS));

    const b = createSim({
      track,
      vehicle: DEFAULT_CAR,
      seed: recording.header.seed,
      conditions: recording.header.conditions,
    });
    replayInto(b, recording);

    expect(b.tick).toBe(a.tick);
    expect(b.car).toEqual(a.car);
    expect(b.run).toEqual(a.run);
    expect(b.events).toEqual(a.events);
    expect(b.cones).toEqual(a.cones);
  });

  it('reduces achievable lateral acceleration by 30-50% on standing water (wetness 1)', () => {
    const measureMaxLatG = (wetness: number) => {
      const sim = createSim({
        track,
        vehicle: DEFAULT_CAR,
        seed: 7,
        conditions: { ...DEFAULT_CONDITIONS, trackWetness: wetness },
      });
      // Place car on the wide paved pad moving at 15 m/s
      sim.car = { ...sim.car, x: 35, y: 0, v: 15 };
      let maxAy = 0;
      for (let i = 0; i < 400; i++) {
        const throttle = sim.car.v < 15 ? 0.45 : 0;
        sim.step({ steer: 0.65, throttle, brake: 0 });
        if (i > 120 && sim.car.surfaceFront > 0.4) {
          maxAy = Math.max(maxAy, Math.abs(sim.car.ay));
        }
      }
      return maxAy / 9.81;
    };

    const dryG = measureMaxLatG(0);
    const wetG = measureMaxLatG(1);
    const reduction = (dryG - wetG) / dryG;
    expect(reduction).toBeGreaterThanOrEqual(0.3);
    expect(reduction).toBeLessThanOrEqual(0.5);
  });
});

describe('conditions', () => {
  it('computes plausible sun elevation at noon vs night at latitude 48.2', () => {
    const noon = sunPosition({ timeOfDay: 13, dayOfYear: 172, latitudeDeg: 48.2 });
    const night = sunPosition({ timeOfDay: 23, dayOfYear: 172, latitudeDeg: 48.2 });
    expect(noon.elevationDeg).toBeGreaterThan(50);
    expect(night.elevationDeg).toBeLessThan(0);
  });

  it('randomConditions is deterministic and returns internally consistent weather', () => {
    const a = randomConditions(createRng(12345));
    const b = randomConditions(createRng(12345));
    expect(a).toEqual(b);

    for (let seed = 1; seed <= 80; seed++) {
      const c = randomConditions(createRng(seed));
      expect(c.timeOfDay).toBeGreaterThanOrEqual(0);
      expect(c.timeOfDay).toBeLessThanOrEqual(24);
      expect(c.cloudCover).toBeGreaterThanOrEqual(0);
      expect(c.cloudCover).toBeLessThanOrEqual(1);
      expect(c.trackWetness).toBeGreaterThanOrEqual(0);
      expect(c.trackWetness).toBeLessThanOrEqual(1);
      expect(c.fogVisibilityM).toBeGreaterThan(50);
      if (c.precipitation !== 'none') {
        expect(c.cloudCover).toBeGreaterThanOrEqual(0.7);
        expect(c.trackWetness).toBeGreaterThanOrEqual(0.5);
      }
    }
  });
});
