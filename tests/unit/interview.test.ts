import post from '../fixtures/job-post.txt?raw';
import { describe, expect, it } from 'vitest';
import bankJson from '../../content/interview/bank.json';
import { analyse } from '../../src/engines/interview/analyse';
import { generate, MAX_QUESTIONS, mix } from '../../src/engines/interview/generate';
import { scoreAnswer } from '../../src/engines/interview/score';
import type { Bank, Difficulty } from '../../src/engines/interview/types';

const bank = bankJson as unknown as Bank;

describe('question bank', () => {
  it('is well formed: unique ids, key points, model answers, known skills', () => {
    const ids = new Set<string>();
    const skillIds = new Set(bank.skills.map((s) => s.id));
    for (const q of bank.questions) {
      expect(ids.has(q.id), q.id).toBe(false);
      ids.add(q.id);
      expect(q.keyPoints.length, q.id).toBeGreaterThanOrEqual(2);
      expect(q.model.length, q.id).toBeGreaterThan(80);
      for (const s of q.skills) expect(skillIds.has(s), `${q.id}:${s}`).toBe(true);
      for (const k of q.keyPoints) expect(k.any.every((w) => w === w.toLowerCase()), `${q.id}:${k.label}`).toBe(true);
    }
    for (const d of ['easy', 'medium', 'hard'] as Difficulty[]) for (const c of ['technical', 'behavioural', 'safety']) expect(bank.questions.some((q) => q.difficulty === d && q.category === c), `${c}/${d}`).toBe(true);
  });
});

describe('job post analysis', () => {
  const a = analyse(post, bank);
  it('finds the title, company, years and level', () => {
    expect(a.title).toBe('Instrumentation and Automation Technician');
    expect(a.company).toBe('Riverside Minerals (Pty) Ltd');
    expect(a.years).toBe(3);
    expect(a.level).toBe('mid');
    expect(a.suggested).toBe('medium');
  });
  it('ranks the skills in the post', () => {
    const ids = a.skills.map((s) => s.id);
    expect(ids.slice(0, 4)).toContain('instruments');
    for (const s of ['plc', 'vfd', 'networking', 'safety', 'hazardous', 'maintenance']) expect(ids).toContain(s);
    expect(ids).not.toContain('robotics');
  });
  it('picks out working conditions and requirement lines', () => {
    for (const c of ['shift work', 'standby / call-out', "driver's licence", 'mining environment', 'teamwork', 'communication']) expect(a.conditions).toContain(c);
    expect(a.requirements.some((r) => r.startsWith('Minimum 3 years'))).toBe(true);
  });
  it('spots entry-level and senior posts', () => {
    expect(analyse('Apprentice Electrician wanted. Learnership programme.', bank).suggested).toBe('easy');
    expect(analyse('Senior Controls Engineer\n8 years experience with PLC and SCADA', bank).suggested).toBe('hard');
  });
});

describe('generating an interview', () => {
  const a = analyse(post, bank);
  it('never gives more than 20 questions, opens with "tell me about yourself" and closes with questions for us', () => {
    for (const n of [1, 5, 12, 20, 50]) {
      const qs = generate(a, bank, 'medium', n, 7);
      expect(qs.length).toBe(Math.max(5, Math.min(MAX_QUESTIONS, n)));
      expect(qs[0].id).toBe('m-1');
      expect(qs.at(-1)!.category).toBe('closing');
      expect(new Set(qs.map((q) => q.id)).size).toBe(qs.length);
    }
  });
  it('is not purely technical: it mixes HR, behavioural, situational and safety questions', () => {
    const qs = generate(a, bank, 'medium', 20, 3);
    const cats = new Set(qs.map((q) => q.category));
    for (const c of ['technical', 'behavioural', 'situational', 'safety', 'role', 'motivation']) expect(cats, c).toContain(c);
    expect(qs.filter((q) => q.category === 'technical').length).toBeLessThanOrEqual(10);
    expect(qs.some((q) => q.id === 'post-conditions')).toBe(true);
    const mixed = mix(18);
    expect(Object.values(mixed).reduce((x, y) => x + y, 0)).toBe(18);
  });
  it('weights technical questions to the post and the chosen difficulty', () => {
    const qs = generate(a, bank, 'hard', 20, 11).filter((q) => q.category === 'technical');
    const found = new Set(a.skills.map((s) => s.id));
    expect(qs.every((q) => q.skills.some((s) => found.has(s)))).toBe(true);
    const hard = qs.filter((q) => q.difficulty === 'hard').length;
    expect(hard).toBeGreaterThanOrEqual(Math.ceil(qs.length / 2));
    const easy = generate(a, bank, 'easy', 20, 11).filter((q) => q.category === 'technical');
    expect(easy.filter((q) => q.difficulty === 'hard').length).toBe(0);
  });
  it('the same seed gives the same interview', () => {
    expect(generate(a, bank, 'medium', 12, 99).map((q) => q.id)).toEqual(generate(a, bank, 'medium', 12, 99).map((q) => q.id));
  });
});

describe('answer feedback', () => {
  const q = bank.questions.find((x) => x.id === 's-1')!;
  it('a complete answer scores strong; a one-liner needs work', () => {
    const good = scoreAnswer(q, 'First I identify the correct circuit and every source from the drawings and get the permit. I switch off and isolate at the isolator, fit my own padlock and tag. Then I prove my voltage indicator on a known source, test dead on every conductor, and prove the tester again before starting work. I also tell the operator so nobody tries to restore it.');
    expect(good.band).toBe('strong');
    expect(good.missed).toEqual([]);
    const bad = scoreAnswer(q, 'Turn it off.');
    expect(bad.band).toBe('work');
    expect(bad.notes.join(' ')).toMatch(/short/);
  });
  it('behavioural answers are checked for STAR and "I" not "we"', () => {
    const b = bank.questions.find((x) => x.id === 'b-1')!;
    const s = scoreAnswer(b, 'We had a big shutdown and we worked hard and we finished it. We were a good team and we helped each other and we did everything together as a group so it went well for us.');
    expect(s.notes.join(' ')).toMatch(/"we"/);
    expect(s.notes.join(' ')).toMatch(/STAR/);
  });
});

describe('follow-up questions fit the question', () => {
  it('a technical "what would you check" question gets a "what else" probe that names only what was covered', async () => {
    const { followUpFor } = await import('../../src/engines/interview/score');
    const q = bank.questions.find((x) => x.id === 't-mec-1')!;
    const s = scoreAnswer(q, 'Air leakage');
    const f = followUpFor(q, s);
    expect(f).toMatch(/air supply pressure and leaks/i);
    expect(f).toMatch(/What else would you check/);
    expect(f).not.toMatch(/example/i);
    expect(f).not.toMatch(/solenoid/i); // never gives away a missed point
    expect(followUpFor(q, scoreAnswer(q, 'Not sure'))).toMatch(/step by step/);
    const b = bank.questions.find((x) => x.id === 'b-1')!;
    expect(followUpFor(b, scoreAnswer(b, 'We did it.'))).toMatch(/what exactly did you do/i);
  });
});
