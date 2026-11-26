import { geminiJson, isGeminiConfigured, withAiLog } from '../ai/gemini';
import { summarizeRun, type LapSummary } from '../analysis/summary';
import type { CoachState, CoachTip } from '../game/hudStore';
import type { RunRecording } from '../telemetry/recorder';
import { bestRunFor, getRun } from '../telemetry/runStore';

const SYSTEM = `You are the race engineer of a Formula Student team, talking to a driver right after a run in the team's simulator.
You get a JSON summary of the driver's run and (if available) of their personal-best reference run on the same track.
Rules:
- Give 2-3 tips, most valuable first. Each tip must reference concrete numbers from the data (sector, corner id, speeds, distances).
- Be specific and actionable ("brake ~8 m later into corner 3", "get to full throttle 5 m earlier after the apex of corner 2").
- Estimate the time gain per tip in seconds when you can; never invent data that is not in the summary.
- Penalties: each cone down = +2 s; leaving the track makes the run invalid (DNF). If cones/off-track happened, the first tip is about that.
- Acceleration event: focus on launch (0-100 km/h), staying straight with minimal steering, full throttle until the finish line.
- Keep the headline under 12 words and each detail under 40 words. Friendly, direct, no fluff.`;

const SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string' },
    tips: {
      type: 'array',
      minItems: 1,
      maxItems: 3,
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          detail: { type: 'string' },
          gain: { type: 'number', description: 'estimated time gain in seconds' },
        },
        required: ['title', 'detail'],
      },
    },
  },
  required: ['headline', 'tips'],
};

/** Offline race engineer: deterministic rules on the same summaries. */
export function offlineTips(me: LapSummary, ref: LapSummary | null): { headline: string; tips: CoachTip[] } {
  const tips: CoachTip[] = [];
  if (me.offCourse) tips.push({ title: 'Stay inside the cones', detail: 'Leaving the track makes the run a DNF. Slow down a little where you went wide and keep all four wheels between blue and yellow.' });
  if (me.coneHits > 0) tips.push({ title: `${me.coneHits} cone${me.coneHits > 1 ? 's' : ''} = +${me.coneHits * 2} s`, detail: 'Each knocked cone costs 2 seconds — more than most driving mistakes. Give the inside cones a bit more room.', gain: me.coneHits * 2 });

  if (ref) {
    const deltas = me.sectorTimes.map((t, i) => ({ i, d: t - (ref.sectorTimes[i] ?? t) }));
    deltas.sort((a, b) => b.d - a.d);
    const worst = deltas[0];
    if (worst && worst.d > 0.05) {
      tips.push({
        title: `Sector ${worst.i + 1} is where the time is`,
        detail: `You lost ${worst.d.toFixed(2)} s there vs your reference run; sector end speed ${me.sectorEndSpeedsKmh[worst.i] ?? '?'} km/h vs ${ref.sectorEndSpeedsKmh[worst.i] ?? '?'} km/h.`,
        gain: +worst.d.toFixed(2),
      });
    }
    for (const c of me.corners) {
      const r = ref.corners.find((x) => x.id === c.id);
      if (!r || tips.length >= 3) continue;
      if (c.brakeBeforeEntryM !== null && r.brakeBeforeEntryM !== null && c.brakeBeforeEntryM - r.brakeBeforeEntryM > 5) {
        tips.push({ title: `Brake later into corner ${c.id}`, detail: `You braked ${c.brakeBeforeEntryM.toFixed(0)} m before entry; on your reference run it was ${r.brakeBeforeEntryM.toFixed(0)} m.` });
      } else if (r.apexSpeedKmh - c.apexSpeedKmh > 3) {
        tips.push({ title: `Carry more speed in corner ${c.id}`, detail: `Apex speed ${c.apexSpeedKmh} km/h vs ${r.apexSpeedKmh} km/h on your reference run.` });
      }
    }
  }
  if (me.discipline === 'acceleration' && tips.length < 3) {
    if (me.fullThrottleFrac < 0.9) tips.push({ title: 'Flat out, all the way', detail: `You were at full throttle ${(me.fullThrottleFrac * 100).toFixed(0)} % of the run. In acceleration, every lift costs time.` });
    if (me.steeringActivity > 0.3) tips.push({ title: 'Hands still', detail: 'Small steering corrections scrub speed. Line up straight before launching and keep inputs tiny.' });
  }
  if (me.coastingFrac > 0.15 && tips.length < 3) tips.push({ title: 'Less coasting', detail: `${(me.coastingFrac * 100).toFixed(0)} % of the time you were on neither pedal. Be on the brakes or on the throttle.` });
  if (me.steeringActivity > 0.8 && tips.length < 3) tips.push({ title: 'Smoother hands', detail: 'Lots of steering corrections — pick one line per corner and commit to it.' });
  if (!tips.length && me.discipline === 'acceleration') {
    tips.push({
      title: 'Textbook acceleration run',
      detail: `0–100 km/h in ${me.zeroTo100 ?? '?'} s, flat out ${(me.fullThrottleFrac * 100).toFixed(0)} % of the run, straight line. The rest of the time is in the car setup, not the driver — load another car JSON to compare.`,
    });
  }
  if (!tips.length) {
    const slowest = [...me.corners].sort((a, b) => a.apexSpeedKmh - b.apexSpeedKmh)[0];
    tips.push({
      title: 'Clean run!',
      detail: slowest
        ? `Nothing obvious to fix. Next target: corner ${slowest.id} (apex ${slowest.apexSpeedKmh} km/h) — brake a little later and carry more speed.`
        : 'Nothing obvious to fix. Push a little harder next time.',
    });
  }

  const headline = me.valid && me.coneHits === 0 ? (ref ? 'Solid run — here is where the next tenth is' : 'First clean run — baseline set!') : 'Fix the penalties first';
  return { headline, tips: tips.slice(0, 3) };
}

/** Race engineer: compares a finished run to the personal best on the same track. */
export async function coachRun(rec: RunRecording): Promise<CoachState> {
  const me = summarizeRun(rec);
  const refMeta = await bestRunFor(rec.header.trackHash, rec.header.runId).catch(() => null);
  const refRec = refMeta ? await getRun(refMeta.runId).catch(() => undefined) : undefined;
  const ref = refRec ? summarizeRun(refRec) : null;
  const reference = ref ? 'personal-best' : 'none';

  if (isGeminiConfigured()) {
    try {
      const out = await withAiLog('race-engineer', 'gemini', () =>
        geminiJson<{ headline: string; tips: CoachTip[] }>({
          system: SYSTEM,
          prompt: JSON.stringify({ thisRun: me, personalBest: ref }),
          schema: SCHEMA,
        }),
      );
      return { status: 'done', source: 'gemini', headline: out.headline, tips: out.tips.slice(0, 3), runId: rec.header.runId, reference };
    } catch (e) {
      console.warn('Gemini coach failed, using offline engineer', e);
    }
  }
  const out = await withAiLog('race-engineer', 'offline', async () => offlineTips(me, ref));
  return { status: 'done', source: 'offline', ...out, runId: rec.header.runId, reference };
}
