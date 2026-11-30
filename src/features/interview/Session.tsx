import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useSession } from '../../app/session';
import { Card, Notice, useAction } from '../../components/ui';
import { Inline } from '../../components/Markup';
import { newSeed } from '../../engines/core/rng';
import { generate } from '../../engines/interview/generate';
import { overall, scoreAnswer } from '../../engines/interview/score';
import type { AnswerScore, Category, Question } from '../../engines/interview/types';
import { aiAssess, aiUsable, loadAi, type AiSettings } from './ai';
import { bank, HR_NAME, HR_ROLE } from './bank';
import { createSession, getSession, saveSession, type AnswerRecord, type InterviewSession } from './store';

const INTRO: Record<Category, string> = {
  motivation: 'Let\'s start.',
  role: 'About this role.',
  technical: 'A technical question now.',
  behavioural: 'Now I\'d like an example from your experience. Use the STAR method: Situation, Task, Action, Result.',
  situational: 'Here\'s a situation.',
  safety: 'A safety question.',
  closing: 'We\'re nearly done.',
};
const ACK = ['Thank you.', 'Okay, thank you.', 'Thanks for that.', 'Right, thank you.', 'Understood.'];
const BAND: Record<AnswerScore['band'], string> = { strong: 'Strong answer', good: 'Good, could be better', work: 'Needs work' };

type SpeechRec = { lang: string; interimResults: boolean; continuous: boolean; start: () => void; stop: () => void; onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; onerror: () => void };
const Speech = (window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec }).SpeechRecognition ??
  (window as unknown as { webkitSpeechRecognition?: new () => SpeechRec }).webkitSpeechRecognition;

export function InterviewSessionPage() {
  const { id = '' } = useParams();
  const [s, setS] = useState<InterviewSession | null | undefined>(undefined);
  useEffect(() => void getSession(id).then((x) => setS(x ?? null)), [id]);
  if (s === undefined) return <main><p>Loading…</p></main>;
  if (s === null) return <main><Notice kind="error">That interview was not found.</Notice><Link to="/interview">Back</Link></main>;
  return s.status === 'done' ? <Report s={s} /> : <Interview s={s} onChange={setS} />;
}

function Interview({ s, onChange }: { s: InterviewSession; onChange: (s: InterviewSession) => void }) {
  const [answer, setAnswer] = useState('');
  // A follow-up still waiting for an answer (also after the page is reopened).
  const [pendingFollow, setPendingFollow] = useState<string | null>(() => {
    const last = s.answers.at(-1);
    return last?.followUp && last.followUpAnswer === undefined ? last.followUp : null;
  });
  const [lastFeedback, setLastFeedback] = useState<AnswerRecord | null>(null);
  const [thinking, setThinking] = useState(false);
  const [listening, setListening] = useState(false);
  const [ai, setAi] = useState<AiSettings | null>(null);
  const started = useRef(Date.now());
  const rec = useRef<SpeechRec | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const { run, error } = useAction();
  useEffect(() => void loadAi().then(setAi), []);

  const i = s.answers.length;
  const q = s.questions[i];
  useEffect(() => {
    started.current = Date.now();
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [i, pendingFollow, lastFeedback]);

  const submit = (skipped = false) =>
    run(async () => {
      const text = answer.trim();
      const seconds = Math.round((Date.now() - started.current) / 1000);
      // Second part: the follow-up answer completes the current question.
      if (pendingFollow) {
        const answers = [...s.answers];
        const last = { ...answers[answers.length - 1] };
        last.followUpAnswer = skipped ? '' : text;
        last.score = scoreAnswer(q0(s, answers.length - 1), `${last.text}\n${last.followUpAnswer}`);
        last.seconds += seconds;
        answers[answers.length - 1] = last;
        setPendingFollow(null);
        setAnswer('');
        await finishTurn({ ...s, answers }, last);
        return;
      }
      if (!skipped && !text) return;
      const score = skipped ? null : scoreAnswer(q, text);
      const record: AnswerRecord = { qid: q.id, text: skipped ? '' : text, skipped, score, seconds };
      let follow: string | null = null;
      if (!skipped && s.mode === 'ai' && ai && aiUsable(ai)) {
        setThinking(true);
        try {
          const r = await aiAssess(ai, s.title, q, text);
          record.ai = r;
          if (r.followUp && q.category !== 'closing') follow = r.followUp;
        } catch {
          /* offline feedback stays */
        } finally {
          setThinking(false);
        }
      } else if (!skipped && q.category !== 'closing' && score && (score.band === 'work' || text.split(/\s+/).length < 40))
        follow = q.followUp ?? 'Could you tell me a bit more? A specific example from your work or training would help.';
      if (follow) {
        record.followUp = follow;
        const next = { ...s, answers: [...s.answers, record] };
        // Update the screen in one go, so the box never looks ready for the next question too early.
        setAnswer('');
        setPendingFollow(follow);
        onChange(next);
        await saveSession(next);
        return;
      }
      setAnswer('');
      await finishTurn({ ...s, answers: [...s.answers, record] }, record);
    });

  const finishTurn = async (next: InterviewSession, record: AnswerRecord) => {
    if (next.answers.length >= next.questions.length) next = { ...next, status: 'done' };
    setLastFeedback(next.feedbackEach && record.score ? record : null);
    onChange(next);
    await saveSession(next);
  };

  const toggleMic = () => {
    if (!Speech) return;
    if (listening) {
      rec.current?.stop();
      return;
    }
    const r = new Speech();
    r.lang = 'en-GB';
    r.interimResults = false;
    r.continuous = true;
    const before = answer ? `${answer.trim()} ` : '';
    let said = '';
    r.onresult = (e) => {
      said = Array.from(e.results).map((x) => x[0].transcript).join(' ');
      setAnswer(before + said);
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    rec.current = r;
    setListening(true);
    r.start();
  };

  // Conversation so far: previous questions and answers, then the current question.
  const history = s.answers.map((a, n) => ({ a, q: s.questions[n] }));
  return (
    <main className="narrow-step interview">
      <h1>{s.title || 'Practice interview'}{s.company ? ` · ${s.company}` : ''}</h1>
      <p className="hint">
        Question {Math.min(i + 1, s.questions.length)} of {s.questions.length} · {s.difficulty} · {s.mode === 'ai' ? 'AI mode' : 'offline'}
      </p>
      <progress max={s.questions.length} value={i} aria-label="Interview progress" />
      <ol className="chat" aria-live="polite">
        <Bubble who="hr">
          Hello, I&apos;m {HR_NAME}. Thanks for coming in{s.title ? ` for the ${s.title} interview` : ''}. I&apos;ll ask you {s.questions.length} questions. Take your time and answer as you would in the real interview.
        </Bubble>
        {history.map(({ a, q: hq }, n) => (
          <HistoryTurn key={n} a={a} q={hq} n={n} showFeedback={s.feedbackEach && n < history.length - (pendingFollow ? 1 : 0)} />
        ))}
        {q && !pendingFollow && (
          <Bubble who="hr">
            {i > 0 && <>{ACK[i % ACK.length]} </>}
            {(i === 0 || s.questions[i - 1].category !== q.category) && <>{INTRO[q.category]} </>}
            <strong>{q.text}</strong>
          </Bubble>
        )}
        {thinking && <Bubble who="hr"><em>{HR_NAME} is thinking…</em></Bubble>}
      </ol>
      {lastFeedback?.score && <FeedbackBox a={lastFeedback} q={s.questions[s.answers.length - 1]} compact />}
      {error && <Notice kind="error">{error}</Notice>}
      <div ref={bottom}>
        <label htmlFor="answer" className="visually-hidden">Your answer</label>
        <textarea
          id="answer"
          rows={6}
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
          placeholder={pendingFollow ? 'Answer the follow-up…' : 'Type your answer as you would say it…'}
          disabled={thinking}
        />
        <p className="hint">{answer.trim() ? `${answer.trim().split(/\s+/).length} words` : 'Aim for 4–8 sentences, about one to two minutes spoken.'}</p>
        <div className="actions">
          <button className="primary" onClick={() => submit(false)} disabled={thinking || !answer.trim()}>{pendingFollow ? 'Answer follow-up' : 'Send answer'}</button>
          <button onClick={() => submit(true)} disabled={thinking}>{pendingFollow ? 'Skip follow-up' : 'Skip question'}</button>
          {Speech && <button onClick={toggleMic} aria-pressed={listening} disabled={thinking}>{listening ? '■ Stop speaking' : '🎤 Speak answer'}</button>}
        </div>
        {Speech && <p className="hint">Speaking uses the phone&apos;s speech service, which usually needs internet.</p>}
      </div>
    </main>
  );
}

const q0 = (s: InterviewSession, n: number): Question => s.questions[n];

function Bubble({ who, children }: { who: 'hr' | 'me'; children: React.ReactNode }) {
  return (
    <li className={`bubble bubble-${who}`}>
      <span className="who-label">{who === 'hr' ? `${HR_NAME} · ${HR_ROLE}` : 'You'}</span>
      <div>{children}</div>
    </li>
  );
}

function HistoryTurn({ a, q, n, showFeedback }: { a: AnswerRecord; q: Question; n: number; showFeedback: boolean }) {
  return (
    <>
      <Bubble who="hr">
        <span className="hint">Q{n + 1}. </span>
        {q.text}
      </Bubble>
      <Bubble who="me">{a.skipped ? <em>(skipped)</em> : a.text}</Bubble>
      {a.followUp && (
        <>
          <Bubble who="hr"><strong>{a.followUp}</strong></Bubble>
          {a.followUpAnswer !== undefined && <Bubble who="me">{a.followUpAnswer ? a.followUpAnswer : <em>(skipped)</em>}</Bubble>}
        </>
      )}
      {showFeedback && a.score && (
        <li className="bubble-note">
          {BAND[a.score.band]} · {a.score.score}%
        </li>
      )}
    </>
  );
}

function FeedbackBox({ a, q, compact = false }: { a: AnswerRecord; q: Question; compact?: boolean }) {
  const sc = a.score;
  return (
    <div className={`feedback feedback-${sc?.band ?? 'skip'}`}>
      {sc ? (
        <p>
          <strong>{BAND[sc.band]}</strong> · {sc.score}%{a.ai ? ` · AI: ${Math.round(a.ai.score)}%` : ''}
        </p>
      ) : (
        <p><strong>Skipped.</strong> In a real interview, try to say something: what you know, and how you would find out the rest.</p>
      )}
      {sc && sc.covered.length > 0 && (
        <>
          <p className="fb-h">You covered</p>
          <ul className="fb-list ok">{sc.covered.map((c) => <li key={c}>✔ {c}</li>)}</ul>
        </>
      )}
      {sc && sc.missed.length > 0 && (
        <>
          <p className="fb-h">An interviewer would also listen for</p>
          <ul className="fb-list miss">{sc.missed.map((c) => <li key={c}>○ {c}</li>)}</ul>
        </>
      )}
      {sc && sc.notes.length > 0 && <ul className="fb-list">{sc.notes.map((c) => <li key={c}>ℹ {c}</li>)}</ul>}
      {a.ai && (
        <>
          {a.ai.strengths.length > 0 && (
            <>
              <p className="fb-h">{HR_NAME} (AI) liked</p>
              <ul className="fb-list ok">{a.ai.strengths.map((c) => <li key={c}>✔ {c}</li>)}</ul>
            </>
          )}
          {a.ai.improve.length > 0 && (
            <>
              <p className="fb-h">{HR_NAME} (AI) suggests</p>
              <ul className="fb-list miss">{a.ai.improve.map((c) => <li key={c}>→ {c}</li>)}</ul>
            </>
          )}
        </>
      )}
      {!compact || q ? (
        <details>
          <summary>Model answer</summary>
          <p><Inline text={q.model} /></p>
        </details>
      ) : null}
    </div>
  );
}

function Report({ s }: { s: InterviewSession }) {
  const profile = useSession((x) => x.profile)!;
  const nav = useNavigate();
  const { busy, run } = useAction();
  const score = overall(s.answers.map((a) => a.score));
  const byCat = new Map<string, number[]>();
  s.answers.forEach((a, n) => {
    if (!a.score) return;
    const c = s.questions[n].category;
    byCat.set(c, [...(byCat.get(c) ?? []), a.score.score]);
  });
  const cats = [...byCat.entries()].map(([c, v]) => ({ c, avg: Math.round(v.reduce((x, y) => x + y, 0) / v.length) })).sort((x, y) => y.avg - x.avg);
  const skipped = s.answers.filter((a) => a.skipped).length;
  const label: Record<string, string> = { technical: 'Technical', behavioural: 'Behavioural (STAR)', situational: 'Situational', safety: 'Safety', motivation: 'Motivation and fit', role: 'This role', closing: 'Your questions' };

  const again = () =>
    run(async () => {
      const seed = newSeed();
      const questions = generate(s.analysis, bank, s.difficulty, s.questions.length, seed);
      const id = await createSession(profile.id, { title: s.title, company: s.company, difficulty: s.difficulty, mode: 'offline', postText: s.postText, analysis: s.analysis, questions, feedbackEach: s.feedbackEach, seed });
      nav(`/interview/${id}`);
    });

  return (
    <main className="narrow-step">
      <h1>Interview report</h1>
      <p className="hint">
        {s.title || 'Practice interview'}{s.company ? ` · ${s.company}` : ''} · {s.difficulty} · {s.questions.length} questions · {s.mode === 'ai' ? 'AI mode' : 'offline'}
      </p>
      <Card title={`Overall: ${score}%`}>
        <p>
          {score >= 75
            ? 'A strong interview. Keep practising the weaker areas below and you will go in confident.'
            : score >= 55
              ? 'A good base. Use the model answers to add the points you missed, and practise saying the answers out loud.'
              : 'Keep practising. Read the model answers, prepare two or three real examples from your work or training, and try again.'}
        </p>
        {cats.length > 0 && (
          <table className="matrix">
            <thead><tr><th>Area</th><th>Score</th></tr></thead>
            <tbody>{cats.map((x) => <tr key={x.c}><td>{label[x.c] ?? x.c}</td><td>{x.avg}%</td></tr>)}</tbody>
          </table>
        )}
        {skipped > 0 && <p className="hint">{skipped} question{skipped > 1 ? 's' : ''} skipped.</p>}
        <p className="hint">These scores are an automatic check against what interviewers commonly listen for. They are a practice guide, not a prediction of a real interview.</p>
        <div className="actions">
          <button className="primary" onClick={again} disabled={busy}>Practise again with new questions</button>
          <Link className="button" to="/interview">All interviews</Link>
        </div>
      </Card>
      <h2>Question by question</h2>
      <ol className="report-list">
        {s.questions.map((q, n) => {
          const a = s.answers[n];
          return (
            <li key={q.id + n} className="card">
              <p className="hint">{label[q.category] ?? q.category} · {q.difficulty}{q.source === 'post' ? ' · from the advert' : q.source === 'ai' ? ' · AI' : ''}</p>
              <p><strong>{q.text}</strong></p>
              {a && !a.skipped && (
                <blockquote className="your-answer">
                  {a.text}
                  {a.followUp && (
                    <>
                      <br /><em>Follow-up: {a.followUp}</em><br />{a.followUpAnswer || <em>(skipped)</em>}
                    </>
                  )}
                </blockquote>
              )}
              {a ? <FeedbackBox a={a} q={q} /> : <p className="hint">Not answered.</p>}
            </li>
          );
        })}
      </ol>
    </main>
  );
}
