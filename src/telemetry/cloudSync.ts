import {
  Bytes,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { create } from 'zustand';
import { DEFAULT_CONDITIONS, type Conditions } from '../env/conditions';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { fnv1a } from '../sim/prng';
import type { SimEvent } from '../sim/simulation';
import type { Track } from '../tracks/types';
import type { VehicleParams } from '../vehicle/types';
import { APP_VERSION, STATE_CHANNELS, type RunRecording } from './recorder';
import type { RunMeta, RunTag } from './runStore';

const CHUNK_BYTES = 500_000; // multiple of 4 bytes; safely under Firestore's 1 MB document limit

interface CloudSyncState {
  ready: boolean;
  syncStatus: 'idle' | 'syncing' | 'error';
  activeUploads: number;
  lastError: string | null;
  cloudMetas: RunMeta[];
  syncedRunIds: Record<string, true>;
  docIdByRunId: Record<string, string>;
}

export const useCloudSync = create<CloudSyncState>(() => ({
  ready: false,
  syncStatus: 'idle',
  activeUploads: 0,
  lastError: null,
  cloudMetas: [],
  syncedRunIds: {},
  docIdByRunId: {},
}));

export function cloudDocId(meta: Pick<RunMeta, 'runId' | 'createdAt' | 'trackHash'>): string {
  const safeRun = meta.runId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const suffix = fnv1a(`${meta.createdAt}|${meta.trackHash}`);
  return `run_${safeRun}_${suffix}`.slice(0, 128);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = stripUndefined(v);
    }
    return out as T;
  }
  return value;
}

const clamp = (n: number, lo: number, hi: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo);

function sanitizeConditions(c: Conditions | undefined): Conditions {
  const src = c ?? DEFAULT_CONDITIONS;
  return {
    timeOfDay: clamp(src.timeOfDay, 0, 24),
    dayOfYear: clamp(src.dayOfYear, 1, 366),
    latitudeDeg: clamp(src.latitudeDeg, -90, 90),
    cloudCover: clamp(src.cloudCover, 0, 1),
    precipitation: ['none', 'drizzle', 'rain', 'heavy'].includes(src.precipitation) ? src.precipitation : 'none',
    trackWetness: clamp(src.trackWetness, 0, 1),
    fogVisibilityM: clamp(src.fogVisibilityM, 10, 100000),
    windSpeed: clamp(src.windSpeed, 0, 100),
    windDirDeg: clamp(src.windDirDeg, 0, 360),
    airTempC: clamp(src.airTempC, -50, 70),
    trackTempC: clamp(src.trackTempC, -50, 90),
  };
}

function sanitizeTags(tags: RunTag[]): RunTag[] {
  return tags.slice(0, 100).map((t) =>
    stripUndefined({
      tag: String(t.tag).slice(0, 64),
      start: Number.isFinite(t.start) ? t.start : 0,
      end: Number.isFinite(t.end) ? t.end : 0,
      source: t.source === 'gemini' ? ('gemini' as const) : ('rules' as const),
      note: t.note !== undefined ? String(t.note).slice(0, 256) : undefined,
    }),
  );
}

function sanitizeTrackForCloud(track: Track): Track {
  return stripUndefined({
    ...track,
    id: String(track.id).slice(0, 128),
    name: String(track.name || 'Track').slice(0, 128),
    cones: track.cones.slice(0, 5000),
    centerline: track.centerline.slice(0, 5000),
    paved: track.paved.slice(0, 5000),
  });
}

function chunkFloat32Array(arr: Float32Array): Bytes[] {
  const byteView = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  if (byteView.byteLength === 0) return [];
  const chunks: Bytes[] = [];
  for (let offset = 0; offset < byteView.byteLength; offset += CHUNK_BYTES) {
    const end = Math.min(offset + CHUNK_BYTES, byteView.byteLength);
    chunks.push(Bytes.fromUint8Array(byteView.subarray(offset, end)));
  }
  return chunks;
}

function formatSyncError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('Quota exceeded')) {
    return 'Firestore daily free-tier quota exceeded. Quota resets tomorrow.';
  }
  try {
    const parsed = JSON.parse(msg) as { error?: string; operationType?: string; path?: string };
    if (parsed?.error) return `${parsed.operationType ?? 'sync'} (${parsed.path ?? 'runs'}): ${parsed.error}`;
  } catch {
    /* non-JSON message */
  }
  return msg;
}

function runMetaFromDocData(data: Record<string, unknown>): RunMeta {
  return {
    runId: String(data.runId ?? ''),
    trackId: String(data.trackId ?? ''),
    trackName: String(data.trackName ?? 'Track'),
    trackHash: String(data.trackHash ?? ''),
    createdAt: String(data.createdAtIso ?? new Date().toISOString()),
    devices: Array.isArray(data.devices) ? data.devices.map(String) : [],
    status: String(data.status ?? 'finished'),
    valid: Boolean(data.valid),
    totalTime: typeof data.totalTime === 'number' ? data.totalTime : null,
    rawTime: typeof data.rawTime === 'number' ? data.rawTime : null,
    coneHits: typeof data.coneHits === 'number' ? data.coneHits : 0,
    offCourse: Boolean(data.offCourse),
    topSpeed: typeof data.topSpeed === 'number' ? data.topSpeed : 0,
    durationS: typeof data.durationS === 'number' ? data.durationS : 0,
    tags: Array.isArray(data.tags) ? (data.tags as RunTag[]) : [],
    geminiTagged: Boolean(data.geminiTagged),
    summaryNote: typeof data.summaryNote === 'string' && data.summaryNote ? data.summaryNote : undefined,
    conditions: sanitizeConditions(data.conditions as Conditions | undefined),
    conditionsLabel: String(data.conditionsLabel ?? ''),
  };
}

let unsubRuns: (() => void) | null = null;
let initialized = false;
let localRunLoader: (() => Promise<Array<{ meta: RunMeta; getRecording: () => Promise<RunRecording | undefined> }>>) | null = null;
const inFlightRunIds = new Set<string>();

/** Registered by runStore.ts so cloudSync can automatically upload local runs without circular runtime imports. */
export function registerLocalRunSource(
  loader: () => Promise<Array<{ meta: RunMeta; getRecording: () => Promise<RunRecording | undefined> }>>,
) {
  localRunLoader = loader;
}

function beginUpload() {
  const cur = useCloudSync.getState();
  useCloudSync.setState({ activeUploads: cur.activeUploads + 1, syncStatus: 'syncing', lastError: null });
}

function endUpload(err?: unknown) {
  const cur = useCloudSync.getState();
  const next = Math.max(0, cur.activeUploads - 1);
  if (err) {
    useCloudSync.setState({
      activeUploads: next,
      syncStatus: 'error',
      lastError: formatSyncError(err),
    });
  } else {
    useCloudSync.setState({
      activeUploads: next,
      syncStatus: next > 0 ? 'syncing' : 'idle',
    });
  }
}

/**
 * Automatically exports a completed RunRecording + RunMeta to Firestore (`runs/{docId}`,
 * `runs/{docId}/definition/main`, and binary `runs/{docId}/chunks/{chunkId}`) without requiring login.
 */
export async function exportRunToDatabase(rec: RunRecording, meta: RunMeta): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (inFlightRunIds.has(meta.runId)) return false;
  inFlightRunIds.add(meta.runId);
  beginUpload();

  const docId = useCloudSync.getState().docIdByRunId[meta.runId] ?? cloudDocId(meta);
  const runPath = `runs/${docId}`;
  const runRef = doc(db, 'runs', docId);

  try {
    let existingSnap;
    try {
      existingSnap = await getDoc(runRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, runPath);
    }

    if (existingSnap?.exists()) {
      const existingData = existingSnap.data();
      useCloudSync.setState((s) => ({
        syncedRunIds: { ...s.syncedRunIds, [meta.runId]: true },
        docIdByRunId: { ...s.docIdByRunId, [meta.runId]: docId },
      }));
      if (meta.geminiTagged && !existingData.geminiTagged) {
        await updateCloudRunMeta(meta);
      }
      endUpload();
      return true;
    }

    const inputChunks = chunkFloat32Array(rec.inputs);
    const stateChunks = chunkFloat32Array(rec.states);
    const totalChunks = inputChunks.length + stateChunks.length;
    const stateRows = STATE_CHANNELS.length > 0 ? Math.floor(rec.states.length / STATE_CHANNELS.length) : 0;

    const cloudRunPayload = {
      ...stripUndefined({
        runId: String(meta.runId).slice(0, 64),
        appVersion: String(rec.header.appVersion || APP_VERSION).slice(0, 32),
        physicsVersion: Math.round(clamp(rec.header.physicsVersion, 1, 100)),
        physicsHz: Math.round(clamp(rec.header.physicsHz, 10, 1000)),
        stateHz: Math.round(clamp(rec.header.stateHz, 1, 500)),
        seed: Number.isFinite(rec.header.seed) ? rec.header.seed : 0,
        ticks: Math.round(clamp(rec.ticks, 0, 5_000_000)),
        stateRows: Math.round(clamp(stateRows, 0, 2_000_000)),
        trackId: String(meta.trackId || 'track').slice(0, 128),
        trackName: String(meta.trackName || 'Track').slice(0, 128),
        trackHash: String(meta.trackHash || '0').slice(0, 128),
        trackDiscipline: ['acceleration', 'skidpad', 'autocross', 'trackdrive'].includes(rec.track.discipline)
          ? rec.track.discipline
          : 'autocross',
        vehicleName: String(rec.vehicle.name || 'FS EV').slice(0, 128),
        vehicleHash: String(rec.header.vehicleHash || '0').slice(0, 128),
        createdAtIso: String(meta.createdAt || new Date().toISOString()).slice(0, 64),
        devices: meta.devices.slice(0, 10).map((d) => String(d).slice(0, 32)),
        status: ['staged', 'running', 'finished', 'dnf'].includes(meta.status) ? meta.status : 'finished',
        valid: Boolean(meta.valid),
        totalTime: meta.totalTime !== null && Number.isFinite(meta.totalTime) ? meta.totalTime : null,
        rawTime: meta.rawTime !== null && Number.isFinite(meta.rawTime) ? meta.rawTime : null,
        lapTimes: rec.result.lapTimes.slice(0, 100).filter((t) => Number.isFinite(t)),
        coneHits: Math.round(clamp(meta.coneHits, 0, 10_000)),
        offCourse: Boolean(meta.offCourse),
        topSpeed: clamp(meta.topSpeed, 0, 500),
        durationS: clamp(meta.durationS, 0, 86_400),
        conditions: sanitizeConditions(meta.conditions),
        conditionsHash: String(rec.header.conditionsHash || '0').slice(0, 128),
        conditionsLabel: String(meta.conditionsLabel || '').slice(0, 128),
        tags: sanitizeTags(meta.tags),
        events: stripUndefined(rec.events.slice(0, 500)),
        geminiTagged: Boolean(meta.geminiTagged),
        summaryNote: String(meta.summaryNote ?? '').slice(0, 1000),
        chunkCount: Math.round(clamp(totalChunks, 0, 200)),
        hasFullRecording: totalChunks <= 180,
      }),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const defPayload = {
      runId: docId,
      track: sanitizeTrackForCloud(rec.track),
      vehicle: stripUndefined({ ...rec.vehicle, name: String(rec.vehicle.name || 'FS EV').slice(0, 128) }),
      createdAt: serverTimestamp(),
    };

    const chunkEntries: Array<{ id: string; kind: 'inputs' | 'states'; index: number; payload: Bytes }> = [];
    inputChunks.slice(0, 100).forEach((payload, index) => {
      chunkEntries.push({ id: `inputs_${index}`, kind: 'inputs', index, payload });
    });
    stateChunks.slice(0, 100).forEach((payload, index) => {
      chunkEntries.push({ id: `states_${index}`, kind: 'states', index, payload });
    });

    try {
      await setDoc(runRef, cloudRunPayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, runPath);
    }

    const defPath = `${runPath}/definition/main`;
    try {
      await setDoc(doc(db, 'runs', docId, 'definition', 'main'), defPayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, defPath);
    }

    if (chunkEntries.length > 0) {
      const batch = writeBatch(db);
      for (const chunk of chunkEntries) {
        batch.set(doc(db, 'runs', docId, 'chunks', chunk.id), {
          runId: docId,
          kind: chunk.kind,
          index: chunk.index,
          payload: chunk.payload,
          createdAt: serverTimestamp(),
        });
      }
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `${runPath}/chunks`);
      }
    }

    useCloudSync.setState((s) => ({
      syncedRunIds: { ...s.syncedRunIds, [meta.runId]: true },
      docIdByRunId: { ...s.docIdByRunId, [meta.runId]: docId },
    }));
    endUpload();
    return true;
  } catch (err) {
    endUpload(err);
    return false;
  } finally {
    inFlightRunIds.delete(meta.runId);
  }
}

export async function updateCloudRunMeta(meta: RunMeta): Promise<void> {
  if (typeof window === 'undefined' || !meta.geminiTagged) return;
  const docId = useCloudSync.getState().docIdByRunId[meta.runId] ?? cloudDocId(meta);
  const runPath = `runs/${docId}`;
  const runRef = doc(db, 'runs', docId);
  try {
    const snap = await getDoc(runRef);
    if (!snap.exists() || snap.data().geminiTagged) return;
    await updateDoc(runRef, {
      tags: sanitizeTags(meta.tags),
      geminiTagged: true,
      summaryNote: String(meta.summaryNote ?? '').slice(0, 1000),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.UPDATE, runPath);
    } catch (wrapped) {
      useCloudSync.setState({ syncStatus: 'error', lastError: formatSyncError(wrapped) });
    }
  }
}

function mergeBytesToFloat32(parts: Array<{ index: number; payload: Bytes }>): Float32Array {
  const sorted = [...parts].sort((a, b) => a.index - b.index);
  let totalBytes = 0;
  const arrays = sorted.map((p) => {
    const u8 = p.payload.toUint8Array();
    totalBytes += u8.byteLength;
    return u8;
  });
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const a of arrays) {
    combined.set(a, offset);
    offset += a.byteLength;
  }
  return new Float32Array(combined.buffer);
}

/** Downloads a full RunRecording from Firestore (for dataset export across browsers/sessions). */
export async function fetchCloudRecording(runId: string): Promise<RunRecording | undefined> {
  if (typeof window === 'undefined') return undefined;
  const docId = useCloudSync.getState().docIdByRunId[runId];
  if (!docId) return undefined;
  const runPath = `runs/${docId}`;

  try {
    const runSnap = await getDoc(doc(db, 'runs', docId));
    if (!runSnap.exists()) return undefined;
    const runData = runSnap.data();

    const defPath = `${runPath}/definition/main`;
    const defSnap = await getDoc(doc(db, 'runs', docId, 'definition', 'main')).catch((err) =>
      handleFirestoreError(err, OperationType.GET, defPath),
    );
    if (!defSnap.exists()) return undefined;
    const defData = defSnap.data();

    const chunksPath = `${runPath}/chunks`;
    const chunksSnap = await getDocs(
      query(collection(db, 'runs', docId, 'chunks'), where('runId', '==', docId)),
    ).catch((err) => handleFirestoreError(err, OperationType.LIST, chunksPath));

    const inputParts: Array<{ index: number; payload: Bytes }> = [];
    const stateParts: Array<{ index: number; payload: Bytes }> = [];
    chunksSnap.forEach((c) => {
      const cd = c.data();
      if (cd.kind === 'inputs' && cd.payload instanceof Bytes) {
        inputParts.push({ index: Number(cd.index ?? 0), payload: cd.payload });
      } else if (cd.kind === 'states' && cd.payload instanceof Bytes) {
        stateParts.push({ index: Number(cd.index ?? 0), payload: cd.payload });
      }
    });

    const inputs = mergeBytesToFloat32(inputParts);
    const states = mergeBytesToFloat32(stateParts);
    const meta = runMetaFromDocData(runData);

    return {
      header: {
        runId: meta.runId,
        appVersion: String(runData.appVersion ?? APP_VERSION),
        physicsVersion: Number(runData.physicsVersion ?? 2),
        physicsHz: Number(runData.physicsHz ?? 200),
        stateHz: Number(runData.stateHz ?? 50),
        channels: STATE_CHANNELS,
        trackId: meta.trackId,
        trackName: meta.trackName,
        trackHash: meta.trackHash,
        vehicleHash: String(runData.vehicleHash ?? ''),
        conditions: meta.conditions,
        conditionsHash: String(runData.conditionsHash ?? ''),
        seed: Number(runData.seed ?? 0),
        devices: meta.devices as RunRecording['header']['devices'],
        createdAt: meta.createdAt,
      },
      inputs,
      ticks: Number(runData.ticks ?? Math.floor(inputs.length / 3)),
      states,
      events: Array.isArray(runData.events) ? (runData.events as SimEvent[]) : [],
      result: {
        status: meta.status as RunRecording['result']['status'],
        valid: meta.valid,
        rawTime: meta.rawTime,
        totalTime: meta.totalTime,
        lapTimes: Array.isArray(runData.lapTimes) ? (runData.lapTimes as number[]) : [],
        coneHits: meta.coneHits,
        offCourse: meta.offCourse,
      },
      track: defData.track as Track,
      vehicle: defData.vehicle as VehicleParams,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, runPath);
  }
}

/** Uploads any locally stored runs that are not yet present in Firestore. */
export async function syncLocalRunsToCloud(): Promise<number> {
  if (typeof window === 'undefined' || !localRunLoader) return 0;
  const synced = useCloudSync.getState().syncedRunIds;
  const locals = await localRunLoader();
  let uploaded = 0;
  for (const item of locals) {
    if (synced[item.meta.runId]) continue;
    const rec = await item.getRecording();
    if (!rec) continue;
    const ok = await exportRunToDatabase(rec, item.meta);
    if (ok) uploaded++;
  }
  return uploaded;
}

export function initCloudSync() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  if (unsubRuns) {
    unsubRuns();
    unsubRuns = null;
  }

  let firstSnapshot = true;
  const minCreatedAt = Timestamp.fromDate(new Date('2020-01-01T00:00:00.000Z'));
  const runsQuery = query(
    collection(db, 'runs'),
    where('createdAt', '>=', minCreatedAt),
    orderBy('createdAt', 'desc'),
    limit(200),
  );
  unsubRuns = onSnapshot(
    runsQuery,
    (snapshot) => {
      const metas: RunMeta[] = [];
      const syncedIds: Record<string, true> = {};
      const docIds: Record<string, string> = {};
      snapshot.forEach((d) => {
        const data = d.data();
        const meta = runMetaFromDocData(data);
        if (meta.runId) {
          metas.push(meta);
          syncedIds[meta.runId] = true;
          docIds[meta.runId] = d.id;
        }
      });
      metas.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      useCloudSync.setState({
        ready: true,
        cloudMetas: metas,
        syncedRunIds: syncedIds,
        docIdByRunId: docIds,
      });
      if (firstSnapshot) {
        firstSnapshot = false;
        void syncLocalRunsToCloud();
      }
    },
    (error) => {
      useCloudSync.setState({ ready: true });
      try {
        handleFirestoreError(error, OperationType.LIST, 'runs');
      } catch (wrapped) {
        useCloudSync.setState({ syncStatus: 'error', lastError: formatSyncError(wrapped) });
      }
    },
  );
}
