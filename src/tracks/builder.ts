import { AUTOCROSS, MAX_CONE_SPACING_STRAIGHT } from '../rules/fsConfig';
import { fnv1a } from '../sim/prng';
import type { Cone, ConeColor, Discipline, Track, Vec2 } from './types';

/** Resample step for centerlines [m]. */
export const RESAMPLE = 0.5;

/** Closed centripetal Catmull-Rom spline through control points, resampled every `step` meters. */
export function closedSpline(ctrl: Vec2[], step = RESAMPLE): Vec2[] {
  const n = ctrl.length;
  const dense: Vec2[] = [];
  const P = (i: number) => ctrl[((i % n) + n) % n];
  for (let i = 0; i < n; i++) {
    const p0 = P(i - 1);
    const p1 = P(i);
    const p2 = P(i + 1);
    const p3 = P(i + 2);
    const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const k = Math.max(4, Math.ceil(segLen / 0.1));
    for (let j = 0; j < k; j++) dense.push(catmullRom(p0, p1, p2, p3, j / k));
  }
  return resampleClosed(dense, step);
}

function catmullRom(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  // centripetal parameterization (alpha = 0.5) avoids cusps and self-intersections
  const tj = (ti: number, a: Vec2, b: Vec2) => ti + Math.pow(Math.hypot(b.x - a.x, b.y - a.y), 0.5) + 1e-6;
  const t0 = 0;
  const t1 = tj(t0, p0, p1);
  const t2 = tj(t1, p1, p2);
  const t3 = tj(t2, p2, p3);
  const tt = t1 + (t2 - t1) * t;
  const lerp = (a: Vec2, b: Vec2, ta: number, tb: number) => {
    const w = (tt - ta) / (tb - ta);
    return { x: a.x + (b.x - a.x) * w, y: a.y + (b.y - a.y) * w };
  };
  const a1 = lerp(p0, p1, t0, t1);
  const a2 = lerp(p1, p2, t1, t2);
  const a3 = lerp(p2, p3, t2, t3);
  const b1 = lerp(a1, a2, t0, t2);
  const b2 = lerp(a2, a3, t1, t3);
  return lerp(b1, b2, t1, t2);
}

/** Resample a closed polyline at constant arc-length step. Output does NOT repeat the first point. */
export function resampleClosed(pts: Vec2[], step: number): Vec2[] {
  const loop = [...pts, pts[0]];
  const cum = [0];
  for (let i = 1; i < loop.length; i++) cum.push(cum[i - 1] + Math.hypot(loop[i].x - loop[i - 1].x, loop[i].y - loop[i - 1].y));
  const total = cum[cum.length - 1];
  const n = Math.max(8, Math.round(total / step));
  const out: Vec2[] = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const s = (i * total) / n;
    while (j < cum.length - 2 && cum[j + 1] < s) j++;
    const w = (s - cum[j]) / (cum[j + 1] - cum[j] || 1);
    out.push({ x: loop[j].x + (loop[j + 1].x - loop[j].x) * w, y: loop[j].y + (loop[j + 1].y - loop[j].y) * w });
  }
  return out;
}

/** Signed curvature at each point of a closed polyline (+ = turning left). */
export function curvatureClosed(pts: Vec2[]): number[] {
  const n = pts.length;
  return pts.map((_, i) => {
    const a = pts[(i - 2 + n) % n];
    const b = pts[i];
    const c = pts[(i + 2) % n];
    const abx = b.x - a.x, aby = b.y - a.y, bcx = c.x - b.x, bcy = c.y - b.y, acx = c.x - a.x, acy = c.y - a.y;
    const cross = abx * bcy - aby * bcx;
    const denom = Math.hypot(abx, aby) * Math.hypot(bcx, bcy) * Math.hypot(acx, acy);
    return denom === 0 ? 0 : (2 * cross) / denom;
  });
}

export function polylineLengthClosed(pts: Vec2[]): number {
  let L = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    L += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return L;
}

/** Signed area (+ = counter-clockwise). */
export function signedArea(pts: Vec2[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** Offsets a closed centerline: + = left. */
export function offsetClosed(pts: Vec2[], d: number): Vec2[] {
  const n = pts.length;
  return pts.map((p, i) => {
    const a = pts[(i - 1 + n) % n];
    const b = pts[(i + 1) % n];
    const tx = b.x - a.x;
    const ty = b.y - a.y;
    const l = Math.hypot(tx, ty) || 1;
    return { x: p.x - (ty / l) * d, y: p.y + (tx / l) * d };
  });
}

/** Places cones along a closed boundary with curvature-dependent spacing (tighter in corners). */
function conesAlong(boundary: Vec2[], curvature: number[], color: ConeColor, skip: (i: number) => boolean): Vec2[] {
  const out: Vec2[] = [];
  let acc = Infinity;
  for (let i = 0; i < boundary.length; i++) {
    const a = boundary[i];
    const b = boundary[(i + 1) % boundary.length];
    const k = Math.abs(curvature[i]);
    const radius = k > 1e-6 ? 1 / k : Infinity;
    const spacing = Math.max(2, Math.min(MAX_CONE_SPACING_STRAIGHT, radius * 0.35));
    if (acc >= spacing && !skip(i)) {
      out.push(a);
      acc = 0;
    }
    acc += Math.hypot(b.x - a.x, b.y - a.y);
  }
  void color;
  return out;
}

export interface ClosedTrackSpec {
  name: string;
  description?: string;
  controlPoints: Vec2[];
  width?: number;
  discipline?: Extract<Discipline, 'autocross' | 'trackdrive'>;
}

/**
 * Builds a closed cone track from control points:
 * spline -> centerline -> boundaries -> cones (blue left, yellow right) -> start/finish on the longest straight.
 * The track is re-oriented so the start is at the origin facing +x (nice for the camera + consistent datasets).
 */
export function buildClosedTrack(spec: ClosedTrackSpec): Track {
  const width = Math.max(spec.width ?? AUTOCROSS.minTrackWidth, AUTOCROSS.minTrackWidth);
  let center = closedSpline(spec.controlPoints);
  let curv = curvatureClosed(center);

  // ---- start/finish in the middle of the longest straight-ish section
  const straightK = 1 / 60;
  let bestLen = 0;
  let bestMid = 0;
  for (let i = 0; i < center.length; i++) {
    let len = 0;
    while (len < center.length && Math.abs(curv[(i + len) % center.length]) < straightK) len++;
    if (len > bestLen) {
      bestLen = len;
      bestMid = (i + Math.floor(len / 2)) % center.length;
    }
  }
  // rotate so the start index is 0, and transform so start is at origin heading +x
  center = [...center.slice(bestMid), ...center.slice(0, bestMid)];
  const p0 = center[0];
  const p1 = center[1];
  const h = Math.atan2(p1.y - p0.y, p1.x - p0.x);
  const cs = Math.cos(-h);
  const sn = Math.sin(-h);
  center = center.map((p) => ({ x: (p.x - p0.x) * cs - (p.y - p0.y) * sn, y: (p.x - p0.x) * sn + (p.y - p0.y) * cs }));
  curv = curvatureClosed(center);

  const half = width / 2;
  const left = offsetClosed(center, half);
  const right = offsetClosed(center, -half);
  const nearStart = (i: number) => i <= 2 || i >= center.length - 2; // keep the line clear for big orange cones

  const cones: Cone[] = [];
  const add = (p: Vec2, color: ConeColor) => cones.push({ id: cones.length, x: p.x, y: p.y, color });
  conesAlong(left, curv.map((k) => k / (1 - k * half)), 'blue', nearStart).forEach((p) => add(p, 'blue'));
  conesAlong(right, curv.map((k) => k / (1 + k * half)), 'yellow', nearStart).forEach((p) => add(p, 'yellow'));
  add({ x: 0, y: half + 0.3 }, 'bigOrange');
  add({ x: 0, y: -half - 0.3 }, 'bigOrange');

  const xs = center.map((p) => p.x);
  const ys = center.map((p) => p.y);
  const m = 20;
  const minX = Math.min(...xs) - m, maxX = Math.max(...xs) + m, minY = Math.min(...ys) - m, maxY = Math.max(...ys) + m;
  const discipline = spec.discipline ?? 'autocross';
  const geometry = { center: center.map((p) => [+p.x.toFixed(3), +p.y.toFixed(3)]), width, discipline };
  const hash = fnv1a(JSON.stringify(geometry));
  const close = (pts: Vec2[]) => [...pts, pts[0]];

  return {
    id: `gen-${hash}`,
    name: spec.name,
    description: spec.description,
    discipline,
    cones,
    timingLines: [{ kind: 'startFinish', a: { x: 0, y: -half }, b: { x: 0, y: half } }],
    laps: discipline === 'trackdrive' ? AUTOCROSS.trackdriveLaps : 1,
    closed: true,
    centerline: close(center),
    boundaries: { left: close(left), right: close(right) },
    paved: [
      { x: minX, y: maxY },
      { x: maxX, y: maxY },
      { x: maxX, y: minY },
      { x: minX, y: minY },
    ],
    // nose 3 m behind the start line on the centerline (last points of the loop)
    startPose: { x: -3, y: 0, yaw: 0 },
    hash,
  };
}
