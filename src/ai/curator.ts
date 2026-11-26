import { summarizeRun } from '../analysis/summary';
import { TAG_VOCAB } from '../analysis/pretag';
import { DEFAULT_CONDITIONS, type Precipitation } from '../env/conditions';
import { channel, type RunRecording } from '../telemetry/recorder';
import type { RunMeta, RunTag } from '../telemetry/runStore';
import { geminiJson, isGeminiConfigured, withAiLog } from './gemini';

// ------------------------------------------------------------------ tagging

const TAG_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'one sentence describing the run for a dataset browser' },
    tags: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          tag: { type: 'string', description: `one of: ${TAG_VOCAB.join(', ')}; or a new snake_case tag if none fits` },
          start: { type: 'number', description: 'seconds' },
          end: { type: 'number', description: 'seconds' },
          note: { type: 'string' },
        },
        required: ['tag', 'start', 'end'],
      },
    },
  },
  required: ['summary', 'tags'],
};

/** Compact 0.5 s windows so the whole run fits in a small prompt. */
function windows(rec: RunRecording) {
  const ch = (n: Parameters<typeof channel>[1]) => channel(rec, n);
  const [t, v, steer, thr, brk, sf, sr, lat, yr] = [ch('t'), ch('v'), ch('steer'), ch('throttle'), ch('brake'), ch('slipFront'), ch('slipRear'), ch('lateral'), ch('yawRate')];
  const out: Record<string, number>[] = [];
  const step = 25; // 0.5 s at 50 Hz
  for (let i = 0; i < t.length; i += step) {
    const j = Math.min(t.length, i + step);
    const avg = (a: number[]) => a.slice(i, j).reduce((s, x) => s + x, 0) / (j - i);
    const maxAbs = (a: number[]) => Math.max(...a.slice(i, j).map(Math.abs));
    out.push({
      t: +t[i].toFixed(1),
      kmh: +(avg(v) * 3.6).toFixed(0),
      steer: +avg(steer).toFixed(2),
      thr: +avg(thr).toFixed(2),
      brk: +avg(brk).toFixed(2),
      slipF: +maxAbs(sf).toFixed(3),
      slipR: +maxAbs(sr).toFixed(3),
      lat: +avg(lat).toFixed(2),
      yawRate: +avg(yr).toFixed(2),
    });
  }
  return out;
}

export async function tagRunWithGemini(meta: RunMeta, rec: RunRecording): Promise<RunMeta> {
  const payload = {
    track: { name: rec.track.name, discipline: rec.track.discipline, widthHint: 'blue cones left, yellow right' },
    result: rec.result,
    events: rec.events.map((e) => ({ ...e, t: +(e.tick / rec.header.physicsHz).toFixed(2) })),
    summary: summarizeRun(rec),
    ruleBasedTags: meta.tags.filter((x) => x.source === 'rules'),
    windows: windows(rec),
  };
  const out = await withAiLog('dataset-curator', 'gemini', () =>
    geminiJson<{ summary: string; tags: Omit<RunTag, 'source'>[] }>({
      system: `You label Formula Student simulator driving runs for a driverless-car training dataset.
Find situations an ML engineer would want to search for (recoveries, oversteer, late braking, clean laps, mistakes, etc.).
Use the given vocabulary when possible. Each tag needs a time range in seconds from the windows data.
"slipF/slipR" are max tire slip angles in rad (> 0.1 is sliding), "lat" is lateral offset from the centerline in m (+ = left),
"steer" is -1..1 (+ = left). Rule-based tags are hints and may be wrong. Return 3-12 tags, no duplicates of the same range.`,
      prompt: JSON.stringify(payload),
      schema: TAG_SCHEMA,
      temperature: 0.2,
    }),
  );
  const geminiTags: RunTag[] = out.tags.map((x) => ({ ...x, source: 'gemini' as const }));
  return { ...meta, tags: [...meta.tags.filter((x) => x.source === 'rules'), ...geminiTags], geminiTagged: true, summaryNote: out.summary };
}

// ------------------------------------------------------------------ natural-language search

export interface RunFilter {
  trackNames?: string[];
  tagsAny?: string[];
  tagsAll?: string[];
  validOnly?: boolean;
  finishedOnly?: boolean;
  maxConeHits?: number;
  minTopSpeedKmh?: number;
  devices?: string[];
  precipitation?: Precipitation[];
  wetOnly?: boolean;
  timeOfDayRange?: [number, number];
  maxVisibilityM?: number;
  explanation?: string;
}

const FILTER_SCHEMA = {
  type: 'object',
  properties: {
    trackNames: { type: 'array', items: { type: 'string' } },
    tagsAny: { type: 'array', items: { type: 'string' } },
    tagsAll: { type: 'array', items: { type: 'string' } },
    validOnly: { type: 'boolean' },
    finishedOnly: { type: 'boolean' },
    maxConeHits: { type: 'number' },
    minTopSpeedKmh: { type: 'number' },
    devices: { type: 'array', items: { type: 'string', enum: ['keyboard', 'gamepad', 'touch', 'tilt'] } },
    precipitation: { type: 'array', items: { type: 'string', enum: ['none', 'drizzle', 'rain', 'heavy'] } },
    wetOnly: { type: 'boolean' },
    timeOfDayRange: {
      type: 'array',
      items: { type: 'number' },
      minItems: 2,
      maxItems: 2,
      description: '[startHour, endHour] in 0..24 local solar time (if start > end, wraps midnight)',
    },
    maxVisibilityM: { type: 'number', description: 'e.g. 1000 for fog' },
    explanation: { type: 'string', description: 'one short sentence: how the query was interpreted' },
  },
};

function inTimeRange(hour: number, range: [number, number]): boolean {
  const [a, b] = range;
  if (a <= b) return hour >= a && hour <= b;
  return hour >= a || hour <= b;
}

export function applyFilter(metas: RunMeta[], f: RunFilter): RunMeta[] {
  const has = (m: RunMeta, tag: string) => m.tags.some((t) => t.tag === tag);
  return metas.filter((m) => {
    const cond = m.conditions ?? DEFAULT_CONDITIONS;
    return (
      (!f.trackNames?.length || f.trackNames.some((n) => m.trackName.toLowerCase().includes(n.toLowerCase()))) &&
      (!f.tagsAny?.length || f.tagsAny.some((t) => has(m, t))) &&
      (!f.tagsAll?.length || f.tagsAll.every((t) => has(m, t))) &&
      (!f.validOnly || m.valid) &&
      (!f.finishedOnly || m.status === 'finished') &&
      (f.maxConeHits === undefined || m.coneHits <= f.maxConeHits) &&
      (f.minTopSpeedKmh === undefined || m.topSpeed >= f.minTopSpeedKmh) &&
      (!f.devices?.length || f.devices.some((d) => m.devices.includes(d))) &&
      (!f.precipitation?.length || f.precipitation.includes(cond.precipitation)) &&
      (!f.wetOnly || cond.trackWetness >= 0.3) &&
      (!f.timeOfDayRange || inTimeRange(cond.timeOfDay, f.timeOfDayRange)) &&
      (f.maxVisibilityM === undefined || cond.fogVisibilityM <= f.maxVisibilityM)
    );
  });
}

const SYNONYMS: Record<string, string> = {
  clean: 'clean_run', recover: 'off_track_recovery', recovery: 'off_track_recovery', 'off track': 'off_track_recovery', offtrack: 'off_track_recovery',
  oversteer: 'oversteer_correction', drift: 'oversteer_correction', countersteer: 'oversteer_correction', spin: 'spin', understeer: 'understeer',
  cone: 'cone_strike', cones: 'cone_strike', crash: 'cone_strike', launch: 'full_send_launch', saw: 'sawing_steering', late: 'late_braking', early: 'early_braking',
};

export function offlineFilter(query: string, metas: RunMeta[]): RunFilter {
  const q = query.toLowerCase();
  const tagsAny = new Set<string>();
  for (const t of TAG_VOCAB) if (q.includes(t.replace(/_/g, ' ')) || q.includes(t)) tagsAny.add(t);
  for (const [k, v] of Object.entries(SYNONYMS)) if (q.includes(k)) tagsAny.add(v);
  const trackNames = [...new Set(metas.map((m) => m.trackName))].filter((n) => q.includes(n.toLowerCase()));
  const devices = (['keyboard', 'gamepad', 'touch', 'tilt'] as const).filter((d) => q.includes(d) || (d === 'touch' && q.includes('phone')));

  let precipitation: Precipitation[] | undefined;
  if (/\bheavy rain\b/.test(q)) precipitation = ['heavy'];
  else if (/\bdrizzle\b|\blight rain\b/.test(q)) precipitation = ['drizzle'];
  else if (/\brain\b|\brainy\b|\braining\b/.test(q)) precipitation = ['drizzle', 'rain', 'heavy'];

  const wetOnly = /\bwet\b|\bdamp\b|\bpuddle/.test(q) || undefined;

  let timeOfDayRange: [number, number] | undefined;
  if (/\bnight\b|\bdark\b|\bfloodlit\b/.test(q)) timeOfDayRange = [21, 5];
  else if (/\bdusk\b|\bsunset\b|\btwilight\b/.test(q)) timeOfDayRange = [18.5, 21.5];
  else if (/\bevening\b/.test(q)) timeOfDayRange = [17, 22];
  else if (/\bmorning\b|\bdawn\b|\bsunrise\b/.test(q)) timeOfDayRange = [5, 11.5];

  const maxVisibilityM = /\bfog\b|\bfoggy\b|\bmist\b/.test(q) ? 1000 : undefined;

  const summaryParts = [
    ...tagsAny,
    ...trackNames,
    ...devices,
    ...(precipitation ? [`rain:${precipitation.join('/')}`] : []),
    ...(wetOnly ? ['wet'] : []),
    ...(timeOfDayRange ? [`time:${timeOfDayRange[0]}-${timeOfDayRange[1]}h`] : []),
    ...(maxVisibilityM ? [`vis<=${maxVisibilityM}m`] : []),
  ];

  return {
    tagsAny: [...tagsAny],
    trackNames,
    devices,
    precipitation,
    wetOnly,
    timeOfDayRange,
    maxVisibilityM,
    validOnly: /\bvalid\b/.test(q) || undefined,
    explanation: `Keyword match (offline): ${summaryParts.join(', ') || 'no keywords recognised — showing all'}`,
  };
}

export async function searchRuns(query: string, metas: RunMeta[]): Promise<{ filter: RunFilter; results: RunMeta[]; source: 'gemini' | 'offline' }> {
  if (isGeminiConfigured()) {
    try {
      const tagsInData = [...new Set(metas.flatMap((m) => m.tags.map((t) => t.tag)))];
      const filter = await withAiLog('dataset-search', 'gemini', () =>
        geminiJson<RunFilter>({
          system: `Convert a natural-language request for driving runs into a JSON filter. Only use tag names that exist in the data.
Use precipitation/wetOnly/timeOfDayRange/maxVisibilityM when the user asks about weather, rain, wet track, fog, morning, dusk, evening, or night.
Leave fields out when the request does not constrain them.`,
          prompt: JSON.stringify({ request: query, tagsInData, tagVocabulary: TAG_VOCAB, tracks: [...new Set(metas.map((m) => m.trackName))] }),
          schema: FILTER_SCHEMA,
          temperature: 0,
        }),
      );
      return { filter, results: applyFilter(metas, filter), source: 'gemini' };
    } catch (e) {
      console.warn('Gemini search failed, using keyword search', e);
    }
  }
  const filter = offlineFilter(query, metas);
  return { filter, results: applyFilter(metas, filter), source: 'offline' };
}
