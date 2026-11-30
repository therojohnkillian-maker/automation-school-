import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSession } from '../../app/session';
import { Card, Field, Notice, useAction } from '../../components/ui';
import { newSeed } from '../../engines/core/rng';
import { analyse } from '../../engines/interview/analyse';
import { generate, MAX_QUESTIONS, MIN_QUESTIONS } from '../../engines/interview/generate';
import type { Analysis, Difficulty } from '../../engines/interview/types';
import { aiGenerate, aiUsable, fileToBase64, loadAi, type AiSettings, type FileInput } from './ai';
import { bank, HR_NAME } from './bank';
import { readJobPostFile } from './extract';
import { createSession } from './store';

const DIFF: { id: Difficulty; label: string; hint: string }[] = [
  { id: 'easy', label: 'Easy', hint: 'Apprentice or entry level: basics, attitude, safety.' },
  { id: 'medium', label: 'Medium', hint: 'Qualified technician: fault finding, commissioning, real examples.' },
  { id: 'hard', label: 'Hard', hint: 'Senior or lead: complex problems, leadership, planning.' },
];

export function NewInterview() {
  const profile = useSession((s) => s.profile)!;
  const nav = useNavigate();
  const [step, setStep] = useState<1 | 2>(1);
  const [text, setText] = useState('');
  const [file, setFile] = useState<FileInput | null>(null);
  const [progress, setProgress] = useState('');
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState('');
  const [off, setOff] = useState<Set<string>>(new Set());
  const [difficulty, setDifficulty] = useState<Difficulty>('medium');
  const [count, setCount] = useState(12);
  const [feedbackEach, setFeedbackEach] = useState(false);
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [useAi, setUseAi] = useState(false);
  const [aiNote, setAiNote] = useState('');
  const { busy, run, error, setError } = useAction();

  useEffect(() => void loadAi().then(setAi), []);
  const aiOk = !!ai && aiUsable(ai);

  const onFile = (f: File | undefined) =>
    f &&
    run(async () => {
      setProgress('Reading…');
      const t = await readJobPostFile(f, (m, frac) => setProgress(frac !== undefined && frac > 0 && frac < 1 ? `${m} ${Math.round(frac * 100)}%` : m));
      if (t.replace(/\s/g, '').length < 40) throw new Error('Not enough readable text was found. Try a clearer, straight-on photo in good light, or paste the text.');
      setText(t);
      setFile({ name: f.name, type: f.type || (f.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : ''), base64: f.size < 4_500_000 ? await fileToBase64(f) : '' });
      setProgress(`Read ${t.split(/\s+/).length} words from ${f.name}. Check the text below and fix anything misread.`);
    });

  const goReview = () => {
    if (text.trim().split(/\s+/).length < 20) {
      setError('That is very short for a job advert. Paste the full advert, or add the main duties and requirements.');
      return;
    }
    const a = analyse(text, bank);
    setAnalysis(a);
    setTitle(a.title);
    setCompany(a.company);
    setDifficulty(a.suggested);
    setOff(new Set());
    setError(null);
    setStep(2);
  };

  const effective = useMemo<Analysis | null>(
    () => (analysis ? { ...analysis, title, company, skills: analysis.skills.filter((s) => !off.has(s.id)) } : null),
    [analysis, title, company, off],
  );

  const start = () =>
    run(async () => {
      if (!effective) return;
      const seed = newSeed();
      let questions = generate(effective, bank, difficulty, count, seed);
      let mode: 'offline' | 'ai' = 'offline';
      let t = title;
      let c = company;
      if (useAi && ai && aiOk) {
        setAiNote(`${HR_NAME} is reading the advert with AI…`);
        try {
          const out = await aiGenerate(ai, text, file, difficulty, count);
          questions = out.questions;
          mode = 'ai';
          t = t || out.title;
          c = c || out.company;
        } catch (e) {
          setAiNote(`AI mode did not work (${e instanceof Error ? e.message : 'error'}). Using the offline interviewer instead.`);
          await new Promise((r) => setTimeout(r, 1800));
        }
      }
      const id = await createSession(profile.id, { title: t, company: c, difficulty, mode, postText: text, analysis: effective, questions, feedbackEach, seed });
      nav(`/interview/${id}`);
    });

  if (step === 1)
    return (
      <main className="narrow-step">
        <h1>New practice interview</h1>
        <p className="hint">Step 1 of 2: the job advert</p>
        <Card title="Upload the advert">
          <p>A photo or screenshot (JPG, PNG), a PDF, or a text file. It is read on this device.</p>
          <label className="button" htmlFor="post-file">Choose photo or file</label>
          <input id="post-file" className="visually-hidden" type="file" accept="image/*,application/pdf,.pdf,.txt,text/plain" onChange={(e) => onFile(e.target.files?.[0])} />{' '}
          <label className="button" htmlFor="post-camera">Take a photo</label>
          <input id="post-camera" className="visually-hidden" type="file" accept="image/*" capture="environment" onChange={(e) => onFile(e.target.files?.[0])} />
          {progress && <p className="hint" role="status">{progress}</p>}
        </Card>
        <Card title="Or paste the text">
          <Field label="Job advert text" hint="Copy the whole advert: title, company, duties and requirements.">
            {(id) => <textarea id={id} rows={12} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste the job advert here…" />}
          </Field>
        </Card>
        {error && <Notice kind="error">{error}</Notice>}
        <div className="actions">
          <button className="primary" disabled={busy || !text.trim()} onClick={goReview}>Next: check what {HR_NAME} found</button>
        </div>
      </main>
    );

  const a = analysis!;
  return (
    <main className="narrow-step">
      <h1>New practice interview</h1>
      <p className="hint">Step 2 of 2: check and choose</p>
      <Card title={`What ${HR_NAME} found`}>
        <Field label="Job title">{(id) => <input id={id} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Instrument Technician" />}</Field>
        <Field label="Company">{(id) => <input id={id} value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Company name (optional)" />}</Field>
        <p>
          <strong>Level:</strong> {a.level === 'entry' ? 'entry level' : a.level === 'senior' ? 'senior' : 'qualified technician'}
          {a.years !== null ? ` · asks for ${a.years} years' experience` : ''}
        </p>
        <fieldset className="plain">
          <legend><strong>Skills in the advert</strong> (untick any you do not want questions on)</legend>
          {a.skills.length === 0 && <p className="hint">No specific technical skills found. The technical questions will be general electrical and maintenance.</p>}
          <div className="skill-chips">
            {a.skills.map((s) => (
              <label key={s.id} className={`skill-chip ${off.has(s.id) ? 'off' : ''}`} title={s.hits.join(', ')}>
                <input
                  type="checkbox"
                  checked={!off.has(s.id)}
                  onChange={(e) => setOff((o) => { const n = new Set(o); if (e.target.checked) n.delete(s.id); else n.add(s.id); return n; })}
                />{' '}
                {s.label}
              </label>
            ))}
          </div>
        </fieldset>
        {a.conditions.length > 0 && <p><strong>Also mentioned:</strong> {a.conditions.join(', ')}.</p>}
      </Card>

      <Card title="Your interview">
        <fieldset className="plain">
          <legend><strong>Difficulty</strong></legend>
          {DIFF.map((d) => (
            <label key={d.id} className="check">
              <input type="radio" name="difficulty" checked={difficulty === d.id} onChange={() => setDifficulty(d.id)} />
              <span>
                <strong>{d.label}</strong>{d.id === a.suggested ? ' (suggested for this advert)' : ''}
                <br />
                <span className="hint">{d.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <Field label={`Number of questions: ${count}`} hint={`Between ${MIN_QUESTIONS} and ${MAX_QUESTIONS}. About ${Math.round(count * 2.5)} minutes.`}>
          {(id) => <input id={id} type="range" min={MIN_QUESTIONS} max={MAX_QUESTIONS} value={count} onChange={(e) => setCount(Number(e.target.value))} />}
        </Field>
        <label className="check">
          <input type="checkbox" checked={feedbackEach} onChange={(e) => setFeedbackEach(e.target.checked)} />
          <span>Show feedback after each answer (otherwise at the end, like a real interview)</span>
        </label>
        {aiOk && (
          <label className="check">
            <input type="checkbox" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} />
            <span>
              Use AI mode for this interview
              <br />
              <span className="hint">Needs internet. Sends the advert and your answers to Anthropic. If it fails, the offline interviewer takes over.</span>
            </span>
          </label>
        )}
      </Card>
      {aiNote && <Notice kind="info">{aiNote}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      <div className="actions">
        <button onClick={() => setStep(1)} disabled={busy}>Back</button>
        <button className="primary" onClick={start} disabled={busy}>Start the interview</button>
      </div>
    </main>
  );
}
