import { BreakPlcStep, BuildPlcStep, ShowPlcStep } from './PlcSteps';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { lessonById, moduleById } from '../../content';
import { STEPS, type StepId } from '../../content/types';
import { useSession } from '../../app/session';
import { Notice } from '../../components/ui';
import {
  allProgress,
  attemptsFor,
  ensureProgress,
  firstOpenStep,
  lessonStatus,
  recordAttempt,
  recordFaultSession,
  stepDone,
  stepOpen,
  updateSteps,
  type LessonProgress,
  type StepStates,
} from '../../data/progress';
import { WhyStep, LearnStep, ShowIsolationStep, BuildIsolationStep, BreakIsolationStep, ProveStep, ApplyStep } from './Steps';
import { ShowCircuitStep, BuildCircuitStep, BreakCircuitStep } from './CircuitSteps';
import { BuildMeasureStep } from './MeasureStep';
import type { StepProps } from './stepTypes';
import { FeedbackButton } from '../pilot/Feedback';

export function LessonPage() {
  const { lessonId = '', step } = useParams();
  const navigate = useNavigate();
  const profile = useSession((s) => s.profile)!;
  const isTrainer = profile.role === 'trainer';
  const lesson = lessonById(lessonId);
  const [progress, setProgress] = useState<LessonProgress | null>(null);
  const [locked, setLocked] = useState(false);
  const [lastFaultId, setLastFaultId] = useState<string | null>(null);
  const entered = useRef<{ step: string; at: number }>({ step: '', at: Date.now() });

  const load = useCallback(async () => {
    if (!lesson) return;
    const all = await allProgress(profile.id);
    if (lessonStatus(lesson.id, all, isTrainer) === 'locked') {
      setLocked(true);
      return;
    }
    setProgress(await ensureProgress(profile.id, lesson.id));
    const last = (await attemptsFor(profile.id, lesson.id)).find((a) => a.kind === 'break');
    setLastFaultId((last?.faultId as string) ?? null);
  }, [lesson, profile.id]);
  useEffect(() => void load(), [load]);

  if (!lesson) return <Navigate to="/learn" replace />;
  const mod = moduleById(lesson.moduleId);

  if (locked) {
    const req = lesson.requires.map((r) => lessonById(r)?.title).join(', ');
    return (
      <main>
        <h1>{lesson.title}</h1>
        <Notice kind="info">🔒 Locked. Pass <strong>{req}</strong> first (Break and Prove steps). Safety comes before any lab.</Notice>
        <Link to="/learn">Back to lessons</Link>
      </main>
    );
  }
  if (!progress) return <main><p>Loading…</p></main>;

  const current = (STEPS.some((s) => s.id === step) ? step : firstOpenStep(progress.steps)) as StepId;
  if (!stepOpen(progress.steps, current, isTrainer)) return <Navigate to={`/learn/${lesson.id}/${firstOpenStep(progress.steps)}`} replace />;

  if (entered.current.step !== current) entered.current = { step: current, at: Date.now() };

  const done = async (change: (s: StepStates) => StepStates, goNext = true) => {
    const idx = STEPS.findIndex((s) => s.id === current);
    const next = STEPS[Math.min(idx + 1, STEPS.length - 1)].id;
    const wasDone = stepDone(progress.steps, current);
    const updated = await updateSteps(profile.id, lesson.id, change, goNext ? next : current);
    setProgress(updated);
    // Time to first complete each step, for the pilot report.
    if (!wasDone && stepDone(updated.steps, current)) {
      await recordAttempt(profile.id, { kind: 'step', lessonId: lesson.id, step: current, seconds: Math.round((Date.now() - entered.current.at) / 1000) });
    }
    if (goNext && next !== current) {
      navigate(`/learn/${lesson.id}/${next}`);
      window.scrollTo({ top: 0 });
    }
  };

  const props: StepProps = {
    lesson,
    progress,
    profileId: profile.id,
    done,
    record: async (d) => {
      const r = await recordAttempt(profile.id, d);
      if (d.kind === 'break') setLastFaultId(d.faultId as string);
      return r;
    },
    recordSession: (d) => recordFaultSession(profile.id, d),
    lastFaultId,
  };

  const kindShow = lesson.show.kind;
  const body = {
    why: <WhyStep {...props} />,
    learn: <LearnStep {...props} />,
    show: kindShow === 'circuit' ? <ShowCircuitStep {...props} /> : kindShow === 'plc' ? <ShowPlcStep {...props} /> : <ShowIsolationStep {...props} />,
    build:
      lesson.build.kind === 'circuit' ? <BuildCircuitStep {...props} /> : lesson.build.kind === 'measure' ? <BuildMeasureStep {...props} /> : lesson.build.kind === 'plc' ? <BuildPlcStep {...props} /> : <BuildIsolationStep {...props} />,
    break: lesson.break.kind === 'circuit' ? <BreakCircuitStep {...props} /> : lesson.break.kind === 'plc' ? <BreakPlcStep {...props} /> : <BreakIsolationStep {...props} />,
    prove: <ProveStep {...props} />,
    apply: <ApplyStep {...props} />,
  }[current];

  return (
    <main className="lesson">
      <p className="crumbs"><Link to="/learn">Learn</Link> › {mod?.code} {mod?.title}</p>
      <div className="lesson-head">
        <h1>{lesson.title}</h1>
        {isTrainer && <p className="hint" role="note">Trainer view: every step is open, whatever has been completed.</p>}
        <FeedbackButton profileId={profile.id} lessonId={lesson.id} step={current} />
      </div>
      <nav className="stepper" aria-label="Lesson steps">
        {STEPS.map((s, i) => {
          const isDone = stepDone(progress.steps, s.id);
          const open = stepOpen(progress.steps, s.id, isTrainer);
          const state = s.id === current ? 'current' : isDone ? 'done' : open ? 'open' : 'locked';
          const icon = state === 'done' ? '✔' : state === 'locked' ? '🔒' : String(i + 1);
          const label = `${s.label}: ${state === 'current' ? 'current step' : state === 'done' ? 'done' : state === 'locked' ? 'locked' : 'open'}`;
          return open ? (
            <Link key={s.id} to={`/learn/${lesson.id}/${s.id}`} className={`stp stp-${state}`} aria-current={s.id === current ? 'step' : undefined} aria-label={label}>
              <span className="stp-icon" aria-hidden="true">{icon}</span>
              <span className="stp-label">{s.short}</span>
            </Link>
          ) : (
            <span key={s.id} className={`stp stp-${state}`} aria-label={label}>
              <span className="stp-icon" aria-hidden="true">{icon}</span>
              <span className="stp-label">{s.short}</span>
            </span>
          );
        })}
      </nav>
      <h2 className="step-title">{STEPS.find((s) => s.id === current)!.label}</h2>
      <div key={`${lesson.id}-${current}`}>{body}</div>
    </main>
  );
}
