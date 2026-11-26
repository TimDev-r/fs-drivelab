import type { Conditions } from '../env/conditions';
import {
  exportRunToDatabase,
  fetchCloudRecording,
  registerLocalRunSource,
  updateCloudRunMeta,
} from './cloudSync';
import type { RunRecording } from './recorder';

/** A behaviour tag on a time range of a run (from the rule-based pre-tagger or Gemini). */
export interface RunTag {
  tag: string;
  start: number;
  end: number;
  source: 'rules' | 'gemini';
  note?: string;
}

/** Lightweight metadata kept separately from the (large) recordings, for fast listing/search. */
export interface RunMeta {
  runId: string;
  trackId: string;
  trackName: string;
  trackHash: string;
  createdAt: string;
  devices: string[];
  status: string;
  valid: boolean;
  totalTime: number | null;
  rawTime: number | null;
  coneHits: number;
  offCourse: boolean;
  topSpeed: number;
  durationS: number;
  tags: RunTag[];
  geminiTagged: boolean;
  summaryNote?: string;
  conditions: Conditions;
  conditionsLabel: string;
}

const DB = 'fs-drivelab';
const VERSION = 1;
let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, VERSION);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('runs')) d.createObjectStore('runs', { keyPath: 'header.runId' });
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'runId' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  return dbp;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((res, rej) => {
        const t = d.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      }),
  );
}

const listeners = new Set<() => void>();
export function onRunsChanged(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
const notify = () => listeners.forEach((f) => f());

export async function saveRun(rec: RunRecording, meta: RunMeta) {
  await tx('runs', 'readwrite', (s) => s.put(rec));
  await tx('meta', 'readwrite', (s) => s.put(meta));
  notify();
  void exportRunToDatabase(rec, meta).catch((e) => console.warn('Auto database export failed', e));
}

export const listRuns = () => tx<RunMeta[]>('meta', 'readonly', (s) => s.getAll()).then((r) => r.sort((a, b) => b.createdAt.localeCompare(a.createdAt)));

export async function getRun(runId: string): Promise<RunRecording | undefined> {
  const local = await tx<RunRecording | undefined>('runs', 'readonly', (s) => s.get(runId));
  if (local) return local;
  return fetchCloudRecording(runId).catch(() => undefined);
}

export async function updateMeta(meta: RunMeta) {
  await tx('meta', 'readwrite', (s) => s.put(meta));
  notify();
  void updateCloudRunMeta(meta).catch((e) => console.warn('Cloud metadata update failed', e));
}

export async function deleteAllRuns() {
  await tx('runs', 'readwrite', (s) => s.clear());
  await tx('meta', 'readwrite', (s) => s.clear());
  notify();
}

if (typeof indexedDB !== 'undefined') {
  registerLocalRunSource(async () => {
    const metas = await listRuns();
    return metas.map((meta) => ({
      meta,
      getRecording: () => tx<RunRecording | undefined>('runs', 'readonly', (s) => s.get(meta.runId)),
    }));
  });
}

/** Best valid run on the same track geometry (reference lap for the race engineer). */
export async function bestRunFor(trackHash: string, excludeRunId?: string): Promise<RunMeta | null> {
  const all = await listRuns();
  const valid = all.filter((m) => m.trackHash === trackHash && m.valid && m.totalTime !== null && m.runId !== excludeRunId);
  valid.sort((a, b) => a.totalTime! - b.totalTime!);
  return valid[0] ?? null;
}
