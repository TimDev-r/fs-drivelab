/** Vehicle parameters. Phase 2 extends this with tire, aero balance and load-transfer params. */
export interface VehicleParams {
  name: string;
  /** Total mass incl. driver [kg] */
  mass: number;
  wheelbase: number;
  trackWidth: number;
  /** Body footprint used for cone collisions [m] */
  length: number;
  width: number;
  /** Max road-wheel steering angle [rad] */
  maxSteer: number;
  /** Max steering rate at the wheels [rad/s] */
  maxSteerRate: number;
  /** Power cap [W] (EV class) */
  maxPower: number;
  /** Traction-limited max longitudinal accel [m/s^2] */
  maxDriveAccel: number;
  /** Max braking decel [m/s^2] */
  maxBrakeDecel: number;
  /** Tire-road friction coefficient (lumped) */
  mu: number;
  /** Aero: drag area Cd*A and downforce area Cl*A [m^2] */
  cdA: number;
  clA: number;
  rollingResistance: number;
}

/** Physical state of the car. Reference point = geometric center of the car body. */
export interface VehicleState {
  x: number;
  y: number;
  yaw: number;
  /** longitudinal speed [m/s] */
  v: number;
  /** current road-wheel steering angle [rad] */
  steerAngle: number;
  yawRate: number;
  ax: number;
  ay: number;
}
