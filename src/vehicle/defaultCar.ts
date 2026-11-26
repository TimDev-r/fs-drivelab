import { fnv1a } from '../sim/prng';
import type { VehicleParams } from './types';

/**
 * Plausible Formula Student EV defaults. Replace with the team's real car (JSON import in Phase 2).
 */
export const DEFAULT_CAR: VehicleParams = {
  name: 'Generic FS EV',
  mass: 270, // ~200 kg car + 70 kg driver / DV hardware
  wheelbase: 1.53,
  trackWidth: 1.2,
  length: 2.9,
  width: 1.4,
  maxSteer: (25 * Math.PI) / 180,
  maxSteerRate: (120 * Math.PI) / 180,
  maxPower: 80_000,
  maxDriveAccel: 14, // ~1.4 g traction limit
  maxBrakeDecel: 16, // ~1.6 g
  mu: 1.5,
  cdA: 1.2,
  clA: 3.5,
  rollingResistance: 0.015,
};

export function vehicleHash(p: VehicleParams): string {
  return fnv1a(JSON.stringify(p));
}
