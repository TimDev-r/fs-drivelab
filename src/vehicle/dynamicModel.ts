import type { DriverInput } from '../controls/types';
import type { TireParams, VehicleParams, VehicleState } from './types';

const G = 9.81;
const RHO = 1.2;
/** Below V_KIN the kinematic model is used, above V_DYN the dynamic one, blended between. */
const V_KIN = 1.5;
const V_DYN = 4.0;

/** Normalized Magic Formula: returns force / (mu * Fz) for slip angle alpha. */
export function magicFormula(alpha: number, t: TireParams): number {
  const ba = t.B * alpha;
  return Math.sin(t.C * Math.atan(ba - t.E * (ba - Math.atan(ba))));
}

export interface SurfaceSample {
  /** grip multiplier per axle (1 = dry asphalt) */
  front: number;
  rear: number;
  /** extra rolling resistance coefficient (grass etc.) */
  extraRolling: number;
}

export const ASPHALT: SurfaceSample = { front: 1, rear: 1, extraRolling: 0 };

/**
 * Dynamic bicycle model, single-track, with:
 *  - simplified Pacejka lateral tire model per axle, friction-ellipse coupling with longitudinal force
 *  - static + longitudinal load transfer, aero downforce with balance, aero drag, rolling resistance
 *  - power cap + motor force limit, front/rear drive split and brake balance
 *  - kinematic model blended in at low speed for numerical stability
 *
 * Pure function of (state, input, params, surface, dt) -> deterministic.
 */
export function stepDynamic(
  s: VehicleState,
  u: DriverInput,
  p: VehicleParams,
  surf: SurfaceSample,
  dt: number,
): VehicleState {
  // ---------------- steering actuator (rate limited)
  const target = u.steer * p.maxSteer;
  const maxD = p.maxSteerRate * dt;
  const delta = s.steerAngle + Math.max(-maxD, Math.min(maxD, target - s.steerAngle));

  const L = p.wheelbase;
  const lf = L * (1 - p.weightDistFront); // CG -> front axle
  const lr = L * p.weightDistFront; // CG -> rear axle
  const vx = s.v;
  const speed = Math.hypot(vx, s.vy);

  // ---------------- normal loads
  const down = 0.5 * RHO * p.clA * vx * vx;
  const transfer = (p.mass * s.ax * p.cgHeight) / L; // + when accelerating -> rear
  const fzF = Math.max(0, p.mass * G * p.weightDistFront + down * p.aeroBalanceFront - transfer);
  const fzR = Math.max(0, p.mass * G * (1 - p.weightDistFront) + down * (1 - p.aeroBalanceFront) + transfer);
  const muF = p.mu * surf.front;
  const muR = p.mu * surf.rear;

  // ---------------- longitudinal forces (per axle, before friction limit)
  const powerLimited = p.maxPower / Math.max(vx, 0.5);
  const drive = u.throttle * Math.min(p.maxDriveForce, powerLimited);
  const moving = vx > 1e-3;
  const brake = moving ? u.brake * p.maxBrakeForce : 0;
  let fxF = drive * p.driveSplitFront - brake * p.brakeBalanceFront;
  let fxR = drive * (1 - p.driveSplitFront) - brake * (1 - p.brakeBalanceFront);
  // friction limit on longitudinal force alone
  fxF = clampAbs(fxF, muF * fzF);
  fxR = clampAbs(fxR, muR * fzR);

  // ---------------- lateral forces (dynamic model)
  const vxSafe = Math.max(vx, V_KIN);
  const alphaF = delta - Math.atan2(s.vy + lf * s.yawRate, vxSafe);
  const alphaR = -Math.atan2(s.vy - lr * s.yawRate, vxSafe);
  // friction ellipse: remaining lateral capacity
  const capF = Math.sqrt(Math.max(0, 1 - (fxF / Math.max(muF * fzF, 1e-6)) ** 2));
  const capR = Math.sqrt(Math.max(0, 1 - (fxR / Math.max(muR * fzR, 1e-6)) ** 2));
  const fyF = muF * fzF * capF * magicFormula(alphaF, p.tire);
  const fyR = muR * fzR * capR * magicFormula(alphaR, p.tire);

  const drag = 0.5 * RHO * p.cdA * vx * vx;
  const roll = moving ? (p.rollingResistance + surf.extraRolling) * (fzF + fzR) : 0;

  const cd = Math.cos(delta);
  const sd = Math.sin(delta);
  const fxBody = fxR + fxF * cd - fyF * sd - drag - roll;
  const fyBody = fyR + fyF * cd + fxF * sd;
  const mz = lf * (fyF * cd + fxF * sd) - lr * fyR;

  // dynamic derivatives
  const axDyn = fxBody / p.mass;
  const vxDot = axDyn + s.vy * s.yawRate;
  const vyDot = fyBody / p.mass - vx * s.yawRate;
  const rDot = mz / p.iz;

  let vxN = vx + vxDot * dt;
  let vyN = s.vy + vyDot * dt;
  let rN = s.yawRate + rDot * dt;

  // ---------------- low-speed kinematic blend
  const w = Math.max(0, Math.min(1, (speed - V_KIN) / (V_DYN - V_KIN)));
  if (w < 1) {
    const vxK = Math.max(0, vx + axDyn * dt);
    const beta = Math.atan((lr / L) * Math.tan(delta));
    const vyK = vxK * Math.tan(beta);
    const rK = (vxK / L) * Math.tan(delta) * Math.cos(beta);
    vxN = w * vxN + (1 - w) * vxK;
    vyN = w * vyN + (1 - w) * vyK;
    rN = w * rN + (1 - w) * rK;
  }

  // no reverse driving: hold the car when stopped
  if (vxN <= 0) {
    vxN = 0;
    if (u.throttle === 0 || speed < 0.2) {
      vyN = 0;
      rN = 0;
    }
  }

  const yawN = s.yaw + rN * dt;
  const c = Math.cos(s.yaw + 0.5 * rN * dt);
  const sn = Math.sin(s.yaw + 0.5 * rN * dt);
  const vxM = 0.5 * (vx + vxN);
  const vyM = 0.5 * (s.vy + vyN);

  return {
    x: s.x + (vxM * c - vyM * sn) * dt,
    y: s.y + (vxM * sn + vyM * c) * dt,
    yaw: yawN,
    v: vxN,
    vy: vyN,
    yawRate: rN,
    steerAngle: delta,
    ax: (vxN - vx) / dt - s.vy * s.yawRate,
    ay: (vyN - s.vy) / dt + vx * s.yawRate,
    slipFront: alphaF,
    slipRear: alphaR,
    surfaceFront: surf.front,
    surfaceRear: surf.rear,
  };
}

function clampAbs(v: number, lim: number) {
  return Math.max(-lim, Math.min(lim, v));
}

export function initialState(x: number, y: number, yaw: number): VehicleState {
  return { x, y, yaw, v: 0, vy: 0, yawRate: 0, steerAngle: 0, ax: 0, ay: 0, slipFront: 0, slipRear: 0, surfaceFront: 1, surfaceRear: 1 };
}
