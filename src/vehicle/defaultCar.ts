import { fnv1a } from '../sim/prng';
import type { VehicleParams } from './types';

/**
 * Plausible Formula Student EV defaults. Replace with the team's real car (Car JSON import).
 */
export const DEFAULT_CAR: VehicleParams = {
  name: 'Generic FS EV (AWD)',
  mass: 270, // ~200 kg car + 70 kg driver / DV hardware
  iz: 110,
  wheelbase: 1.53,
  trackWidth: 1.2,
  weightDistFront: 0.47,
  cgHeight: 0.27,
  length: 2.9,
  width: 1.4,
  maxSteer: (25 * Math.PI) / 180,
  maxSteerRate: (120 * Math.PI) / 180,
  maxPower: 80_000,
  maxDriveForce: 4200,
  driveSplitFront: 0.4,
  maxBrakeForce: 6000,
  brakeBalanceFront: 0.6,
  mu: 1.5,
  tire: { B: 12, C: 1.6, E: 0.3 },
  cdA: 1.2,
  clA: 3.5,
  aeroBalanceFront: 0.45,
  rollingResistance: 0.015,
};

export function vehicleHash(p: VehicleParams): string {
  return fnv1a(JSON.stringify(p));
}

/** Validates/merges a user-supplied car JSON over the defaults. Throws with a readable message. */
export function parseCarJson(text: string): VehicleParams {
  const raw = JSON.parse(text) as Partial<VehicleParams>;
  const car = { ...DEFAULT_CAR, ...raw, tire: { ...DEFAULT_CAR.tire, ...(raw.tire ?? {}) } };
  const positive: (keyof VehicleParams)[] = ['mass', 'iz', 'wheelbase', 'trackWidth', 'cgHeight', 'length', 'width', 'maxSteer', 'maxPower', 'maxDriveForce', 'mu'];
  for (const k of positive) {
    const v = car[k];
    if (typeof v !== 'number' || !(v > 0)) throw new Error(`"${k}" must be a positive number`);
  }
  for (const k of ['weightDistFront', 'driveSplitFront', 'brakeBalanceFront', 'aeroBalanceFront'] as const) {
    if (car[k] < 0 || car[k] > 1) throw new Error(`"${k}" must be between 0 and 1`);
  }
  return car;
}
