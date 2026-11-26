import { describe, expect, it } from 'vitest';
import { DEFAULT_CONDITIONS } from '../env/conditions';
import { AUTOCROSS } from '../rules/fsConfig';
import { createSim } from '../sim/simulation';
import { DEFAULT_CAR } from '../vehicle/defaultCar';
import { buildClosedTrack } from './builder';
import { generateProceduralTrack } from './procedural';
import { fitLapLength, validateClosedTrack } from './validate';

describe('closed track builder + validator', () => {
  it('generates valid procedural tracks deterministically', () => {
    const a = generateProceduralTrack(3);
    const b = generateProceduralTrack(3);
    expect(a.hash).toBe(b.hash);
    expect(a.cones.length).toBeGreaterThan(60);
    expect(a.closed).toBe(true);
    expect(a.cones.filter((c) => c.color === 'bigOrange')).toHaveLength(2);
  });

  it('rejects a tiny circle and explains why', () => {
    const circle = Array.from({ length: 8 }, (_, i) => ({ x: 3 * Math.cos((i / 8) * 2 * Math.PI), y: 3 * Math.sin((i / 8) * 2 * Math.PI) }));
    const r = validateClosedTrack(circle, 3);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/Lap length/);
    expect(r.errors.join(' ')).toMatch(/radius/);
  });

  it('rejects straights longer than the limit', () => {
    const rect = [
      { x: 0, y: 0 }, { x: 60, y: 0 }, { x: 120, y: 0 }, { x: 130, y: 15 },
      { x: 120, y: 30 }, { x: 60, y: 30 }, { x: 0, y: 30 }, { x: -10, y: 15 },
    ];
    const r = validateClosedTrack(rect, 3);
    expect(r.errors.join(' ')).toMatch(/straight/i);
  });

  it('fits lap length into the allowed range', () => {
    const big = Array.from({ length: 10 }, (_, i) => ({ x: 200 * Math.cos((i / 10) * 2 * Math.PI), y: 120 * Math.sin((i / 10) * 2 * Math.PI) }));
    const r = validateClosedTrack(fitLapLength(big), 3);
    expect(r.stats.lapLength).toBeGreaterThan(AUTOCROSS.lapLength[0]);
    expect(r.stats.lapLength).toBeLessThan(AUTOCROSS.lapLength[1]);
  });

  it('counts a lap when driving around a closed track with a simple follower', () => {
    const track = generateProceduralTrack(5);
    const sim = createSim({ track, vehicle: DEFAULT_CAR, seed: 1, conditions: DEFAULT_CONDITIONS });
    const cl = track.centerline;
    // pure-pursuit on the centerline at modest speed
    for (let t = 0; t < 200 * 120 && sim.run.status !== 'finished'; t++) {
      const c = sim.car;
      let best = 0;
      let bd = Infinity;
      cl.forEach((p, i) => {
        const d = Math.hypot(p.x - c.x, p.y - c.y);
        if (d < bd) { bd = d; best = i; }
      });
      const target = cl[(best + 6) % (cl.length - 1)];
      const ang = Math.atan2(target.y - c.y, target.x - c.x) - c.yaw;
      const err = Math.atan2(Math.sin(ang), Math.cos(ang));
      sim.step({ steer: Math.max(-1, Math.min(1, err * 2.5)), throttle: c.v < 7 ? 0.5 : 0, brake: 0 });
    }
    expect(sim.run.status).toBe('finished');
    expect(sim.run.lapTimes).toHaveLength(1);
    expect(sim.run.valid).toBe(true);
    expect(sim.run.coneHits).toBe(0);
  });

  it('builds from hand-made control points', () => {
    const t = buildClosedTrack({ name: 'Oval', width: 4, controlPoints: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 70, y: 25 }, { x: 50, y: 50 }, { x: 0, y: 50 }, { x: -20, y: 25 }] });
    expect(t.startPose.yaw).toBe(0);
    expect(t.boundaries.left.length).toBe(t.centerline.length);
  });
});
