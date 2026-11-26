import type { DriverInput } from '../controls/types';
import { gripScale, type Conditions } from '../env/conditions';
import { CONE, PENALTY, SIM } from '../rules/fsConfig';
import type { Cone, TimingLine, Track, Vec2 } from '../tracks/types';
import { initialState, stepDynamic, type SurfaceSample } from '../vehicle/dynamicModel';
import type { VehicleParams, VehicleState } from '../vehicle/types';
import { cumulativeLength, isInsideTrack, pointInPolygon, progressAlong, segmentCrossing } from './geometry';
import { createRng, type Rng } from './prng';

export type RunStatus = 'staged' | 'running' | 'finished';

/** Grip outside the paved area (grass). */
export const GRASS = { grip: 0.55, extraRolling: 0.08 };
/** Laps shorter than this are ignored (protects against jitter on the line). */
const MIN_LAP_TIME = 3;

export interface ConeState extends Cone {
  down: boolean;
  /** displaced position + tip direction once knocked */
  dx: number;
  dy: number;
  tipYaw: number;
}

export type SimEvent =
  | { tick: number; type: 'start'; time: number }
  | { tick: number; type: 'lap'; time: number; lap: number; lapTime: number }
  | { tick: number; type: 'finish'; time: number }
  | { tick: number; type: 'coneHit'; coneId: number }
  | { tick: number; type: 'offTrackStart' }
  | { tick: number; type: 'offTrackEnd' };

export interface RunState {
  status: RunStatus;
  startTime: number | null;
  finishTime: number | null;
  lapTimes: number[];
  coneHits: number;
  offCourse: boolean;
  offTrackNow: boolean;
  valid: boolean;
}

export interface SimConfig {
  track: Track;
  vehicle: VehicleParams;
  seed: number;
  conditions: Conditions;
}

export interface Sim {
  readonly config: SimConfig;
  readonly dt: number;
  tick: number;
  /** sim time [s] = tick * dt */
  readonly time: number;
  car: VehicleState;
  prevCar: VehicleState;
  /** distance along the centerline + lateral offset (+ left) */
  progress: { s: number; lateral: number };
  cones: ConeState[];
  run: RunState;
  events: SimEvent[];
  rng: Rng;
  step(input: DriverInput): void;
  /** Raw time + penalties, or null if not finished. */
  totalTime(): number | null;
  /** Elapsed time of the current run (0 before start). */
  elapsed(): number;
}

function carPoint(s: VehicleState, lx: number, ly: number): Vec2 {
  const c = Math.cos(s.yaw);
  const sn = Math.sin(s.yaw);
  return { x: s.x + lx * c - ly * sn, y: s.y + lx * sn + ly * c };
}

/** Crossing fraction if the nose moved over the line in the driving direction. */
function crossForward(n0: Vec2, n1: Vec2, l: TimingLine): number | null {
  const f = segmentCrossing(n0, n1, l.a, l.b);
  if (f === null) return null;
  // forward normal of a line going right(a) -> left(b) is (dy, -dx)
  const nx = l.b.y - l.a.y;
  const ny = -(l.b.x - l.a.x);
  return (n1.x - n0.x) * nx + (n1.y - n0.y) * ny > 0 ? f : null;
}

export function createSim(config: SimConfig): Sim {
  const { track, vehicle } = config;
  const dt = SIM.dt;
  const sp = track.startPose;
  const back = vehicle.length / 2;
  const car = initialState(sp.x - back * Math.cos(sp.yaw), sp.y - back * Math.sin(sp.yaw), sp.yaw);
  const cones: ConeState[] = track.cones.map((c) => ({ ...c, down: false, dx: 0, dy: 0, tipYaw: 0 }));
  const startLine = track.timingLines.find((l) => l.kind === 'start' || l.kind === 'startFinish');
  const finishLine = track.timingLines.find((l) => l.kind === 'finish' || l.kind === 'startFinish');
  const cum = cumulativeLength(track.centerline);
  const lf = vehicle.wheelbase * (1 - vehicle.weightDistFront);
  const lr = vehicle.wheelbase * vehicle.weightDistFront;
  const ht = vehicle.trackWidth / 2;

  const condGrip = gripScale(config.conditions);
  const wetGrass = config.conditions.trackWetness >= 0.3 ? 0.85 : 1.0;

  const surfaceAt = (s: VehicleState): SurfaceSample => {
    const onF = pointInPolygon(carPoint(s, lf, 0), track.paved);
    const onR = pointInPolygon(carPoint(s, -lr, 0), track.paved);
    const f = (onF ? 1 : GRASS.grip * wetGrass) * condGrip;
    const r = (onR ? 1 : GRASS.grip * wetGrass) * condGrip;
    return { front: f, rear: r, extraRolling: !onF || !onR ? GRASS.extraRolling : 0 };
  };

  let lastLineTime = -Infinity;

  const sim: Sim = {
    config,
    dt,
    tick: 0,
    get time() {
      return this.tick * dt;
    },
    car,
    prevCar: car,
    progress: progressAlong(car, track.centerline, cum),
    cones,
    run: {
      status: 'staged',
      startTime: null,
      finishTime: null,
      lapTimes: [],
      coneHits: 0,
      offCourse: false,
      offTrackNow: false,
      valid: true,
    },
    events: [],
    rng: createRng(config.seed),

    step(input) {
      const prev = this.car;
      const next = stepDynamic(prev, input, vehicle, surfaceAt(prev), dt);
      const t0 = this.tick * dt;
      this.prevCar = prev;
      this.car = next;
      this.tick++;
      this.progress = progressAlong(next, track.centerline, cum);

      // ---- timing (nose crossing, interpolated within the tick)
      const n0 = carPoint(prev, back, 0);
      const n1 = carPoint(next, back, 0);
      const r = this.run;
      if (r.status === 'staged' && startLine) {
        const f = crossForward(n0, n1, startLine);
        if (f !== null) {
          r.status = 'running';
          r.startTime = t0 + f * dt;
          lastLineTime = r.startTime;
          this.events.push({ tick: this.tick, type: 'start', time: r.startTime });
        }
      } else if (r.status === 'running' && finishLine) {
        const f = crossForward(n0, n1, finishLine);
        const t = t0 + (f ?? 0) * dt;
        if (f !== null && t - lastLineTime >= MIN_LAP_TIME) {
          const lapTime = t - lastLineTime;
          lastLineTime = t;
          r.lapTimes.push(lapTime);
          this.events.push({ tick: this.tick, type: 'lap', time: t, lap: r.lapTimes.length, lapTime });
          if (r.lapTimes.length >= track.laps) {
            r.status = 'finished';
            r.finishTime = t;
            this.events.push({ tick: this.tick, type: 'finish', time: t });
          }
        }
      }

      // ---- cone collisions (car body rectangle vs cone base radius)
      const c = Math.cos(next.yaw);
      const s = Math.sin(next.yaw);
      const hl = vehicle.length / 2;
      const hw = vehicle.width / 2;
      const speed = Math.hypot(next.v, next.vy);
      for (const cone of this.cones) {
        if (cone.down) continue;
        const rad = (cone.color === 'bigOrange' ? CONE.large.base : CONE.small.base) / 2;
        const rx = cone.x - next.x;
        const ry = cone.y - next.y;
        if (rx * rx + ry * ry > 9) continue; // broad phase
        const lx = rx * c + ry * s;
        const ly = -rx * s + ry * c;
        if (Math.abs(lx) <= hl + rad && Math.abs(ly) <= hw + rad) {
          cone.down = true;
          const push = 0.4 + 0.6 * Math.min(1, speed / 10);
          const side = Math.sign(ly || 1) * (0.2 + 0.3 * this.rng.next());
          cone.dx = push * c - side * s;
          cone.dy = push * s + side * c;
          cone.tipYaw = next.yaw + (this.rng.next() - 0.5);
          r.coneHits++;
          this.events.push({ tick: this.tick, type: 'coneHit', coneId: cone.id });
        }
      }

      // ---- off-track: all four wheels outside the boundaries
      const wheels = [carPoint(next, lf, ht), carPoint(next, lf, -ht), carPoint(next, -lr, ht), carPoint(next, -lr, -ht)];
      const outside = wheels.every((w) => !isInsideTrack(w, track.boundaries.left, track.boundaries.right));
      if (outside !== r.offTrackNow) {
        r.offTrackNow = outside;
        this.events.push({ tick: this.tick, type: outside ? 'offTrackStart' : 'offTrackEnd' });
        if (outside && r.status === 'running') {
          r.offCourse = true;
          if (PENALTY.offCourseIsDnf) r.valid = false;
        }
      }
    },

    totalTime() {
      const r = this.run;
      if (r.finishTime === null || r.startTime === null) return null;
      let pen = r.coneHits * PENALTY.coneDownOrOut;
      if (r.offCourse && !PENALTY.offCourseIsDnf) pen += PENALTY.offCourse;
      return r.finishTime - r.startTime + pen;
    },

    elapsed() {
      const r = this.run;
      if (r.startTime === null) return 0;
      return (r.finishTime ?? this.time) - r.startTime;
    },
  };
  return sim;
}
