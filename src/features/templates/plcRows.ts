import type { Template } from '../../content/types';
import { PlcSim, type PlcStep } from '../../engines/plc/sim';
import type { Program } from '../../engines/plc/types';

export type PlcTestRow = NonNullable<Template['plc']>['tests'][number];

/** Run a step list on a sim (commands, waits, forces; expectations are ignored). */
export function runSetup(s: PlcSim, steps: PlcStep[]) {
  for (const st of steps) {
    if ('do' in st) {
      s.command(st.do);
      s.step(200); // a person takes a moment between actions
    } else if ('wait' in st) s.step(st.wait);
    else if ('force' in st) s.plc.force(st.force.address, st.force.value);
  }
}

/** The value a PLC test-sheet row should read, from a fresh system after its setup. */
export function expectedPlcRow(t: Template, row: PlcTestRow): number | boolean {
  const p = t.plc!;
  const s = new PlcSim(p.machine, p.program as Program);
  runSetup(s, row.setup as PlcStep[]);
  if ('output' in row.read) return s.machine.on(row.read.output);
  const v = s.machine.status()[row.read.machine];
  return typeof v === 'boolean' ? v : Number(v);
}
