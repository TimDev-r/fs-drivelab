import { cumulativeLength, progressAlong } from '../sim/geometry';
import { channel, type RunRecording } from '../telemetry/recorder';
import { curvatureClosed } from '../tracks/builder';
import type { Track } from '../tracks/types';

export interface Corner {
  id: number;
  direction: 'left' | 'right';
  /** course distance from the start line [m] */
  sEntry: number;
  sApex: number;
  sExit: number;
  radius: number;
}

export interface CornerStats {
  id: number;
  direction: 'left' | 'right';
  radius: number;
  entrySpeedKmh: number;
  apexSpeedKmh: number;
  exitSpeedKmh: number;
  /** meters before corner entry where braking started (null = no braking) */
  brakeBeforeEntryM: number | null;
  /** meters after the apex where throttle > 50 % came back */
  throttleAfterApexM: number | null;
}

export interface LapSummary {
  runId: string;
  trackName: string;
  discipline: string;
  courseLengthM: number;
  valid: boolean;
  totalTime: number | null;
  rawTime: number | null;
  lapTimes: number[];
  coneHits: number;
  offCourse: boolean;
  sectorTimes: number[];
  sectorEndSpeedsKmh: number[];
  topSpeedKmh: number;
  avgSpeedKmh: number;
  /** s from first throttle to 100 km/h (null if never reached) */
  zeroTo100: number | null;
  /** fraction of analysed time at > 90 % throttle */
  fullThrottleFrac: number;
  /** fraction of time neither on throttle nor brake while moving */
  coastingFrac: number;
  /** total |steer change| per second; high = sawing at the wheel */
  steeringActivity: number;
  maxLateralOffsetM: number;
  corners: CornerStats[];
  devices: string[];
}

/** Distance of the start line from the beginning of the centerline. */
function startLineS(track: Track) {
  const line = track.timingLines.find((l) => l.kind === 'start' || l.kind === 'startFinish');
  if (!line) return 0;
  const mid = { x: (line.a.x + line.b.x) / 2, y: (line.a.y + line.b.y) / 2 };
  return progressAlong(mid, track.centerline, cumulativeLength(track.centerline)).s;
}

export function courseLength(track: Track) {
  const cum = cumulativeLength(track.centerline);
  if (track.closed) return cum[cum.length - 1];
  const fin = track.timingLines.find((l) => l.kind === 'finish');
  if (!fin) return cum[cum.length - 1];
  const mid = { x: (fin.a.x + fin.b.x) / 2, y: (fin.a.y + fin.b.y) / 2 };
  return progressAlong(mid, track.centerline, cum).s - startLineS(track);
}

/** Corners from centerline curvature (radius < 25 m), in course distance from the start line. */
export function findCorners(track: Track): Corner[] {
  if (!track.closed) return [];
  const pts = track.centerline.slice(0, -1);
  const k = curvatureClosed(pts);
  const cum = cumulativeLength(track.centerline);
  const corners: Corner[] = [];
  const thr = 1 / 25;
  let i = 0;
  while (i < pts.length) {
    if (Math.abs(k[i]) < thr) {
      i++;
      continue;
    }
    const sign = Math.sign(k[i]);
    const start = i;
    let apex = i;
    while (i < pts.length && Math.abs(k[i]) >= thr * 0.6 && Math.sign(k[i]) === sign) {
      if (Math.abs(k[i]) > Math.abs(k[apex])) apex = i;
      i++;
    }
    if (cum[i - 1] - cum[start] < 2) continue;
    corners.push({
      id: corners.length + 1,
      direction: sign > 0 ? 'left' : 'right',
      sEntry: cum[start],
      sApex: cum[apex],
      sExit: cum[i - 1],
      radius: 1 / Math.abs(k[apex]),
    });
  }
  return corners;
}

/** Summarises the timed part of a run (last completed lap for multi-lap runs). */
export function summarizeRun(rec: RunRecording): LapSummary {
  const track = rec.track;
  const t = channel(rec, 't');
  const sRaw = channel(rec, 's');
  const v = channel(rec, 'v');
  const thr = channel(rec, 'throttle');
  const brk = channel(rec, 'brake');
  const steer = channel(rec, 'steer');
  const lat = channel(rec, 'lateral');
  const L = courseLength(track);
  const s0 = startLineS(track);
  const total = cumulativeLength(track.centerline).at(-1)!;
  const sRel = sRaw.map((s) => (track.closed ? (((s - s0) % total) + total) % total : s - s0));

  // analysis window
  const startEv = rec.events.find((e) => e.type === 'start');
  const laps = rec.events.filter((e) => e.type === 'lap') as Extract<RunRecording['events'][number], { type: 'lap' }>[];
  let tA = startEv && startEv.type === 'start' ? startEv.time : t[0] ?? 0;
  let tB = laps.length ? laps[laps.length - 1].time : (t.at(-1) ?? 0);
  if (laps.length > 1) tA = laps[laps.length - 2].time;
  if (!laps.length && rec.result.status !== 'finished') tB = t.at(-1) ?? 0;
  const idx = t.map((_, i) => i).filter((i) => t[i] >= tA && t[i] <= tB);

  // sectors
  const nSec = 3;
  const sectorTimes: number[] = [];
  const sectorEndSpeeds: number[] = [];
  let prevT = tA;
  for (let k = 1; k <= nSec; k++) {
    const target = (k * L) / nSec;
    let hit: number | null = null;
    for (let j = 1; j < idx.length; j++) {
      const a = idx[j - 1];
      const b = idx[j];
      if (sRel[a] < target && sRel[b] >= target && sRel[b] - sRel[a] < L / 2) {
        const w = (target - sRel[a]) / (sRel[b] - sRel[a]);
        hit = t[a] + w * (t[b] - t[a]);
        sectorEndSpeeds.push((v[a] + w * (v[b] - v[a])) * 3.6);
        break;
      }
    }
    if (hit === null) {
      if (k === nSec && laps.length) {
        hit = tB;
        sectorEndSpeeds.push((v[idx.at(-1) ?? 0] ?? 0) * 3.6);
      } else break;
    }
    sectorTimes.push(hit - prevT);
    prevT = hit;
  }

  const vs = idx.map((i) => v[i]);
  const dur = Math.max(1e-6, tB - tA);
  const dt = idx.length > 1 ? t[idx[1]] - t[idx[0]] : 0.02;
  let steerAct = 0;
  for (let j = 1; j < idx.length; j++) steerAct += Math.abs(steer[idx[j]] - steer[idx[j - 1]]);

  // 0-100
  const firstThr = t.findIndex((_, i) => thr[i] > 0.5);
  let zeroTo100: number | null = null;
  if (firstThr >= 0) {
    const reach = v.findIndex((x, i) => i >= firstThr && x >= 100 / 3.6);
    if (reach >= 0) zeroTo100 = t[reach] - t[firstThr];
  }

  // corners
  const corners = findCorners(track).map<CornerStats>((c) => {
    const inRange = (a: number, b: number) => idx.filter((i) => sRel[i] >= a && sRel[i] <= b);
    const near = inRange(c.sEntry - 2, c.sExit + 2);
    const speedAt = (s: number) => {
      const i = idx.find((k) => sRel[k] >= s);
      return i === undefined ? 0 : v[i] * 3.6;
    };
    const apexSpeed = near.length ? Math.min(...near.map((i) => v[i])) * 3.6 : 0;
    // braking onset within 60 m before entry
    let brakeBefore: number | null = null;
    const approach = inRange(c.sEntry - 60, c.sApex);
    for (let j = 0; j < approach.length; j++) {
      const i = approach[j];
      if (brk[i] > 0.2 && (j === 0 || brk[approach[j - 1]] <= 0.2)) {
        brakeBefore = c.sEntry - sRel[i];
        break;
      }
    }
    let thrAfter: number | null = null;
    for (const i of inRange(c.sApex, c.sExit + 40)) {
      if (thr[i] > 0.5) {
        thrAfter = sRel[i] - c.sApex;
        break;
      }
    }
    return {
      id: c.id,
      direction: c.direction,
      radius: +c.radius.toFixed(1),
      entrySpeedKmh: +speedAt(c.sEntry).toFixed(1),
      apexSpeedKmh: +apexSpeed.toFixed(1),
      exitSpeedKmh: +speedAt(c.sExit + 10).toFixed(1),
      brakeBeforeEntryM: brakeBefore === null ? null : +brakeBefore.toFixed(1),
      throttleAfterApexM: thrAfter === null ? null : +thrAfter.toFixed(1),
    };
  });

  return {
    runId: rec.header.runId,
    trackName: track.name,
    discipline: track.discipline,
    courseLengthM: +L.toFixed(1),
    valid: rec.result.valid,
    totalTime: rec.result.totalTime,
    rawTime: rec.result.rawTime,
    lapTimes: rec.result.lapTimes,
    coneHits: rec.result.coneHits,
    offCourse: rec.result.offCourse,
    sectorTimes: sectorTimes.map((x) => +x.toFixed(3)),
    sectorEndSpeedsKmh: sectorEndSpeeds.map((x) => +x.toFixed(1)),
    topSpeedKmh: +(Math.max(0, ...vs) * 3.6).toFixed(1),
    avgSpeedKmh: +((L / dur) * 3.6).toFixed(1),
    zeroTo100: zeroTo100 === null ? null : +zeroTo100.toFixed(2),
    fullThrottleFrac: +(idx.filter((i) => thr[i] > 0.9).length / Math.max(1, idx.length)).toFixed(2),
    coastingFrac: +(idx.filter((i) => thr[i] < 0.1 && brk[i] < 0.1 && v[i] > 3).length / Math.max(1, idx.length)).toFixed(2),
    steeringActivity: +(steerAct / (idx.length * dt || 1)).toFixed(2),
    maxLateralOffsetM: +Math.max(0, ...idx.map((i) => Math.abs(lat[i]))).toFixed(2),
    corners,
    devices: rec.header.devices,
  };
}
