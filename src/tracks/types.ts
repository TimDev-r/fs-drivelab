/**
 * Track coordinate frame (used everywhere in sim, tracks, telemetry):
 *   x forward, y LEFT, z up (ISO 8855 style), yaw counter-clockwise from +x.
 * The renderer maps (x, y) -> three.js (x, 0, -y).
 */
export interface Vec2 {
  x: number;
  y: number;
}

/** Driverless convention: blue = left boundary, yellow = right boundary. */
export type ConeColor = 'blue' | 'yellow' | 'orange' | 'bigOrange';

export interface Cone {
  id: number;
  x: number;
  y: number;
  color: ConeColor;
}

/**
 * Timing line from `a` (RIGHT side, yellow) to `b` (LEFT side, blue).
 * Only crossings in the driving direction count.
 * 'startFinish' is used by closed-loop tracks (autocross / trackdrive).
 */
export interface TimingLine {
  kind: 'start' | 'finish' | 'startFinish';
  a: Vec2;
  b: Vec2;
}

export interface Pose {
  x: number;
  y: number;
  yaw: number;
}

export type Discipline = 'acceleration' | 'skidpad' | 'autocross' | 'trackdrive';

export interface Track {
  id: string;
  name: string;
  discipline: Discipline;
  /** Optional description (e.g. the prompt a track was designed from). */
  description?: string;
  cones: Cone[];
  timingLines: TimingLine[];
  /** Number of timed laps (1 for acceleration / autocross, 10 for trackdrive). */
  laps: number;
  closed: boolean;
  /** Driving-direction centerline, used for progress, summaries and off-track checks. */
  centerline: Vec2[];
  /** Boundary polylines (left = blue side, right = yellow side). Closed tracks repeat the first point at the end. */
  boundaries: { left: Vec2[]; right: Vec2[] };
  /** Paved area polygon (asphalt). Outside = grass with reduced grip. */
  paved: Vec2[];
  /** Pose of the car's NOSE (front center) at the start. The sim places the car body behind it. */
  startPose: Pose;
  /** Stable hash of geometry; stored with every run so replays can detect track changes. */
  hash: string;
}
