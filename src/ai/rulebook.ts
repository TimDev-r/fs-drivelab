import { ACCELERATION, AUTOCROSS, CONE, MAX_CONE_SPACING_STRAIGHT, PENALTY, SKIDPAD } from '../rules/fsConfig';
import { geminiJson, withAiLog, type FilePart } from './gemini';

/** The constants we want to verify, with a description Gemini can search the rulebook for. */
export const RULE_KEYS: { key: string; current: number; unit: string; description: string }[] = [
  { key: 'CONE.small.base', current: CONE.small.base, unit: 'm', description: 'base width of the small track cones (blue/yellow/small orange)' },
  { key: 'CONE.small.height', current: CONE.small.height, unit: 'm', description: 'height of the small track cones' },
  { key: 'CONE.large.base', current: CONE.large.base, unit: 'm', description: 'base width of the large orange cones' },
  { key: 'CONE.large.height', current: CONE.large.height, unit: 'm', description: 'height of the large orange cones' },
  { key: 'MAX_CONE_SPACING_STRAIGHT', current: MAX_CONE_SPACING_STRAIGHT, unit: 'm', description: 'maximum distance between cones of the same color along a boundary (driverless tracks)' },
  { key: 'ACCELERATION.length', current: ACCELERATION.length, unit: 'm', description: 'acceleration event: distance from start line to finish line' },
  { key: 'ACCELERATION.width', current: ACCELERATION.width, unit: 'm', description: 'acceleration event: track width (driverless)' },
  { key: 'ACCELERATION.brakingZoneLength', current: ACCELERATION.brakingZoneLength, unit: 'm', description: 'acceleration event: length of the stopping/braking area after the finish line' },
  { key: 'ACCELERATION.stagingDistance', current: ACCELERATION.stagingDistance, unit: 'm', description: 'acceleration event: distance of the staged car (foremost part) behind the start line' },
  { key: 'SKIDPAD.innerDiameter', current: SKIDPAD.innerDiameter, unit: 'm', description: 'skidpad: inner circle diameter' },
  { key: 'SKIDPAD.outerDiameter', current: SKIDPAD.outerDiameter, unit: 'm', description: 'skidpad: outer circle diameter' },
  { key: 'SKIDPAD.centerDistance', current: SKIDPAD.centerDistance, unit: 'm', description: 'skidpad: distance between the centers of the two circles' },
  { key: 'AUTOCROSS.minTrackWidth', current: AUTOCROSS.minTrackWidth, unit: 'm', description: 'autocross/trackdrive: minimum track width' },
  { key: 'AUTOCROSS.maxStraight', current: AUTOCROSS.maxStraight, unit: 'm', description: 'autocross/trackdrive: maximum straight length' },
  { key: 'AUTOCROSS.maxConstantTurnDiameter', current: AUTOCROSS.maxConstantTurnDiameter, unit: 'm', description: 'autocross/trackdrive: maximum diameter of constant turns' },
  { key: 'AUTOCROSS.minHairpinOuterDiameter', current: AUTOCROSS.minHairpinOuterDiameter, unit: 'm', description: 'autocross/trackdrive: minimum outside diameter of hairpins' },
  { key: 'AUTOCROSS.slalomSpacing.min', current: AUTOCROSS.slalomSpacing[0], unit: 'm', description: 'slalom: minimum cone spacing' },
  { key: 'AUTOCROSS.slalomSpacing.max', current: AUTOCROSS.slalomSpacing[1], unit: 'm', description: 'slalom: maximum cone spacing' },
  { key: 'AUTOCROSS.trackdriveLaps', current: AUTOCROSS.trackdriveLaps, unit: 'laps', description: 'trackdrive: number of laps' },
  { key: 'PENALTY.coneDownOrOut', current: PENALTY.coneDownOrOut, unit: 's', description: 'time penalty per cone down or out (DOO)' },
  { key: 'PENALTY.offCourse', current: PENALTY.offCourse, unit: 's', description: 'time penalty for going off course (OC), if any' },
];

export interface RuleFinding {
  key: string;
  found: boolean;
  value: number | null;
  unit: string;
  ruleRef: string;
  evidence: string;
}

export interface RuleDiff extends RuleFinding {
  current: number;
  status: 'match' | 'mismatch' | 'not-found';
}

const SCHEMA = {
  type: 'object',
  properties: {
    document: { type: 'string', description: 'title, organiser and version/year of the document' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          found: { type: 'boolean' },
          value: { type: 'number', nullable: true, description: 'converted to the requested unit' },
          unit: { type: 'string' },
          ruleRef: { type: 'string', description: 'rule number / section, e.g. "D 4.1.2"' },
          evidence: { type: 'string', description: 'short paraphrase of the rule text (max 20 words)' },
        },
        required: ['key', 'found', 'unit', 'ruleRef', 'evidence'],
      },
    },
  },
  required: ['document', 'findings'],
};

/** Gemini reads the official rulebook / handbook PDF and extracts our constants with rule references. */
export async function checkRulebook(pdf: FilePart): Promise<{ document: string; diffs: RuleDiff[] }> {
  const out = await withAiLog('rulebook-checker', 'gemini', () =>
    geminiJson<{ document: string; findings: RuleFinding[] }>({
      system: `You extract numeric values from Formula Student rulebooks and competition handbooks.
For each requested key, find the governing rule in the attached PDF, convert the value to the requested unit,
and cite the rule number. If the document does not specify the value, set found=false and value=null. Never guess.`,
      prompt: `Extract these values:\n${JSON.stringify(RULE_KEYS.map(({ key, unit, description }) => ({ key, unit, description })), null, 1)}`,
      files: [pdf],
      schema: SCHEMA,
      temperature: 0,
    }),
  );
  const diffs = RULE_KEYS.map<RuleDiff>((k) => {
    const f = out.findings.find((x) => x.key === k.key);
    if (!f || !f.found || f.value === null || f.value === undefined) {
      return { key: k.key, found: false, value: null, unit: k.unit, ruleRef: f?.ruleRef ?? '', evidence: f?.evidence ?? '', current: k.current, status: 'not-found' };
    }
    const match = Math.abs(f.value - k.current) <= Math.max(1e-3, Math.abs(k.current) * 0.01);
    return { ...f, current: k.current, status: match ? 'match' : 'mismatch' };
  });
  return { document: out.document, diffs };
}
