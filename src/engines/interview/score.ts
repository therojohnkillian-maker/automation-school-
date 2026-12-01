import { countHits } from './analyse';
import type { AnswerScore, Question } from './types';

const STAR = {
  situation: ['when', 'situation', 'at my', 'last year', 'once', 'there was', 'on site', 'project', 'while i', 'during'],
  task: ['my job', 'my role', 'i needed', 'i had to', 'task', 'responsible', 'asked to', 'my part'],
  action: ['i checked', 'i decided', 'i spoke', 'i isolated', 'i tested', 'i measured', 'i replaced', 'i made', 'i asked', 'i told', 'i wrote', 'i found', 'i used', 'i organised', 'i organized', 'i explained', 'i fixed', 'i installed', 'i did', 'i started', 'i traced'],
  result: ['result', 'outcome', 'so that', 'which meant', 'in the end', 'finally', 'reduced', 'improved', 'saved', 'fixed', 'learned', 'learnt', 'since then', 'now i', '%'],
};

function covers(text: string, words: string[]): boolean {
  return words.some((w) => {
    const k = w.toLowerCase().trim();
    if (!k) return false;
    // Short stems such as "isolat" match the start of a word.
    if (/[a-z]$/.test(k) && k.length >= 5 && !k.includes(' ')) return new RegExp(`(^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(text);
    return countHits(text, k) > 0 || (k.includes(' ') && text.includes(k));
  });
}

/**
 * Automatic feedback on a typed answer. It checks the key points an interviewer listens for,
 * structure (STAR) for behavioural questions and length. It is a guide, not a verdict.
 */
export function scoreAnswer(q: Question, answer: string): AnswerScore {
  const text = ` ${answer.toLowerCase().replace(/[’']/g, "'")} `;
  const words = answer.trim().split(/\s+/).filter(Boolean).length;
  const covered: string[] = [];
  const missed: string[] = [];
  for (const k of q.keyPoints) (covers(text, k.any) ? covered : missed).push(k.label);
  const notes: string[] = [];
  let score = q.keyPoints.length ? (covered.length / q.keyPoints.length) * 80 : 60;

  if (q.category === 'closing') {
    const asked = (answer.match(/\?/g) ?? []).length;
    score = Math.min(100, (asked >= 2 ? 70 : asked === 1 ? 50 : 20) + covered.length * 15);
    if (asked === 0) notes.push('Ask two or three real questions. Saying "no questions" can look like a lack of interest.');
  }

  if (q.category === 'behavioural' || q.category === 'role' || /tell me about a time|describe a time|give (me )?an example/i.test(q.text)) {
    const parts = (Object.keys(STAR) as (keyof typeof STAR)[]).filter((p) => covers(text, STAR[p]));
    score += parts.length * 4;
    const missing = (Object.keys(STAR) as (keyof typeof STAR)[]).filter((p) => !parts.includes(p));
    if (missing.length) notes.push(`Structure: use STAR. Your answer is light on: ${missing.map((m) => m[0].toUpperCase() + m.slice(1)).join(', ')}.`);
    const we = countHits(text, 'we');
    const i = countHits(text, 'i');
    if (we > i + 2) notes.push('You said "we" much more than "I". The interviewer wants to know what you did yourself.');
  } else score += 16 * (covered.length / Math.max(1, q.keyPoints.length));

  if (q.category === 'safety' || q.category === 'situational') {
    if (!covers(text, ['safe', 'safety', 'isolat', 'lock', 'permit', 'risk', 'report', 'stop'])) {
      notes.push('Bring safety in: interviewers in this industry listen for it in every practical answer.');
      score -= 10;
    }
  }

  if (words < 25 && q.category !== 'closing') {
    notes.push(`Very short (${words} words). Most answers need 4–8 sentences, about one to two minutes when spoken.`);
    score = Math.min(score, 40);
  } else if (words > 380) notes.push(`Long (${words} words). Aim for one to two minutes; keep to the key points.`);

  if (/\b(i don'?t know|no idea|not sure)\b/.test(text) && words < 40) notes.push('If you don\'t know, say so honestly, then explain how you would find out or what you would check first.');

  score = Math.max(0, Math.min(100, Math.round(score)));
  const band = score >= 75 ? 'strong' : score >= 55 ? 'good' : 'work';
  return { score, band, covered, missed, notes };
}

export function overall(scores: (AnswerScore | null)[]): number {
  const s = scores.filter((x): x is AnswerScore => !!x);
  return s.length ? Math.round(s.reduce((a, b) => a + b.score, 0) / s.length) : 0;
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * The interviewer's follow-up to a short or weak answer, fitted to the kind of question:
 * a "what else?" probe for technical and practical questions, a "what did you do?" probe for examples.
 * It names what the answer already covered, never the points still missing.
 */
export function followUpFor(q: Question, s: AnswerScore): string {
  if (q.category === 'behavioural' || q.category === 'role') return q.followUp ?? 'What exactly did you do yourself, and what was the result?';
  if (q.category === 'technical' || q.category === 'safety' || q.category === 'situational') {
    const verb = /\bcheck|fault|find|investigat|test/i.test(q.text) ? 'check' : 'do';
    if (s.covered.length) return `You've mentioned ${lowerFirst(s.covered[0])}. What else would you ${verb}, and in what order?`;
    return `Can you talk me through how you would approach that, step by step?`;
  }
  return q.followUp ?? 'Could you expand on that a little?';
}
