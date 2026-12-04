import { useEffect, useMemo, useRef, useState } from 'react';
import { Markup, Inline } from '../../components/Markup';
import { Modal, Notice, StatusChip } from '../../components/ui';
import type { Lesson } from '../../content/types';
import { makeRng, newSeed } from '../../engines/core/rng';
import type { MachineFault } from '../../engines/plc/machines';
import { applyProgramFaults, PlcSim, plcHolds, runPlcChecks, type PlcExpect, type PlcStep } from '../../engines/plc/sim';
import type { Program, Value } from '../../engines/plc/types';
import { LadderView } from '../plc/LadderView';
import { IoPanel, MachineLog, MachinePanel, PlcControls } from '../plc/PlcLab';
import { usePlcSim } from '../plc/usePlcSim';
import type { StepProps } from './stepTypes';
import { breakScore } from './scoring';

type ShowP = Extract<Lesson['show'], { kind: 'plc' }>;
type BuildP = Extract<Lesson['build'], { kind: 'plc' }>;
type BreakP = Extract<Lesson['break'], { kind: 'plc' }>;

// ------------------------------------------------------------------ SHOW

export function ShowPlcStep({ lesson, done }: StepProps) {
  const show = lesson.show as ShowP;
  const program = show.program as Program;
  const { sim, version, apply } = usePlcSim(() => new PlcSim(show.machine, program), [show.machine]);
  const [doneIdx, setDoneIdx] = useState(0);
  // Tasks complete in order, each once its conditions hold.
  useEffect(() => {
    const t = show.tasks[doneIdx];
    if (t && t.when.every((e) => plcHolds(sim, e as PlcExpect))) setDoneIdx(doneIdx + 1);
  }, [version, doneIdx, sim, show.tasks]);
  const finished = doneIdx >= show.tasks.length;
  return (
    <div>
      <Markup text={show.intro} />
      <div className="lab plc-lab">
        <div className="lab-main">
          <PlcControls sim={sim} apply={apply} />
          <LadderView program={program} monitor={sim.plc.running ? sim.plc.monitor : null} plc={sim.plc} editable={false} />
        </div>
        <aside className="lab-side">
          <h3>Tasks</h3>
          <ol className="tasks">
            {show.tasks.map((x, i) => (
              <li key={x.id} className={i < doneIdx ? 'done' : i === doneIdx ? 'now' : ''}>
                <StatusChip status={i < doneIdx ? 'passed' : i === doneIdx ? 'progress' : 'open'} label={i < doneIdx ? 'Done' : i === doneIdx ? 'Now' : 'Next'} /> <Inline text={x.text} />
              </li>
            ))}
          </ol>
          <MachinePanel machine={sim.machine} onCommand={(c) => apply((s) => s.command(c))} />
          <IoPanel sim={sim} version={version} />
          <MachineLog machine={sim.machine} />
        </aside>
      </div>
      <div className="step-nav">
        <button className="primary" disabled={!finished} onClick={() => done((s) => ({ ...s, show: true }))}>{finished ? 'Next: Build ▶' : `Finish the tasks (${doneIdx}/${show.tasks.length})`}</button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ BUILD

const DRAFT = (lessonId: string, part: string) => `plc-draft:${lessonId}:${part}`;

export function BuildPlcStep({ lesson, progress, done, record }: StepProps) {
  const build = lesson.build as BuildP;
  const guided = !progress.steps.buildGuided;
  const part = guided ? 'guided' : 'unguided';
  const start = (guided ? build.guided.start : build.unguided.start) as Program;
  const [program, setProgram] = useState<Program>(() => {
    try {
      const d = localStorage.getItem(DRAFT(lesson.id, part));
      if (d) return JSON.parse(d) as Program;
    } catch {
      /* no storage */
    }
    return start;
  });
  const [dirty, setDirty] = useState(true);
  const { sim, version, apply, replace } = usePlcSim(() => new PlcSim(build.machine, program, [], false), [build.machine, part]);
  const [hints, setHints] = useState(0);
  const [result, setResult] = useState<{ passed: boolean; text: string } | null>(null);

  const change = (p: Program) => {
    setProgram(p);
    setDirty(true);
    setResult(null);
    if (sim.plc.running) apply((s) => s.plc.setRunning(false));
    try {
      localStorage.setItem(DRAFT(lesson.id, part), JSON.stringify(p));
    } catch {
      /* no storage */
    }
  };
  const download = () => {
    replace(new PlcSim(build.machine, program, [], true));
    setDirty(false);
  };
  const check = async () => {
    const r = runPlcChecks(build.machine, program, build.checks as PlcStep[]);
    await record({ kind: 'build', lessonId: lesson.id, mode: part, passed: r.passed, failure: r.failures[0] ?? null, rungs: program.rungs.length, hints });
    setResult(r.passed ? { passed: true, text: `All ${r.total} checks passed. The program works.` } : { passed: false, text: r.failures[0] });
  };
  const startAgain = () => {
    try {
      localStorage.removeItem(DRAFT(lesson.id, part));
    } catch {
      /* no storage */
    }
    setProgram(start);
    setDirty(true);
    setResult(null);
    replace(new PlcSim(build.machine, start, [], false));
  };

  return (
    <div>
      <p><StatusChip status="progress" label={guided ? 'Part 1 of 2: guided' : 'Part 2 of 2: on your own'} /></p>
      <Markup text={guided ? build.guided.intro : build.unguided.intro} />
      <div className="lab plc-lab">
        <div className="lab-main">
          <div className="plc-ctl">
            <button type="button" className="primary" onClick={download}>Download to PLC and RUN</button>
            {sim.plc.running && <button type="button" onClick={() => apply((s) => s.plc.setRunning(false))}>STOP</button>}
            <span className={`plc-mode ${sim.plc.running ? 'run' : 'stop'}`}>{sim.plc.running ? 'RUN' : 'STOP'}</span>
            {dirty && <span className="hint">Edits are not in the PLC until you download.</span>}
          </div>
          <LadderView program={program} monitor={sim.plc.running && !dirty ? sim.plc.monitor : null} plc={!dirty ? sim.plc : null} editable onChange={change} />
          <div className="actions">
            <button onClick={startAgain}>Start again</button>
            <button className="primary" onClick={check}>Check my program</button>
          </div>
        </div>
        <aside className="lab-side">
          {result && <Notice kind={result.passed ? 'ok' : 'error'}>{result.text}</Notice>}
          <h3>Tags</h3>
          <table className="matrix tag-table">
            <thead><tr><th>Name</th><th>Address</th><th>Meaning</th></tr></thead>
            <tbody>{program.tags.map((t) => <tr key={t.name}><td><code>{t.name}</code></td><td>{t.address}</td><td>{t.comment}</td></tr>)}</tbody>
          </table>
          {guided && (
            <>
              <h3>Hints</h3>
              <ol className="hints">{build.guided.hints.slice(0, hints).map((h) => <li key={h}><Markup text={h} /></li>)}</ol>
              {hints < build.guided.hints.length && <button onClick={() => setHints(hints + 1)}>Show hint {hints + 1} of {build.guided.hints.length}</button>}
            </>
          )}
          <MachinePanel machine={sim.machine} onCommand={(c) => apply((s) => s.command(c))} />
          <IoPanel sim={sim} version={version} />
          <MachineLog machine={sim.machine} />
        </aside>
      </div>
      <div className="step-nav">
        {result?.passed && guided && <button className="primary" onClick={() => { setResult(null); setHints(0); void done((s) => ({ ...s, buildGuided: true }), false); }}>Next: write it on your own ▶</button>}
        {result?.passed && !guided && <button className="primary" onClick={() => done((s) => ({ ...s, build: true }))}>Next: Break ▶</button>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ BREAK

export function BreakPlcStep({ lesson, done, record, recordSession, lastFaultId }: StepProps) {
  const br = lesson.break as BreakP;
  const base = br.program as Program;
  const pickRun = (exclude?: string | null) => {
    const seed = newSeed();
    const pool = br.faults.length > 1 ? br.faults.filter((f) => f.id !== exclude) : br.faults;
    return { seed, fault: makeRng(seed).pick(pool) as MachineFault };
  };
  const [run, setRun] = useState(() => pickRun(lastFaultId));
  const { seed, fault } = run;
  const shown = useMemo(() => applyProgramFaults(base, [fault]), [base, fault]);
  const { sim, version, apply } = usePlcSim(() => new PlcSim(br.machine, base, [fault]), [br.machine, fault]);
  const actions = useRef<{ kind: string; address?: string; value?: Value | null }[]>([]);
  const [choosing, setChoosing] = useState(false);
  const [outcome, setOutcome] = useState<null | { passed: boolean; score: number; chosen: string }>(null);
  const started = useRef(Date.now());
  const reports = useMemo(() => makeRng(seed + 1).shuffle([...br.faults.map((f) => f.report), ...br.extraReports]), [seed, br]);

  const submit = async (chosen: string) => {
    setChoosing(false);
    const seconds = Math.round((Date.now() - started.current) / 1000);
    const passed = chosen === fault.report;
    const score = passed ? breakScore(actions.current.length, br.parMeasurements, seconds, br.parSeconds) : 0;
    const attempt = await record({ kind: 'break', lessonId: lesson.id, faultId: fault.id, passed, score, critical: false, measurements: actions.current.length, seconds, chosen });
    await recordSession({ attemptId: attempt.id, lessonId: lesson.id, faultId: fault.id, seed, measurements: actions.current, safetyEvents: [], result: passed ? 'found' : 'not-found', log: sim.machine.log.slice(-40) });
    setOutcome({ passed, score, chosen });
    if (passed) await done((s) => ({ ...s, break: { passed: true, bestScore: Math.max(score, s.break?.bestScore ?? 0) } }), false);
  };

  if (outcome)
    return (
      <div className="narrow-step">
        {outcome.passed ? (
          <Notice kind="ok"><p><strong>Found it.</strong> Score {outcome.score}%: {actions.current.length} force(s) or single scan(s).</p><p>{fault.report}</p></Notice>
        ) : (
          <Notice kind="error"><p><strong>Not the fault.</strong></p><p>You chose: {outcome.chosen}</p><p>The fault was: {fault.report}</p></Notice>
        )}
        <div className="step-nav">
          <button onClick={() => { setOutcome(null); actions.current = []; started.current = Date.now(); setRun(pickRun(fault.id)); }}>Try another fault</button>
          {outcome.passed && <button className="primary" onClick={() => done((s) => s)}>Next: Prove ▶</button>}
        </div>
      </div>
    );

  return (
    <div>
      <Markup text={br.intro} />
      <Notice kind="warn">Forcing changes what a real machine does. On site, only force with permission, with the area safe, and remove every force when you finish.</Notice>
      <div className="lab plc-lab">
        <div className="lab-main">
          <PlcControls sim={sim} apply={apply} onScan={() => actions.current.push({ kind: 'single-scan' })} />
          <LadderView program={shown} monitor={sim.plc.running ? sim.plc.monitor : null} plc={sim.plc} editable={false} />
          <div className="actions"><button className="primary" onClick={() => setChoosing(true)}>I found the fault…</button></div>
        </div>
        <aside className="lab-side">
          <MachinePanel machine={sim.machine} onCommand={(c) => apply((s) => s.command(c))} />
          <IoPanel sim={sim} version={version} onForce={(address, value) => { actions.current.push({ kind: 'force', address, value }); apply((s) => s.plc.force(address, value)); }} />
          <p className="hint">Forces and single scans: {actions.current.length} (target {br.parMeasurements} or fewer)</p>
          <MachineLog machine={sim.machine} />
        </aside>
      </div>
      {choosing && (
        <Modal title="What is the fault?" onClose={() => setChoosing(false)}>
          <div className="choices">{reports.map((r) => <button key={r} type="button" className="choice" onClick={() => void submit(r)}>{r}</button>)}</div>
          <div className="actions"><button onClick={() => setChoosing(false)}>Keep looking</button></div>
        </Modal>
      )}
    </div>
  );
}
