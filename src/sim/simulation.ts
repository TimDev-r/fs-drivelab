import type { DriverInput } from '../controls/types';
import { CONE, PENALTY, SIM } from '../rules/fsConfig';
import type { Cone, Track, Vec2 } from '../tracks/types';
import { stepKinematic } from '../vehicle/kinematicModel';
import type { VehicleParams, VehicleState } from '../vehicle/types';
import { isInsideTrack, segmentCrossing } from './geometry';
import { createRng, type Rng } from './prng';

export type RunStatus = 'staged' | 'running' | 'finished';

export interface ConeState extends Cone {
  down: boolean;
  /** displaced position + tip direction once knocked */
  dx: number;
  dy: number;
  tipYaw: number;
}

export type SimEvent =
  | { tick: number; type: 'start'; time: number }
  | { tick: number; type: 'finish'; time: number }
  | { tick: number; type: 'coneHit'; coneId: number }
  | { tick: number; type: 'offTrackStart' }
  | { tick: number; type: 'offTrackEnd' };

export interface RunState {
  status: RunStatus;
  startTime: number | null;
  finishTime: number | null;
  coneHits: number;
  offCourse: boolean;
  offTrackNow: boolean;
  valid: boolean;
}

export interface SimConfig {
  track: Track;
  vehicle: VehicleParams;
  seed: number;
}

export interface Sim {
  readonly config: SimConfig;
  readonly dt: number;
  tick: number;
  /** sim time [s] = tick * dt */
  readonly time: number;
  car: VehicleState;
  prevCar: VehicleState;
  cones: ConeState[];
  run: RunState;
  events: SimEvent[];
  rng: Rng;
  step(input: DriverInput): void;
  /** Raw time + penalties, or null if not finished. */
  totalTime(): number | null;
}

function initialCar(track: Track, p: VehicleParams): VehicleState {
  const { x, y, yaw } = track.startPose;
  // startPose is the nose; place the body center half a car length behind it
  const back = p.length / 2;
  return {
    x: x - back * Math.cos(yaw),
    y: y - back * Math.sin(yaw),
    yaw,
    v: 0,
    steerAngle: 0,
    yawRate: 0,
    ax: 0,
    ay: 0,
  };
}

function nose(s: VehicleState, p: VehicleParams): Vec2 {
  return { x: s.x + (p.length / 2) * Math.cos(s.yaw), y: s.y + (p.length / 2) * Math.sin(s.yaw) };
}

function wheels(s: VehicleState, p: VehicleParams): Vec2[] {
  const c = Math.cos(s.yaw);
  const sn = Math.sin(s.yaw);
  const hw = p.wheelbase / 2;
  const ht = p.trackWidth / 2;
  return [
    [hw, ht],
    [hw, -ht],
    [-hw, ht],
    [-hw, -ht],
  ].map(([lx, ly]) => ({ x: s.x + lx * c - ly * sn, y: s.y + lx * sn + ly * c }));
}

export function createSim(config: SimConfig): Sim {
  const { track, vehicle } = config;
  const dt = SIM.dt;
  const car = initialCar(track, vehicle);
  const cones: ConeState[] = track.cones.map((c) => ({ ...c, down: false, dx: 0, dy: 0, tipYaw: 0 }));
  const startLine = track.timingLines.find((l) => l.kind === 'start');
  const finishLine = track.timingLines.find((l) => l.kind === 'finish');

  const sim: Sim = {
    config,
    dt,
    tick: 0,
    get time() {
      return this.tick * dt;
    },
    car,
    prevCar: car,
    cones,
    run: {
      status: 'staged',
      startTime: null,
      finishTime: null,
      coneHits: 0,
      offCourse: false,
      offTrackNow: false,
      valid: true,
    },
    events: [],
    rng: createRng(config.seed),

    step(input) {
      const prev = this.car;
      const next = stepKinematic(prev, input, vehicle, dt);
      const t0 = this.tick * dt;
      this.prevCar = prev;
      this.car = next;
      this.tick++;

      // ---- timing lines (nose crossing, interpolated within the tick)
      const n0 = nose(prev, vehicle);
      const n1 = nose(next, vehicle);
      if (this.run.status === 'staged' && startLine) {
        const f = segmentCrossing(n0, n1, startLine.a, startLine.b);
        if (f !== null) {
          this.run.status = 'running';
          this.run.startTime = t0 + f * dt;
          this.events.push({ tick: this.tick, type: 'start', time: this.run.startTime });
        }
      } else if (this.run.status === 'running' && finishLine) {
        const f = segmentCrossing(n0, n1, finishLine.a, finishLine.b);
        if (f !== null) {
          this.run.status = 'finished';
          this.run.finishTime = t0 + f * dt;
          this.events.push({ tick: this.tick, type: 'finish', time: this.run.finishTime });
        }
      }

      // ---- cone collisions (car body rectangle vs cone base radius)
      const c = Math.cos(next.yaw);
      const s = Math.sin(next.yaw);
      const hl = vehicle.length / 2;
      const hwid = vehicle.width / 2;
      for (const cone of this.cones) {
        if (cone.down) continue;
        const r = (cone.color === 'bigOrange' ? CONE.large.base : CONE.small.base) / 2;
        const rx = cone.x - next.x;
        const ry = cone.y - next.y;
        const lx = rx * c + ry * s;
        const ly = -rx * s + ry * c;
        if (Math.abs(lx) <= hl + r && Math.abs(ly) <= hwid + r) {
          cone.down = true;
          // knock it along the car's heading, a bit sideways; deterministic jitter from the seeded rng
          const push = 0.4 + 0.6 * Math.min(1, next.v / 10);
          const side = Math.sign(ly) * (0.2 + 0.3 * this.rng.next());
          cone.dx = push * c - side * s;
          cone.dy = push * s + side * c;
          cone.tipYaw = next.yaw + (this.rng.next() - 0.5);
          this.run.coneHits++;
          this.events.push({ tick: this.tick, type: 'coneHit', coneId: cone.id });
        }
      }

      // ---- off-track: all four wheels outside the boundaries
      const outside = wheels(next, vehicle).every((w) => !isInsideTrack(w, track.boundaries.left, track.boundaries.right));
      if (outside !== this.run.offTrackNow) {
        this.run.offTrackNow = outside;
        this.events.push({ tick: this.tick, type: outside ? 'offTrackStart' : 'offTrackEnd' });
        if (outside && this.run.status === 'running') {
          this.run.offCourse = true;
          if (PENALTY.offCourseIsDnf) this.run.valid = false;
        }
      }
    },

    totalTime() {
      if (this.run.finishTime === null || this.run.startTime === null) return null;
      const raw = this.run.finishTime - this.run.startTime;
      let pen = this.run.coneHits * PENALTY.coneDownOrOut;
      if (this.run.offCourse && !PENALTY.offCourseIsDnf) pen += PENALTY.offCourse;
      return raw + pen;
    },
  };
  return sim;
}
