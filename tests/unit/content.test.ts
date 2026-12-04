import { describe, expect, it } from 'vitest';
import { circuits, glossary, lessons, catalog, circuit } from '../../src/content';
import { runChecks } from '../../src/engines/wiring/checks';
import { terminalsOf } from '../../src/engines/wiring/circuit';
import { IsolationSession } from '../../src/engines/safety/isolation';
import type { FaultJson } from '../../src/engines/wiring/types';
import { expectedFor } from '../../src/features/learn/MeasureStep';
import { Circuit as Sim } from '../../src/engines/wiring/circuit';

const allText = (o: unknown): string[] =>
  typeof o === 'string' ? [o] : Array.isArray(o) ? o.flatMap(allText) : o && typeof o === 'object' ? Object.values(o).flatMap(allText) : [];

describe('circuits', () => {
  for (const c of Object.values(circuits)) {
    it(`${c.id}: every wire lands on a real, drawn terminal`, () => {
      const parts = new Map(c.parts.map((p) => [p.id, p]));
      for (const w of c.wires) {
        for (const end of [w.a, w.b]) {
          const [pid, t] = end.split(':');
          const p = parts.get(pid);
          expect(p, `${w.id} → ${end}`).toBeTruthy();
          expect(terminalsOf(p!)).toContain(t);
          expect(p!.pins[t], `${end} has no drawn position`).toBeTruthy();
        }
      }
      expect(new Set(c.wires.map((w) => w.id)).size).toBe(c.wires.length);
    });
  }
});

describe('lessons', () => {
  it('every catalog lesson exists', () => {
    for (const m of catalog.modules) for (const id of m.lessons) expect(lessons.find((l) => l.id === id), id).toBeTruthy();
  });

  for (const l of lessons) {
    describe(l.id, () => {
      it('glossary links all resolve', () => {
        for (const t of allText(l)) for (const m of t.matchAll(/\[\[([^\]]+)\]\]/g)) expect(glossary[m[1]], `missing glossary term "${m[1]}"`).toBeTruthy();
      });

      it('quiz answers are valid, and at least two questions are critical', () => {
        for (const q of l.prove.questions) expect(q.answer).toBeLessThan(q.options.length);
        expect(l.prove.questions.filter((q) => q.critical).length).toBeGreaterThanOrEqual(2);
        expect(l.prove.passMark).toBe(0.8);
      });

      it('has at least three faults, each with a distinct report', () => {
        expect(l.break.faults.length).toBeGreaterThanOrEqual(3);
        const reports = [...l.break.faults.map((f) => f.report), ...l.break.extraReports];
        expect(new Set(reports).size).toBe(reports.length);
      });

      if (l.build.kind === 'circuit') {
        const b = l.build;
        const def = circuit(b.circuit);
        it('the correct circuit passes every functional check', () => {
          const r = runChecks(def, def.wires, b.checks);
          expect(r.failures).toEqual([]);
          expect(r.passed).toBe(true);
        });
        if (b.unguidedStart.length) {
          it('the unguided starting settings must be corrected by the learner', () => {
            expect(runChecks(def, def.wires, b.checks, [], b.unguidedStart).passed).toBe(false);
          });
        }
        it('removed wires exist, and with them removed the checks fail', () => {
          for (const [set, start] of [[b.guided.removeWires, b.guidedStart], [b.unguided.removeWires, b.unguidedStart]] as const) {
            for (const id of set) expect(def.wires.some((w) => w.id === id), id).toBe(true);
            // A settings-only task starts with wrong settings instead of missing wires.
            expect(runChecks(def, def.wires.filter((w) => !set.includes(w.id)), b.checks, [], [...start]).passed).toBe(false);
          }
          // The finished circuit, with the drawing's settings, passes.
          expect(runChecks(def, def.wires, b.checks).passed, runChecks(def, def.wires, b.checks).failures[0]).toBe(true);
        });
        it('leaving out any one control or power wire is caught by the checks', () => {
          for (const id of b.unguided.removeWires) {
            const r = runChecks(def, def.wires.filter((w) => w.id !== id), b.checks);
            expect(r.passed, `missing wire ${id} was not detected`).toBe(false);
          }
        });
      }

      if (l.build.kind === 'measure') {
        const b = l.build;
        it('every measurement task has a real, safe expected value', () => {
          const def = circuit(b.circuit);
          for (const t of [...b.guided.tasks, ...b.unguided.tasks]) {
            const sim = new Sim(def);
            expect(sim.hasTerminal(t.a) && sim.hasTerminal(t.b), `${t.id} points`).toBe(true);
            expect(expectedFor(b.circuit, t), `${t.id} expected value`).not.toBeNull();
          }
        });
      }

      if (l.break.kind === 'circuit' && (l.break.symptomChecks || l.build.kind === 'circuit')) {
        const br = l.break;
        const checks = br.symptomChecks ?? (l.build as unknown as { checks: never[] }).checks;
        it('every fault is diagnosable: it changes how the circuit behaves', () => {
          const def = circuit(br.circuit);
          expect(runChecks(def, def.wires, checks).passed, 'healthy circuit must pass the symptom checks').toBe(true);
          for (const f of br.faults) {
            const r = runChecks(def, def.wires, checks, [f as FaultJson]);
            expect(r.passed, `fault ${f.id} has no symptom`).toBe(false);
          }
        });
      }

      if (l.build.kind === 'plc') {
        const b = l.build;
        it('the model program passes every check; both starting programs fail', () => {
          expect(runPlcChecks(b.machine, b.program as Program, b.checks as PlcStep[]).failures).toEqual([]);
          expect(runPlcChecks(b.machine, b.guided.start as Program, b.checks as PlcStep[]).passed).toBe(false);
          expect(runPlcChecks(b.machine, b.unguided.start as Program, b.checks as PlcStep[]).passed).toBe(false);
        });
        it('every guided hint and the program use only defined tags', () => {
          const names = new Set(b.program.tags.map((x) => x.name));
          for (const r of b.program.rungs) for (const bl of r.blocks) for (const br of bl) for (const c of br) if (!/^[TC]\d+\./.test(c.tag)) expect(names.has(c.tag), c.tag).toBe(true);
        });
      }
      if (l.break.kind === 'plc') {
        const br = l.break;
        it('every PLC fault is diagnosable: it changes how the machine behaves', () => {
          const steps = (br.symptomChecks ?? []) as PlcStep[];
          expect(steps.length).toBeGreaterThan(0);
          expect(runPlcChecks(br.machine, br.program as Program, steps).passed).toBe(true);
          for (const f of br.faults) expect(runPlcChecks(br.machine, br.program as Program, steps, [f as MachineFault]).passed, f.id).toBe(false);
        });
      }
      if (l.break.kind === 'isolation') {
        const br = l.break;
        it('every isolation fault stops a careless declaration from passing', () => {
          const def = circuit(br.scenario.circuit);
          for (const f of br.faults) {
            const s = new IsolationSession(def, br.scenario, [f as FaultJson]);
            // The careless learner: switch off and lock the isolator labelled for the job, test once and declare.
            const labelled = s.isolators().find((i) => s.circuit.tagOf(i) === br.scenario.jobTag)!;
            s.switchIsolator(labelled, false);
            s.lock(labelled);
            s.prove();
            s.requiredPairs().forEach(([a, b]) => s.test(a, b));
            s.prove();
            expect(s.declareDead().passed, `fault ${f.id} would not be noticed`).toBe(false);
          }
        });
      }
    });
  }
});

import { templates, templateCatalog } from '../../src/content';
import { runPlcChecks, type PlcStep } from '../../src/engines/plc/sim';
import type { MachineFault } from '../../src/engines/plc/machines';
import type { Program } from '../../src/engines/plc/types';
import { expectedPlcRow } from '../../src/features/templates/plcRows';
import { expectedRow } from '../../src/features/templates/TemplatePage';

describe('templates', () => {
  it('catalog lists eight templates; built ones exist', () => {
    expect(templateCatalog.templates).toHaveLength(8);
    for (const t of templateCatalog.templates) if (t.id) expect(templates.find((x) => x.id === t.id), t.id).toBeTruthy();
  });
  for (const t of templates.filter((x) => !x.plc)) {
    describe(t.id, () => {
      it('has at least three faults, each with a symptom, and the healthy circuit passes', () => {
        const def = circuit(t.circuit);
        expect(runChecks(def, def.wires, t.faultChecks).passed).toBe(true);
        expect(t.faults.length).toBeGreaterThanOrEqual(3);
        for (const f of t.faults) expect(runChecks(def, def.wires, t.faultChecks, [f as FaultJson]).passed, f.id).toBe(false);
      });
      it('test sheet rows give the expected values', () => {
        const got = Object.fromEntries(t.testSheet.map((r) => [r.id, expectedRow(t, r)]));
        if (t.id === 't4-tank') {
          expect(got).toMatchObject({ r0: 4, r1: 8, r2: 2, r3: 16, r4: 20, a1: true, a2: false, a3: true, a4: false });
        }
        if (t.id === 't1-dol') expect(got).toMatchObject({ r1: true, r3: 1430, r4: 400, r5: true, r6: false });
        if (t.id === 't2-fwd-rev') expect(got).toMatchObject({ r2: false, r3: true, r4: 1430, r5: true });
        if (t.id === 't3-star-delta') expect(got).toMatchObject({ r2: 231, r3: false, r4: 400 });
        for (const r of t.testSheet) if (r.field === 'amps') expect(got[r.id] as number, r.id).toBeGreaterThan(0);
      });
    });
  }
});

describe('PLC templates', () => {
  for (const t of templates.filter((x) => x.plc)) {
    const p = t.plc!;
    it(`${t.id}: the model program passes, every fault has a symptom`, () => {
      expect(runPlcChecks(p.machine, p.program as Program, p.faultChecks as PlcStep[]).failures).toEqual([]);
      for (const f of p.faults) expect(runPlcChecks(p.machine, p.program as Program, p.faultChecks as PlcStep[], [f as MachineFault]).passed, f.id).toBe(false);
    });
    it(`${t.id}: test sheet rows give the expected values`, () => {
      const got = Object.fromEntries(p.tests.map((r) => [r.id, expectedPlcRow(t, r)]));
      if (t.id === 't6-duty-standby') {
        expect(got).toMatchObject({ r1: true, r3: true, r4: true, r5: true, r6: 2 });
        expect(Math.abs((got.r2 as number) - 20)).toBeLessThan(2);
      }
    });
  }
});
