/** Seeded PRNG (mulberry32). ALL randomness in the sim must come from here, never Math.random(). */
export function createRng(seed: number) {
  let a = seed >>> 0;
  return {
    /** float in [0, 1) */
    next(): number {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    range(min: number, max: number): number {
      return min + (max - min) * this.next();
    },
  };
}
export type Rng = ReturnType<typeof createRng>;

/** FNV-1a 32-bit hash of a string, returned as 8-char hex. Used for track / vehicle hashes. */
export function fnv1a(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}
