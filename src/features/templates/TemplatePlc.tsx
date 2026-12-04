import { useMemo, useRef, useState } from 'react';
import { Markup } from '../../components/Markup';
import { Card, Modal, Notice, StatusChip } from '../../components/ui';
import type { Template } from '../../content/types';
import { makeRng, newSeed } from '../../engines/core/rng';
import type { MachineFault } from '../../engines/plc/machines';
import { applyProgramFaults, PlcSim } from '../../engines/plc/sim';
import type { Program } from '../../engines/plc/types';
import { recordAttempt } from '../../data/progress';
import { LadderView } from '../plc/LadderView';
import { IoPanel, MachineLog, MachinePanel, PlcControls } from '../plc/PlcLab';
import { usePlcSim } from '../plc/usePlcSim';
import { breakScore } from '../learn/scoring';
import { expectedPlcRow, type PlcTestRow } from './plcRows';

type PlcT = NonNullable<Template['plc']>;

function PlcLabView({ sim, version, apply, program, side, force, onAction }: {
  sim: PlcSim; version: number; apply: (fn: (s: PlcSim) => void) => void; program: Program; side?: React.ReactNode; force?: boolean; onAction?: () => void;
}) {
  return (
    <div className="lab plc-lab">
      <div className="lab-main">
        <PlcControls sim={sim} apply={apply} onScan={onAction} />
        <LadderView program={program} monitor={sim.plc.running ? sim.plc.monitor : null} plc={sim.plc} editable={false} />
      </div>
      <aside className="lab-side">
        {side}
        <MachinePanel machine={sim.machine} onCommand={(c) => apply((s) => s.command(c))} />
        <IoPanel sim={sim} version={version} onForce={force ? (a, v) => { onAction?.(); apply((s) => s.plc.force(a, v)); } : undefined} />
        <MachineLog machine={sim.machine} />
      </aside>
    </div>
  );
}

export function PlcRunTab({ t }: { t: Template }) {
  const p = t.plc as PlcT;
  const { sim, version, apply, reset } = usePlcSim(() => new PlcSim(p.machine, p.program as Program), [p]);
  return (
    <>
      <Markup text={t.schematicIntro} />
      <PlcLabView sim={sim} version={version} apply={apply} program={p.program as Program} force />
      <div className="actions"><button onClick={reset}>Restart system</button></div>
    </>
  );
}

const tolOf = (row: PlcTestRow, exp: number) => Math.max(row.tolerance, Math.abs(exp) * 0.01);

export function PlcTestTab({ t, profileId }: { t: Template; profileId: string }) {
  const p = t.plc as PlcT;
  const { sim, version, apply, reset } = usePlcSim(() => new PlcSim(p.machine, p.program as Program), [p]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [res, setRes] = useState<Record<string, boolean>>({});
  const check = async (row: PlcTestRow) => {
    const exp = expectedPlcRow(t, row);
    const v = typed[row.id] ?? '';
    let ok: boolean;
    if (typeof exp === 'boolean') ok = v !== '' && (v === 'yes') === exp;
    else {
      const n = Number(v.replace(',', '.'));
      ok = v.trim() !== '' && !Number.isNaN(n) && Math.abs(n - exp) <= tolOf(row, exp);
    }
    setRes({ ...res, [row.id]: ok });
    await recordAttempt(profileId, { kind: 'template-test', templateId: t.id, lessonId: null, row: row.id, passed: ok });
  };
  const done = p.tests.every((r) => res[r.id]);
  return (
    <>
      <Markup text={t.testIntro} />
      {done && <Notice kind="ok">Test sheet complete: every result is correct.</Notice>}
      <div className="actions"><button onClick={reset}>Restart system</button></div>
      <PlcLabView sim={sim} version={version} apply={apply} program={p.program as Program} side={
        <>
          <h3>Test sheet</h3>
          <ol className="readings">
            {p.tests.map((row) => (
              <li key={row.id} className={res[row.id] ? 'done' : ''}>
                <label htmlFor={`ts-${row.id}`}><Markup text={row.text} /></label>
                <div className="reading-row">
                  {'output' in row.read ? (
                    <select id={`ts-${row.id}`} value={typed[row.id] ?? ''} disabled={res[row.id]} onChange={(e) => setTyped({ ...typed, [row.id]: e.target.value })}>
                      <option value="">Choose…</option>
                      <option value="yes">Yes</option>
                      <option value="no">No</option>
                    </select>
                  ) : (
                    <>
                      <input id={`ts-${row.id}`} inputMode="decimal" value={typed[row.id] ?? ''} disabled={res[row.id]} onChange={(e) => setTyped({ ...typed, [row.id]: e.target.value })} />
                      <span className="unit">{row.unit}</span>
                    </>
                  )}
                  {res[row.id] ? <StatusChip status="passed" label="Pass" /> : <button type="button" onClick={() => void check(row)}>Check</button>}
                </div>
                {res[row.id] === false && <p className="explain">✖ Not what the system does. Restart, set up the test exactly as written, and look again.</p>}
              </li>
            ))}
          </ol>
        </>
      } />
    </>
  );
}

export function PlcBreakTab({ t, profileId }: { t: Template; profileId: string }) {
  const p = t.plc as PlcT;
  const base = p.program as Program;
  const pick = (exclude?: string) => {
    const seed = newSeed();
    const pool = p.faults.filter((f) => f.id !== exclude);
    return { seed, fault: makeRng(seed).pick(pool.length ? pool : p.faults) as MachineFault };
  };
  const [run, setRun] = useState(() => pick());
  const shown = useMemo(() => applyProgramFaults(base, [run.fault]), [base, run]);
  const { sim, version, apply } = usePlcSim(() => new PlcSim(p.machine, base, [run.fault]), [p, run]);
  const count = useRef(0);
  const started = useRef(Date.now());
  const [choosing, setChoosing] = useState(false);
  const [outcome, setOutcome] = useState<null | { passed: boolean; score: number }>(null);
  const reports = useMemo(() => makeRng(run.seed + 1).shuffle([...p.faults.map((f) => f.report), ...t.extraReports]), [run, p, t]);
  const submit = async (chosen: string) => {
    setChoosing(false);
    const seconds = Math.round((Date.now() - started.current) / 1000);
    const passed = chosen === run.fault.report;
    const score = passed ? breakScore(count.current, 4, seconds, 600) : 0;
    await recordAttempt(profileId, { kind: 'template-break', templateId: t.id, lessonId: null, faultId: run.fault.id, passed, score, critical: false, measurements: count.current, seconds });
    setOutcome({ passed, score });
  };
  if (outcome)
    return (
      <div className="narrow-step">
        <Notice kind={outcome.passed ? 'ok' : 'error'}>
          <p><strong>{outcome.passed ? `Found it. Score ${outcome.score}%.` : 'Not the fault.'}</strong></p>
          <p>The fault was: {run.fault.report}</p>
        </Notice>
        <div className="step-nav"><button className="primary" onClick={() => { setOutcome(null); count.current = 0; started.current = Date.now(); setRun(pick(run.fault.id)); }}>Try another fault</button></div>
      </div>
    );
  return (
    <>
      <p>One hidden fault has been put into this system: in the program, an input or an output. Operate it, monitor, force if it helps, and choose the cause.</p>
      <PlcLabView sim={sim} version={version} apply={apply} program={shown} force onAction={() => count.current++} side={
        <>
          <div className="actions"><button className="primary" onClick={() => setChoosing(true)}>I found the fault…</button></div>
          <p className="hint">Forces and single scans: {count.current}</p>
        </>
      } />
      {choosing && (
        <Modal title="What is the fault?" onClose={() => setChoosing(false)}>
          <div className="choices">{reports.map((r) => <button key={r} type="button" className="choice" onClick={() => void submit(r)}>{r}</button>)}</div>
          <div className="actions"><button onClick={() => setChoosing(false)}>Keep looking</button></div>
        </Modal>
      )}
    </>
  );
}

export function PlcAnswer({ t }: { t: Template }) {
  const p = t.plc as PlcT;
  return (
    <>
      <Card title="Expected test sheet">
        <div className="table-scroll">
          <table className="matrix">
            <thead><tr><th scope="col">Test</th><th scope="col">Expected</th></tr></thead>
            <tbody>
              {p.tests.map((r) => {
                const e = expectedPlcRow(t, r);
                return <tr key={r.id}><th scope="row"><Markup text={r.text} /></th><td>{typeof e === 'boolean' ? (e ? 'Yes' : 'No') : `${Math.round(e * 10) / 10} ${r.unit}`}</td></tr>;
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Model program">
        <LadderView program={p.program as Program} monitor={null} plc={null} editable={false} />
      </Card>
    </>
  );
}
