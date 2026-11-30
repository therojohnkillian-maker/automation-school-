import type { Analysis, Bank, Difficulty } from './types';

const ROLE_WORDS = /(technician|engineer|electrician|apprentice|artisan|instrument|automation|controls?|maintenance|supervisor|fitter|millwright|operator|programmer|planner|foreman|manager|mechanic|specialist|wireman|trainee|graduate|intern)/i;

const CONDITIONS: [string, RegExp][] = [
  ['shift work', /\bshifts?\b|shift work|rotating|night shift|12[- ]hour/i],
  ['standby / call-out', /stand-?by|call-?out|on[- ]call/i],
  ['overtime', /overtime|extended hours|weekends?/i],
  ['travel', /\btravel|\bsite visits?|\bremote sites?|away from home|rotation|fly[- ]in/i],
  ["driver's licence", /driver'?s? licen[cs]e|driving licen[cs]e|code (b|eb|08|10|14)|own transport|valid licen[cs]e/i],
  ['medical fitness', /medical(ly)? fit|fitness certificate|pre-?employment medical/i],
  ['working at heights', /heights?\b|elevated work|rope access/i],
  ['confined spaces', /confined space/i],
  ['mining environment', /\bmin(e|es|ing)\b|underground|open[- ]pit|shaft/i],
  ['teamwork', /team ?player|teamwork|work(ing)? in a team|collaborat/i],
  ['communication', /communication skills|communicat(e|ion)|report writing|written and verbal/i],
  ['working unsupervised', /unsupervised|independently|own initiative|self[- ]motivated/i],
  ['customer contact', /customer|client[- ]facing|clients?\b/i],
  ['leading people', /supervis(e|ing|ory)|lead(ing)? a team|team lead|manage (a )?team|mentor/i],
];

function esc(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Count whole-word (or phrase) matches of a keyword in lower-case text. */
export function countHits(text: string, keyword: string): number {
  const k = keyword.trim();
  if (!k) return 0;
  const re = new RegExp(`(^|[^a-z0-9])${esc(k)}(?=$|[^a-z0-9])`, 'g');
  return (text.match(re) ?? []).length;
}

export function analyse(raw: string, bank: Bank): Analysis {
  const text = raw.replace(/\r/g, '');
  const lower = text.toLowerCase();
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);

  const skills = bank.skills
    .map((s) => {
      const hits: string[] = [];
      let score = 0;
      for (const k of s.keywords) {
        const n = countHits(lower, k.toLowerCase());
        if (n) {
          hits.push(k.trim());
          score += n;
        }
      }
      return { id: s.id, label: s.label, hits, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);

  const titleLine =
    lines.find((l) => /^(job title|position|role|vacancy)\s*[:\-–]/i.test(l))?.replace(/^(job title|position|role|vacancy)\s*[:\-–]\s*/i, '') ??
    lines.slice(0, 8).find((l) => l.length <= 80 && ROLE_WORDS.test(l)) ??
    '';
  const title = titleLine.replace(/[*#|•]/g, '').trim().slice(0, 80);

  let company = '';
  const companyLine = lines.find((l) => /^(company|employer|organisation|organization|client)\s*[:\-–]/i.test(l));
  if (companyLine) company = companyLine.replace(/^[^:\-–]+[:\-–]\s*/, '');
  else {
    const m = text.match(/([A-Z][\w&.\- ]{1,40}?(?:\(Pty\)\s*Ltd|Pty Ltd|Limited|Ltd|PLC|Inc\.?|Group|Mining|Holdings))/);
    if (m) company = m[1];
    else {
      const m2 = text.match(/\b(?:at|join)\s+([A-Z][A-Za-z0-9&]+(?:\s+[A-Z][A-Za-z0-9&]+){0,3})/);
      if (m2 && !ROLE_WORDS.test(m2[1])) company = m2[1];
    }
  }
  company = company.trim().slice(0, 60);

  const yearMatches = [...lower.matchAll(/(\d{1,2})\s*\+?\s*(?:-|to|–)?\s*(?:\d{1,2}\s*)?(?:years?|yrs?)/g)].map((m) => Number(m[1])).filter((n) => n > 0 && n < 40);
  const years = yearMatches.length ? Math.max(...yearMatches) : null;

  let level: Analysis['level'] = 'mid';
  if (/\b(apprentice|trainee|graduate|intern|junior|entry[- ]level|learnership|in-?service)\b/i.test(text) || (years !== null && years <= 1)) level = 'entry';
  else if (/\b(senior|lead|principal|head of|manager|superintendent|chief)\b/i.test(title || text.slice(0, 300)) || (years !== null && years >= 5)) level = 'senior';
  const suggested: Difficulty = level === 'entry' ? 'easy' : level === 'senior' ? 'hard' : 'medium';

  const conditions = CONDITIONS.filter(([, re]) => re.test(text)).map(([n]) => n);

  const requirements = lines
    .filter((l) => /^[-•*·▪●○◦–]\s*|^\d+[.)]\s+/.test(l) || /(must|should|required|requirement|experience (in|with|of)|knowledge of|ability to|responsible for|minimum)/i.test(l))
    .map((l) => l.replace(/^[-•*·▪●○◦–]\s*|^\d+[.)]\s+/, '').trim())
    .filter((l) => l.length >= 12 && l.length <= 200)
    .slice(0, 25);

  return { title, company, skills, years, level, suggested, conditions, requirements, wordCount: text.split(/\s+/).filter(Boolean).length };
}
