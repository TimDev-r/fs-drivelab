import { conditionsLabel, DEFAULT_CONDITIONS, sunPosition } from '../env/conditions';
import { channel, type RunRecording } from '../telemetry/recorder';
import type { RunMeta, RunTag } from '../telemetry/runStore';

/** Shared tag vocabulary (rule-based pre-tagger + Gemini both use it). */
export const TAG_VOCAB = [
  'clean_run',
  'cone_strike',
  'off_track_recovery',
  'oversteer_correction',
  'spin',
  'understeer',
  'late_braking',
  'early_braking',
  'trail_braking',
  'hesitant_throttle',
  'full_send_launch',
  'sawing_steering',
  'wide_line',
  'tight_line',
  'smooth_driving',
  'wet_conditions',
  'low_light',
] as const;

const tag = (t: string, start: number, end: number, note?: string): RunTag => ({ tag: t, start: +start.toFixed(2), end: +end.toFixed(2), source: 'rules', note });

/**
 * Deterministic heuristic tagger. Runs instantly offline when a run is saved;
 * Gemini tagging adds richer, context-aware tags on top.
 */
export function pretagRun(rec: RunRecording): RunTag[] {
  const t = channel(rec, 't');
  const v = channel(rec, 'v');
  const vy = channel(rec, 'vy');
  const steer = channel(rec, 'steer');
  const slipF = channel(rec, 'slipFront');
  const slipR = channel(rec, 'slipRear');
  const thr = channel(rec, 'throttle');
  const yr = channel(rec, 'yawRate');
  const tags: RunTag[] = [];

  // events
  const evTime = (tick: number) => tick / rec.header.physicsHz;
  let offStart: number | null = null;
  for (const e of rec.events) {
    if (e.type === 'coneHit') tags.push(tag('cone_strike', evTime(e.tick) - 0.5, evTime(e.tick) + 0.5, `cone ${e.coneId}`));
    if (e.type === 'offTrackStart') offStart = evTime(e.tick);
    if (e.type === 'offTrackEnd' && offStart !== null) {
      tags.push(tag('off_track_recovery', offStart, evTime(e.tick)));
      offStart = null;
    }
  }

  // slip-based behaviour, merged into ranges
  const ranges = (pred: (i: number) => boolean, name: string, minDur = 0.2) => {
    let s: number | null = null;
    for (let i = 0; i < t.length; i++) {
      const on = pred(i);
      if (on && s === null) s = t[i];
      if ((!on || i === t.length - 1) && s !== null) {
        if (t[i] - s >= minDur) tags.push(tag(name, s, t[i]));
        s = null;
      }
    }
  };
  const fast = (i: number) => v[i] > 5;
  ranges((i) => fast(i) && Math.abs(vy[i]) / v[i] > 0.45, 'spin', 0.3);
  // countersteer: steering against the rotation while the rear slides more than the front
  ranges((i) => fast(i) && Math.abs(steer[i]) > 0.05 && Math.sign(steer[i]) !== Math.sign(yr[i]) && Math.abs(slipR[i]) > Math.abs(slipF[i]) + 0.03, 'oversteer_correction');
  ranges((i) => fast(i) && Math.abs(slipF[i]) > Math.abs(slipR[i]) + 0.06 && Math.abs(slipF[i]) > 0.12, 'understeer', 0.3);

  // sawing at the wheel: many sign changes per second
  let flips = 0;
  for (let i = 1; i < steer.length; i++) if (Math.sign(steer[i]) !== Math.sign(steer[i - 1]) && Math.abs(steer[i] - steer[i - 1]) > 0.1) flips++;
  const dur = (t.at(-1) ?? 0) - (t[0] ?? 0);
  if (dur > 3 && flips / dur > 1.2) tags.push(tag('sawing_steering', t[0], t.at(-1)!));

  // launch
  const first = thr.findIndex((x) => x > 0.9);
  if (first >= 0) {
    const reach = v.findIndex((x, i) => i >= first && x > 100 / 3.6);
    if (reach >= 0 && t[reach] - t[first] < 3.0) tags.push(tag('full_send_launch', t[first], t[reach]));
  }

  if (rec.result.status === 'finished' && rec.result.valid && rec.result.coneHits === 0) tags.push(tag('clean_run', t[0] ?? 0, t.at(-1) ?? 0));

  const cond = rec.header.conditions ?? DEFAULT_CONDITIONS;
  if (cond.trackWetness >= 0.3) tags.push(tag('wet_conditions', t[0] ?? 0, t.at(-1) ?? 0));
  if (sunPosition(cond).elevationDeg < 5) tags.push(tag('low_light', t[0] ?? 0, t.at(-1) ?? 0));

  return tags;
}

export function metaFromRecording(rec: RunRecording): RunMeta {
  const v = channel(rec, 'v');
  const t = channel(rec, 't');
  const cond = rec.header.conditions ?? DEFAULT_CONDITIONS;
  return {
    runId: rec.header.runId,
    trackId: rec.header.trackId,
    trackName: rec.header.trackName,
    trackHash: rec.header.trackHash,
    createdAt: rec.header.createdAt,
    devices: rec.header.devices,
    status: rec.result.status,
    valid: rec.result.valid,
    totalTime: rec.result.totalTime,
    rawTime: rec.result.rawTime,
    coneHits: rec.result.coneHits,
    offCourse: rec.result.offCourse,
    topSpeed: +(Math.max(0, ...v) * 3.6).toFixed(1),
    durationS: +((t.at(-1) ?? 0) - (t[0] ?? 0)).toFixed(1),
    tags: pretagRun(rec),
    geminiTagged: false,
    conditions: cond,
    conditionsLabel: conditionsLabel(cond),
  };
}
