import { describe, expect, it } from 'vitest';
import type { DriverInput } from '../controls/types';
import { ACCELERATION, MAX_CONE_SPACING_STRAIGHT, PENALTY } from '../rules/fsConfig';
import { createRecorder, replayInto } from '../telemetry/recorder';
import { createAccelerationTrack } from '../tracks/acceleration';
import { DEFAULT_CAR } from '../vehicle/defaultCar';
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
    const sim = createSim({ track, vehicle: DEFAULT_CAR, seed: 1 });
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
    const sim = createSim({ track, vehicle: DEFAULT_CAR, seed: 1 });
    for (let t = 0; t < 1500; t++) sim.step({ steer: t > 200 && t < 260 ? 1 : 0, throttle: 1, brake: 0 });
    expect(sim.run.coneHits).toBeGreaterThan(0);
    if (sim.run.status === 'finished') {
      const raw = sim.run.finishTime! - sim.run.startTime!;
      expect(sim.totalTime()! - raw).toBeCloseTo(sim.run.coneHits * PENALTY.coneDownOrOut);
    }
  });

  it('is deterministic: replaying a recording reproduces the run bit-exactly', () => {
    const a = createSim({ track, vehicle: DEFAULT_CAR, seed: 42 });
    const rec = createRecorder(a);
    for (let t = 0; t < 2000; t++) {
      a.step(rec.push(scriptedInput(t)));
      rec.afterStep(a);
    }
    const recording = rec.finish(a, ['keyboard']);
    expect(recording.states.length).toBe((2000 / 4) * 17);

    const b = createSim({ track, vehicle: DEFAULT_CAR, seed: recording.header.seed });
    replayInto(b, recording);

    expect(b.tick).toBe(a.tick);
    expect(b.car).toEqual(a.car);
    expect(b.run).toEqual(a.run);
    expect(b.events).toEqual(a.events);
    expect(b.cones).toEqual(a.cones);
  });
});
