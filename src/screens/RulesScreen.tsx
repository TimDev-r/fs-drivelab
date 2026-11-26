import { useState } from 'react';
import { aiLog, fileToPart, GEMINI_MODEL, isGeminiConfigured } from '../ai/gemini';
import { checkRulebook, RULE_KEYS, type RuleDiff } from '../ai/rulebook';
import { downloadText } from '../Hud';

export function RulesScreen() {
  const [busy, setBusy] = useState(false);
  const [doc, setDoc] = useState<string | null>(null);
  const [diffs, setDiffs] = useState<RuleDiff[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setError(null);
    setDiffs(null);
    try {
      const r = await checkRulebook(await fileToPart(f));
      setDoc(r.document);
      setDiffs(r.diffs);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const mismatches = diffs?.filter((d) => d.status === 'mismatch') ?? [];

  return (
    <div className="page">
      <h1>✦ Rulebook Checker</h1>
      <p className="muted">
        Upload the official FS Rules or your event's competition handbook (PDF). Gemini reads the whole document, extracts every value the
        simulator relies on with a rule reference, and we diff it against <code>src/rules/fsConfig.ts</code>.
      </p>
      <div className="card">
        <div className="row">
          <label className={`btn primary ${!isGeminiConfigured() ? 'disabled' : ''}`}>
            {busy ? 'Gemini is reading the rulebook…' : '📄 Upload rulebook PDF'}
            <input type="file" accept="application/pdf" hidden disabled={busy || !isGeminiConfigured()} onChange={(e) => onFile(e.target.files?.[0])} />
          </label>
          {!isGeminiConfigured() && <span className="small warn-text">Needs Gemini (see .env.example) — there is no offline fallback for reading PDFs.</span>}
        </div>
      </div>
      {error && <div className="card bad">{error}</div>}
      {doc && <div className="small muted">Document: {doc}</div>}

      <table className="rules">
        <thead>
          <tr>
            <th>Constant</th>
            <th>Simulator</th>
            <th>Rulebook</th>
            <th>Rule</th>
            <th>Evidence</th>
          </tr>
        </thead>
        <tbody>
          {(diffs ?? RULE_KEYS.map((k) => ({ key: k.key, current: k.current, unit: k.unit, value: null, ruleRef: '', evidence: k.description, status: 'pending' as const, found: false }))).map((d) => (
            <tr key={d.key} className={d.status}>
              <td><code>{d.key}</code></td>
              <td>{d.current} {d.unit}</td>
              <td>{d.value ?? '—'}</td>
              <td>{d.ruleRef}</td>
              <td className="small">{d.status === 'match' ? '✓ ' : d.status === 'mismatch' ? '✗ ' : ''}{d.evidence}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {mismatches.length > 0 && (
        <button className="btn" onClick={() => downloadText('fsConfig-rulebook-diff.json', JSON.stringify(mismatches, null, 2))}>
          ⬇ Download {mismatches.length} mismatch{mismatches.length > 1 ? 'es' : ''} as JSON
        </button>
      )}

      <h2>Gemini usage this session</h2>
      <p className="small muted">Model: {GEMINI_MODEL} · {isGeminiConfigured() ? 'Firebase AI Logic configured' : 'not configured (offline fallbacks active)'}</p>
      <AiLogTable />
    </div>
  );
}

function AiLogTable() {
  const [, force] = useState(0);
  return (
    <>
      <button className="btn" onClick={() => force((x) => x + 1)}>Refresh</button>
      <table className="rules">
        <thead>
          <tr><th>Time</th><th>Feature</th><th>Source</th><th>OK</th><th>ms</th><th>Note</th></tr>
        </thead>
        <tbody>
          {aiLog.slice(0, 50).map((l, i) => (
            <tr key={i}>
              <td className="small">{new Date(l.at).toLocaleTimeString()}</td>
              <td>{l.feature}</td>
              <td><span className={`badge ${l.source}`}>{l.source}</span></td>
              <td>{l.ok ? '✓' : '✗'}</td>
              <td>{l.ms}</td>
              <td className="small">{l.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export { downloadText };
