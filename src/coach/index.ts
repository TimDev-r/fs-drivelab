/**
 * PHASE 5 — AI race engineer (Gemini).
 * Only a compact lap-comparison summary is sent to the model, never raw telemetry.
 * The API key must stay server-side (Firebase Function / Cloud Run proxy).
 */
export interface LapSummary {
  trackId: string;
  sectorTimes: number[];
  brakingPoints: { corner: number; distanceBeforeApex: number }[];
  apexSpeeds: number[];
  coneHits: number;
}

export interface Coach {
  tips(player: LapSummary, reference: LapSummary): Promise<string[]>;
}
