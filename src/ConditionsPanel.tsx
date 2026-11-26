import { useApp, type QualityLevel } from './app/appStore';
import {
  CONDITION_PRESETS,
  conditionsLabel,
  formatTimeOfDay,
  gripScale,
  sunPosition,
  type Conditions,
  type Precipitation,
} from './env/conditions';
import { useHud } from './game/hudStore';

const MIN_VIS = 60;
const MAX_VIS = 20000;
const LOG_MIN = Math.log(MIN_VIS);
const LOG_MAX = Math.log(MAX_VIS);

function visToSlider(v: number): number {
  const clamped = Math.max(MIN_VIS, Math.min(MAX_VIS, v));
  return (Math.log(clamped) - LOG_MIN) / (LOG_MAX - LOG_MIN);
}

function sliderToVis(t: number): number {
  return Math.round(Math.exp(LOG_MIN + Math.max(0, Math.min(1, t)) * (LOG_MAX - LOG_MIN)));
}

export function ConditionsPanel({ onClose }: { onClose: () => void }) {
  const conditions = useApp((s) => s.conditions);
  const setConditions = useApp((s) => s.setConditions);
  const randomizeConditions = useApp((s) => s.randomizeConditions);
  const setRandomizeConditions = useApp((s) => s.setRandomizeConditions);
  const quality = useApp((s) => s.quality);
  const setQuality = useApp((s) => s.setQuality);
  const activeConditions = useHud((s) => s.activeConditions);

  const update = (patch: Partial<Conditions>) => {
    setConditions({ ...conditions, ...patch });
    useHud.getState().restart();
  };

  const applyPreset = (c: Conditions) => {
    setConditions({ ...c });
    useHud.getState().restart();
  };

  const toggleRandomize = (checked: boolean) => {
    setRandomizeConditions(checked);
    useHud.getState().restart();
  };

  const sun = sunPosition(conditions);
  const gripPct = Math.round(gripScale(conditions) * 100);

  return (
    <div
      className="cond-backdrop"
      onClick={onClose}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="cond-sheet panel" onClick={(e) => e.stopPropagation()}>
        <div className="row between">
          <div>
            <div className="label">Environment &amp; Graphics</div>
            <div className="small muted">Active run: {conditionsLabel(activeConditions)}</div>
          </div>
          <button className="btn" onClick={onClose} aria-label="Close conditions panel">
            ✕
          </button>
        </div>

        <label className="cond-toggle">
          <input
            type="checkbox"
            checked={randomizeConditions}
            onChange={(e) => toggleRandomize(e.target.checked)}
          />
          <span>🎲 Randomize every run (domain randomization for the dataset)</span>
        </label>

        <div className="label" style={{ marginTop: 10 }}>Presets</div>
        <div className="chips">
          {CONDITION_PRESETS.map((p) => (
            <button
              key={p.id}
              className="chip"
              onClick={() => applyPreset(p.conditions)}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="cond-grid">
          <div className="cond-field">
            <div className="row between small">
              <span>Time of day</span>
              <span>
                {formatTimeOfDay(conditions.timeOfDay)} · Sun {sun.elevationDeg >= 0 ? `+${sun.elevationDeg.toFixed(0)}°` : `${sun.elevationDeg.toFixed(0)}° (night)`}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={24}
              step={0.1}
              value={conditions.timeOfDay}
              onChange={(e) => update({ timeOfDay: Number(e.target.value) })}
            />
          </div>

          <div className="cond-field">
            <div className="row between small">
              <span>Cloud cover</span>
              <span>{Math.round(conditions.cloudCover * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={conditions.cloudCover}
              onChange={(e) => update({ cloudCover: Number(e.target.value) })}
            />
          </div>

          <div className="cond-field">
            <div className="row between small">
              <span>Precipitation</span>
              <span className="muted">rain</span>
            </div>
            <select
              value={conditions.precipitation}
              onChange={(e) => {
                const p = e.target.value as Precipitation;
                const patch: Partial<Conditions> = { precipitation: p };
                if (p !== 'none' && conditions.trackWetness < 0.4) patch.trackWetness = p === 'heavy' ? 0.9 : 0.6;
                if (p !== 'none' && conditions.cloudCover < 0.7) patch.cloudCover = 0.85;
                update(patch);
              }}
            >
              <option value="none">None</option>
              <option value="drizzle">Drizzle</option>
              <option value="rain">Rain</option>
              <option value="heavy">Heavy rain</option>
            </select>
          </div>

          <div className="cond-field">
            <div className="row between small">
              <span>Track wetness (grip {gripPct}%)</span>
              <span>{Math.round(conditions.trackWetness * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={conditions.trackWetness}
              onChange={(e) => update({ trackWetness: Number(e.target.value) })}
            />
          </div>

          <div className="cond-field">
            <div className="row between small">
              <span>Fog visibility</span>
              <span>{conditions.fogVisibilityM >= 1000 ? `${(conditions.fogVisibilityM / 1000).toFixed(1)} km` : `${conditions.fogVisibilityM} m`}</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={visToSlider(conditions.fogVisibilityM)}
              onChange={(e) => update({ fogVisibilityM: sliderToVis(Number(e.target.value)) })}
            />
          </div>

          <div className="cond-field">
            <div className="row between small">
              <span>Wind speed</span>
              <span>{conditions.windSpeed.toFixed(1)} m/s</span>
            </div>
            <input
              type="range"
              min={0}
              max={25}
              step={0.5}
              value={conditions.windSpeed}
              onChange={(e) => update({ windSpeed: Number(e.target.value) })}
            />
          </div>

          <div className="cond-field">
            <div className="row between small">
              <span>Wind direction (from)</span>
              <span>{Math.round(conditions.windDirDeg)}°</span>
            </div>
            <input
              type="range"
              min={0}
              max={360}
              step={5}
              value={conditions.windDirDeg}
              onChange={(e) => update({ windDirDeg: Number(e.target.value) })}
            />
          </div>

          <div className="cond-field">
            <div className="row between small">
              <span>Air / Track temp</span>
              <span>{conditions.airTempC}°C / {conditions.trackTempC}°C</span>
            </div>
            <div className="row">
              <input
                type="range"
                min={-5}
                max={42}
                step={1}
                value={conditions.airTempC}
                onChange={(e) => update({ airTempC: Number(e.target.value) })}
                title="Air temperature (°C)"
                style={{ flex: 1 }}
              />
              <input
                type="range"
                min={-5}
                max={55}
                step={1}
                value={conditions.trackTempC}
                onChange={(e) => update({ trackTempC: Number(e.target.value) })}
                title="Track temperature (°C)"
                style={{ flex: 1 }}
              />
            </div>
          </div>

          <div className="cond-field">
            <div className="row between small">
              <span>Graphics quality</span>
              <span className="muted">shadows &amp; FX</span>
            </div>
            <select
              value={quality}
              onChange={(e) => setQuality(e.target.value as QualityLevel)}
            >
              <option value="low">Low (phone / fast)</option>
              <option value="medium">Medium</option>
              <option value="high">High (desktop)</option>
            </select>
          </div>
        </div>

        <div className="small muted" style={{ marginTop: 8 }}>
          Changing weather or time of day restarts the run so recorded telemetry stays consistent.
        </div>
      </div>
    </div>
  );
}
