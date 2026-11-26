import { useEffect, useMemo, useState } from 'react';
import { searchRuns, tagRunWithGemini, type RunFilter } from '../ai/curator';
import { isGeminiConfigured } from '../ai/gemini';
import { downloadText } from '../Hud';
import { syncLocalRunsToCloud, useCloudSync } from '../telemetry/cloudSync';
import { recordingToJson } from '../telemetry/recorder';
import { deleteAllRuns, getRun, listRuns, onRunsChanged, updateMeta, type RunMeta } from '../telemetry/runStore';

const EXAMPLE_QUERIES = [
  'recoveries after going off track',
  'wet runs at dusk',
  'clean runs on the daily challenge',
  'oversteer moments driven on a phone',
  'runs with cone strikes',
];

export function DataScreen() {
  const [localRuns, setLocalRuns] = useState<RunMeta[]>([]);
  const [query, setQuery] = useState('');
  const [filtered, setFiltered] = useState<RunMeta[] | null>(null);
  const [filterInfo, setFilterInfo] = useState<{ filter: RunFilter; source: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const { ready, syncStatus, lastError, cloudMetas, syncedRunIds } = useCloudSync();

  useEffect(() => {
    const load = () => listRuns().then(setLocalRuns).catch(() => setLocalRuns([]));
    load();
    return onRunsChanged(load);
  }, []);

  // Merge local IndexedDB runs and cloud Firestore runs (preferring local copy if present in both, preserving newer tags)
  const runs = useMemo(() => {
    const byId = new Map<string, RunMeta>();
    for (const m of cloudMetas) byId.set(m.runId, m);
    for (const m of localRuns) {
      const prev = byId.get(m.runId);
      if (!prev || (!prev.geminiTagged && m.geminiTagged) || m.tags.length >= prev.tags.length) {
        byId.set(m.runId, m);
      }
    }
    return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [localRuns, cloudMetas]);

  const shown = filtered ?? runs;
  const stats = useMemo(
    () => ({
      runs: runs.length,
      clean: runs.filter((r) => r.tags.some((t) => t.tag === 'clean_run')).length,
      minutes: runs.reduce((s, r) => s + r.durationS, 0) / 60,
      tagged: runs.filter((r) => r.geminiTagged).length,
      synced: runs.filter((r) => syncedRunIds[r.runId]).length,
    }),
    [runs, syncedRunIds],
  );

  const search = async () => {
    if (!query.trim()) {
      setFiltered(null);
      setFilterInfo(null);
      return;
    }
    setBusy('search');
    try {
      const r = await searchRuns(query, runs);
      setFiltered(r.results);
      setFilterInfo({ filter: r.filter, source: r.source });
    } finally {
      setBusy(null);
    }
  };

  const tagOne = async (m: RunMeta) => {
    const rec = await getRun(m.runId);
    if (!rec) return;
    await updateMeta(await tagRunWithGemini(m, rec));
  };
  const tagAll = async () => {
    setBusy('tag');
    try {
      for (const m of runs.filter((r) => !r.geminiTagged)) {
        try {
          await tagOne(m);
        } catch (e) {
          console.warn(e);
        }
      }
    } finally {
      setBusy(null);
    }
  };

  const exportRuns = async (ids: string[]) => {
    setBusy('export');
    try {
      const recs = (await Promise.all(ids.map((id) => getRun(id)))).filter(Boolean);
      const metas = runs.filter((r) => ids.includes(r.runId));
      const body = `{"format":"fs-drivelab-dataset","version":1,"exportedAt":"${new Date().toISOString()}","query":${JSON.stringify(query || null)},"meta":${JSON.stringify(metas)},"runs":[${recs.map((r) => recordingToJson(r!)).join(',')}]}`;
      downloadText(`fs-drivelab-dataset-${ids.length}runs.json`, body);
    } finally {
      setBusy(null);
    }
  };

  const syncNow = async () => {
    setBusy('sync');
    try {
      await syncLocalRunsToCloud();
    } finally {
      setBusy(null);
    }
  };

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="page">
      <h1>✦ Dataset Curator</h1>
      <p className="muted">
        Every ride is saved locally and automatically uploaded to the shared Firestore dataset without needing to sign in. Gemini adds behaviour tags
        with time ranges, and turns plain-language requests into dataset filters.
      </p>

      <div className="card row between">
        <div>
          <b>☁️ Automatic Database Contribution</b>
          <div className="small muted">
            {!ready
              ? 'Connecting to Firestore…'
              : `Auto-upload active (no login required) · ${stats.synced}/${runs.length} runs stored in Firestore`}
          </div>
          {lastError && <div className="small dnf">{lastError}</div>}
        </div>
        <div className="row">
          <button className="btn" onClick={syncNow} disabled={busy !== null || syncStatus === 'syncing' || localRuns.length === 0}>
            {syncStatus === 'syncing' || busy === 'sync' ? 'Uploading…' : 'Sync local runs'}
          </button>
        </div>
      </div>

      <div className="stats">
        <div className="card stat"><div className="big">{stats.runs}</div><div className="label">runs</div></div>
        <div className="card stat"><div className="big">{stats.minutes.toFixed(1)}</div><div className="label">minutes of driving</div></div>
        <div className="card stat"><div className="big">{stats.clean}</div><div className="label">clean runs</div></div>
        <div className="card stat"><div className="big">{stats.synced}</div><div className="label">in Firestore</div></div>
      </div>

      <div className="card">
        <div className="row">
          <input className="grow" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} placeholder="e.g. give me oversteer recoveries in hairpins" />
          <button className="btn primary" onClick={search} disabled={busy !== null}>
            {busy === 'search' ? 'Searching…' : '✦ Search'}
          </button>
        </div>
        <div className="chips">
          {EXAMPLE_QUERIES.map((q) => (
            <button key={q} className="chip" onClick={() => setQuery(q)}>
              {q}
            </button>
          ))}
        </div>
        {filterInfo && (
          <div className="small muted">
            <span className={`badge ${filterInfo.source}`}>{filterInfo.source === 'gemini' ? '✦ Gemini' : 'offline'}</span> {filterInfo.filter.explanation} ·{' '}
            {shown.length} match{shown.length === 1 ? '' : 'es'}{' '}
            <button className="link" onClick={() => { setFiltered(null); setFilterInfo(null); setQuery(''); }}>clear</button>
          </div>
        )}
      </div>

      <div className="row">
        <button className="btn" onClick={tagAll} disabled={busy !== null || !isGeminiConfigured()} title={isGeminiConfigured() ? '' : 'Configure Gemini first'}>
          {busy === 'tag' ? 'Tagging…' : '✦ Tag untagged runs with Gemini'}
        </button>
        <button className="btn" onClick={() => exportRuns(shown.map((r) => r.runId))} disabled={!shown.length || busy !== null}>
          ⬇ Export {filtered ? 'matches' : 'all'} ({shown.length})
        </button>
        {selected.size > 0 && (
          <button className="btn" onClick={() => exportRuns([...selected])} disabled={busy !== null}>
            ⬇ Export selected ({selected.size})
          </button>
        )}
        <button className="btn danger" onClick={() => confirmDelete() && void deleteAllRuns()} disabled={!localRuns.length || busy !== null}>
          Clear local cache
        </button>
      </div>

      {!runs.length && <div className="card muted">No runs yet — go drive! Every run you finish or restart is uploaded automatically.</div>}

      <div className="runs">
        {shown.map((m) => (
          <div key={m.runId} className={`card run ${m.valid ? '' : 'invalid'}`}>
            <div className="row between">
              <label className="row">
                <input type="checkbox" checked={selected.has(m.runId)} onChange={() => toggle(m.runId)} />
                <b>{m.trackName}</b>
                <span className="muted small">{new Date(m.createdAt).toLocaleString()}</span>
              </label>
              <div className="small row">
                {syncedRunIds[m.runId] && <span className="badge cloud">☁️ DB</span>}
                <span>
                  {m.status === 'finished' ? (m.valid && m.totalTime !== null ? `${m.totalTime.toFixed(3)} s` : 'DNF') : m.status} · {m.topSpeed} km/h · {m.devices.join(', ') || '—'}
                  {m.conditionsLabel ? ` · ${m.conditionsLabel}` : ''}
                </span>
              </div>
            </div>
            {m.summaryNote && <div className="small">{m.summaryNote}</div>}
            <div className="tags">
              {m.tags.map((t, i) => (
                <span key={i} className={`tag ${t.source}`} title={`${t.start.toFixed(1)}–${t.end.toFixed(1)} s${t.note ? ` · ${t.note}` : ''}`}>
                  {t.source === 'gemini' ? '✦ ' : ''}
                  {t.tag} <span className="muted">{t.start.toFixed(1)}s</span>
                </span>
              ))}
              {!m.geminiTagged && isGeminiConfigured() && (
                <button className="chip" onClick={() => tagOne(m)}>
                  ✦ tag
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function confirmDelete() {
  // eslint-disable-next-line no-restricted-globals
  return window.confirm('Clear locally cached runs from this browser? Runs already uploaded to Firestore will remain in the database.');
}
