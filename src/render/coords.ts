/** Track frame (x fwd, y left, z up) -> three.js (x, y up, z). Left (+y) maps to -z. */
export const toThree = (x: number, y: number, h = 0): [number, number, number] => [x, h, -y];

/** Track-frame yaw -> three.js rotation about +y (same sign with this mapping). */
export const yawToThree = (yaw: number) => yaw;

export function lerpAngle(a: number, b: number, t: number) {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}
