import { createRng, type Rng } from '../sim/prng';

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Deterministic, tileable 2D value noise field with periodic wrapping. */
export class TileableNoise {
  private readonly size: number;
  private readonly grid: Float32Array;

  constructor(seed: number, gridSize = 64) {
    this.size = gridSize;
    this.grid = new Float32Array(gridSize * gridSize);
    const rng: Rng = createRng(seed);
    for (let i = 0; i < this.grid.length; i++) {
      this.grid[i] = rng.next();
    }
  }

  private sampleGrid(ix: number, iy: number, period: number): number {
    const x = ((ix % period) + period) % period;
    const y = ((iy % period) + period) % period;
    return this.grid[(y % this.size) * this.size + (x % this.size)];
  }

  /** Value noise in [0, 1] that tiles cleanly at period [1..gridSize]. */
  value(u: number, v: number, period: number): number {
    const px = u * period;
    const py = v * period;
    const ix = Math.floor(px);
    const iy = Math.floor(py);
    const fx = fade(px - ix);
    const fy = fade(py - iy);
    const v00 = this.sampleGrid(ix, iy, period);
    const v10 = this.sampleGrid(ix + 1, iy, period);
    const v01 = this.sampleGrid(ix, iy + 1, period);
    const v11 = this.sampleGrid(ix + 1, iy + 1, period);
    return lerp(lerp(v00, v10, fx), lerp(v01, v11, fx), fy);
  }

  /** Multi-octave tileable fBm in [0, 1]. */
  fbm(u: number, v: number, basePeriod = 4, octaves = 4): number {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    let p = basePeriod;
    for (let o = 0; o < octaves; o++) {
      sum += amp * this.value(u, v, p);
      norm += amp;
      amp *= 0.5;
      p = Math.min(this.size, p * 2);
    }
    return sum / norm;
  }
}
