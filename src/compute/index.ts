/**
 * PHASE 6 — opt-in background compute in Web Workers (setup sweeps, RL).
 * Each job is executed by two workers; deterministic physics means results must match exactly.
 */
export type ComputeJob =
  | { id: string; kind: 'setupSweep'; trackId: string; vehicleOverrides: Record<string, number> }
  | { id: string; kind: 'policyEval'; trackId: string; policyWeights: number[] };

export interface ComputeResult {
  jobId: string;
  lapTime: number | null;
  metrics: Record<string, number>;
  workerId: string;
}
