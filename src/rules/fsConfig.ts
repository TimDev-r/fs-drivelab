/**
 * Formula Student rule constants.
 *
 * Every value here is a config value, NOT a guarantee of the current rulebook.
 * VERIFY AGAINST THE CURRENT FS RULES AND THE COMPETITION HANDBOOK OF YOUR EVENT
 * (FSG / FSA / FSN ...) before using data for anything serious. Handbooks change yearly.
 *
 * Units: meters, seconds, radians unless noted.
 */

// ---------------------------------------------------------------- cones
export const CONE = {
  /** Small cone (blue / yellow / small orange): base edge x height. verify */
  small: { base: 0.228, height: 0.325 },
  /** Large orange cone (timing lines, start/finish). verify */
  large: { base: 0.285, height: 0.505 },
} as const;

/** Max distance between neighbouring cones of the same boundary on straights. verify */
export const MAX_CONE_SPACING_STRAIGHT = 5.0;

// ---------------------------------------------------------------- acceleration
export const ACCELERATION = {
  /** Distance start line -> finish line. verify */
  length: 75.0,
  /** Track width between left and right cone lines. verify (DV minimum is commonly 3 m) */
  width: 3.0,
  /** Braking / exit zone after the finish line, lined with small orange cones. verify */
  brakingZoneLength: 100.0,
  /** Car is staged this far behind the start line (front of car). verify */
  stagingDistance: 0.3,
} as const;

// ---------------------------------------------------------------- skidpad (Phase 3)
export const SKIDPAD = {
  innerDiameter: 15.25, // verify
  outerDiameter: 21.25, // verify
  centerDistance: 18.25, // verify
} as const;

// ---------------------------------------------------------------- autocross / trackdrive (Phase 3)
export const AUTOCROSS = {
  minTrackWidth: 3.0, // verify
  maxStraight: 80.0, // verify
  maxConstantTurnDiameter: 50.0, // verify
  minHairpinOuterDiameter: 9.0, // verify
  slalomSpacing: [7.5, 12.0] as const, // verify
  lapLength: [200, 500] as const, // verify (approximate)
  trackdriveLaps: 10, // verify
} as const;

// ---------------------------------------------------------------- penalties
export const PENALTY = {
  /** Cone down or out (DOO). verify */
  coneDownOrOut: 2.0,
  /** Off course: time penalty if not treated as DNF. verify */
  offCourse: 10.0,
  /** If true, leaving the track makes the run invalid (DNF). Recording continues either way. */
  offCourseIsDnf: true,
} as const;

// ---------------------------------------------------------------- simulation
export const SIM = {
  /** Physics rate. Fixed, independent of frame rate. */
  hz: 200,
  get dt() {
    return 1 / this.hz;
  },
  /** Bump whenever physics changes in a way that alters results (breaks old replays). */
  physicsVersion: 1,
} as const;
