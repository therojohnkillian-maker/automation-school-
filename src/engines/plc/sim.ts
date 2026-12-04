/** A PLC wired to a machine, stepped together; plus the checks used by Build and Break. */
import { makeMachine, type Machine, type MachineCommand, type MachineFault } from './machines';
import { Plc, SCAN_MS, validate } from './plc';
import type { Program, Rung, Value } from './types';

export class PlcSim {
  plc: Plc;
  machine: Machine;
  constructor(machineId: string, program: Program, faults: MachineFault[] = [], running = true) {
    const prog = applyProgramFaults(program, faults);
    this.plc = new Plc(prog);
    this.machine = makeMachine(machineId);
    this.machine.faults = faults.filter((f) => f.kind !== 'program');
    this.plc.setRunning(running);
    this.machine.step(0, this.plc.scan(this.machine.readInputs()));
  }
  step(ms: number) {
    for (let t = 0; t < ms; t += SCAN_MS) this.machine.step(SCAN_MS, this.plc.scan(this.machine.readInputs()));
  }
  /** One scan while the PLC is in STOP (step mode): logic is solved, outputs stay off. */
  singleScan() {
    this.plc.scan(this.machine.readInputs(), true);
    this.machine.step(SCAN_MS, this.plc.outputs());
  }
  command(c: MachineCommand) {
    this.machine.command(c);
  }
}

export function applyProgramFaults(p: Program, faults: MachineFault[]): Program {
  const bugs = faults.filter((f): f is Extract<MachineFault, { kind: 'program' }> => f.kind === 'program');
  if (!bugs.length) return p;
  return { ...p, rungs: p.rungs.map((r) => (bugs.find((b) => b.rung === r.id)?.with as Rung | undefined) ?? r) };
}

export type PlcExpect =
  | { output: string; on: boolean }
  | { tag: string; value?: Value; min?: number; max?: number }
  | { machine: string; value?: Value | string; min?: number; max?: number };
export type PlcStep = { do: MachineCommand } | { wait: number } | { expect: PlcExpect; fail: string } | { force: { address: string; value: Value | null } };

export function plcHolds(s: PlcSim, e: PlcExpect): boolean {
  if ('output' in e) return s.machine.on(e.output) === e.on;
  const v = 'tag' in e ? s.plc.read(e.tag) : s.machine.status()[e.machine];
  if (e.value !== undefined) return v === e.value;
  const n = typeof v === 'boolean' ? (v ? 1 : 0) : Number(v);
  return (e.min === undefined || n >= e.min) && (e.max === undefined || n <= e.max);
}

export function runPlcChecks(machineId: string, program: Program, steps: PlcStep[], faults: MachineFault[] = []) {
  const errs = validate(program);
  if (errs.length) return { passed: false, failures: errs, passedCount: 0, total: steps.filter((s) => 'expect' in s).length };
  const s = new PlcSim(machineId, program, faults);
  const total = steps.filter((x) => 'expect' in x).length;
  let passedCount = 0;
  for (const st of steps) {
    if ('do' in st) s.command(st.do);
    else if ('wait' in st) s.step(st.wait);
    else if ('force' in st) s.plc.force(st.force.address, st.force.value);
    else {
      s.step(SCAN_MS * 2);
      if (!plcHolds(s, st.expect)) return { passed: false, failures: [st.fail], passedCount, total };
      passedCount++;
    }
  }
  return { passed: true, failures: [] as string[], passedCount, total };
}
