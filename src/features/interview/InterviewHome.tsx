import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useSession } from '../../app/session';
import { Card, Notice, useAction } from '../../components/ui';
import { overall } from '../../engines/interview/score';
import { aiUsable, loadAi } from './ai';
import { HR_NAME } from './bank';
import { ocrReadyOffline, prepareOcrOffline } from './extract';
import { deleteSession, listSessions, type InterviewSession } from './store';

export function InterviewHome() {
  const profile = useSession((s) => s.profile)!;
  const [sessions, setSessions] = useState<InterviewSession[] | null>(null);
  const [ocr, setOcr] = useState<boolean | null>(null);
  const [ocrMsg, setOcrMsg] = useState('');
  const [ai, setAi] = useState(false);
  const { busy, run, error } = useAction();
  const reload = () => void listSessions(profile.id).then(setSessions);
  useEffect(() => {
    reload();
    void ocrReadyOffline().then(setOcr);
    void loadAi().then((s) => setAi(aiUsable(s)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.id]);

  return (
    <main className="narrow-step">
      <h1>Interview practice</h1>
      <p>
        Give {HR_NAME}, our practice HR interviewer, a job advert: a photo, a PDF or the text. {HR_NAME} reads it, picks out what the employer wants and runs a
        practice interview of up to 20 questions: technical questions on the skills in the advert, plus the HR, behavioural, situational and safety questions real
        panels ask. You get feedback and model answers at the end.
      </p>
      <p>
        <Link className="button primary" to="/interview/new">Start a new practice interview</Link>
      </p>
      <Notice kind="info">
        {ai
          ? 'AI mode is available on this device (switched on by a trainer). It needs internet and sends the advert and your answers to Anthropic. You choose each time.'
          : 'Works offline. The advert and your answers stay on this device and are not included in progress files sent to a trainer.'}
      </Notice>
      {error && <Notice kind="error">{error}</Notice>}

      <Card title="Past interviews">
        {sessions === null ? (
          <p>Loading…</p>
        ) : sessions.length === 0 ? (
          <p className="hint">None yet.</p>
        ) : (
          <ul className="people">
            {sessions.map((s) => {
              const score = overall(s.answers.map((a) => a.score));
              return (
                <li key={s.id}>
                  <span>
                    <strong>{s.title || 'Job interview'}</strong>
                    {s.company ? ` · ${s.company}` : ''}
                    <br />
                    <span className="hint">
                      {new Date(s.createdAt).toLocaleDateString()} · {s.difficulty} · {s.questions.length} questions · {s.mode === 'ai' ? 'AI' : 'offline'} ·{' '}
                      {s.status === 'done' ? `score ${score}%` : `${s.answers.length} answered`}
                    </span>
                  </span>
                  <span className="actions">
                    <Link className="button" to={`/interview/${s.id}`}>{s.status === 'done' ? 'Report' : 'Continue'}</Link>
                    <button className="danger" disabled={busy} onClick={() => run(async () => { if (confirm('Delete this practice interview?')) { await deleteSession(s); reload(); } })}>
                      Delete
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card title="Reading photos with no signal">
        <p>
          Photos are read on this device. The photo reader is about 7 MB and is downloaded the first time you use it.{' '}
          {ocr ? <strong>It is ready for offline use on this device.</strong> : 'Download it now while you have Wi-Fi so it works offline later.'}
        </p>
        {!ocr && (
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await prepareOcrOffline((m) => setOcrMsg(m));
                setOcr(await ocrReadyOffline());
              })
            }
          >
            Get photo reading ready for offline
          </button>
        )}
        {ocrMsg && <p className="hint" role="status">{ocrMsg}</p>}
        <p className="hint">PDFs with text and pasted text always work offline.</p>
      </Card>
    </main>
  );
}
