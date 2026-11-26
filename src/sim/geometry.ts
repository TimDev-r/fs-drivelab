import type { Vec2 } from '../tracks/types';

/** Returns t in [0,1] along p0->p1 where it crosses segment a-b, or null if no crossing. */
export function segmentCrossing(p0: Vec2, p1: Vec2, a: Vec2, b: Vec2): number | null {
  const rx = p1.x - p0.x;
  const ry = p1.y - p0.y;
  const sx = b.x - a.x;
  const sy = b.y - a.y;
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-12) return null;
  const qpx = a.x - p0.x;
  const qpy = a.y - p0.y;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * ry - qpy * rx) / denom;
  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return t;
  return null;
}

/** Signed distance of p to the nearest segment of a polyline. Positive = left of the polyline direction. */
export function signedDistanceToPolyline(p: Vec2, poly: Vec2[]): number {
  let best = Infinity;
  let bestSigned = 0;
  for (let i = 0; i < poly.length - 1; i++) {
    const a = poly[i];
    const b = poly[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
    const cx = a.x + t * dx;
    const cy = a.y + t * dy;
    const d = Math.hypot(p.x - cx, p.y - cy);
    if (d < best) {
      best = d;
      const cross = dx * (p.y - a.y) - dy * (p.x - a.x);
      bestSigned = cross >= 0 ? d : -d;
    }
  }
  return bestSigned;
}

/** A point is on track if it is right of (or on) the left boundary and left of the right boundary. */
export function isInsideTrack(p: Vec2, left: Vec2[], right: Vec2[]): boolean {
  return signedDistanceToPolyline(p, left) <= 0 && signedDistanceToPolyline(p, right) >= 0;
}
