import { useEffect } from 'react';
import { useHud } from './game/hudStore';
import type { RunRecording } from './telemetry/recorder';

const fmt = (t: number) => t.toFixed(3);

function exportRecording(rec: RunRecording) {
  // Phase 4 replaces this with the compressed binary format. JSON keeps Phase 1 inspectable.
  const data = { header: rec.header, ticks: rec.ticks, inputs: Array.from(rec.inputs) };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `run-${rec.header.trackId}-${rec.header.createdAt.replace(/[:.]/g, '-')}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function Hud() {
  const h = useHud();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code === 'KeyR') useHud.getState().restart();
      if (e.code === 'KeyC') useHud.getState().cycleCamera();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const statusText =
    h.status === 'staged' ? 'Staged — accelerate to cross the start line' : h.status === 'running' ? 'Running' : 'Finished';

  return (
    <div className="hud">
      <div className="hud-top">
        <div className="panel">
          <div className="label">FS DriveLab · Acceleration</div>
          <div className="status">{statusText}</div>
        </div>
        <div className="panel timer">
          <div className="label">{h.status === 'finished' ? 'Raw time' : 'Time'}</div>
          <div className="big">{fmt(h.runTime)}</div>
          {h.coneHits > 0 && <div className="pen">+{h.coneHits} cone{h.coneHits > 1 ? 's' : ''} (DOO)</div>}
        </div>
        <div className="panel speed">
          <div className="big">{Math.round(h.speedKmh)}</div>
          <div className="label">km/h</div>
        </div>
      </div>

      {h.offTrackNow && <div className="warn">OFF TRACK — return between the cones</div>}

      {h.status === 'finished' && (
        <div className="result panel">
          <div className="label">Result</div>
          {h.valid && h.totalTime !== null ? (
            <div className="big">{fmt(h.totalTime)} s</div>
          ) : (
            <div className="big dnf">DNF</div>
          )}
          <div className="small">
            raw {fmt(h.runTime)} s · {h.coneHits} cone penalty{h.coneHits === 1 ? '' : 'ies'}
            {!h.valid && ' · off course'}
          </div>
          <div className="small">Press R to run again</div>
        </div>
      )}

      <div className="hud-bottom">
        <div className="panel small">
          W/↑ throttle · S/↓/Space brake · A/D/←/→ steer · R restart · C camera
          <span className="touch-note"> · touch & tilt controls arrive in Phase 2</span>
        </div>
        {h.lastRecording && (
          <button className="panel btn" onClick={() => exportRecording(h.lastRecording!)}>
            Export last run ({h.lastRecording.ticks} ticks)
          </button>
        )}
      </div>
    </div>
  );
}
