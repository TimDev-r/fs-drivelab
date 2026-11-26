/**
 * Gemini access via Firebase AI Logic (no API key in the client bundle; protect with App Check).
 *
 * Configure in `.env.local` (see `.env.example`). If not configured, every AI feature falls back to a
 * deterministic offline implementation so the demo never breaks, and the UI labels results as "offline".
 */

const env = import.meta.env;

export const GEMINI_MODEL: string = env.VITE_GEMINI_MODEL || 'gemini-3.6-flash';

export function isGeminiConfigured(): boolean {
  return Boolean(env.VITE_FIREBASE_API_KEY && env.VITE_FIREBASE_PROJECT_ID && env.VITE_FIREBASE_APP_ID);
}

export interface FilePart {
  mimeType: string;
  /** base64 without data: prefix */
  data: string;
}

export interface JsonRequest {
  system: string;
  prompt: string;
  files?: FilePart[];
  /** JSON Schema for the response (Gemini structured output) */
  schema: Record<string, unknown>;
  temperature?: number;
}

type GenerateFn = (req: JsonRequest) => Promise<string>;
let generate: Promise<GenerateFn> | null = null;

async function init(): Promise<GenerateFn> {
  // Lazy-load Firebase so the 3D sim does not pay for it on startup.
  const [{ initializeApp }, ai] = await Promise.all([import('firebase/app'), import('firebase/ai')]);
  const app = initializeApp({
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    appId: env.VITE_FIREBASE_APP_ID,
  });
  if (env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY) {
    const { initializeAppCheck, ReCaptchaEnterpriseProvider } = await import('firebase/app-check');
    initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY), isTokenAutoRefreshEnabled: true });
  }
  const aiInstance = ai.getAI(app, { backend: new ai.GoogleAIBackend() });
  return async (req) => {
    const model = ai.getGenerativeModel(aiInstance, {
      model: GEMINI_MODEL,
      systemInstruction: req.system,
      generationConfig: {
        responseMimeType: 'application/json',
        responseJsonSchema: req.schema,
        temperature: req.temperature ?? 0.4,
      },
    });
    const parts = [
      { type: 'text' as const, text: req.prompt },
      ...(req.files ?? []).map((f) => ({ type: 'inlineData' as const, inlineData: { mimeType: f.mimeType, data: f.data } })),
    ];
    const res = await model.generateContent(parts);
    return res.response.text();
  };
}

/** Calls Gemini with structured JSON output and parses the result. Throws if not configured or on API errors. */
export async function geminiJson<T>(req: JsonRequest): Promise<T> {
  if (!isGeminiConfigured()) throw new Error('Gemini is not configured (see .env.example)');
  if (!generate) generate = init();
  const text = await (await generate)(req);
  try {
    return JSON.parse(text) as T;
  } catch {
    // tolerate code fences just in case
    const m = text.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]) as T;
    throw new Error('Gemini returned invalid JSON');
  }
}

export async function fileToPart(file: File): Promise<FilePart> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) bin += String.fromCharCode(...buf.subarray(i, i + chunk));
  return { mimeType: file.type || 'application/octet-stream', data: btoa(bin) };
}

/** Tracks every AI call for the "Gemini usage" panel in the demo. */
export const aiLog: { at: string; feature: string; source: 'gemini' | 'offline'; ok: boolean; ms: number; note?: string }[] = [];
export async function withAiLog<T>(feature: string, source: 'gemini' | 'offline', fn: () => Promise<T>, note?: string): Promise<T> {
  const t0 = performance.now();
  try {
    const r = await fn();
    aiLog.unshift({ at: new Date().toISOString(), feature, source, ok: true, ms: Math.round(performance.now() - t0), note });
    return r;
  } catch (e) {
    aiLog.unshift({ at: new Date().toISOString(), feature, source, ok: false, ms: Math.round(performance.now() - t0), note: String(e) });
    throw e;
  }
}
