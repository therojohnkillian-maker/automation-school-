import { z } from 'zod';

/** Schemas for lesson content. Every content file is validated by a unit test and on load. */

const command = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('press'), part: z.string() }),
  z.object({ kind: z.literal('release'), part: z.string() }),
  z.object({ kind: z.literal('switch'), part: z.string(), on: z.boolean() }),
  z.object({ kind: z.literal('trip-test'), part: z.string() }),
  z.object({ kind: z.literal('reset'), part: z.string() }),
  z.object({ kind: z.literal('lock'), part: z.string() }),
  z.object({ kind: z.literal('unlock'), part: z.string() }),
  z.object({ kind: z.literal('set'), part: z.string(), value: z.number() }),
  z.object({ kind: z.literal('config'), part: z.string(), rangeLo: z.number(), rangeHi: z.number() }),
  z.object({ kind: z.literal('setting'), part: z.string(), param: z.string(), value: z.union([z.number(), z.string()]) }),
]);

const expectation = z.union([
  z.object({ part: z.string(), energised: z.boolean() }).strict(),
  z.object({ part: z.string(), tripped: z.boolean() }).strict(),
  z.object({ part: z.string(), lit: z.boolean() }).strict(),
  z.object({ part: z.string(), psuOn: z.boolean() }).strict(),
  z.object({ part: z.string(), pressed: z.boolean() }).strict(),
  z.object({ part: z.string(), motor: z.enum(['running', 'starting', 'stopped-or-coasting', 'not-powered']), direction: z.enum(['forward', 'reverse']).optional() }).strict(),
  z.object({ part: z.string(), locked: z.boolean() }).strict(),
  z.object({ part: z.string(), powered: z.boolean() }).strict(),
  z.object({ part: z.string(), hz: z.tuple([z.number(), z.number()]) }).strict(),
  z.object({ part: z.string(), pv: z.tuple([z.number(), z.number()]) }).strict(),
  z.object({ part: z.string(), timerDone: z.boolean() }).strict(),
  z.object({ part: z.string(), connection: z.enum(['correct', 'low', 'high']) }).strict(),
  z.object({ part: z.string(), ampsBelow: z.number().positive() }).strict(),
  z.object({ insulation: z.tuple([z.string(), z.string()]), minMOhm: z.number().positive() }).strict(),
  z.object({ part: z.string(), param: z.string(), min: z.number().optional(), max: z.number().optional(), oneOf: z.array(z.union([z.string(), z.number()])).optional() }).strict(),
  z.object({ part: z.string(), feedsMotor: z.string() }).strict(),
  z.object({ connected: z.tuple([z.string(), z.string()]) }).strict(),
  z.object({ part: z.string(), input: z.string(), on: z.boolean() }).strict(),
  z.object({ part: z.string(), output: z.boolean() }).strict(),
  z.object({ part: z.string(), mA: z.tuple([z.number(), z.number()]) }).strict(),
  z.object({ part: z.string(), value: z.tuple([z.number(), z.number()]) }).strict(),
  z.object({ part: z.string(), relay: z.enum(['hi', 'lo']), on: z.boolean() }).strict(),
  z.object({ noShorts: z.literal(true) }).strict(),
  z.object({ stable: z.literal(true) }).strict(),
]);

const checkStep = z.union([
  z.object({ do: command }).strict(),
  z.object({ wait: z.number().int().positive() }).strict(),
  z.object({ expect: expectation, fail: z.string().min(10) }).strict(),
  z.object({ watchNotBoth: z.tuple([z.string(), z.string()]), fail: z.string().min(10) }).strict(),
]);

const fault = z.discriminatedUnion('kind', [
  z.object({ id: z.string(), kind: z.literal('wire-open'), wire: z.string(), report: z.string() }),
  z.object({ id: z.string(), kind: z.literal('wire-moved'), wire: z.string(), end: z.enum(['a', 'b']), to: z.string(), report: z.string() }),
  z.object({ id: z.string(), kind: z.literal('contact-open'), part: z.string(), a: z.string(), b: z.string(), report: z.string() }),
  z.object({ id: z.string(), kind: z.literal('contact-closed'), part: z.string(), a: z.string(), b: z.string(), report: z.string() }),
  z.object({ id: z.string(), kind: z.literal('coil-open'), part: z.string(), report: z.string() }),
  z.object({ id: z.string(), kind: z.literal('load-open'), part: z.string(), report: z.string() }),
  z.object({ id: z.string(), kind: z.literal('high-resistance'), wire: z.string(), ohms: z.number().positive(), report: z.string() }),
  z.object({ id: z.string(), kind: z.literal('extra-wire'), a: z.string(), b: z.string(), report: z.string() }),
  z.object({ id: z.string(), kind: z.literal('tx-failed'), part: z.string(), report: z.string() }),
  z.object({ id: z.string(), kind: z.literal('config'), part: z.string(), rangeLo: z.number(), rangeHi: z.number(), report: z.string() }),
  z.object({ id: z.string(), kind: z.literal('setting'), part: z.string(), param: z.string(), value: z.union([z.number(), z.string()]), more: z.record(z.union([z.number(), z.string()])).optional(), report: z.string() }),
  z.object({ id: z.string(), kind: z.literal('labels-swapped'), parts: z.tuple([z.string(), z.string()]), report: z.string() }),
  z.object({ id: z.string(), kind: z.literal('tester-faulty'), report: z.string() }),
  z.object({ id: z.string(), kind: z.literal('insulation'), part: z.string(), megohms: z.number().positive(), report: z.string() }),
  z.object({ id: z.string(), kind: z.literal('winding-open'), part: z.string(), winding: z.enum(['U', 'V', 'W']), report: z.string() }),
]);

const scenario = z.object({ circuit: z.string(), target: z.string(), jobTag: z.string(), points: z.array(z.string()).min(2) });

const demoAction = z.union([
  z.object({ switch: z.object({ part: z.string(), on: z.boolean() }) }).strict(),
  z.object({ lock: z.string() }).strict(),
  z.object({ prove: z.literal(true) }).strict(),
  z.object({ test: z.tuple([z.string(), z.string()]) }).strict(),
  z.object({ declare: z.literal(true) }).strict(),
]);

const question = z.object({
  id: z.string(),
  text: z.string(),
  options: z.array(z.string()).min(2).max(5),
  answer: z.number().int().min(0),
  explain: z.string().min(10),
  critical: z.boolean().optional(),
});

/** A measurement the learner makes and types in. The expected value is calculated by the simulator after `setup`. */
const measureTask = z.object({
  id: z.string(),
  text: z.string(),
  a: z.string(),
  b: z.string(),
  mode: z.enum(['VAC', 'VDC', 'OHM', 'IR']),
  setup: z.array(command).default([]),
  unit: z.string(),
  tolerancePct: z.number().positive().default(5),
});

const breakCommon = {
  intro: z.string(),
  /** Functional checks used to prove every fault has a symptom (defaults to the build checks). */
  symptomChecks: z.array(checkStep).optional(),
  faults: z.array(fault).min(3),
  parMeasurements: z.number().int().positive(),
  parSeconds: z.number().int().positive(),
  extraReports: z.array(z.string()).default([]),
};


// ---------------- PLC (M6) ----------------
const operand = z.union([z.number(), z.string()]);
const plcContact = z.object({ kind: z.enum(['NO', 'NC', 'P', 'N', 'CMP']), tag: z.string(), op: z.enum(['>', '>=', '<', '<=', '==', '<>']).optional(), value: operand.optional() });
const plcOutput = z.union([
  z.object({ kind: z.enum(['COIL', 'SET', 'RESET']), tag: z.string() }),
  z.object({ kind: z.enum(['TON', 'TOF', 'TP']), tag: z.string(), pt: z.number().int().positive() }),
  z.object({ kind: z.literal('CTU'), tag: z.string(), pv: z.number().int().positive(), reset: z.string().optional() }),
  z.object({ kind: z.literal('MOVE'), src: operand, dst: z.string() }),
  z.object({ kind: z.literal('MATH'), op: z.enum(['+', '-', '*', '/']), a: operand, b: operand, dst: z.string() }),
]);
const plcRung = z.object({ id: z.string(), comment: z.string().optional(), blocks: z.array(z.array(z.array(plcContact))), outputs: z.array(plcOutput) });
export const plcProgramSchema = z.object({
  tags: z.array(z.object({ name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), address: z.string().regex(/^(I|Q|M)\d+\.\d$|^(IW|MW|MD)\d+$/), type: z.enum(['BOOL', 'INT', 'REAL']), comment: z.string().optional() })),
  rungs: z.array(plcRung),
});
const machineCommand = z.union([
  z.object({ kind: z.enum(['press', 'release', 'toggle']), control: z.string() }),
  z.object({ kind: z.literal('set'), control: z.string(), value: z.number() }),
]);
const plcExpect = z.union([
  z.object({ output: z.string(), on: z.boolean() }).strict(),
  z.object({ tag: z.string(), value: z.union([z.boolean(), z.number()]).optional(), min: z.number().optional(), max: z.number().optional() }).strict(),
  z.object({ machine: z.string(), value: z.union([z.boolean(), z.number(), z.string()]).optional(), min: z.number().optional(), max: z.number().optional() }).strict(),
]);
export const plcStepSchema = z.union([
  z.object({ do: machineCommand }).strict(),
  z.object({ wait: z.number().int().positive() }).strict(),
  z.object({ expect: plcExpect, fail: z.string().min(10) }).strict(),
  z.object({ force: z.object({ address: z.string(), value: z.union([z.boolean(), z.number(), z.null()]) }) }).strict(),
]);
export const machineFaultSchema = z.union([
  z.object({ id: z.string(), kind: z.literal('input-stuck'), address: z.string(), value: z.union([z.boolean(), z.number()]), report: z.string() }),
  z.object({ id: z.string(), kind: z.literal('output-dead'), address: z.string(), report: z.string() }),
  z.object({ id: z.string(), kind: z.literal('program'), rung: z.string(), with: plcRung, report: z.string() }),
]);

export const lessonSchema = z.object({
  id: z.string(),
  moduleId: z.string(),
  version: z.string(),
  title: z.string(),
  minutes: z.number().int().positive(),
  summary: z.string(),
  requires: z.array(z.string()).default([]),
  why: z.object({ text: z.string() }),
  learn: z.object({ cards: z.array(z.object({ title: z.string(), text: z.string(), circuit: z.string().optional() })).min(1) }),
  show: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('circuit'),
      circuit: z.string(),
      intro: z.string(),
      tasks: z.array(
        z.object({
          id: z.string(),
          text: z.string(),
          when: z.array(expectation).optional(),
          measure: z.object({ a: z.string(), b: z.string(), mode: z.enum(['VAC', 'VDC', 'OHM', 'IR']) }).optional(),
        }),
      ).min(1),
    }),
    z.object({ kind: z.literal('isolation'), scenario, intro: z.string(), demo: z.array(z.object({ say: z.string(), action: demoAction })).min(1) }),
    z.object({ kind: z.literal('plc'), machine: z.string(), program: plcProgramSchema, intro: z.string(), tasks: z.array(z.object({ id: z.string(), text: z.string(), when: z.array(plcExpect).min(1) })).min(1) }),
  ]),
  build: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('circuit'),
      circuit: z.string(),
      checks: z.array(checkStep).min(1),
      guided: z.object({ intro: z.string(), removeWires: z.array(z.string()), hints: z.array(z.string()).min(1), configure: z.array(z.string()).default([]) }),
      unguided: z.object({ intro: z.string(), removeWires: z.array(z.string()), configure: z.array(z.string()).default([]) }),
      /** Settings the learner starts from in the unguided part (e.g. an analog input left unscaled). */
      unguidedStart: z.array(command).default([]),
      /** Commands applied when the guided part starts (e.g. a wrong setting the learner must correct). */
      guidedStart: z.array(command).default([]),
    }),
    z.object({ kind: z.literal('isolation'), scenario, guided: z.object({ intro: z.string() }), unguided: z.object({ intro: z.string() }) }),
    z.object({
      kind: z.literal('plc'),
      machine: z.string(),
      /** The model answer: never shown in Build, used to prove the checks are passable. */
      program: plcProgramSchema,
      checks: z.array(plcStepSchema).min(1),
      guided: z.object({ intro: z.string(), hints: z.array(z.string()).min(1), start: plcProgramSchema }),
      unguided: z.object({ intro: z.string(), start: plcProgramSchema }),
    }),
    z.object({
      kind: z.literal('measure'),
      circuit: z.string(),
      guided: z.object({ intro: z.string(), tasks: z.array(measureTask).min(3) }),
      unguided: z.object({ intro: z.string(), tasks: z.array(measureTask).min(3) }),
    }),
  ]),
  break: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('circuit'), circuit: z.string(), ...breakCommon }),
    z.object({ kind: z.literal('isolation'), scenario, ...breakCommon }),
    z.object({
      kind: z.literal('plc'),
      machine: z.string(),
      program: plcProgramSchema,
      intro: z.string(),
      symptomChecks: z.array(plcStepSchema).optional(),
      faults: z.array(machineFaultSchema).min(3),
      /** Target number of forces and single scans used while fault-finding. */
      parMeasurements: z.number().int().positive(),
      parSeconds: z.number().int().positive(),
      extraReports: z.array(z.string()).default([]),
    }),
  ]),
  prove: z.object({ passMark: z.number().min(0).max(1), questions: z.array(question).min(5) }),
  apply: z.object({ intro: z.string(), items: z.array(z.object({ id: z.string(), text: z.string() })).min(3) }),
});

export type Lesson = z.infer<typeof lessonSchema>;
export type Question = z.infer<typeof question>;
export type MeasureTask = z.infer<typeof measureTask>;
export type ShowTask = Extract<Lesson['show'], { kind: 'circuit' }>['tasks'][number];
export type StepId = 'why' | 'learn' | 'show' | 'build' | 'break' | 'prove' | 'apply';
export const STEPS: { id: StepId; label: string; short: string }[] = [
  { id: 'why', label: 'Why', short: 'Why' },
  { id: 'learn', label: 'Learn', short: 'Learn' },
  { id: 'show', label: 'Show', short: 'Show' },
  { id: 'build', label: 'Build', short: 'Build' },
  { id: 'break', label: 'Break', short: 'Break' },
  { id: 'prove', label: 'Prove', short: 'Prove' },
  { id: 'apply', label: 'Apply', short: 'Apply' },
];

export const glossarySchema = z.record(z.string(), z.string());

// ---------------- Templates ----------------

const plcTemplate = z.object({
  machine: z.string(),
  program: plcProgramSchema,
  faults: z.array(machineFaultSchema).min(3),
  faultChecks: z.array(plcStepSchema).min(1),
  /** Test-sheet rows: run the setup on a fresh system, then read an output (yes/no) or a machine value (number). */
  tests: z
    .array(
      z.object({
        id: z.string(),
        text: z.string(),
        setup: z.array(plcStepSchema).default([]),
        read: z.union([z.object({ output: z.string() }).strict(), z.object({ machine: z.string() }).strict()]),
        unit: z.string().default(''),
        tolerance: z.number().nonnegative().default(0),
      }),
    )
    .min(3),
});
export const templateSchema = z.object({
  id: z.string(),
  number: z.number().int().min(1).max(8),
  moduleId: z.string(),
  version: z.string(),
  title: z.string(),
  summary: z.string(),
  /** Wiring templates run on a circuit; PLC templates set `plc` instead. */
  circuit: z.string().default(''),
  brief: z.string(),
  ioList: z.array(z.object({ tag: z.string(), description: z.string(), type: z.string(), range: z.string(), connection: z.string() })).min(1),
  logic: z.array(z.object({ function: z.string(), condition: z.string(), action: z.string() })).min(1),
  logicNote: z.string().optional(),
  schedule: z.array(z.object({ step: z.string(), who: z.string(), hours: z.number().positive() })).min(1),
  testSheet: z
    .array(
      z.object({
        id: z.string(),
        text: z.string(),
        setup: z.array(command).default([]),
        part: z.string(),
        field: z.enum(['mA', 'eng', 'lit', 'energised', 'amps', 'rpm', 'vac', 'hz', 'pv']),
        unit: z.string(),
        /** Simulated time to let pass after the setup, ms (motors need time to start). */
        wait: z.number().int().nonnegative().default(0),
        /** For 'vac': the two points measured. */
        a: z.string().optional(),
        b: z.string().optional(),
      }),
    )
    .default([]),
  faults: z.array(fault).default([]),
  faultChecks: z.array(checkStep).default([]),
  plc: plcTemplate.optional(),
  extraReports: z.array(z.string()).default([]),
  modelAnswer: z.string(),
  /** Instructions above the working schematic. */
  schematicIntro: z.string().default('The working circuit. Operate it and watch the event log.'),
  /** Instructions above the test sheet. */
  testIntro: z.string().default('Do the tests on the live circuit, then record what you see, as you would on a real test sheet.'),
})
  .superRefine((t, ctx) => {
    if (t.plc) return;
    if (!t.circuit) ctx.addIssue({ code: 'custom', message: 'A template needs a circuit or a PLC lab.' });
    if (t.testSheet.length < 3) ctx.addIssue({ code: 'custom', message: 'At least 3 test-sheet rows.' });
    if (t.faults.length < 3) ctx.addIssue({ code: 'custom', message: 'At least 3 faults.' });
    if (!t.faultChecks.length) ctx.addIssue({ code: 'custom', message: 'Fault checks are needed.' });
  });

export type Template = z.infer<typeof templateSchema>;
export type TestRow = Template['testSheet'][number];
