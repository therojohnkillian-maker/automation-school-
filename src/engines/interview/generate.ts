import type { Analysis, Bank, Category, Difficulty, Question } from './types';

export const MAX_QUESTIONS = 20;
export const MIN_QUESTIONS = 5;

const ORDER: Difficulty[] = ['easy', 'medium', 'hard'];

/** Small seeded generator so a session can be repeated exactly. */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1_000_000) / 1_000_000;
  };
}

function shuffle<T>(arr: T[], r: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Prefer the chosen difficulty, then the nearest ones. */
function byCloseness(qs: Question[], d: Difficulty, r: () => number): Question[] {
  const di = ORDER.indexOf(d);
  return shuffle(qs, r).sort((a, b) => Math.abs(ORDER.indexOf(a.difficulty) - di) - Math.abs(ORDER.indexOf(b.difficulty) - di));
}

/** HR questions written from the job post itself. */
export function postQuestions(a: Analysis, d: Difficulty): Question[] {
  const out: Question[] = [];
  const role = a.title || 'this role';
  const where = a.company ? ` at ${a.company}` : '';
  const lead = a.skills.slice(0, 3);
  for (const s of lead) {
    const ask =
      d === 'easy'
        ? `The advert mentions ${s.label.toLowerCase()}. What experience or training do you have in this area?`
        : d === 'medium'
          ? `The advert asks for ${s.label.toLowerCase()}. Tell me about a specific job where you used these skills.`
          : `${s.label} is central to this role. Describe the most complex ${s.label.toLowerCase()} work you have done, your part in it, and what you would do differently now.`;
    out.push({
      id: `post-skill-${s.id}`,
      category: 'role',
      difficulty: d,
      skills: [s.id],
      source: 'post',
      text: ask,
      keyPoints: [
        { label: 'A specific example (where, what equipment)', any: ['site', 'plant', 'project', 'machine', 'when i', 'at my', 'panel', 'system'] },
        { label: `Words that show real ${s.label.toLowerCase()} knowledge`, any: s.hits.map((h) => h.toLowerCase()) },
        { label: 'Your own actions (I did…)', any: ['i did', 'i was', 'i checked', 'i installed', 'i wrote', 'i tested', 'i found', 'my role', 'i programmed', 'i wired', 'i replaced'] },
        { label: 'The result or what you learned', any: ['result', 'learned', 'learnt', 'outcome', 'so that', 'which meant', 'reduced', 'improved', 'fixed', 'finished'] },
      ],
      model: `Pick a real example that matches what the advert asks for. Say where it was and what equipment was involved (${s.hits.slice(0, 4).join(', ')}), what you personally did, and the result. If your experience is mainly from training, say so honestly and describe what you built or practised, and how you would apply it here.`,
      followUp: 'What was the hardest part of that, and how did you deal with it?',
    });
  }
  const cond = a.conditions.filter((c) => !['teamwork', 'communication', 'customer contact', 'working unsupervised', 'leading people'].includes(c));
  if (cond.length) {
    const list = cond.slice(0, 3).join(', ');
    out.push({
      id: 'post-conditions',
      category: 'role',
      difficulty: 'easy',
      skills: [],
      source: 'post',
      text: `This role involves ${list}. How do you feel about that, and how would you manage it?`,
      keyPoints: [
        { label: 'A clear, honest answer', any: ['yes', 'comfortable', 'happy', 'fine', 'used to', 'no problem', 'willing', 'available'] },
        { label: 'Evidence you have done it or planned for it', any: ['before', 'previous', 'currently', 'experience', 'family', 'transport', 'arrange', 'plan'] },
        { label: 'Staying safe and fit (rest, fatigue)', any: ['rest', 'sleep', 'fatigue', 'healthy', 'fit', 'safe'] },
      ],
      model: `Be honest: interviewers ask so there are no surprises later. Say whether you are comfortable with ${list}, give evidence (you have done it before, or you have arranged transport or family support), and show you take rest and fatigue seriously because tired people make mistakes.`,
    });
  }
  const soft = a.conditions.filter((c) => ['teamwork', 'communication', 'customer contact', 'working unsupervised', 'leading people'].includes(c));
  if (soft.length) {
    const c = soft[0];
    out.push({
      id: `post-soft-${c.replace(/\W+/g, '-')}`,
      category: 'role',
      difficulty: d,
      skills: [],
      source: 'post',
      text: `The advert highlights ${c}. Give me an example that shows you are good at it.`,
      keyPoints: [
        { label: 'Situation', any: ['when', 'situation', 'project', 'job', 'at my'] },
        { label: 'What you did', any: ['i ', 'my role', 'i did', 'i made sure'] },
        { label: 'Result', any: ['result', 'outcome', 'so that', 'which meant', 'finished', 'improved'] },
      ],
      model: `Use STAR: the situation, your task, the actions you took that show ${c}, and the result. Keep it to one clear example.`,
      followUp: 'What would you do differently next time?',
    });
  }
  out.push({
    id: 'post-why-role',
    category: 'role',
    difficulty: 'easy',
    skills: [],
    source: 'post',
    text: `Why have you applied for the ${role} position${where}?`,
    keyPoints: [
      { label: 'Something specific about this role or company', any: [...(a.company ? [a.company.toLowerCase()] : []), ...lead.map((s) => s.label.split(' ')[0].toLowerCase()), 'company', 'role', 'position'] },
      { label: 'How it fits your skills and goals', any: ['skills', 'experience', 'develop', 'grow', 'learn', 'career', 'goal'] },
      { label: 'What you will bring', any: ['bring', 'offer', 'contribute', 'add', 'help'] },
    ],
    model: `Mention something specific from the advert or about the company, link it to your skills and goals, and say what you will bring. Avoid "I need a job"; show real interest in this role.`,
  });
  // Interleave so a short interview still gets a skill question, the working conditions and "why this role".
  const skillQs = out.filter((q) => q.id.startsWith('post-skill-'));
  const others = out.filter((q) => !q.id.startsWith('post-skill-'));
  const mixed: Question[] = [];
  while (skillQs.length || others.length) {
    if (skillQs.length) mixed.push(skillQs.shift()!);
    if (others.length) mixed.push(others.shift()!);
  }
  return mixed;
}

/** Category mix for n middle questions (excluding the opener and closer). */
export function mix(n: number): Record<Exclude<Category, 'closing'>, number> {
  const share: [Exclude<Category, 'closing'>, number][] = [
    ['technical', 0.4],
    ['role', 0.15],
    ['behavioural', 0.2],
    ['situational', 0.1],
    ['safety', 0.1],
    ['motivation', 0.05],
  ];
  const out = Object.fromEntries(share.map(([c, f]) => [c, Math.floor(n * f)])) as Record<Exclude<Category, 'closing'>, number>;
  if (n >= 1 && out.safety === 0) out.safety = 1; // safety always comes up
  let left = n - Object.values(out).reduce((a, b) => a + b, 0);
  for (const [c] of share) {
    if (left <= 0) break;
    out[c]++;
    left--;
  }
  while (left < 0) {
    for (const [c] of [...share].reverse()) {
      if (left >= 0) break;
      if (out[c] > (c === 'safety' ? 1 : 0)) {
        out[c]--;
        left++;
      }
    }
  }
  return out;
}

/**
 * Build an interview: an opener, a mix weighted to the skills in the post, and a closing question.
 * Never more than MAX_QUESTIONS.
 */
export function generate(a: Analysis, bank: Bank, difficulty: Difficulty, count: number, seed: number): Question[] {
  const n = Math.max(MIN_QUESTIONS, Math.min(MAX_QUESTIONS, Math.round(count)));
  const r = rng(seed);
  const used = new Set<string>();
  const take = (qs: Question[], k: number) => {
    const out: Question[] = [];
    for (const q of qs) {
      if (out.length >= k) break;
      if (used.has(q.id)) continue;
      used.add(q.id);
      out.push({ source: 'bank', ...q });
    }
    return out;
  };
  const opener = bank.questions.find((q) => q.id === 'm-1')!;
  const closer = bank.questions.find((q) => q.category === 'closing')!;
  used.add(opener.id);
  used.add(closer.id);
  const want = mix(n - 2);

  const skillRank = new Map(a.skills.map((s, i) => [s.id, a.skills.length - i + s.score]));
  const di = ORDER.indexOf(difficulty);
  // Easy never asks hard technical questions and hard never asks easy ones.
  const techPool = bank.questions.filter((q) => q.category === 'technical' && Math.abs(ORDER.indexOf(q.difficulty) - di) <= 1);
  const relevance = (q: Question) => q.skills.reduce((m, s) => Math.max(m, skillRank.get(s) ?? 0), 0);
  const scored = shuffle(techPool, r)
    .filter((q) => !a.skills.length || relevance(q) > 0)
    .sort((x, y) => Math.abs(ORDER.indexOf(x.difficulty) - di) - Math.abs(ORDER.indexOf(y.difficulty) - di) || relevance(y) - relevance(x));
  // With no skills found, keep technical questions general (electrical, maintenance, motors, PLC).
  const general = byCloseness(techPool.filter((q) => q.skills.some((s) => ['electrical', 'maintenance', 'motors', 'plc'].includes(s))), difficulty, r);
  const tech = take(a.skills.length ? [...scored, ...general] : general, want.technical);

  const role = take(postQuestions(a, difficulty), want.role);
  const pick = (c: Category, k: number) => take(byCloseness(bank.questions.filter((q) => q.category === c), difficulty, r), k);
  const middle = [...role, ...tech, ...pick('behavioural', want.behavioural), ...pick('situational', want.situational), ...pick('safety', want.safety), ...pick('motivation', want.motivation)];
  // Top up from any category if the post-based questions ran short.
  if (middle.length < n - 2) middle.push(...take(byCloseness(bank.questions.filter((q) => q.category !== 'closing'), difficulty, r), n - 2 - middle.length));

  // Interleave so it feels like a real interview: role and motivation early, technical and behavioural mixed.
  const rank: Record<string, number> = { role: 0, motivation: 1, technical: 2, behavioural: 2, situational: 3, safety: 3 };
  const ordered = middle
    .map((q, i) => ({ q, k: rank[q.category] + (i % 3) * 0.3 + r() * 0.5 }))
    .sort((x, y) => x.k - y.k)
    .map((x) => x.q);
  return [{ source: 'bank', ...opener }, ...ordered.slice(0, n - 2), { source: 'bank', ...closer }];
}
