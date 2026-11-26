import type { DriverInput } from '../controls/types';
import type { VehicleParams, VehicleState } from './types';

const G = 9.81;
const RHO = 1.2;

/**
 * PHASE 1 placeholder: kinematic bicycle model with a friction-circle-ish steering limit.
 * Phase 2 replaces this with a dynamic bicycle model + Pacejka tires running in a Web Worker.
 * Must stay a pure function of (state, input, params, dt) for determinism.
 */
export function stepKinematic(s: VehicleState, u: DriverInput, p: VehicleParams, dt: number): VehicleState {
  const v = s.v;

  // --- steering actuator: rate-limited towards target
  const target = u.steer * p.maxSteer;
  const maxDelta = p.maxSteerRate * dt;
  const steerAngle = s.steerAngle + Math.max(-maxDelta, Math.min(maxDelta, target - s.steerAngle));

  // --- longitudinal
  const downforce = 0.5 * RHO * p.clA * v * v;
  const normal = p.mass * G + downforce;
  const drive = u.throttle * Math.min(p.maxDriveAccel, p.maxPower / (p.mass * Math.max(v, 1)));
  const brake = u.brake * p.maxBrakeDecel;
  const drag = (0.5 * RHO * p.cdA * v * v) / p.mass;
  const roll = v > 0.01 ? (p.rollingResistance * normal) / p.mass : 0;
  let ax = drive - drag - roll - (v > 0.01 ? brake : 0);
  let vNext = v + ax * dt;
  if (vNext < 0) {
    vNext = 0; // no reverse in Phase 1
    ax = -v / dt;
  }

  // --- lateral: limit effective steering so lateral accel <= mu * normal / m
  const ayMax = (p.mu * normal) / p.mass;
  let delta = steerAngle;
  if (vNext > 0.5) {
    const deltaLimit = Math.atan((p.wheelbase * ayMax) / (vNext * vNext));
    delta = Math.max(-deltaLimit, Math.min(deltaLimit, delta));
  }
  const yawRate = (vNext / p.wheelbase) * Math.tan(delta);
  const ay = vNext * yawRate;

  const yaw = s.yaw + yawRate * dt;
  const vm = 0.5 * (v + vNext);
  const yawMid = s.yaw + 0.5 * yawRate * dt;
  return {
    x: s.x + vm * Math.cos(yawMid) * dt,
    y: s.y + vm * Math.sin(yawMid) * dt,
    yaw,
    v: vNext,
    steerAngle,
    yawRate,
    ax,
    ay,
  };
}
