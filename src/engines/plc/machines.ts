/** Simulated machines that a PLC controls. Each has field inputs (I), outputs (Q) and operator controls. */
import type { Value } from './types';

export interface IoPoint {
  address: string;
  name: string;
  analog?: boolean;
  /** Shown beside the I/O LED, e.g. "NC: TRUE when not pressed". */
  note?: string;
}
export type MachineCommand = { kind: 'press' | 'release' | 'toggle'; control: string } | { kind: 'set'; control: string; value: number };
export type MachineFault =
  | { id: string; kind: 'input-stuck'; address: string; value: Value; report: string }
  | { id: string; kind: 'output-dead'; address: string; report: string }
  | { id: string; kind: 'program'; rung: string; with: unknown; report: string };
export interface Control {
  id: string;
  label: string;
  kind: 'momentary' | 'toggle';
}

export abstract class Machine {
  abstract readonly id: string;
  abstract readonly title: string;
  abstract readonly inputs: IoPoint[];
  abstract readonly outputs: IoPoint[];
  abstract readonly controls: Control[];
  t = 0;
  log: { t: number; text: string }[] = [];
  /** Outputs as the field devices see them, after any wiring faults. */
  out: Record<string, Value> = {};
  pressed = new Set<string>();
  toggled = new Set<string>();
  faults: MachineFault[] = [];

  note(text: string) {
    this.log.push({ t: this.t, text });
    if (this.log.length > 200) this.log.shift();
  }

  command(c: MachineCommand) {
    if (c.kind === 'press') this.pressed.add(c.control);
    else if (c.kind === 'release') this.pressed.delete(c.control);
    else if (c.kind === 'toggle') {
      if (this.toggled.has(c.control)) this.toggled.delete(c.control);
      else this.toggled.add(c.control);
    } else if (c.kind === 'set') this.set(c.control, c.value);
    this.onCommand(c);
  }

  protected onCommand(_c: MachineCommand) {}
  protected set(_control: string, _value: number) {}

  /** Raw field signals before wiring faults. */
  protected abstract field(): Record<string, Value>;
  protected abstract process(dtMs: number): void;
  abstract status(): Record<string, number | boolean | string>;

  readInputs(): Record<string, Value> {
    const f = this.field();
    for (const x of this.faults) if (x.kind === 'input-stuck') f[x.address] = x.value;
    return f;
  }

  step(dtMs: number, plcOut: Record<string, Value>) {
    this.t += dtMs;
    const out = { ...plcOut };
    for (const x of this.faults) if (x.kind === 'output-dead') out[x.address] = false;
    for (const [a, v] of Object.entries(out)) {
      if (this.out[a] !== v && this.t > dtMs) {
        const name = this.outputs.find((o) => o.address === a)?.name ?? a;
        this.note(`${a} ${name} ${v ? 'ON' : 'off'}`);
      }
    }
    this.out = out;
    this.process(dtMs);
  }

  on(address: string) {
    return !!this.out[address];
  }
}

/** M6 L1: a motor with START, STOP (NC) and an overload contact (NC). */
export class MotorStation extends Machine {
  readonly id = 'motor-station';
  readonly title = 'Motor starter station';
  readonly inputs = [
    { address: 'I0.0', name: 'S1 START', note: 'NO push button: TRUE while pressed' },
    { address: 'I0.1', name: 'S0 STOP', note: 'NC push button: TRUE when NOT pressed' },
    { address: 'I0.2', name: 'F2 overload OK', note: 'NC contact: TRUE when healthy' },
  ];
  readonly outputs = [
    { address: 'Q0.0', name: 'KM1 motor contactor' },
    { address: 'Q0.1', name: 'H1 RUN lamp' },
    { address: 'Q0.2', name: 'H2 FAULT lamp' },
  ];
  readonly controls: Control[] = [
    { id: 'START', label: 'S1 START', kind: 'momentary' },
    { id: 'STOP', label: 'S0 STOP', kind: 'momentary' },
    { id: 'OL', label: 'Overload trip (test)', kind: 'toggle' },
  ];
  rpm = 0;
  protected field() {
    return { 'I0.0': this.pressed.has('START'), 'I0.1': !this.pressed.has('STOP'), 'I0.2': !this.toggled.has('OL') };
  }
  protected process(dt: number) {
    const running = this.on('Q0.0') && !this.toggled.has('OL');
    const target = running ? 1430 : 0;
    const before = this.rpm;
    this.rpm = target > this.rpm ? Math.min(target, this.rpm + (1430 * dt) / 1200) : Math.max(0, this.rpm - (1430 * dt) / 3000);
    if (before === 0 && this.rpm > 0) this.note('M1 starting');
    if (before > 0 && this.rpm === 0) this.note('M1 stopped');
  }
  status() {
    return { rpm: Math.round(this.rpm), running: this.rpm > 0, overload: this.toggled.has('OL') };
  }
}

/** M6 L2: a conveyor with a start-up horn, a box sensor at the end and a batch counter. */
export class Conveyor extends Machine {
  readonly id = 'conveyor';
  readonly title = 'Packing conveyor';
  readonly inputs = [
    { address: 'I0.0', name: 'S1 START', note: 'NO: TRUE while pressed' },
    { address: 'I0.1', name: 'S0 STOP', note: 'NC: TRUE when NOT pressed' },
    { address: 'I0.2', name: 'B1 box at end', note: 'Photo-eye: TRUE while a box is in front of it' },
    { address: 'I0.3', name: 'S2 RESET batch', note: 'NO: TRUE while pressed' },
  ];
  readonly outputs = [
    { address: 'Q0.0', name: 'M1 conveyor motor' },
    { address: 'Q0.1', name: 'H1 warning horn' },
    { address: 'Q0.2', name: 'H2 BATCH COMPLETE lamp' },
  ];
  readonly controls: Control[] = [
    { id: 'START', label: 'S1 START', kind: 'momentary' },
    { id: 'STOP', label: 'S0 STOP', kind: 'momentary' },
    { id: 'RESET', label: 'S2 RESET batch', kind: 'momentary' },
  ];
  boxes: number[] = [10, 45];
  delivered = 0;
  protected field() {
    return { 'I0.0': this.pressed.has('START'), 'I0.1': !this.pressed.has('STOP'), 'I0.2': this.boxes.some((b) => b >= 82 && b <= 92), 'I0.3': this.pressed.has('RESET') };
  }
  protected process(dt: number) {
    if (!this.on('Q0.0')) return;
    const move = (25 * dt) / 1000; // % of belt length per step
    this.boxes = this.boxes.map((b) => b + move);
    const gone = this.boxes.filter((b) => b > 100).length;
    if (gone) {
      this.delivered += gone;
      this.note(`Box delivered (${this.delivered})`);
    }
    this.boxes = this.boxes.filter((b) => b <= 100);
    // The feeder puts a new box on whenever the start of the belt is clear.
    if (!this.boxes.some((b) => b < 35)) this.boxes.push(0);
  }
  status() {
    return { delivered: this.delivered, boxes: this.boxes.length, running: this.on('Q0.0'), horn: this.on('Q0.1') };
  }
}

const RAW = 27648;
/** M6 L3: a tank filled by a pump, with an analog level transmitter and a high-high float switch. */
export class Tank extends Machine {
  readonly id = 'tank';
  readonly title = 'Header tank';
  readonly inputs = [
    { address: 'IW64', name: 'LT1 level (raw)', analog: true, note: '0–27648 = 0–100 %' },
    { address: 'I0.0', name: 'S1 AUTO selected', note: 'Selector: TRUE in AUTO' },
    { address: 'I0.1', name: 'LSHH high-high OK', note: 'NC float: TRUE while level below 95 %' },
  ];
  readonly outputs = [
    { address: 'Q0.0', name: 'P1 fill pump' },
    { address: 'Q0.1', name: 'H1 HIGH level alarm' },
  ];
  readonly controls: Control[] = [{ id: 'AUTO', label: 'S1 AUTO', kind: 'toggle' }];
  level = 50;
  spilled = false;
  outflow = 1.5; // % per second
  frozen: number | null = null;
  protected field() {
    const raw = Math.round(((this.frozen ?? this.level) / 100) * RAW);
    return { IW64: raw, 'I0.0': this.toggled.has('AUTO'), 'I0.1': this.level < 95 };
  }
  protected set(control: string, value: number) {
    if (control === 'outflow') this.outflow = value;
    if (control === 'level') this.level = value;
  }
  protected process(dt: number) {
    const s = dt / 1000;
    this.level = Math.max(0, Math.min(100, this.level + ((this.on('Q0.0') ? 4 : 0) - this.outflow) * s));
    if (this.level >= 100 && !this.spilled) {
      this.spilled = true;
      this.note('TANK OVERFLOWING');
    }
  }
  status() {
    return { level: Math.round(this.level * 10) / 10, spilled: this.spilled, pump: this.on('Q0.0'), alarm: this.on('Q0.1') };
  }
}

/** T6: a sump with duty/standby pumps. */
export class PumpStation extends Machine {
  readonly id = 'pump-station';
  readonly title = 'Sump pump station';
  readonly inputs = [
    { address: 'IW64', name: 'LT1 sump level (raw)', analog: true, note: '0–27648 = 0–100 %' },
    { address: 'I0.0', name: 'S1 AUTO selected', note: 'Selector: TRUE in AUTO' },
    { address: 'I0.1', name: 'P1 healthy', note: 'Motor protection NC: TRUE when healthy' },
    { address: 'I0.2', name: 'P2 healthy', note: 'Motor protection NC: TRUE when healthy' },
  ];
  readonly outputs = [
    { address: 'Q0.0', name: 'P1 pump' },
    { address: 'Q0.1', name: 'P2 pump' },
    { address: 'Q0.2', name: 'H1 alarm' },
  ];
  readonly controls: Control[] = [
    { id: 'AUTO', label: 'S1 AUTO', kind: 'toggle' },
    { id: 'P1TRIP', label: 'P1 trip (test)', kind: 'toggle' },
    { id: 'P2TRIP', label: 'P2 trip (test)', kind: 'toggle' },
    { id: 'STORM', label: 'Heavy inflow', kind: 'toggle' },
  ];
  level = 40;
  starts = { P1: 0, P2: 0 };
  spilled = false;
  frozen: number | null = null;
  private was = { P1: false, P2: false };
  protected field() {
    const raw = Math.round(((this.frozen ?? this.level) / 100) * RAW);
    return { IW64: raw, 'I0.0': this.toggled.has('AUTO'), 'I0.1': !this.toggled.has('P1TRIP'), 'I0.2': !this.toggled.has('P2TRIP') };
  }
  protected set(control: string, value: number) {
    if (control === 'level') this.level = value;
  }
  protected process(dt: number) {
    const s = dt / 1000;
    const p1 = this.on('Q0.0') && !this.toggled.has('P1TRIP');
    const p2 = this.on('Q0.1') && !this.toggled.has('P2TRIP');
    if (p1 && !this.was.P1) this.starts.P1++;
    if (p2 && !this.was.P2) this.starts.P2++;
    this.was = { P1: p1, P2: p2 };
    const inflow = this.toggled.has('STORM') ? 5 : 2;
    this.level = Math.max(0, Math.min(100, this.level + (inflow - (p1 ? 4 : 0) - (p2 ? 4 : 0)) * s));
    if (this.level >= 100 && !this.spilled) {
      this.spilled = true;
      this.note('SUMP OVERFLOWING');
    }
  }
  status() {
    return { level: Math.round(this.level * 10) / 10, pumpsRunning: Number(this.was.P1) + Number(this.was.P2), p1Starts: this.starts.P1, p2Starts: this.starts.P2, spilled: this.spilled, alarm: this.on('Q0.2') };
  }
}

export function makeMachine(id: string): Machine {
  switch (id) {
    case 'motor-station':
      return new MotorStation();
    case 'conveyor':
      return new Conveyor();
    case 'tank':
      return new Tank();
    case 'pump-station':
      return new PumpStation();
    default:
      throw new Error(`Unknown machine ${id}`);
  }
}
