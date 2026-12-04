import type { Contact, Operand, Output, Program, Rung, RungMonitor, TagDef, Value } from './types';

export const SCAN_MS = 10;

interface Timer {
  in: boolean;
  q: boolean;
  et: number;
  pt: number;
}
interface Counter {
  cv: number;
  q: boolean;
  pv: number;
  prev: boolean;
}

/** Errors a learner can make that the PLC reports instead of running. */
export function validate(p: Program): string[] {
  const errs: string[] = [];
  const names = new Set<string>();
  for (const t of p.tags) {
    if (names.has(t.name)) errs.push(`Tag name ${t.name} is used twice.`);
    names.add(t.name);
  }
  const coils = new Map<string, string>();
  for (const r of p.rungs) {
    if (!r.outputs.length) errs.push(`Rung ${r.id} has no output.`);
    for (const o of r.outputs) {
      if (o.kind === 'COIL') {
        if (coils.has(o.tag)) errs.push(`${o.tag} is driven by a coil in rung ${coils.get(o.tag)} and rung ${r.id}: the last rung always wins (double coil).`);
        coils.set(o.tag, r.id);
      }
    }
  }
  return errs;
}

export class Plc {
  readonly program: Program;
  image = new Map<string, Value>();
  timers = new Map<string, Timer>();
  counters = new Map<string, Counter>();
  forces = new Map<string, Value>();
  running = false;
  scans = 0;
  monitor: RungMonitor[] = [];
  private edges = new Map<string, boolean>();
  private tagByName: Map<string, TagDef>;

  constructor(program: Program) {
    this.program = program;
    this.tagByName = new Map(program.tags.map((t) => [t.name, t]));
    for (const t of program.tags) this.image.set(t.address, t.type === 'BOOL' ? false : 0);
  }

  /** Address for a tag name (or the address itself). */
  addr(nameOrAddr: string): string {
    return this.tagByName.get(nameOrAddr)?.address ?? nameOrAddr;
  }

  nameOf(address: string): string {
    return this.program.tags.find((t) => t.address === address)?.name ?? address;
  }

  read(ref: string): Value {
    const [base, member] = ref.split('.');
    if (member && /^[TC]/.test(base) && !/^[IQM]\d/.test(ref)) {
      const t = this.timers.get(base);
      if (t) return member === 'Q' ? t.q : member === 'ET' ? t.et : member === 'IN' ? t.in : 0;
      const c = this.counters.get(base);
      if (c) return member === 'Q' ? c.q : member === 'CV' ? c.cv : 0;
      return member === 'Q' ? false : 0;
    }
    const a = this.addr(ref);
    if (this.forces.has(a) && !a.startsWith('Q')) return this.forces.get(a)!;
    return this.image.get(a) ?? false;
  }

  private val(o: Operand): number {
    if (typeof o === 'number') return o;
    const v = this.read(o);
    return typeof v === 'boolean' ? (v ? 1 : 0) : v;
  }

  private write(ref: string, v: Value) {
    this.image.set(this.addr(ref), v);
  }

  private contact(c: Contact, key: string): boolean {
    switch (c.kind) {
      case 'NO':
        return !!this.read(c.tag);
      case 'NC':
        return !this.read(c.tag);
      case 'P':
      case 'N': {
        const now = !!this.read(c.tag);
        const prev = this.edges.get(key) ?? now;
        this.edges.set(key, now);
        return c.kind === 'P' ? now && !prev : !now && prev;
      }
      case 'CMP': {
        const a = this.val(c.tag);
        const b = this.val(c.value ?? 0);
        switch (c.op) {
          case '>':
            return a > b;
          case '>=':
            return a >= b;
          case '<':
            return a < b;
          case '<=':
            return a <= b;
          case '==':
            return a === b;
          default:
            return a !== b;
        }
      }
    }
  }

  private evalRung(r: Rung, ri: number): RungMonitor {
    let power = true;
    const flow: boolean[][][] = [];
    const closed: boolean[][][] = [];
    r.blocks.forEach((block, bi) => {
      const fIn = power;
      let out = false;
      const fb: boolean[][] = [];
      const cb: boolean[][] = [];
      block.forEach((branch, ki) => {
        let p = fIn;
        const fr: boolean[] = [];
        const cr: boolean[] = [];
        branch.forEach((c, ci) => {
          const v = this.contact(c, `${ri}:${bi}:${ki}:${ci}`);
          cr.push(v);
          p = p && v;
          fr.push(p);
        });
        fb.push(fr);
        cb.push(cr);
        out = out || p;
      });
      flow.push(fb);
      closed.push(cb);
      power = block.length ? out : power;
    });
    for (const o of r.outputs) this.output(o, power);
    return { power, flow, closed };
  }

  private output(o: Output, power: boolean) {
    switch (o.kind) {
      case 'COIL':
        this.write(o.tag, power);
        break;
      case 'SET':
        if (power) this.write(o.tag, true);
        break;
      case 'RESET':
        if (power) this.write(o.tag, false);
        break;
      case 'TON':
      case 'TOF':
      case 'TP': {
        const t = this.timers.get(o.tag) ?? { in: false, q: false, et: 0, pt: o.pt };
        t.pt = o.pt;
        if (o.kind === 'TON') {
          t.et = power ? Math.min(t.pt, t.et + (t.in ? SCAN_MS : 0)) : 0;
          t.q = power && t.et >= t.pt;
        } else if (o.kind === 'TOF') {
          if (power) {
            t.et = 0;
            t.q = true;
          } else if (t.q) {
            t.et = Math.min(t.pt, t.et + SCAN_MS);
            if (t.et >= t.pt) t.q = false;
          }
        } else {
          if (power && !t.in && !t.q) {
            t.q = true;
            t.et = 0;
          }
          if (t.q) {
            t.et = Math.min(t.pt, t.et + SCAN_MS);
            if (t.et >= t.pt) t.q = false;
          }
          if (!power && !t.q) t.et = 0;
        }
        t.in = power;
        this.timers.set(o.tag, t);
        break;
      }
      case 'CTU': {
        const c = this.counters.get(o.tag) ?? { cv: 0, q: false, pv: o.pv, prev: false };
        c.pv = o.pv;
        if (o.reset && this.read(o.reset)) c.cv = 0;
        else if (power && !c.prev) c.cv = Math.min(32767, c.cv + 1);
        c.prev = power;
        c.q = c.cv >= c.pv;
        this.counters.set(o.tag, c);
        break;
      }
      case 'MOVE':
        if (power) this.write(o.dst, this.val(o.src));
        break;
      case 'MATH':
        if (power) {
          const a = this.val(o.a);
          const b = this.val(o.b);
          const r = o.op === '+' ? a + b : o.op === '-' ? a - b : o.op === '*' ? a * b : b === 0 ? 0 : a / b;
          const t = this.program.tags.find((x) => x.address === this.addr(o.dst));
          this.write(o.dst, t?.type === 'INT' ? Math.trunc(r) : r);
        }
        break;
    }
  }

  /** One scan: inputs → program → outputs. Returns the outputs the field devices see (forces applied). */
  scan(inputs: Record<string, Value>, once = false): Record<string, Value> {
    for (const [a, v] of Object.entries(inputs)) this.image.set(a, this.forces.has(a) ? this.forces.get(a)! : v);
    if (this.running || once) {
      this.monitor = this.program.rungs.map((r, i) => this.evalRung(r, i));
      this.scans++;
    }
    return this.outputs();
  }

  outputs(): Record<string, Value> {
    const out: Record<string, Value> = {};
    for (const t of this.program.tags) {
      if (!t.address.startsWith('Q')) continue;
      out[t.address] = this.running || this.forces.has(t.address) ? (this.forces.has(t.address) ? this.forces.get(t.address)! : this.image.get(t.address) ?? false) : false;
    }
    return out;
  }

  /** Switching to STOP turns every output off (a typical CPU setting). */
  setRunning(on: boolean) {
    this.running = on;
    if (on) for (const c of this.counters.values()) c.prev = false;
  }

  force(address: string, v: Value | null) {
    if (v === null) this.forces.delete(address);
    else this.forces.set(address, v);
  }
}
