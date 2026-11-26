import { AUTOCROSS } from '../rules/fsConfig';
import { DEFAULT_CAR } from '../vehicle/defaultCar';
import { closedSpline, curvatureClosed, polylineLengthClosed, RESAMPLE } from './builder';
import type { Vec2 } from './types';

export interface ValidationReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
  stats: { lapLength: number; minRadius: number; longestStraight: number; minSeparation: number; width: number };
}

/** Centerline radius the car can actually drive (min turning radius + margin) and the FS hairpin rule. */
export function minCenterRadius(width: number) {
  const carMin = DEFAULT_CAR.wheelbase / Math.tan(DEFAULT_CAR.maxSteer) + 0.8;
  const rule = AUTOCROSS.minHairpinOuterDiameter / 2 - width / 2;
  return Math.max(carMin, rule);
}

/**
 * Checks a closed-track design against the FS autocross/trackdrive layout rules (fsConfig.ts).
 * Errors are phrased so they can be fed straight back to Gemini for a repair attempt.
 */
export function validateClosedTrack(controlPoints: Vec2[], width: number): ValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (controlPoints.length < 4) {
    return { ok: false, errors: ['Need at least 4 control points.'], warnings, stats: { lapLength: 0, minRadius: 0, longestStraight: 0, minSeparation: 0, width } };
  }
  const c = closedSpline(controlPoints);
  const k = curvatureClosed(c);
  const n = c.length;
  const lapLength = polylineLengthClosed(c);

  if (width < AUTOCROSS.minTrackWidth) errors.push(`Track width ${width.toFixed(1)} m is below the minimum ${AUTOCROSS.minTrackWidth} m.`);
  const [minL, maxL] = AUTOCROSS.lapLength;
  if (lapLength < minL || lapLength > maxL) errors.push(`Lap length is ${lapLength.toFixed(0)} m; it must be between ${minL} and ${maxL} m.`);

  // tightest corner
  let maxK = 0;
  let maxKAt = 0;
  k.forEach((v, i) => {
    if (Math.abs(v) > maxK) {
      maxK = Math.abs(v);
      maxKAt = i;
    }
  });
  const minRadius = maxK > 0 ? 1 / maxK : Infinity;
  const rMin = minCenterRadius(width);
  if (minRadius < rMin) {
    const p = c[maxKAt];
    errors.push(`Corner near (${p.x.toFixed(0)}, ${p.y.toFixed(0)}) has centerline radius ${minRadius.toFixed(1)} m; minimum is ${rMin.toFixed(1)} m (hairpin rule / car turning circle). Open it up.`);
  }

  // longest straight
  let longest = 0;
  for (let i = 0; i < n; i++) {
    let len = 0;
    while (len < n && Math.abs(k[(i + len) % n]) < 1 / 100) len++;
    longest = Math.max(longest, len * RESAMPLE);
  }
  if (longest > AUTOCROSS.maxStraight) errors.push(`Longest straight is ${longest.toFixed(0)} m; the maximum is ${AUTOCROSS.maxStraight} m. Add a corner or chicane.`);

  // self-intersection / sections too close to each other
  const minSep = width + 2;
  const skip = Math.ceil((3 * width + 6) / RESAMPLE);
  let minSeparation = Infinity;
  let worst: [Vec2, Vec2] | null = null;
  for (let i = 0; i < n; i += 2) {
    for (let j = i + skip; j < n; j += 2) {
      if (n - (j - i) < skip) continue;
      const d = Math.hypot(c[i].x - c[j].x, c[i].y - c[j].y);
      if (d < minSeparation) {
        minSeparation = d;
        worst = [c[i], c[j]];
      }
    }
  }
  if (minSeparation < minSep && worst) {
    errors.push(
      `Track sections near (${worst[0].x.toFixed(0)}, ${worst[0].y.toFixed(0)}) and (${worst[1].x.toFixed(0)}, ${worst[1].y.toFixed(0)}) are only ${minSeparation.toFixed(1)} m apart (need ≥ ${minSep.toFixed(1)} m, no crossings).`,
    );
  }

  const wideTurns = k.filter((v) => Math.abs(v) > 1 / 100 && Math.abs(v) < 2 / AUTOCROSS.maxConstantTurnDiameter).length;
  if (wideTurns * RESAMPLE > 60) warnings.push('Long sweeping sections are wider than the constant-turn guideline; consider tightening them.');

  return { ok: errors.length === 0, errors, warnings, stats: { lapLength, minRadius, longestStraight: longest, minSeparation, width } };
}

/** Uniformly scales control points about their centroid so the lap length lands inside the allowed range. */
export function fitLapLength(controlPoints: Vec2[], target?: number): Vec2[] {
  const [minL, maxL] = AUTOCROSS.lapLength;
  const goal = target ?? (minL + maxL) / 2;
  const len = polylineLengthClosed(closedSpline(controlPoints, 1));
  if (len >= minL && len <= maxL && target === undefined) return controlPoints;
  const s = goal / len;
  const cx = controlPoints.reduce((a, p) => a + p.x, 0) / controlPoints.length;
  const cy = controlPoints.reduce((a, p) => a + p.y, 0) / controlPoints.length;
  return controlPoints.map((p) => ({ x: cx + (p.x - cx) * s, y: cy + (p.y - cy) * s }));
}
