import { createRng } from '../sim/prng';
import { buildClosedTrack } from './builder';
import type { Track, Vec2 } from './types';
import { fitLapLength, validateClosedTrack } from './validate';

/**
 * Seeded random autocross generator (no AI needed). Used for "random track", the daily challenge,
 * and as the offline fallback of the Gemini track designer. Always returns a rule-valid track.
 */
export function generateProceduralTrack(seed: number, opts: { name?: string; width?: number } = {}): Track {
  const width = opts.width ?? 3.5;
  for (let attempt = 0; attempt < 200; attempt++) {
    const rng = createRng(seed * 7919 + attempt);
    const n = 9 + Math.floor(rng.next() * 6);
    const pts: Vec2[] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rng.range(-0.18, 0.18);
      const r = rng.range(28, 60);
      pts.push({ x: Math.cos(a) * r * 1.3, y: Math.sin(a) * r });
    }
    const ctrl = fitLapLength(pts, rng.range(280, 420));
    if (validateClosedTrack(ctrl, width).ok) {
      return buildClosedTrack({ name: opts.name ?? `Random #${seed}`, controlPoints: ctrl, width, description: `Procedural track, seed ${seed}` });
    }
  }
  throw new Error('Could not generate a valid track');
}
