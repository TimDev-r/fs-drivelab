import { ACCELERATION, MAX_CONE_SPACING_STRAIGHT } from '../rules/fsConfig';
import { fnv1a } from '../sim/prng';
import type { Cone, ConeColor, Track, Vec2 } from './types';

export interface AccelerationOptions {
  length?: number;
  width?: number;
  brakingZoneLength?: number;
  spacing?: number;
}

/**
 * Builds a rule-compliant acceleration track.
 * Start line at x = 0, finish line at x = length, braking zone after it.
 * Big orange cones mark the start and finish lines on both sides.
 */
export function createAccelerationTrack(opts: AccelerationOptions = {}): Track {
  const length = opts.length ?? ACCELERATION.length;
  const width = opts.width ?? ACCELERATION.width;
  const braking = opts.brakingZoneLength ?? ACCELERATION.brakingZoneLength;
  const maxSpacing = opts.spacing ?? MAX_CONE_SPACING_STRAIGHT;
  const half = width / 2;

  const cones: Cone[] = [];
  const add = (x: number, y: number, color: ConeColor) => cones.push({ id: cones.length, x, y, color });

  const leadIn = 5;
  const n = Math.ceil(length / maxSpacing);
  const step = length / n;

  add(-leadIn, half, 'blue');
  add(-leadIn, -half, 'yellow');

  for (let i = 0; i <= n; i++) {
    const x = i * step;
    if (i === 0 || i === n) {
      add(x, half + 0.3, 'bigOrange');
      add(x, -half - 0.3, 'bigOrange');
    }
    add(x, half, 'blue');
    add(x, -half, 'yellow');
  }

  const nb = Math.ceil(braking / maxSpacing);
  const stepB = braking / nb;
  for (let i = 1; i <= nb; i++) {
    const x = length + i * stepB;
    add(x, half, 'orange');
    add(x, -half, 'orange');
  }
  add(length + braking, 0, 'orange');

  const end = length + braking;
  const left: Vec2[] = [{ x: -leadIn, y: half }, { x: end, y: half }];
  const right: Vec2[] = [{ x: -leadIn, y: -half }, { x: end, y: -half }];
  const centerline: Vec2[] = [{ x: -leadIn, y: 0 }, { x: end, y: 0 }];
  const paved: Vec2[] = [
    { x: -45, y: 20 },
    { x: end + 40, y: 20 },
    { x: end + 40, y: -20 },
    { x: -45, y: -20 },
  ];

  const geometry = { length, width, braking, maxSpacing, cones };
  return {
    id: `accel-${length}x${width}`,
    name: 'Acceleration',
    discipline: 'acceleration',
    cones,
    timingLines: [
      { kind: 'start', a: { x: 0, y: -half }, b: { x: 0, y: half } },
      { kind: 'finish', a: { x: length, y: -half }, b: { x: length, y: half } },
    ],
    laps: 1,
    closed: false,
    centerline,
    boundaries: { left, right },
    paved,
    startPose: { x: -ACCELERATION.stagingDistance, y: 0, yaw: 0 },
    hash: fnv1a(JSON.stringify(geometry)),
  };
}
