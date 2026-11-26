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

export interface TimingLine {
  kind: 'start' | 'finish';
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
  cones: Cone[];
  timingLines: TimingLine[];
  /** Boundary polylines, used for off-track detection. */
  boundaries: { left: Vec2[]; right: Vec2[] };
  /** Pose of the car's NOSE (front center) at the start. The sim places the car body behind it. */
  startPose: Pose;
  /** Stable hash of geometry; stored with every run so replays can detect track changes. */
  hash: string;
}
