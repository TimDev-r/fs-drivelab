/** Simplified Pacejka "Magic Formula" coefficients (normalized, peak = mu). */
export interface TireParams {
  B: number;
  C: number;
  E: number;
}

/** Vehicle parameters. Load your team's car via JSON (same shape). */
export interface VehicleParams {
  name: string;
  /** Total mass incl. driver / DV hardware [kg] */
  mass: number;
  /** Yaw inertia [kg m^2] */
  iz: number;
  wheelbase: number;
  trackWidth: number;
  /** Fraction of static weight on the front axle (0..1) */
  weightDistFront: number;
  cgHeight: number;
  /** Body footprint used for cone collisions [m] */
  length: number;
  width: number;
  /** Max road-wheel steering angle [rad] */
  maxSteer: number;
  /** Max steering rate at the wheels [rad/s] */
  maxSteerRate: number;
  /** Power cap [W] (EV class rule limit) */
  maxPower: number;
  /** Max total drive force at the wheels (motor torque limit) [N] */
  maxDriveForce: number;
  /** Fraction of drive force on the front axle (0 = RWD, ~0.5 = AWD) */
  driveSplitFront: number;
  /** Max total brake force [N] (tire-limited anyway) */
  maxBrakeForce: number;
  brakeBalanceFront: number;
  /** Peak tire-road friction on dry asphalt */
  mu: number;
  tire: TireParams;
  /** Aero: drag area Cd*A and downforce area Cl*A [m^2], fraction of downforce on front axle */
  cdA: number;
  clA: number;
  aeroBalanceFront: number;
  rollingResistance: number;
}

/** Physical state of the car. Reference point = CG (taken as the body's geometric center for rendering). */
export interface VehicleState {
  x: number;
  y: number;
  yaw: number;
  /** longitudinal speed in car frame [m/s] */
  v: number;
  /** lateral speed in car frame [m/s] (+ = left) */
  vy: number;
  yawRate: number;
  /** current road-wheel steering angle [rad] */
  steerAngle: number;
  /** accelerations in car frame [m/s^2] */
  ax: number;
  ay: number;
  /** slip angles [rad] (telemetry) */
  slipFront: number;
  slipRear: number;
  /** grip scale under each axle (1 = asphalt) */
  surfaceFront: number;
  surfaceRear: number;
}
