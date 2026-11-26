/**
 * PHASE 5 — gamification. Interfaces only for now.
 */
export interface LeaderboardEntry {
  playerId: string;
  nickname: string;
  trackId: string;
  trackHash: string;
  totalTime: number;
  coneHits: number;
  runId: string;
  createdAt: string;
}

export interface Leaderboard {
  submit(entry: LeaderboardEntry): Promise<void>;
  top(trackId: string, limit: number): Promise<LeaderboardEntry[]>;
}
