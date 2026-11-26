import { useEffect } from 'react';
import { useApp } from './app/appStore';
import { coachRun } from './coach';
import { conditionsLabel } from './env/conditions';
import { useHud } from './game/hudStore';
import { recordingToJson, type RunRecording } from './telemetry/recorder';

const fmt = (t: number) => t.toFixed(3);

export function downloadText(name: string, text: string, type = 'application/json') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function exportRecording(rec: RunRecording) {
  downloadText(`run-${rec.header.trackId}-${rec.header.runId}.json`, recordingToJson(rec));
}

const DEVICE_LABEL = { keyboard: '⌨️ keyboard', gamepad: '🎮 gamepad', touch: '👆 touch', tilt: '📱 tilt' } as const;

export function Hud() {
  const h = useHud();
  const track = useApp((s) => s.track);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.repeat || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'KeyR') useHud.getState().restart();
      if (e.code === 'KeyC') useHud.getState().cycleCamera();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Race engineer: analyse every finished run once it has been saved.
  const rec = h.lastRecording;
  useEffect(() => {
    if (!rec || rec.result.status !== 'finished') return;
    if (useHud.getState().coach.runId === rec.header.runId) return;
    useHud.getState().set({ coach: { status: 'loading', tips: [], runId: rec.header.runId } });
    coachRun(rec)
      .then((c) => {
        if (useHud.getState().coach.runId === rec.header.runId) useHud.getState().set({ coach: c });
      })
      .catch((e) => useHud.getState().set({ coach: { status: 'error', tips: [], error: String(e), runId: rec.header.runId } }));
  }, [rec]);

  const lapInfo = track.laps > 1 ? ` · lap ${Math.min(h.lapTimes.length + 1, track.laps)}/${track.laps}` : '';
  const statusText =
    h.status === 'staged' ? 'Staged — accelerate to cross the start line' : h.status === 'running' ? `Running${lapInfo}` : 'Finished';

  return (
    <div className="hud">
      <div className="hud-top">
        <div className="panel">
          <div className="label">
            {track.name} · {track.discipline}
          </div>
          <div className="status">{statusText}</div>
          <div className="device">
            {DEVICE_LABEL[h.activeDevice]} · {conditionsLabel(h.activeConditions)}
          </div>
        </div>
        <div className="panel timer">
          <div className="label">{h.status === 'finished' ? 'Raw time' : 'Time'}</div>
          <div className="big">{fmt(h.runTime)}</div>
          {h.coneHits > 0 && <div className="pen">+{h.coneHits} cone{h.coneHits > 1 ? 's' : ''} (DOO)</div>}
        </div>
        <div className="right-stack">
          <div className="panel speed">
            <div className="big">{Math.round(h.speedKmh)}</div>
            <div className="label">km/h</div>
          </div>
          <div className="icon-row">
            <button className="panel btn icon" onClick={() => useHud.getState().restart()} title="Restart (R)">
              ⟲
            </button>
            <button className="panel btn icon" onClick={() => useHud.getState().cycleCamera()} title="Camera (C)">
              🎥
            </button>
          </div>
        </div>
      </div>

      {h.offTrackNow && <div className="warn">OFF TRACK — return between the cones</div>}

      {h.status === 'finished' && (
        <div className="result panel">
          <div className="label">Result</div>
          {h.valid && h.totalTime !== null ? <div className="big">{fmt(h.totalTime)} s</div> : <div className="big dnf">DNF</div>}
          <div className="small">
            raw {fmt(h.runTime)} s · {h.coneHits} cone penalt{h.coneHits === 1 ? 'y' : 'ies'}
            {!h.valid && ' · off course'}
          </div>
          <CoachPanel />
          <div className="row">
            <button className="btn primary" onClick={() => useHud.getState().restart()}>
              Run again (R)
            </button>
            {h.lastRecording && (
              <button className="btn" onClick={() => exportRecording(h.lastRecording!)}>
                Export run
              </button>
            )}
          </div>
        </div>
      )}

      <div className="hud-bottom">
        <div className="panel small help">W/↑ throttle · S/↓/Space brake · A/D/←/→ steer · R restart · C camera · gamepad supported</div>
      </div>
    </div>
  );
}

function CoachPanel() {
  const c = useHud((s) => s.coach);
  if (c.status === 'idle') return <div className="coach muted">Saving run…</div>;
  if (c.status === 'loading') return <div className="coach muted">🎧 Race engineer is looking at your data…</div>;
  if (c.status === 'error') return <div className="coach muted">Race engineer unavailable: {c.error}</div>;
  return (
    <div className="coach">
      <div className="coach-head">
        <span>🎧 Race engineer</span>
        <span className={`badge ${c.source}`}>{c.source === 'gemini' ? '✦ Gemini' : 'offline'}</span>
      </div>
      <div className="coach-headline">{c.headline}</div>
      {c.reference === 'none' && <div className="small muted">First run on this track — next time you'll be compared to your best.</div>}
      <ol>
        {c.tips.map((t, i) => (
          <li key={i}>
            <b>{t.title}</b>
            {t.gain ? <span className="gain"> ~{t.gain.toFixed(2)} s</span> : null}
            <div className="small">{t.detail}</div>
          </li>
        ))}
      </ol>
    </div>
  );
}
