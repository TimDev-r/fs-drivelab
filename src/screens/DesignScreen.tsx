import { useState } from 'react';
import { isGeminiConfigured } from '../ai/gemini';
import { fileToPart } from '../ai/gemini';
import { designTrack, type DesignAttempt } from '../ai/trackDesigner';
import { useApp } from '../app/appStore';
import { generateProceduralTrack } from '../tracks/procedural';
import type { Track } from '../tracks/types';
import { TrackPreview } from './TrackPreview';

const EXAMPLES = [
  'Technical autocross: long slalom after the start, two hairpins, one fast sweeper',
  'Tight track with many left-handers to test cone detection in low-speed corners',
  'Flowing high-speed layout with a chicane at the end of the main straight',
];

export function DesignScreen() {
  const { saveTrack, setTrack, setScreen, savedTracks, deleteTrack } = useApp();
  const [prompt, setPrompt] = useState(EXAMPLES[0]);
  const [image, setImage] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempts, setAttempts] = useState<DesignAttempt[]>([]);
  const [result, setResult] = useState<Track | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setAttempts([]);
    setResult(null);
    setError(null);
    try {
      const res = await designTrack({
        prompt,
        image: image ? await fileToPart(image) : undefined,
        onAttempt: (a) => setAttempts((x) => [...x, a]),
      });
      if (res.track) {
        setResult(res.track);
        saveTrack(res.track);
      } else setError('Gemini could not produce a rule-valid track in 3 attempts. Try a simpler description.');
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const random = () => {
    const t = generateProceduralTrack(Math.floor(Math.random() * 1e6));
    setResult(t);
    setAttempts([]);
    saveTrack(t);
  };

  const drive = (t: Track) => {
    setTrack(t);
    setScreen('drive');
  };

  return (
    <div className="page">
      <h1>✦ AI Track Designer</h1>
      <p className="muted">
        Describe a track or upload a sketch / photo of a cone map. Gemini designs it, our Formula Student validator checks it, and any
        rule violations go back to Gemini to fix. {!isGeminiConfigured() && <b>Gemini is not configured — offline mode makes a random valid track.</b>}
      </p>

      <div className="card">
        <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3} placeholder="Describe the track…" />
        <div className="chips">
          {EXAMPLES.map((e) => (
            <button key={e} className="chip" onClick={() => setPrompt(e)}>
              {e.split(':')[0].slice(0, 40)}
            </button>
          ))}
        </div>
        <div className="row">
          <label className="btn">
            📷 {image ? image.name : 'Sketch / photo (optional)'}
            <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => setImage(e.target.files?.[0] ?? null)} />
          </label>
          {image && (
            <button className="btn" onClick={() => setImage(null)}>
              ✕
            </button>
          )}
          <button className="btn primary" disabled={busy} onClick={run}>
            {busy ? 'Designing…' : '✦ Design with Gemini'}
          </button>
          <button className="btn" disabled={busy} onClick={random}>
            🎲 Random valid track
          </button>
        </div>
      </div>

      {attempts.length > 0 && (
        <div className="attempts">
          {attempts.map((a) => (
            <div key={a.n} className={`card attempt ${a.report.ok ? 'ok' : 'bad'}`}>
              <div className="row between">
                <b>
                  Attempt {a.n} · {a.name}
                </b>
                <span className={`badge ${a.source}`}>{a.source === 'gemini' ? '✦ Gemini' : 'offline'}</span>
              </div>
              {a.controlPoints.length > 0 && <TrackPreview points={a.controlPoints} size={200} />}
              {a.report.stats.lapLength > 0 && (
                <div className="small muted">
                  lap {a.report.stats.lapLength.toFixed(0)} m · min radius {a.report.stats.minRadius.toFixed(1)} m · longest straight{' '}
                  {a.report.stats.longestStraight.toFixed(0)} m{a.autoScaled ? ' · auto-scaled to lap length' : ''}
                </div>
              )}
              {a.report.ok ? <div className="ok-text">✓ Passes FS layout rules</div> : <ul className="errors">{a.report.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
              {a.report.warnings.map((w) => (
                <div key={w} className="small warn-text">
                  ⚠ {w}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {error && <div className="card bad">{error}</div>}

      {result && (
        <div className="card result-card">
          <div className="row between">
            <div>
              <h2>{result.name}</h2>
              <div className="muted small">{result.description}</div>
              <div className="small">
                {result.cones.length} cones · track hash {result.hash}
              </div>
            </div>
            <button className="btn primary big-btn" onClick={() => drive(result)}>
              Drive it ▶
            </button>
          </div>
          <TrackPreview track={result} size={520} />
        </div>
      )}

      {savedTracks.length > 0 && (
        <>
          <h2>Saved tracks</h2>
          <div className="grid">
            {savedTracks.map((t) => (
              <div key={t.id} className="card mini">
                <TrackPreview track={t} size={200} />
                <div className="small">
                  <b>{t.name}</b>
                </div>
                <div className="row">
                  <button className="btn" onClick={() => drive(t)}>
                    Drive
                  </button>
                  <button className="btn" onClick={() => deleteTrack(t.id)}>
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
