/**
 * Optional AI mode (switched on by a trainer). Calls the Claude API straight from the browser with a key
 * stored only on this device. Sends the job post and answers to Anthropic. Everything here falls back to the
 * offline engine on any error.
 */
import { z } from 'zod';
import { db } from '../../data/db';
import type { Difficulty, Question } from '../../engines/interview/types';

export const AI_MODELS = [
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5: faster, cheaper' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5: better feedback' },
];
export const API_URL = 'https://api.anthropic.com/v1/messages';

export interface AiSettings {
  enabled: boolean;
  key: string;
  model: string;
}

export async function loadAi(): Promise<AiSettings> {
  const rows = await db.settings.bulkGet(['ai.enabled', 'ai.key', 'ai.model']);
  return { enabled: !!rows[0]?.value, key: String(rows[1]?.value ?? ''), model: String(rows[2]?.value ?? AI_MODELS[0].id) };
}

export async function saveAi(s: Partial<AiSettings>): Promise<void> {
  if (s.enabled !== undefined) await db.settings.put({ key: 'ai.enabled', value: s.enabled });
  if (s.key !== undefined) await db.settings.put({ key: 'ai.key', value: s.key.trim() });
  if (s.model !== undefined) await db.settings.put({ key: 'ai.model', value: s.model });
}

export const aiUsable = (s: AiSettings) => s.enabled && s.key.length > 20;

type Block =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | { type: 'document'; source: { type: 'base64'; media_type: 'application/pdf'; data: string } };

async function call(s: AiSettings, system: string, content: Block[], maxTokens: number): Promise<string> {
  if (!navigator.onLine) throw new Error('No internet connection.');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60_000);
  try {
    const r = await fetch(API_URL, {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': s.key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({ model: s.model, max_tokens: maxTokens, system, messages: [{ role: 'user', content }] }),
    });
    if (!r.ok) {
      const msg = r.status === 401 ? 'The API key was rejected.' : r.status === 429 ? 'Too many requests or no credit left.' : `The AI service answered ${r.status}.`;
      throw new Error(msg);
    }
    const j = (await r.json()) as { content?: { type: string; text?: string }[] };
    return (j.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  } finally {
    clearTimeout(timer);
  }
}

function jsonFrom(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The AI reply was not in the expected format.');
  return JSON.parse(text.slice(start, end + 1));
}

const keyPoint = z.object({ label: z.string().min(2).max(120), any: z.array(z.string().min(1).max(40)).min(1).max(12) });
const genSchema = z.object({
  title: z.string().max(120).default(''),
  company: z.string().max(120).default(''),
  questions: z
    .array(
      z.object({
        category: z.enum(['technical', 'behavioural', 'situational', 'safety', 'motivation', 'role', 'closing']),
        text: z.string().min(10).max(400),
        keyPoints: z.array(keyPoint).min(2).max(6),
        model: z.string().min(30).max(1500),
        followUp: z.string().max(300).optional(),
      }),
    )
    .min(3)
    .max(20),
});

const HR_SYSTEM = `You are Naledi, an experienced HR interviewer at an industrial company, running a practice interview for an apprentice or technician in electrical, instrumentation and automation work. You are fair, warm and professional. Safety comes first in every practical answer. Never invent laws, standard clause numbers or company facts that are not in the job post. Use UK/Commonwealth English.`;

export interface FileInput {
  name: string;
  type: string;
  base64: string;
}

/** Ask Claude to read the post (text and, if small enough, the original image or PDF) and write the questions. */
export async function aiGenerate(s: AiSettings, postText: string, file: FileInput | null, difficulty: Difficulty, count: number): Promise<{ title: string; company: string; questions: Question[] }> {
  const n = Math.max(5, Math.min(20, count));
  const content: Block[] = [];
  if (file && file.base64.length < 6_000_000) {
    if (file.type === 'application/pdf') content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: file.base64 } });
    else if (/^image\/(png|jpeg|gif|webp)$/.test(file.type)) content.push({ type: 'image', source: { type: 'base64', media_type: file.type, data: file.base64 } });
  }
  content.push({
    type: 'text',
    text: `Job post text (read on the device; may contain OCR errors):\n"""\n${postText.slice(0, 12000)}\n"""\n\nWrite exactly ${n} interview questions at ${difficulty.toUpperCase()} difficulty for this job. Rules:
- Question 1 is "Tell me about yourself." (category motivation). The last question invites the candidate's own questions (category closing).
- Not purely technical: about 40% technical (matched to the skills in the post), the rest HR: role fit (category role), behavioural (STAR), situational, safety (at least one) and motivation.
- easy = entry level/apprentice, medium = qualified technician, hard = senior/lead.
- For each question give 2–5 keyPoints an interviewer listens for; each has a short label and "any": 1–10 lower-case words or short phrases that show the point was covered.
- "model" is a concise model answer or answer guide (60–150 words). Optional "followUp" probing question.
Reply with JSON only: {"title": "...", "company": "...", "questions": [{"category": "...", "text": "...", "keyPoints": [{"label": "...", "any": ["..."]}], "model": "...", "followUp": "..."}]}`,
  });
  const out = genSchema.parse(jsonFrom(await call(s, HR_SYSTEM, content, 8000)));
  const questions: Question[] = out.questions.slice(0, n).map((q, i) => ({
    id: `ai-${i + 1}`,
    category: q.category,
    difficulty,
    skills: [],
    text: q.text,
    keyPoints: q.keyPoints.map((k) => ({ label: k.label, any: k.any.map((w) => w.toLowerCase()) })),
    model: q.model,
    followUp: q.followUp,
    source: 'ai',
  }));
  return { title: out.title, company: out.company, questions };
}

const assessSchema = z.object({
  score: z.number().min(0).max(100),
  strengths: z.array(z.string().max(300)).max(4).default([]),
  improve: z.array(z.string().max(300)).max(4).default([]),
  followUp: z.string().max(300).nullable().optional(),
});
export type AiAssessment = z.infer<typeof assessSchema>;

export async function aiAssess(s: AiSettings, role: string, q: Question, answer: string): Promise<AiAssessment> {
  const text = `Role: ${role || 'automation technician'}\nQuestion (${q.category}, ${q.difficulty}): ${q.text}\nWhat a good answer covers: ${q.keyPoints.map((k) => k.label).join('; ')}\n\nCandidate's answer:\n"""\n${answer.slice(0, 4000)}\n"""\n\nAssess it as the interviewer. Be specific and kind but honest. If the answer is vague or misses something important, give ONE short follow-up question you would ask in a real interview; otherwise null. Reply with JSON only: {"score": 0-100, "strengths": ["..."], "improve": ["..."], "followUp": "..." or null}`;
  return assessSchema.parse(jsonFrom(await call(s, HR_SYSTEM, [{ type: 'text', text }], 1200)));
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('Could not read the file.'));
    r.readAsDataURL(file);
  });
}
