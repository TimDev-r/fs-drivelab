import { AUTOCROSS } from '../rules/fsConfig';
import { fnv1a } from '../sim/prng';
import { buildClosedTrack } from '../tracks/builder';
import { generateProceduralTrack } from '../tracks/procedural';
import type { Track, Vec2 } from '../tracks/types';
import { fitLapLength, minCenterRadius, validateClosedTrack, type ValidationReport } from '../tracks/validate';
import { geminiJson, isGeminiConfigured, withAiLog, type FilePart } from './gemini';

export interface DesignAttempt {
  n: number;
  source: 'gemini' | 'offline';
  name: string;
  controlPoints: Vec2[];
  width: number;
  report: ValidationReport;
  autoScaled: boolean;
}

export interface DesignResult {
  track: Track | null;
  attempts: DesignAttempt[];
  source: 'gemini' | 'offline';
}

interface GeminiTrack {
  name: string;
  description: string;
  width: number;
  controlPoints: Vec2[];
}

const SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'short catchy track name' },
    description: { type: 'string', description: 'one sentence describing the layout and what it trains' },
    width: { type: 'number', description: 'track width in meters, 3 to 5' },
    controlPoints: {
      type: 'array',
      minItems: 6,
      maxItems: 40,
      description: 'closed loop of spline control points in meters, in driving order, do not repeat the first point',
      items: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] },
    },
  },
  required: ['name', 'description', 'width', 'controlPoints'],
};

function system() {
  return `You design Formula Student Driverless autocross / trackdrive cone tracks.
Output a CLOSED loop as spline control points (centripetal Catmull-Rom through the points) in meters, x/y in a flat 2D plane.
Hard rules (a validator will check them and send you errors to fix):
- lap length (of the smooth spline) between ${AUTOCROSS.lapLength[0]} and ${AUTOCROSS.lapLength[1]} m; aim for ~320 m
- track width ${AUTOCROSS.minTrackWidth}-5 m
- centerline corner radius at least ${minCenterRadius(3.5).toFixed(1)} m everywhere (hairpins included)
- no straight longer than ${AUTOCROSS.maxStraight} m
- the loop must never cross itself, and different parts of the track must stay at least width + 2 m apart
Design tips: control points every 8-30 m; put 2-4 points per corner so the spline follows it; a hairpin needs points on a
semicircle of radius >= 6 m; a slalom is a gentle wave with ~10 m between direction changes and small amplitude (2-4 m).
If an image is given, it is a sketch or a photo of a track map / cone layout: trace its shape (keep the topology and the
order of corners), then scale it so the rules are met. Never output fewer than 6 points.`;
}

/** Gemini designs a track from text and/or an image, then our FS validator checks it; errors go back to Gemini (max 3 tries). */
export async function designTrack(opts: {
  prompt: string;
  image?: FilePart;
  maxAttempts?: number;
  onAttempt?: (a: DesignAttempt) => void;
}): Promise<DesignResult> {
  const attempts: DesignAttempt[] = [];
  const maxAttempts = opts.maxAttempts ?? 3;

  if (!isGeminiConfigured()) {
    const seed = parseInt(fnv1a(opts.prompt || 'random').slice(0, 6), 16);
    const track = await withAiLog('track-designer', 'offline', async () => generateProceduralTrack(seed, { name: opts.prompt ? `Offline: ${opts.prompt.slice(0, 28)}` : undefined }));
    const a: DesignAttempt = { n: 1, source: 'offline', name: track.name, controlPoints: [], width: 3.5, report: { ok: true, errors: [], warnings: ['Gemini not configured: generated a random rule-valid track instead.'], stats: { lapLength: 0, minRadius: 0, longestStraight: 0, minSeparation: 0, width: 3.5 } }, autoScaled: false };
    attempts.push(a);
    opts.onAttempt?.(a);
    return { track, attempts, source: 'offline' };
  }

  let history = '';
  for (let n = 1; n <= maxAttempts; n++) {
    const prompt =
      n === 1
        ? `Design request: ${opts.prompt || '(no text — follow the image)'}`
        : `Design request: ${opts.prompt}\n\nYour previous attempt FAILED validation:\n${history}\nFix every error. Keep the overall character of the design.`;
    const out = await withAiLog('track-designer', 'gemini', () =>
      geminiJson<GeminiTrack>({ system: system(), prompt, files: opts.image ? [opts.image] : undefined, schema: SCHEMA, temperature: 0.7 }),
      `attempt ${n}`,
    );
    const width = Math.min(5, Math.max(AUTOCROSS.minTrackWidth, out.width || 3.5));
    const raw = (out.controlPoints ?? []).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    const scaled = raw.length >= 4 ? fitLapLength(raw) : raw;
    const report = validateClosedTrack(scaled, width);
    const a: DesignAttempt = { n, source: 'gemini', name: out.name, controlPoints: scaled, width, report, autoScaled: scaled !== raw };
    attempts.push(a);
    opts.onAttempt?.(a);
    if (report.ok) {
      return { track: buildClosedTrack({ name: out.name, description: out.description, controlPoints: scaled, width }), attempts, source: 'gemini' };
    }
    history = `controlPoints: ${JSON.stringify(scaled.map((p) => ({ x: +p.x.toFixed(1), y: +p.y.toFixed(1) })))}\nwidth: ${width}\nerrors:\n- ${report.errors.join('\n- ')}`;
  }
  return { track: null, attempts, source: 'gemini' };
}
