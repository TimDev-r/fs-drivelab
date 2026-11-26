import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock the Gemini transport: tests run without network / Firebase.
const calls: { prompt: string; system: string }[] = [];
let responses: unknown[] = [];
let configured = true;
vi.mock('./gemini', async (orig) => {
  const real = await orig<typeof import('./gemini')>();
  return {
    ...real,
    isGeminiConfigured: () => configured,
    geminiJson: vi.fn(async (req: { prompt: string; system: string }) => {
      calls.push(req);
      const r = responses.shift();
      if (r instanceof Error) throw r;
      return r;
    }),
  };
});

import { DEFAULT_CONDITIONS } from '../env/conditions';
import { createSim } from '../sim/simulation';
import { createRecorder } from '../telemetry/recorder';
import { createAccelerationTrack } from '../tracks/acceleration';
import { DEFAULT_CAR } from '../vehicle/defaultCar';
import { metaFromRecording } from '../analysis/pretag';
import { summarizeRun } from '../analysis/summary';
import { applyFilter, offlineFilter, searchRuns, tagRunWithGemini } from './curator';
import { designTrack } from './trackDesigner';
import { offlineTips } from '../coach';

const goodLoop = Array.from({ length: 12 }, (_, i) => {
  const a = (i / 12) * Math.PI * 2;
  return { x: 60 * Math.cos(a), y: 40 * Math.sin(a) + (i % 2 ? 4 : -4) };
});
const tinyLoop = Array.from({ length: 6 }, (_, i) => ({ x: 4 * Math.cos((i / 6) * 2 * Math.PI), y: 4 * Math.sin((i / 6) * 2 * Math.PI) }));

beforeEach(() => {
  calls.length = 0;
  responses = [];
  configured = true;
});

describe('Gemini track designer', () => {
  it('feeds validator errors back to Gemini and accepts the repaired design', async () => {
    // a figure-eight-ish self-crossing design first, then a valid oval
    const crossing = [{ x: 0, y: 0 }, { x: 40, y: 40 }, { x: 80, y: 0 }, { x: 40, y: -40 }, { x: 0, y: 0.5 }, { x: -40, y: 40 }, { x: -80, y: 0 }, { x: -40, y: -40 }];
    responses = [
      { name: 'Bad', description: 'x', width: 3.5, controlPoints: crossing },
      { name: 'Good', description: 'oval', width: 3.5, controlPoints: goodLoop },
    ];
    const seen: number[] = [];
    const res = await designTrack({ prompt: 'test', onAttempt: (a) => seen.push(a.n) });
    expect(seen).toEqual([1, 2]);
    expect(res.attempts[0].report.ok).toBe(false);
    expect(calls[1].prompt).toMatch(/FAILED validation/);
    expect(calls[1].prompt).toMatch(/apart|radius|Lap length/);
    expect(res.track?.name).toBe('Good');
    expect(res.track?.cones.length).toBeGreaterThan(50);
  });

  it('auto-scales a too-small design before validating', async () => {
    responses = [{ name: 'Small', description: '', width: 3, controlPoints: goodLoop.map((p) => ({ x: p.x / 5, y: p.y / 5 })) }];
    const res = await designTrack({ prompt: 'tiny' });
    expect(res.attempts[0].autoScaled).toBe(true);
    expect(res.track).not.toBeNull();
  });

  it('gives up after 3 invalid attempts', async () => {
    responses = [0, 1, 2].map(() => ({ name: 'Nope', description: '', width: 3, controlPoints: tinyLoop.slice(0, 3) }));
    const res = await designTrack({ prompt: 'x' });
    expect(res.track).toBeNull();
    expect(res.attempts).toHaveLength(3);
  });

  it('falls back to a valid procedural track when Gemini is not configured', async () => {
    configured = false;
    const res = await designTrack({ prompt: 'anything' });
    expect(res.source).toBe('offline');
    expect(res.track).not.toBeNull();
    expect(calls).toHaveLength(0);
  });
});

function accelRun(conditions = DEFAULT_CONDITIONS) {
  const sim = createSim({ track: createAccelerationTrack(), vehicle: DEFAULT_CAR, seed: 9, conditions });
  const rec = createRecorder(sim);
  for (let t = 0; t < 1400; t++) {
    const done = sim.run.status === 'finished';
    sim.step(rec.push({ steer: 0, throttle: done ? 0 : 1, brake: done ? 1 : 0 }));
    rec.afterStep(sim);
  }
  return rec.finish(sim, ['keyboard']);
}

describe('analysis, coach and curator', () => {
  it('summarises an acceleration run with sectors and 0-100', () => {
    const s = summarizeRun(accelRun());
    expect(s.sectorTimes).toHaveLength(3);
    expect(s.sectorTimes.reduce((a, b) => a + b, 0)).toBeCloseTo(s.rawTime!, 1);
    expect(s.zeroTo100).toBeGreaterThan(2);
    expect(s.fullThrottleFrac).toBeGreaterThan(0.9);
  });

  it('offline engineer always returns 1-3 tips', () => {
    const s = summarizeRun(accelRun());
    const out = offlineTips(s, null);
    expect(out.tips.length).toBeGreaterThan(0);
    expect(out.tips.length).toBeLessThanOrEqual(3);
  });

  it('pre-tags a clean full-throttle acceleration run', () => {
    const meta = metaFromRecording(accelRun());
    const tags = meta.tags.map((t) => t.tag);
    expect(tags).toContain('clean_run');
    expect(tags).toContain('full_send_launch');
  });

  it('merges Gemini tags with rule-based tags', async () => {
    const rec = accelRun();
    const meta = metaFromRecording(rec);
    responses = [{ summary: 'Perfect straight-line launch.', tags: [{ tag: 'smooth_driving', start: 0, end: 3 }] }];
    const out = await tagRunWithGemini(meta, rec);
    expect(out.geminiTagged).toBe(true);
    expect(out.tags.filter((t) => t.source === 'gemini')).toHaveLength(1);
    expect(out.tags.filter((t) => t.source === 'rules').length).toBe(meta.tags.length);
    expect(calls[0].prompt.length).toBeLessThan(60_000);
  });

  it('search: Gemini filter is applied; offline keyword fallback works', async () => {
    const m = metaFromRecording(accelRun());
    const dnf = { ...m, runId: 'x', valid: false, tags: [{ tag: 'off_track_recovery', start: 1, end: 2, source: 'rules' as const }] };
    responses = [{ tagsAny: ['off_track_recovery'], explanation: 'recoveries' }];
    const r = await searchRuns('recoveries', [m, dnf]);
    expect(r.source).toBe('gemini');
    expect(r.results.map((x) => x.runId)).toEqual(['x']);
    responses = [new Error('quota')];
    const r2 = await searchRuns('clean runs', [m, dnf]);
    expect(r2.source).toBe('offline');
    expect(r2.results.map((x) => x.runId)).toEqual([m.runId]);
    expect(applyFilter([m, dnf], offlineFilter('valid', [m, dnf]))).toHaveLength(1);

    const wetDusk = metaFromRecording(
      accelRun({ ...DEFAULT_CONDITIONS, timeOfDay: 20.0, precipitation: 'heavy', trackWetness: 0.9, cloudCover: 0.95 }),
    );
    expect(wetDusk.tags.map((t) => t.tag)).toContain('wet_conditions');
    expect(wetDusk.tags.map((t) => t.tag)).toContain('low_light');
    expect(applyFilter([m, wetDusk], offlineFilter('wet runs at dusk', [m, wetDusk])).map((x) => x.runId)).toEqual([
      wetDusk.runId,
    ]);
  });
});
