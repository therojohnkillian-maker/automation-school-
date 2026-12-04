/**
 * Circuit simulator. Calculates behaviour from what the learner wired; nothing is scripted.
 *
 * Each solve:
 *  1. Joins terminals that are connected by wires or closed contacts into nodes (union-find).
 *  2. Gives source nodes their potential (L1, L2, L3, N, PE, +24 V, 0 V).
 *  3. If a node touches two different potentials, that is a short: the nearest protective device trips.
 *  4. Works out every other node's potential through loads (coils, lamps, motor windings) by nodal analysis,
 *     so back-feed through windings and open neutrals read like they do on a real meter.
 *  5. Energises coils, updates contacts, and repeats until nothing changes.
 *
 * Simplifications (documented for learners in docs/SIMULATORS.md):
 *  ideal sources, no voltage drop or transients, contacts are fully open or closed, cable length ignored,
 *  MPCB/MCB trip only on short circuit, N-PE faults do not trip an RCD.
 */
import { solveLinear, UnionFind } from '../core/linear';
import { fullLoadCurrent, rotation, synchronousSpeed, type PhaseName } from '../motor/calc';
import type {
  CircuitJson,
  Command,
  FaultJson,
  LogEntry,
  MotorState,
  PartJson,
  PartStatus,
  PartType,
  SafetyEvent,
  WireJson,
} from './types';

type Source = 'L1' | 'L2' | 'L3' | 'N' | 'PE' | 'P24' | 'M0V' | 'P10';
export interface Pot {
  re: number;
  im: number;
  dc: number;
}

/** UK nominal 230/400 V: phase magnitude chosen so line-to-line is exactly 400 V. */
const VPH = 400 / Math.sqrt(3);
const ang = (deg: number): Pot => ({ re: VPH * Math.cos((deg * Math.PI) / 180), im: VPH * Math.sin((deg * Math.PI) / 180), dc: 0 });
const ZERO: Pot = { re: 0, im: 0, dc: 0 };
export const SOURCE_POT: Record<Source, Pot> = {
  L1: ang(0),
  L2: ang(-120),
  L3: ang(120),
  N: ZERO,
  PE: ZERO,
  P24: { re: 0, im: 0, dc: 24 },
  M0V: ZERO,
  P10: { re: 0, im: 0, dc: 10 },
};

export const PART_TERMINALS: Record<PartType, string[]> = {
  supply3: ['L1', 'L2', 'L3', 'N', 'PE'],
  isolator3: ['1', '2', '3', '4', '5', '6'],
  mpcb3: ['1', '2', '3', '4', '5', '6'],
  mcb2: ['1', '2', '3', '4'],
  psu24: ['L', 'N', 'P', 'M'],
  contactor: ['A1', 'A2', '1', '2', '3', '4', '5', '6', '13', '14', '21', '22', '43', '44'],
  overload: ['1', '2', '3', '4', '5', '6', '95', '96', '97', '98'],
  pb_no: ['13', '14'],
  pb_nc: ['11', '12'],
  lamp24: ['X1', 'X2'],
  motor3: ['U1', 'V1', 'W1', 'PE', 'T1', 'T2'],
  resistor: ['1', '2'],
  sw_no: ['13', '14'],
  tstrip: [], // named 1..count, see terminalsOf
  tx2w: ['+', '-'],
  ai: ['+', '-'],
  trip: ['+', '-', '13', '14', '23', '24'],
  prox_pnp: ['BN', 'BU', 'BK'],
  prox_npn: ['BN', 'BU', 'BK'],
  di: ['I0', 'I1', 'M'],
  motor6: ['U1', 'V1', 'W1', 'U2', 'V2', 'W2', 'PE', 'T1', 'T2'],
  timer: ['A1', 'A2', '15', '16', '17', '18'],
  softstart: ['1L1', '3L2', '5L3', '2T1', '4T2', '6T3', 'IN1', 'COM'],
  mcb3: ['1', '2', '3', '4', '5', '6'],
  rcd2: ['1', '2', '3', '4'],
  heater: ['L', 'N', 'PE'],
  ptcrelay: ['A1', 'A2', 'T1', 'T2', '95', '96', '97', '98'],
  vfd: ['L1', 'L2', 'L3', 'U', 'V', 'W', 'PE', '+24', 'DI1', 'DI2', 'DI3', 'DICOM', '+10', 'AI1', 'AI2', 'AGND', 'RO1C', 'RO1NO', 'RO2C', 'RO2NO'],
  pot: ['1', '2', '3'],
};

/** Drive model constants (generic, simplified). */
const VFD_OC = 2.0; // × motor FLC: hardware overcurrent trip
const VFD_REGEN_TRIP = 0.15; // braking power (× rated) the drive can absorb without a braking resistor
const VFD_AI_LOSS_MA = 2;
const POT_OHMS = 10000;

/** Live drive state. */
interface DriveState {
  freq: number; // signed Hz
  output: boolean;
  fault: string | null;
  motorTh: number;
  regenMs: number;
  current: number;
  dcBus: number;
  keypadRun: boolean;
  integ: number;
  pv: number;
  di3: boolean;
  outLossMs: number;
}

/** MCB magnetic trip as a multiple of In, mid-band for each curve (VERIFY: bands B 3–5, C 5–10, D 10–20 × In). */
export const MCB_MAGNETIC: Record<'B' | 'C' | 'D', number> = { B: 4, C: 7.5, D: 15 };
const MCB_TAU_MS = 60000;
const MCB_TRIP = 2.1; // ≈ 1.45² : the conventional tripping current
const MPCB_MAGNETIC = 13; // × setting (VERIFY with maker's data)
const RCD_TRIP_FRACTION = 0.75; // trips between 50% and 100% of IΔn; modelled at 75% (VERIFY)
const MOTOR_AMBIENT = 40;
const MOTOR_RISE = 80; // K at full-load current with normal cooling
const MOTOR_TAU_MS = 40000; // compressed: real motors take tens of minutes
const PTC_TRIP_OHMS = 3600;
const PTC_RESET_OHMS = 1600;
const PTC_SHORT_OHMS = 20;

/** Resistance of a chain of PTC thermistors against winding temperature (simplified curve). */
export function ptcOhms(tempC: number): number {
  const pts: [number, number][] = [[135, 250], [145, 1330], [150, 4000], [160, 15000]];
  if (tempC <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [t0, r0] = pts[i - 1];
    const [t1, r1] = pts[i];
    if (tempC <= t1) return Math.exp(Math.log(r0) + ((tempC - t0) / (t1 - t0)) * (Math.log(r1) - Math.log(r0)));
  }
  return 15000;
}

const isMotor = (t: PartType) => t === 'motor3' || t === 'motor6';
const hasCoil = (t: PartType) => t === 'contactor' || t === 'timer';

/** The terminals a part has. Terminal strips are numbered 1..count. */
export function terminalsOf(p: PartJson): string[] {
  if (p.type === 'tstrip') return Array.from({ length: p.params?.count ?? 0 }, (_, i) => String(i + 1));
  return PART_TERMINALS[p.type];
}

const COIL_OHMS = 120; // 24 V DC coil, about 5 W
const LAMP_OHMS = 576; // 24 V, 1 W
const PICK_UP_V = 20; // 85 % of 24 V
const DROP_OUT_V = 10;
const LIVE_V = 12; // above this a node counts as live for safety checks
const START_MULTIPLE = 6; // VERIFY: typical DOL starting current multiple
const STALL_TWO_PHASE_MULTIPLE = 5;
const SINGLE_PHASING_MULTIPLE = 1.73;
const ACCEL_MS = 1200;
const OL_TAU_MS = 100_000; // VERIFY: simplified Class 10 thermal model
const OL_TRIP = 1.44; // trips above about 1.2 × setting
/** Contactor release (drop-out) time, ms. Pick-up is treated as instant. VERIFY: typical value from contactor data. */
export const RELEASE_MS = 30;
/** Shortest push-button press, ms of simulated time. */
export const MIN_PRESS_MS = 150;
const OL_RESET_BELOW = 1.0;
const AI_OHMS = 250; // analog input / trip amplifier input resistance
const DI_OHMS = 3000; // digital input, about 8 mA at 24 V
const PROX_OHMS = 2400; // sensor supply consumption, about 10 mA
const DI_ON_V = 15; // IEC 61131-2 type 1 style: ON above 15 V (VERIFY)
const PROX_MIN_V = 18;
const NAMUR_LOW = 3.8; // VERIFY: NE 43 saturation limits
const NAMUR_HIGH = 20.5;
const TX_FAIL_MA = 3.6;
export const RAW_SPAN = 27648;

/** Signal status text for a loop current, using NAMUR NE 43 style limits (VERIFY). */
export function signalStatus(mA: number): string {
  if (mA < 3.6) return 'WIRE BREAK / FAULT (below 3.6 mA)';
  if (mA < 3.8) return 'BELOW RANGE';
  if (mA > 21) return 'FAULT / OVER RANGE (above 21 mA)';
  if (mA > 20.5) return 'ABOVE RANGE';
  return 'OK';
}

/** Siemens-style raw count: 4 mA = 0, 20 mA = 27648. Outside the module's limits it reports 32767 (VERIFY). */
export function rawCount(mA: number): number {
  const raw = Math.round(((mA - 4) / 16) * RAW_SPAN);
  return raw > 32511 || raw < -4864 ? 32767 : raw;
}

interface Runtime {
  def: PartJson;
  on: boolean;
  tripped: boolean;
  locked: boolean;
  pressed: boolean;
  energised: boolean;
  psuOn: boolean;
  burnt: boolean;
  thermal: number;
  motor: { state: MotorState; rpm: number; amps: number; direction: 'forward' | 'reverse' | null; connection?: 'correct' | 'low' | 'high' | null };
  value: number;
  loopA: number;
  relays: { hi: boolean; lo: boolean };
  config?: { rangeLo: number; rangeHi: number };
  elapsed: number;
  done: boolean;
  ssFault: boolean;
  /** Contactor: simulated time when a released armature lets go (null = not releasing). */
  releaseAt: number | null;
  releases: number[];
  /** Push button: when it was pressed, and a deferred release after a very short tap. */
  pressedAt: number;
  releaseButtonAt: number | null;
  /** Protective devices: thermal state, last current (A), RCD residual current (mA), trip cause. */
  heat: number;
  amps: number;
  leak: number;
  tripCause: string;
  /** Motor winding temperature, °C. */
  wtemp: number;
  drv: DriveState;
}

interface Analysis {
  uf: UnionFind;
  nodeSrc: Map<string, Source[]>;
  conflicts: string[];
  pots: Map<string, Pot | undefined>;
}

const key = (part: string, term: string) => `${part}:${term}`;
const potEq = (a: Pot, b: Pot) => Math.abs(a.re - b.re) < 1e-6 && Math.abs(a.im - b.im) < 1e-6 && Math.abs(a.dc - b.dc) < 1e-6;

export class Circuit {
  readonly def: CircuitJson;
  readonly faults: FaultJson[];
  wires: WireJson[];
  parts = new Map<string, Runtime>();
  t = 0;
  log: LogEntry[] = [];
  safety: SafetyEvent[] = [];
  unstable = false;
  supplyFault = false;
  private wireSeq = 1;
  private cache: Analysis | null = null;

  constructor(def: CircuitJson, faults: FaultJson[] = [], wires?: WireJson[]) {
    this.def = def;
    this.faults = faults;
    this.wires = (wires ?? def.wires).map((w) => ({ ...w }));
    for (const f of faults) {
      if (f.kind === 'wire-moved') {
        const w = this.wires.find((x) => x.id === f.wire);
        if (w) w[f.end] = f.to;
      }
    }
    for (const p0 of def.parts) {
      // Wrong settings (a Break fault) replace the drawing's values for this run only.
      let p = p0;
      for (const f of faults) if (f.kind === 'setting' && f.part === p0.id) p = { ...p, params: { ...p.params, [f.param]: f.value, ...f.more } };
      this.parts.set(p.id, {
        def: p,
        on: p.init?.on ?? false,
        tripped: p.init?.tripped ?? false,
        locked: false,
        pressed: false,
        energised: false,
        psuOn: false,
        burnt: false,
        thermal: 0,
        motor: { state: 'stopped', rpm: 0, amps: 0, direction: null },
        value: p.init?.value ?? 0,
        loopA: 0,
        relays: { hi: false, lo: false },
        elapsed: 0,
        done: false,
        ssFault: false,
        releaseAt: null,
        releases: [],
        pressedAt: 0,
        releaseButtonAt: null,
        heat: 0,
        amps: 0,
        leak: 0,
        tripCause: '',
        wtemp: MOTOR_AMBIENT,
        drv: { freq: 0, output: false, fault: null, motorTh: 0, regenMs: 0, current: 0, dcBus: 0, keypadRun: false, integ: 0, pv: 0, di3: false, outLossMs: 0 },
      });
    }
    for (const f of faults) {
      if (f.kind === 'config') {
        const rt = this.parts.get(f.part);
        if (rt) rt.config = { rangeLo: f.rangeLo, rangeHi: f.rangeHi };
      }
    }
    this.solve(true);
  }

  // ---------------- wiring edits (Build step) ----------------

  hasTerminal(ref: string): boolean {
    const [pid, term] = ref.split(':');
    const p = this.parts.get(pid);
    return !!p && terminalsOf(p.def).includes(term);
  }

  addWire(a: string, b: string): WireJson | null {
    if (a === b || !this.hasTerminal(a) || !this.hasTerminal(b)) return null;
    if (this.wires.some((w) => (w.a === a && w.b === b) || (w.a === b && w.b === a))) return null;
    let id = `u${this.wireSeq++}`;
    while (this.wires.some((w) => w.id === id)) id = `u${this.wireSeq++}`;
    const w = { id, a, b };
    this.wires.push(w);
    this.solve();
    return w;
  }

  removeWire(id: string) {
    this.wires = this.wires.filter((w) => w.id !== id);
    this.solve();
  }

  // ---------------- labels (for the labels-swapped fault) ----------------

  tagOf(partId: string): string | undefined {
    const swap = this.faults.find((f) => f.kind === 'labels-swapped') as Extract<FaultJson, { kind: 'labels-swapped' }> | undefined;
    if (swap && swap.parts.includes(partId)) {
      const other = swap.parts[0] === partId ? swap.parts[1] : swap.parts[0];
      return this.parts.get(other)?.def.params?.tag;
    }
    return this.parts.get(partId)?.def.params?.tag;
  }

  // ---------------- commands ----------------

  command(cmd: Command) {
    const p = this.parts.get(cmd.part);
    if (!p) return;
    const name = cmd.part;
    switch (cmd.kind) {
      case 'press':
        if (p.def.type === 'pb_no' || p.def.type === 'pb_nc') {
          p.pressed = true;
          p.pressedAt = this.t;
          p.releaseButtonAt = null;
        }
        break;
      case 'release':
        if (p.def.type === 'pb_no' || p.def.type === 'pb_nc') {
          // A real press always lasts longer than a contactor's release time. A very quick tap is held to the minimum.
          if (this.t - p.pressedAt < MIN_PRESS_MS) {
            p.releaseButtonAt = p.pressedAt + MIN_PRESS_MS;
            return;
          }
          p.pressed = false;
        }
        break;
      case 'switch':
        if (p.def.type === 'isolator3' && cmd.on && p.locked) {
          this.note(`${name} is locked off. Remove the lock before switching on.`);
          return;
        }
        if (p.def.type === 'vfd') {
          p.drv.keypadRun = cmd.on;
          this.note(`${name} keypad ${cmd.on ? 'RUN' : 'STOP'} pressed.`);
          break;
        }
        if (p.def.type === 'sw_no') {
          p.on = cmd.on;
          this.note(`${name} switched ${cmd.on ? 'on' : 'off'}.`);
          break;
        }
        if (['isolator3', 'mpcb3', 'mcb2', 'mcb3', 'rcd2'].includes(p.def.type)) {
          if (cmd.on && p.tripped) this.note(`${name} reset and switched on.`);
          else this.note(`${name} switched ${cmd.on ? 'on' : 'off'}.`);
          p.on = cmd.on;
          if (cmd.on) {
            p.tripped = false;
            p.tripCause = '';
          }
        }
        break;
      case 'lock':
        if (p.def.type !== 'isolator3') return;
        if (p.on) {
          this.note(`${name} must be switched off before it can be locked.`);
          return;
        }
        p.locked = true;
        this.note(`${name} locked off and tagged.`);
        break;
      case 'unlock':
        if (p.def.type !== 'isolator3') return;
        p.locked = false;
        this.note(`${name} lock removed.`);
        break;
      case 'set':
        if (p.def.type === 'pot') {
          p.value = Math.max(0, Math.min(100, cmd.value));
          this.note(`${name} turned to ${Math.round(p.value)}%.`);
        } else if (p.def.type === 'vfd') {
          const lo = p.def.params?.minHz ?? 0;
          const hi = p.def.params?.maxHz ?? 50;
          p.def = { ...p.def, params: { ...p.def.params, keypadHz: Math.max(lo, Math.min(hi, cmd.value)) } };
          this.note(`${name} keypad speed reference set to ${p.def.params?.keypadHz} Hz.`);
        } else if (p.def.type === 'tx2w') {
          const lo = p.def.params?.rangeLo ?? 0;
          const hi = p.def.params?.rangeHi ?? 100;
          p.value = Math.min(hi + (hi - lo) * 0.1, Math.max(lo - (hi - lo) * 0.1, cmd.value));
          this.note(`${name} process value set to ${round2(p.value)} ${p.def.params?.unit ?? ''}.`);
        } else if (p.def.type === 'prox_pnp' || p.def.type === 'prox_npn') {
          p.value = cmd.value ? 1 : 0;
          this.note(`${name}: target ${p.value ? 'in front of the sensor' : 'moved away'}.`);
        }
        break;
      case 'config':
        if (p.def.type === 'ai' || p.def.type === 'trip') {
          p.config = { rangeLo: cmd.rangeLo, rangeHi: cmd.rangeHi };
          this.note(`${name} scaling set: 4 mA = ${cmd.rangeLo}, 20 mA = ${cmd.rangeHi} ${p.def.params?.unit ?? ''}.`);
        }
        break;
      case 'setting': {
        p.def = { ...p.def, params: { ...p.def.params, [cmd.param]: cmd.value } };
        this.note(`${name} setting changed: ${cmd.param} = ${cmd.value}.`);
        break;
      }
      case 'trip-test':
        if (p.def.type === 'rcd2') {
          const powered = this.voltage(key(p.def.id, '1'), key(p.def.id, '3')).ac >= 100;
          if (!p.on || p.tripped) return;
          if (!powered) this.note(`${name} test button pressed: no supply, so the test circuit cannot work.`);
          else if (p.def.params?.stuck) this.note(`${name} test button pressed: it did NOT trip. The RCD is faulty and must be replaced.`);
          else {
            p.tripped = true;
            p.tripCause = 'test button';
            this.note(`${name} tripped (test button).`);
          }
          break;
        }
        if (p.def.type === 'overload' || p.def.type === 'mpcb3') {
          if (!p.tripped) {
            p.tripped = true;
            this.note(`${name} tripped (test).`);
          }
        }
        break;
      case 'reset':
        if (p.def.type === 'vfd') {
          this.vfdReset(p.def.id);
          break;
        }
        if (p.def.type === 'ptcrelay') {
          if (!p.tripped) return;
          const r = this.ptcSensorOhms(p.def.id);
          if (r === null || r < PTC_SHORT_OHMS) {
            this.note(`${name} cannot be reset: the sensor circuit is ${r === null ? 'open' : 'short-circuited'}.`);
            return;
          }
          if (r > PTC_RESET_OHMS) {
            this.note(`${name} cannot be reset yet: the motor is still too hot (${Math.round(r)} Ω).`);
            return;
          }
          p.tripped = false;
          p.tripCause = '';
          this.note(`${name} reset.`);
          break;
        }
        if (p.def.type === 'overload') {
          if (!p.tripped) return;
          if (p.thermal >= OL_RESET_BELOW) {
            this.note(`${name} cannot be reset yet: it is still too hot. Let it cool.`);
            return;
          }
          p.tripped = false;
          this.note(`${name} reset.`);
        } else if (p.def.type === 'supply3') {
          this.supplyFault = false;
          this.note('Supply restored.');
        }
        break;
    }
    this.solve();
  }

  // ---------------- topology ----------------

  private faultSet(kind: 'contact-open' | 'contact-closed') {
    const s = new Set<string>();
    for (const f of this.faults) {
      if (f.kind === kind) {
        s.add(`${f.part}:${f.a}-${f.b}`);
        s.add(`${f.part}:${f.b}-${f.a}`);
      }
    }
    return s;
  }

  private coilOpen(id: string) {
    return this.faults.some((f) => (f.kind === 'coil-open' || f.kind === 'load-open') && f.part === id);
  }

  private links(): [string, string][] {
    const out: [string, string][] = [];
    const open = new Set(this.faults.filter((f) => f.kind === 'wire-open' || f.kind === 'high-resistance').map((f) => (f as { wire: string }).wire));
    for (const w of this.wires) if (!open.has(w.id)) out.push([w.a, w.b]);
    for (const f of this.faults) if (f.kind === 'extra-wire') out.push([f.a, f.b]); // a hidden short or stray link
    const stuckOpen = this.faultSet('contact-open');
    const stuckClosed = this.faultSet('contact-closed');
    for (const [id, p] of this.parts) {
      const pairs: [string, string][] = [];
      const all: [string, string][] = [];
      const t = p.def.type;
      const add = (closed: boolean, ...ps: [string, string][]) => {
        for (const pr of ps) {
          all.push(pr);
          if (closed) pairs.push(pr);
        }
      };
      if (t === 'isolator3' || t === 'mpcb3') add(p.on && !p.tripped, ['1', '2'], ['3', '4'], ['5', '6']);
      else if (t === 'mcb2' || t === 'rcd2') add(p.on && !p.tripped, ['1', '2'], ['3', '4']);
      else if (t === 'mcb3') add(p.on && !p.tripped, ['1', '2'], ['3', '4'], ['5', '6']);
      else if (t === 'vfd') {
        add(p.psuOn && p.drv.output && !p.drv.fault, ['RO1C', 'RO1NO']);
        add(p.psuOn && !!p.drv.fault, ['RO2C', 'RO2NO']);
      } else if (t === 'ptcrelay') {
        add(p.energised && !p.tripped, ['95', '96']);
        add(p.energised && p.tripped, ['97', '98']);
      }
      else if (t === 'contactor') {
        add(p.energised, ['1', '2'], ['3', '4'], ['5', '6'], ['13', '14'], ['43', '44']);
        add(!p.energised, ['21', '22']);
      } else if (t === 'overload') {
        add(true, ['1', '2'], ['3', '4'], ['5', '6']);
        add(!p.tripped, ['95', '96']);
        add(p.tripped, ['97', '98']);
      } else if (t === 'pb_no') add(p.pressed, ['13', '14']);
      else if (t === 'pb_nc') add(!p.pressed, ['11', '12']);
      else if (t === 'sw_no') add(p.on, ['13', '14']);
      else if (t === 'prox_pnp') add(p.energised, ['BN', 'BK']);
      else if (t === 'prox_npn') add(p.energised, ['BK', 'BU']);
      else if (t === 'trip') {
        add(p.relays.hi, ['13', '14']);
        add(p.relays.lo, ['23', '24']);
      } else if (t === 'timer') {
        add(!p.done, ['15', '16']);
        add(p.done, ['17', '18']);
      } else if (t === 'softstart') add(p.energised && !p.ssFault, ['1L1', '2T1'], ['3L2', '4T2'], ['5L3', '6T3']);
      for (const [a, b] of all) {
        const k = `${id}:${a}-${b}`;
        const closed = (pairs.some(([x, y]) => x === a && y === b) && !stuckOpen.has(k)) || stuckClosed.has(k);
        if (closed) out.push([key(id, a), key(id, b)]);
      }
    }
    return out;
  }

  /** Loads conduct for potential and resistance purposes: [termA, termB, ohms]. */
  private loads(): [string, string, number][] {
    const out: [string, string, number][] = [];
    for (const [id, p] of this.parts) {
      if (hasCoil(p.def.type) && !p.burnt && !this.coilOpen(id)) out.push([key(id, 'A1'), key(id, 'A2'), COIL_OHMS]);
      if (p.def.type === 'pot') {
        const x = p.value / 100;
        out.push([key(id, '1'), key(id, '2'), Math.max(1, POT_OHMS * (1 - x))]);
        out.push([key(id, '2'), key(id, '3'), Math.max(1, POT_OHMS * x)]);
      }
      if (p.def.type === 'vfd') {
        out.push([key(id, 'AI1'), key(id, 'AGND'), 100000]);
        out.push([key(id, 'AI2'), key(id, 'AGND'), AI_OHMS]);
        for (const d of ['DI1', 'DI2', 'DI3']) out.push([key(id, d), key(id, 'DICOM'), DI_OHMS]);
      }
      if (p.def.type === 'heater') {
        out.push([key(id, 'L'), key(id, 'N'), p.def.params?.ohms ?? 26.45]);
        const ins = (this.faults.find((f) => f.kind === 'insulation' && f.part === id) as { megohms: number } | undefined)?.megohms ?? p.def.params?.insulationMOhm ?? 100;
        out.push([key(id, 'L'), key(id, 'PE'), ins * 1e6]);
      }
      if (isMotor(p.def.type) && p.def.params?.ptc) out.push([key(id, 'T1'), key(id, 'T2'), ptcOhms(p.wtemp)]);
      if (isMotor(p.def.type)) {
        const ins = (this.faults.find((f) => f.kind === 'insulation' && f.part === id) as { megohms: number } | undefined)?.megohms ?? p.def.params?.insulationMOhm ?? 500;
        for (const t of ['U1', 'V1', 'W1']) out.push([key(id, t), key(id, 'PE'), ins * 1e6]);
      }
      if (p.def.type === 'motor6') {
        const r = p.def.params?.windingOhms ?? 9;
        for (const w of ['U', 'V', 'W'] as const) {
          if (!this.faults.some((f) => f.kind === 'winding-open' && f.part === id && f.winding === w)) out.push([key(id, `${w}1`), key(id, `${w}2`), r]);
        }
      }
      if (p.def.type === 'lamp24' && !p.burnt && !this.coilOpen(id)) out.push([key(id, 'X1'), key(id, 'X2'), LAMP_OHMS]);
      if (p.def.type === 'resistor' && !this.coilOpen(id)) out.push([key(id, '1'), key(id, '2'), p.def.params?.ohms ?? 1000]);
      if (p.def.type === 'ai' || p.def.type === 'trip') out.push([key(id, '+'), key(id, '-'), AI_OHMS]);
      if (p.def.type === 'di') out.push([key(id, 'I0'), key(id, 'M'), DI_OHMS], [key(id, 'I1'), key(id, 'M'), DI_OHMS]);
      if (p.def.type === 'prox_pnp' || p.def.type === 'prox_npn') out.push([key(id, 'BN'), key(id, 'BU'), PROX_OHMS]);
      if (p.def.type === 'motor3') {
        const r = p.def.params?.windingOhms ?? 6;
        out.push([key(id, 'U1'), key(id, 'V1'), r], [key(id, 'V1'), key(id, 'W1'), r], [key(id, 'W1'), key(id, 'U1'), r]);
      }
    }
    for (const f of this.faults) {
      if (f.kind === 'high-resistance') {
        const w = this.wires.find((x) => x.id === f.wire);
        if (w) out.push([w.a, w.b, f.ohms]); // a corroded or loose termination
      }
    }
    return out;
  }

  /** Set current of each loop-powered transmitter, in amps. */
  private txSetpoint(p: Runtime): number {
    if (this.faults.some((f) => f.kind === 'tx-failed' && f.part === p.def.id)) return TX_FAIL_MA / 1000;
    const lo = p.def.params?.rangeLo ?? 0;
    const hi = p.def.params?.rangeHi ?? 100;
    const mA = 4 + (16 * (p.value - lo)) / (hi - lo);
    return Math.min(NAMUR_HIGH, Math.max(NAMUR_LOW, mA)) / 1000;
  }

  private analyse(): Analysis {
    const uf = new UnionFind();
    for (const [id, p] of this.parts) for (const t of terminalsOf(p.def)) uf.find(key(id, t));
    for (const [a, b] of this.links()) uf.union(a, b);

    const nodeSrc = new Map<string, Source[]>();
    const addSrc = (term: string, s: Source) => {
      const r = uf.find(term);
      const list = nodeSrc.get(r) ?? [];
      list.push(s);
      nodeSrc.set(r, list);
    };
    for (const [id, p] of this.parts) {
      if (p.def.type === 'supply3' && !this.supplyFault) for (const s of ['L1', 'L2', 'L3', 'N', 'PE'] as Source[]) addSrc(key(id, s), s);
      if (p.def.type === 'psu24' && p.psuOn && !p.tripped) {
        addSrc(key(id, 'P'), 'P24');
        addSrc(key(id, 'M'), 'M0V');
      }
      if (p.def.type === 'vfd' && p.psuOn && !p.tripped) {
        // The drive's own control supplies: +24 V for inputs, +10 V for a speed potentiometer.
        addSrc(key(id, '+24'), 'P24');
        addSrc(key(id, '+10'), 'P10');
        addSrc(key(id, 'DICOM'), 'M0V');
        addSrc(key(id, 'AGND'), 'M0V');
      }
    }
    const conflicts: string[] = [];
    for (const [r, list] of nodeSrc) {
      const first = SOURCE_POT[list[0]];
      if (list.some((s) => !potEq(SOURCE_POT[s], first))) conflicts.push(r);
    }
    const pots = conflicts.length ? new Map<string, Pot | undefined>() : this.nodal(uf, nodeSrc);
    return { uf, nodeSrc, conflicts, pots };
  }

  /** Potentials of every node. Nodes with no path to a source are floating (undefined). */
  private nodal(uf: UnionFind, nodeSrc: Map<string, Source[]>): Map<string, Pot | undefined> {
    // Loop-powered transmitters are current sources that need a minimum voltage (compliance).
    const txs = [...this.parts.values()].filter((p) => p.def.type === 'tx2w');
    if (!txs.length) return this.nodalWith(uf, nodeSrc, []) ?? this.nodalWith(uf, nodeSrc, [], true)!;
    const term = (p: Runtime, t: string) => uf.find(key(p.def.id, t));
    const vtx = (pots: Map<string, Pot | undefined> | null, p: Runtime) => {
      const a = pots?.get(term(p, '+'));
      const b = pots?.get(term(p, '-'));
      return a && b ? a.dc - b.dc : undefined;
    };
    const zero = this.nodalWith(uf, nodeSrc, [])!;
    const amps = txs.map((p) => {
      const v0 = vtx(zero, p);
      return v0 !== undefined && v0 >= (p.def.params?.minVolts ?? 10) ? this.txSetpoint(p) : 0;
    });
    const src = () => txs.map((p, i) => [term(p, '+'), term(p, '-'), amps[i]] as [string, string, number]);
    let full = this.nodalWith(uf, nodeSrc, src());
    if (!full) {
      amps.fill(0);
      full = zero;
    }
    txs.forEach((p, i) => {
      const min = p.def.params?.minVolts ?? 10;
      const v0 = vtx(zero, p);
      const v1 = vtx(full, p);
      if (amps[i] > 0 && v0 !== undefined && v1 !== undefined && v1 < min) {
        const k = (v1 - v0) / amps[i];
        amps[i] = k < 0 ? Math.max(0, Math.min(amps[i], (min - v0) / k)) : 0;
      }
    });
    const final = this.nodalWith(uf, nodeSrc, src()) ?? zero;
    txs.forEach((p, i) => (p.loopA = amps[i]));
    return final;
  }

  /** Nodal analysis with optional current sources [from node, to node, amps]. Returns null if the network cannot be solved. */
  private nodalWith(uf: UnionFind, nodeSrc: Map<string, Source[]>, currents: [string, string, number][], force = false): Map<string, Pot | undefined> | null {
    const pots = new Map<string, Pot | undefined>();
    const roots = new Set<string>();
    for (const [id, p] of this.parts) for (const t of terminalsOf(p.def)) roots.add(uf.find(key(id, t)));
    for (const r of roots) pots.set(r, nodeSrc.has(r) ? SOURCE_POT[nodeSrc.get(r)![0]] : undefined);

    const edges = this.loads()
      .map(([a, b, ohm]) => [uf.find(a), uf.find(b), 1 / ohm] as [string, string, number])
      .filter(([a, b]) => a !== b);
    const unknown = [...roots].filter((r) => !nodeSrc.has(r));
    // Unknown nodes that can reach a known node through loads.
    const adj = new Map<string, string[]>();
    for (const [a, b] of edges) {
      adj.set(a, [...(adj.get(a) ?? []), b]);
      adj.set(b, [...(adj.get(b) ?? []), a]);
    }
    const reach = new Set<string>();
    void force;
    const stack = [...roots].filter((r) => nodeSrc.has(r));
    const seen = new Set(stack);
    while (stack.length) {
      const n = stack.pop()!;
      for (const m of adj.get(n) ?? []) {
        if (!seen.has(m)) {
          seen.add(m);
          if (!nodeSrc.has(m)) reach.add(m);
          stack.push(m);
        }
      }
    }
    const solveFor = unknown.filter((r) => reach.has(r));
    if (!solveFor.length) return pots;
    const idx = new Map(solveFor.map((r, i) => [r, i]));
    const A = solveFor.map(() => solveFor.map(() => 0));
    const B = solveFor.map(() => [0, 0, 0]);
    for (const [a, b, g] of edges) {
      for (const [x, y] of [
        [a, b],
        [b, a],
      ]) {
        const i = idx.get(x);
        if (i === undefined) continue;
        A[i][i] += g;
        const j = idx.get(y);
        if (j !== undefined) A[i][j] -= g;
        else {
          const py = pots.get(y);
          if (py) {
            B[i][0] += g * py.re;
            B[i][1] += g * py.im;
            B[i][2] += g * py.dc;
          }
        }
      }
    }
    for (const [from, to, amps] of currents) {
      if (!amps) continue;
      const i = idx.get(from);
      const j = idx.get(to);
      if (i !== undefined) B[i][2] -= amps;
      if (j !== undefined) B[j][2] += amps;
    }
    const x = solveLinear(A, B);
    if (!x) return currents.some(([, , a]) => a) ? null : pots;
    solveFor.forEach((r, i) => pots.set(r, { re: x[i][0], im: x[i][1], dc: x[i][2] }));
    return pots;
  }

  /** Terminals joined to `start` by closed links, not crossing `skip` (the device's own poles) or any supply terminal. */
  private downstream(start: string, skip: Set<string>): Set<string> {
    const adj = new Map<string, string[]>();
    for (const [a, b] of this.links()) {
      if (skip.has(a) && skip.has(b)) continue;
      (adj.get(a) ?? adj.set(a, []).get(a)!).push(b);
      (adj.get(b) ?? adj.set(b, []).get(b)!).push(a);
    }
    const seen = new Set([start]);
    const stack = [start];
    while (stack.length) {
      const n = stack.pop()!;
      for (const m of adj.get(n) ?? []) {
        if (seen.has(m) || skip.has(m)) continue;
        seen.add(m);
        if (this.parts.get(m.split(':')[0])?.def.type === 'supply3') continue;
        stack.push(m);
      }
    }
    return seen;
  }

  /** Current leaving a set of terminals through loads (A), with motors at their modelled current. */
  private currentOut(a: Analysis, set: Set<string>): number {
    let amps = 0;
    for (const [x, y, r] of this.loads()) {
      const inX = set.has(x);
      if (inX === set.has(y)) continue;
      const mx = x.split(':')[0];
      if (mx === y.split(':')[0] && isMotor(this.parts.get(mx)!.def.type)) continue; // motor windings: use the motor model
      const vv = voltageBetween(a.pots.get(a.uf.find(x)), a.pots.get(a.uf.find(y)));
      amps += Math.max(vv.ac, Math.abs(vv.dc)) / r;
    }
    for (const [id, p] of this.parts) if (isMotor(p.def.type) && ['U1', 'V1', 'W1'].some((t) => set.has(key(id, t)))) amps += p.motor.amps;
    return amps;
  }

  /** The drive feeding this motor's U1/V1/W1 directly, and +1/-1 for the order the phases are connected in. */
  private vfdFor(motorId: string): { drive: Runtime; sense: 1 | -1 } | null {
    const m = ['U1', 'V1', 'W1'].map((t) => this.nodeOf(key(motorId, t)));
    for (const [id, p] of this.parts) {
      if (p.def.type !== 'vfd') continue;
      const o = ['U', 'V', 'W'].map((t) => this.nodeOf(key(id, t)));
      if ([...o].sort().join('|') !== [...m].sort().join('|') || new Set(o).size < 3) continue;
      const idx = o.map((n) => m.indexOf(n));
      const even = (idx[0] === 0 && idx[1] === 1) || (idx[0] === 1 && idx[1] === 2) || (idx[0] === 2 && idx[1] === 0);
      return { drive: p, sense: even ? 1 : -1 };
    }
    return null;
  }

  private vfdPrm(p: Runtime) {
    const q = p.def.params ?? {};
    return {
      motorAmps: q.motorAmps ?? 1,
      motorHz: q.motorHz ?? 50,
      accelS: Math.max(0.1, q.accelS ?? 10),
      decelS: Math.max(0.1, q.decelS ?? 10),
      minHz: q.minHz ?? 0,
      maxHz: q.maxHz ?? 50,
      controlSource: q.controlSource ?? 'terminal',
      refSource: q.refSource ?? 'AI1',
      keypadHz: q.keypadHz ?? 0,
      stopMode: q.stopMode ?? 'ramp',
      brakingResistor: !!q.brakingResistor,
      setpoint: q.setpoint ?? 0,
      kp: q.kp ?? 1,
      ti: Math.max(0.05, q.ti ?? 5),
      ai2Max: q.ai2Max ?? 10,
      loadType: q.loadType ?? 'constant',
      loadTorque: q.loadTorque ?? 0.8,
      inertia: q.inertia ?? 1,
      pidTx: q.pidTx,
      demand: q.demand ?? 0.5,
    };
  }

  private vfdIO(id: string, a: Analysis) {
    const v = (x: string, y: string) => voltageBetween(a.pots.get(a.uf.find(key(id, x))), a.pots.get(a.uf.find(key(id, y))));
    return {
      di1: v('DI1', 'DICOM').dc >= DI_ON_V,
      di2: v('DI2', 'DICOM').dc >= DI_ON_V,
      di3: v('DI3', 'DICOM').dc >= DI_ON_V,
      ai1: Math.max(0, Math.min(10, v('AI1', 'AGND').dc)),
      ai2mA: Math.max(0, (v('AI2', 'AGND').dc / AI_OHMS) * 1000),
    };
  }

  /** Signed frequency the drive is heading for now. */
  private vfdTarget(p: Runtime): number {
    const q = this.vfdPrm(p);
    const io = this.lastIO.get(p.def.id) ?? { di1: false, di2: false, di3: false, ai1: 0, ai2mA: 0 };
    const run = q.controlSource === 'keypad' ? p.drv.keypadRun : io.di1;
    if (!run || p.drv.fault || !p.psuOn) return 0;
    const dir = q.controlSource === 'terminal' && io.di2 ? -1 : 1;
    let f: number;
    if (q.refSource === 'keypad') f = q.keypadHz;
    else if (q.refSource === 'AI1') f = q.minHz + (io.ai1 / 10) * (q.maxHz - q.minHz);
    else if (q.refSource === 'AI2') f = q.minHz + Math.max(0, Math.min(1, (io.ai2mA - 4) / 16)) * (q.maxHz - q.minHz);
    else f = p.drv.integ + q.kp * (q.setpoint - p.drv.pv);
    return dir * Math.max(q.minHz, Math.min(q.maxHz, f));
  }

  private lastIO = new Map<string, ReturnType<Circuit['vfdIO']>>();

  private vfdFault(id: string, p: Runtime, why: string) {
    p.drv.fault = why;
    p.drv.output = false;
    p.drv.freq = 0;
    p.drv.current = 0;
    this.note(`${id} FAULT: ${why}. The motor coasts to a stop.`);
  }

  private vfdReset(id: string) {
    const p = this.parts.get(id)!;
    if (!p.drv.fault) return;
    if (p.drv.fault.startsWith('motor overload') && p.drv.motorTh >= 1) {
      this.note(`${id} cannot be reset yet: the motor thermal model is still too hot.`);
      return;
    }
    if (p.drv.fault.startsWith('control supply')) {
      this.note(`${id}: switch the drive off and on to clear a control supply fault.`);
      return;
    }
    p.drv.fault = null;
    p.drv.regenMs = 0;
    p.drv.outLossMs = 0;
    this.note(`${id} fault reset.`);
  }

  /** Drives: ramps, PID, current, protection. Returns true if anything changed the circuit. */
  private vfdStep(ms: number): boolean {
    const drives = [...this.parts.entries()].filter(([, p]) => p.def.type === 'vfd');
    if (!drives.length) return false;
    const a = this.analyse();
    let changed = false;
    const dt = ms / 1000;
    for (const [id, p] of drives) {
      const q = this.vfdPrm(p);
      const d = p.drv;
      const io = this.vfdIO(id, a);
      this.lastIO.set(id, io);
      if (!p.psuOn) {
        d.dcBus = 0;
        continue;
      }
      if (io.di3 && !d.di3 && q.controlSource === 'terminal') this.vfdReset(id);
      d.di3 = io.di3;
      // Process (pump pressure) and its transmitter.
      const tx = q.pidTx ? this.parts.get(q.pidTx) : undefined;
      if (tx) {
        const stat = 8 * (Math.abs(d.freq) / q.motorHz) ** 2 * (1 - 0.5 * q.demand);
        tx.value += (stat - tx.value) * Math.min(1, dt / 1.5);
      }
      d.pv = Math.max(0, ((io.ai2mA - 4) / 16) * q.ai2Max);
      const run = q.controlSource === 'keypad' ? d.keypadRun : io.di1;
      if (d.fault) {
        d.dcBus = 565;
        continue;
      }
      if (run && (q.refSource === 'AI2' || q.refSource === 'PID') && io.ai2mA < VFD_AI_LOSS_MA) {
        this.vfdFault(id, p, `AI2 signal lost (${io.ai2mA.toFixed(1)} mA: wire break?)`);
        changed = true;
        continue;
      }
      if (run && !d.output) {
        d.output = true;
        if (q.refSource === 'PID') d.integ = q.minHz;
        this.note(`${id} RUN: output on, accelerating.`);
        changed = true;
      }
      if (!d.output) {
        d.current = 0;
        d.dcBus = 565;
        continue;
      }
      if (q.refSource === 'PID') {
        const e = q.setpoint - d.pv;
        d.integ = Math.max(q.minHz, Math.min(q.maxHz, d.integ + (q.kp * e * dt) / q.ti));
      }
      const target = run ? this.vfdTarget(p) : 0;
      if (!run && q.stopMode === 'coast') {
        d.output = false;
        d.freq = 0;
        d.current = 0;
        this.note(`${id} STOP (coast): output off, the motor coasts.`);
        changed = true;
        continue;
      }
      const up = q.motorHz / q.accelS;
      const down = q.motorHz / q.decelS;
      const before = d.freq;
      const speedingUp = Math.abs(target) > Math.abs(d.freq) && Math.sign(target || 1) === Math.sign(d.freq || target || 1);
      const rate = speedingUp ? up : down;
      d.freq = target > d.freq ? Math.min(target, d.freq + rate * dt) : Math.max(target, d.freq - rate * dt);
      const dfdt = (Math.abs(d.freq) - Math.abs(before)) / dt;
      if (!run && Math.abs(d.freq) < 0.05) {
        d.output = false;
        d.freq = 0;
        d.current = 0;
        this.note(`${id} stopped: output off.`);
        changed = true;
        continue;
      }
      // Motor current from load torque plus the torque needed to accelerate (or brake) the inertia.
      const motor = [...this.parts.entries()].find(([mid, mp]) => isMotor(mp.def.type) && this.vfdFor(mid)?.drive === p);
      if (!motor) {
        d.outLossMs += ms;
        if (d.outLossMs >= 100) {
          this.vfdFault(id, p, 'output phase loss (motor not connected on U, V and W)');
          changed = true;
        }
        continue;
      }
      d.outLossMs = 0;
      const mp = motor[1].def.params ?? {};
      if (mp.jammed) {
        this.vfdFault(id, p, 'overcurrent (motor stalled or jammed)');
        changed = true;
        continue;
      }
      const flc = fullLoadCurrent(mp.kW ?? 2.2, mp.volts ?? 400, mp.efficiency ?? 0.85, mp.powerFactor ?? 0.82);
      const speed = Math.abs(d.freq) / q.motorHz;
      const tl = q.loadType === 'variable' ? q.loadTorque * speed ** 2 : Math.abs(d.freq) > 0.5 ? q.loadTorque : q.loadTorque * 0.5;
      const ta = (q.inertia * dfdt) / 25;
      const torque = tl + ta;
      d.current = flc * (0.3 + 0.7 * Math.abs(torque)) * (Math.abs(d.freq) > 0.05 ? 1 : 0.3);
      if (d.current > VFD_OC * flc) {
        this.vfdFault(id, p, `overcurrent (${d.current.toFixed(1)} A while accelerating: acceleration time too short?)`);
        changed = true;
        continue;
      }
      // Power flowing back from the load while braking (torque × speed) charges the DC bus.
      const regen = Math.max(0, -torque) * speed;
      d.dcBus = 565 + regen * 400;
      if (regen > VFD_REGEN_TRIP && !q.brakingResistor) {
        d.regenMs += ms;
        if (d.regenMs >= 200) {
          this.vfdFault(id, p, 'overvoltage on the DC bus (deceleration too fast for the load inertia)');
          changed = true;
          continue;
        }
      } else d.regenMs = 0;
      d.motorTh += ((d.current / q.motorAmps) ** 2 - d.motorTh) * (ms / 60000);
      if (d.motorTh >= OL_TRIP) {
        this.vfdFault(id, p, `motor overload (current above the motor current set in the drive, ${q.motorAmps} A)`);
        changed = true;
        continue;
      }
      // A missing supply phase shows up as soon as the drive is loaded.
      const phases = new Set(['L1', 'L2', 'L3'].map((t) => this.phaseFrom(a, key(id, t))).filter(Boolean));
      if (phases.size < 3 && d.current > 0.2 * flc) {
        this.vfdFault(id, p, 'input phase loss');
        changed = true;
      }
    }
    return changed;
  }

  /** Overcurrent and residual-current protection, once per step. Returns true if anything tripped. */
  private protectionStep(ms: number): boolean {
    const devices = [...this.parts.entries()].filter(
      ([, p]) => p.def.type === 'mcb3' || p.def.type === 'rcd2' || (p.def.type === 'mcb2' && p.def.params?.rating) || (p.def.type === 'mpcb3' && p.def.params?.setting),
    );
    const hasPtc = [...this.parts.values()].some((p) => p.def.type === 'ptcrelay');
    if (!devices.length && !hasPtc) return false;
    const a = this.analyse();
    let tripped = false;
    for (const [id, p] of devices) {
      const t = p.def.type;
      const poles = t === 'mcb2' || t === 'rcd2' ? [['1', '2'], ['3', '4']] : [['1', '2'], ['3', '4'], ['5', '6']];
      const skip = new Set(poles.flat().map((x) => key(id, x)));
      const closed = p.on && !p.tripped;
      if (!closed) {
        p.amps = 0;
        p.leak = 0;
        p.heat *= Math.exp(-ms / MCB_TAU_MS);
        continue;
      }
      if (t === 'rcd2') {
        // Residual current: what goes out on the line pole but does not come back through the neutral pole.
        const iL = this.currentOut(a, this.downstream(key(id, '2'), skip));
        const iN = this.currentOut(a, this.downstream(key(id, '4'), skip));
        p.amps = iL;
        p.leak = Math.abs(iL - iN) * 1000;
        const idn = p.def.params?.idn ?? 30;
        if (!p.def.params?.stuck && p.leak >= RCD_TRIP_FRACTION * idn) {
          p.tripped = true;
          p.tripCause = `earth leakage ${Math.round(p.leak)} mA`;
          this.note(`${id} tripped: earth leakage current ${Math.round(p.leak)} mA (rated ${idn} mA).`);
          tripped = true;
        }
        continue;
      }
      const amps = Math.max(...poles.slice(0, t === 'mcb2' ? 1 : 3).map(([, out]) => this.currentOut(a, this.downstream(key(id, out), skip))));
      p.amps = amps;
      const isMcb = t !== 'mpcb3';
      const rated = isMcb ? p.def.params?.rating ?? 16 : p.def.params?.setting ?? 1;
      const mag = isMcb ? MCB_MAGNETIC[p.def.params?.curve ?? 'C'] : MPCB_MAGNETIC;
      if (amps >= mag * rated) {
        p.tripped = true;
        p.tripCause = 'magnetic (instant)';
        this.note(`${id} tripped instantly (magnetic): ${amps.toFixed(1)} A is more than ${mag} × ${rated} A${isMcb ? ` for a type ${p.def.params?.curve ?? 'C'} MCB` : ''}.`);
        tripped = true;
        continue;
      }
      const tau = isMcb ? MCB_TAU_MS : OL_TAU_MS;
      const limit = isMcb ? MCB_TRIP : OL_TRIP;
      p.heat += ((amps / rated) ** 2 - p.heat) * (ms / tau);
      if (p.heat >= limit) {
        p.tripped = true;
        p.tripCause = 'thermal (overload)';
        this.note(`${id} tripped (thermal): ${amps.toFixed(1)} A for too long on a ${rated} A ${isMcb ? 'MCB' : 'setting'}.`);
        tripped = true;
      }
    }
    // Thermistor relays watch the motor temperature.
    for (const [id, p] of this.parts) {
      if (p.def.type !== 'ptcrelay' || !p.energised || p.tripped) continue;
      const r = this.ptcSensorOhms(id);
      const cause = r === null ? 'sensor circuit open' : r < PTC_SHORT_OHMS ? 'sensor short circuit' : r > PTC_TRIP_OHMS ? 'motor too hot' : '';
      if (cause) {
        p.tripped = true;
        p.tripCause = cause;
        this.note(`${id} thermistor relay tripped: ${cause}${r !== null ? ` (${Math.round(r)} Ω)` : ''}.`);
        tripped = true;
      }
    }
    return tripped;
  }

  /** What a thermistor relay sees between its T1 and T2. null = open circuit or live (treated as a fault). */
  private ptcSensorOhms(id: string): number | null {
    const r = this.resistance(key(id, 'T1'), key(id, 'T2'));
    return r.live ? null : r.ohms;
  }

  private tripForShort(a: Analysis): boolean {
    const involvesDc = a.conflicts.some((r) => a.nodeSrc.get(r)!.some((s) => s === 'P24' || s === 'M0V' || s === 'P10'));
    const candidates = [...this.parts.values()].filter((p) => {
      if (p.def.type === 'psu24' || p.def.type === 'vfd') return involvesDc && p.psuOn && !p.tripped;
      if (p.def.type === 'mcb2' || p.def.type === 'mcb3' || p.def.type === 'mpcb3') return p.on && !p.tripped;
      return false;
    });
    const order: PartType[] = ['psu24', 'vfd', 'mcb2', 'mcb3', 'mpcb3'];
    // The device nearest the fault usually has the smallest rating: try those first (discrimination).
    const size = (p: Runtime) => p.def.params?.rating ?? p.def.params?.setting ?? 1000;
    candidates.sort((x, y) => order.indexOf(x.def.type) - order.indexOf(y.def.type) || size(x) - size(y));
    for (const c of candidates) {
      c.tripped = true;
      const after = this.analyse();
      if (after.conflicts.length < a.conflicts.length) {
        if (c.def.type === 'vfd') {
          c.drv.fault = 'control supply overload (short on +24 V or +10 V)';
          this.note(`${c.def.id} FAULT: its control supply is short-circuited. Remove the short, then power-cycle the drive.`);
        } else if (c.def.type === 'psu24') {
          c.psuOn = false;
          this.note(`${c.def.id} power supply switched its output off: short circuit on the 24 V side.`);
        } else {
          c.tripCause = 'short circuit';
          this.note(`${c.def.id} tripped: short circuit.`);
        }
        return true;
      }
      c.tripped = false;
    }
    this.supplyFault = true;
    this.note('Upstream protection operated: there is a short circuit that no device on this drawing protects. Switch off, find the short, then restore the supply.');
    return true;
  }

  /** Re-solves the circuit until stable. */
  solve(quiet = false) {
    this.unstable = false;
    for (let iter = 0; iter < 40; iter++) {
      const a = this.analyse();
      if (a.conflicts.length) {
        this.tripForShort(a);
        continue;
      }
      const v = (pa: string, pb: string) => voltageBetween(a.pots.get(a.uf.find(pa)), a.pots.get(a.uf.find(pb)));
      let changed = false;
      for (const [id, p] of this.parts) {
        if (p.def.type !== 'vfd') continue;
        const phases = new Set(['L1', 'L2', 'L3'].map((t) => this.phaseFrom(a, key(id, t))).filter(Boolean));
        const ok = phases.size >= 2; // the DC bus charges from two phases; the drive detects the missing one when it runs
        if (!ok && p.tripped) p.tripped = false;
        if (p.psuOn !== ok) {
          p.psuOn = ok;
          if (!ok) {
            p.drv.output = false;
            p.drv.freq = 0;
          }
          if (!quiet) this.note(`${id} drive ${ok ? 'powered: display on, READY' : 'has no supply: display off'}.`);
          changed = true;
        }
      }
      if (changed) continue;
      for (const [id, p] of this.parts) {
        if (p.def.type !== 'psu24') continue;
        const ok = v(key(id, 'L'), key(id, 'N')).ac >= 180;
        if (!ok && p.tripped) p.tripped = false; // power-cycling clears the PSU's protection
        const want = ok && !p.tripped;
        if (p.psuOn !== want) {
          p.psuOn = want;
          if (!quiet) this.note(`${id} 24 V supply ${want ? 'on' : 'off'}.`);
          changed = true;
        }
      }
      if (changed) continue;
      for (const [id, p] of this.parts) {
        const pair = hasCoil(p.def.type) ? ['A1', 'A2'] : p.def.type === 'lamp24' ? ['X1', 'X2'] : null;
        if (!pair || p.burnt) continue;
        const vv = v(key(id, pair[0]), key(id, pair[1]));
        if (vv.ac >= 100) {
          p.burnt = true;
          p.energised = false;
          this.note(`${id} burnt out: ${Math.round(vv.ac)} V AC on a 24 V DC ${p.def.type === 'lamp24' ? 'lamp' : 'coil'}.`);
          this.safety.push({ t: this.t, critical: false, text: `${id} was connected to the wrong voltage and damaged.` });
          changed = true;
        }
      }
      if (changed) continue;
      for (const [id, p] of this.parts) {
        if (p.def.type === 'prox_pnp' || p.def.type === 'prox_npn') {
          const powered = v(key(id, 'BN'), key(id, 'BU')).dc >= PROX_MIN_V;
          const want = powered && p.value > 0;
          if (want !== p.energised) {
            p.energised = want;
            if (!quiet) this.note(`${id} output ${want ? 'switched on (LED lit)' : 'off'}.`);
            changed = true;
          }
        }
        if (p.def.type === 'ptcrelay') {
          const powered = v(key(id, 'A1'), key(id, 'A2')).dc >= 20;
          if (powered !== p.energised) {
            p.energised = powered;
            if (!quiet) this.note(`${id} thermistor relay ${powered ? 'powered' : 'lost its supply: output contact opens (fail-safe)'}.`);
            changed = true;
          }
        }
        if (p.def.type === 'trip') {
          const val = this.engValue(id, v(key(id, '+'), key(id, '-')).dc / AI_OHMS * 1000);
          const prm = p.def.params ?? {};
          const hy = prm.hyst ?? 0;
          const hi = p.relays.hi ? val >= (prm.setHi ?? Infinity) - hy : val >= (prm.setHi ?? Infinity);
          const lo = p.relays.lo ? val <= (prm.setLo ?? -Infinity) + hy : val <= (prm.setLo ?? -Infinity);
          if (hi !== p.relays.hi || lo !== p.relays.lo) {
            if (!quiet && hi !== p.relays.hi) this.note(`${id} HIGH alarm relay ${hi ? 'energised' : 'reset'}.`);
            if (!quiet && lo !== p.relays.lo) this.note(`${id} LOW alarm relay ${lo ? 'energised' : 'reset'}.`);
            p.relays = { hi, lo };
            changed = true;
          }
        }
      }
      if (changed) continue;
      for (const [id, p] of this.parts) {
        if (p.def.type !== 'softstart') continue;
        const run = v(key(id, 'IN1'), key(id, 'COM')).dc >= DI_ON_V;
        if (run && !p.energised) {
          const phases = new Set(['1L1', '3L2', '5L3'].map((t) => this.phaseFrom(a, key(id, t))).filter(Boolean));
          if (phases.size < 3) {
            if (!p.ssFault && !quiet) this.note(`${id} soft starter FAULT: phase loss on its supply. Remove the run signal to reset.`);
            p.ssFault = true;
          }
        }
        if (!run && p.ssFault) p.ssFault = false;
        if (run !== p.energised) {
          p.energised = run;
          if (!quiet) this.note(`${id} soft starter ${run ? (p.ssFault ? 'run signal on, but in FAULT' : 'run signal on: ramping up') : 'run signal off: output off'}.`);
          changed = true;
        }
      }
      if (changed) continue;
      for (const [id, p] of this.parts) {
        if (!hasCoil(p.def.type)) continue;
        const vv = Math.abs(v(key(id, 'A1'), key(id, 'A2')).dc);
        const want = !p.burnt && !this.coilOpen(id) && (p.energised ? vv >= DROP_OUT_V : vv >= PICK_UP_V);
        if (want && p.releaseAt !== null) p.releaseAt = null; // coil came back before the armature let go
        if (want !== p.energised) {
          if (!want && p.def.type === 'contactor') {
            // A contactor armature takes a few milliseconds to release. Its contacts stay where they are until then.
            if (p.releaseAt === null) {
              p.releaseAt = this.t + RELEASE_MS;
              if (!quiet) this.note(`${id} coil de-energised: contactor drops out.`);
            }
            continue;
          }
          p.energised = want;
          if (p.def.type === 'timer') {
            if (!want) {
              p.elapsed = 0;
              p.done = false;
            }
            if (!quiet) this.note(want ? `${id} timer started (${((p.def.params?.delayMs ?? 0) / 1000).toFixed(1)} s).` : `${id} timer reset.`);
          } else if (!quiet) this.note(`${id} coil energised: contactor pulls in.`);
          changed = true;
        }
      }
      if (!changed) {
        this.cache = a;
        return;
      }
    }
    this.unstable = true;
    this.cache = this.analyse();
    this.note('The circuit will not settle (relay chatter). Check the control wiring.');
  }

  // ---------------- time ----------------

  step(ms: number) {
    this.t += ms;
    let topologyChanged = false;
    for (const p of this.parts.values()) {
      if (p.releaseButtonAt === null || this.t < p.releaseButtonAt) continue;
      p.releaseButtonAt = null;
      p.pressed = false;
      topologyChanged = true;
    }
    if (topologyChanged) this.solve();
    for (const [id, p] of this.parts) {
      if (p.releaseAt === null || this.t < p.releaseAt) continue;
      p.releaseAt = null;
      p.energised = false;
      topologyChanged = true;
      // Chatter: a contactor that keeps dropping out and pulling straight back in.
      p.releases = p.releases.filter((t) => this.t - t < 1000);
      p.releases.push(this.t);
      if (p.releases.length > 5 && !this.unstable) {
        this.unstable = true;
        this.note(`${id} keeps dropping out and pulling in (relay chatter). Check that its coil does not switch off its own supply.`);
      }
    }
    if (topologyChanged) {
      this.solve();
      topologyChanged = false;
    }
    if (this.vfdStep(ms)) topologyChanged = true;
    for (const [id, p] of this.parts) if (isMotor(p.def.type)) this.updateMotor(id, p, ms);
    for (const p of this.parts.values()) {
      if (!isMotor(p.def.type)) continue;
      const prm = p.def.params ?? {};
      const flc = fullLoadCurrent(prm.kW ?? 1, prm.volts ?? 400, prm.efficiency ?? 0.85, prm.powerFactor ?? 0.85);
      // Heating is capped at 1.5 × FLC: with time compressed, a normal start would otherwise heat the winding unrealistically fast.
      const target = MOTOR_AMBIENT + MOTOR_RISE * Math.min(2.25, (p.motor.amps / flc) ** 2) * (prm.cooling ?? 1);
      p.wtemp += (target - p.wtemp) * (ms / MOTOR_TAU_MS);
    }
    if (this.protectionStep(ms)) topologyChanged = true;
    for (const [id, p] of this.parts) {
      if (p.def.type !== 'timer' || !p.energised || p.done) continue;
      p.elapsed += ms;
      if (p.elapsed >= (p.def.params?.delayMs ?? 0)) {
        p.done = true;
        this.note(`${id} time is up: delayed contacts change over.`);
        topologyChanged = true;
      }
    }
    for (const [id, p] of this.parts) {
      if (p.def.type !== 'overload') continue;
      const motor = this.motorFedBy(id);
      const setting = p.def.params?.setting ?? 1;
      const amps = motor ? this.overloadAmps(motor) : 0;
      const tau = p.def.params?.tripClass ? p.def.params.tripClass * 28000 : OL_TAU_MS; // class 10 ≈ 8 s at 7.2 × setting (VERIFY)
      p.thermal += ((amps / setting) ** 2 - p.thermal) * (ms / tau);
      if (!p.tripped && p.thermal >= OL_TRIP) {
        p.tripped = true;
        this.note(`${id} overload tripped: motor current too high for too long.`);
        topologyChanged = true;
      }
    }
    if (topologyChanged) this.solve();
  }

  private phaseFrom(a: Analysis, term: string): PhaseName | null {
    const p = a.pots.get(a.uf.find(term));
    return p ? classifyPhase(p) : null;
  }

  private phaseAt(term: string): PhaseName | null {
    const p = this.potAt(term);
    if (!p || p.dc !== 0) return null;
    if (Math.hypot(p.re, p.im) < 150) return null;
    for (const s of ['L1', 'L2', 'L3'] as PhaseName[]) {
      const sp = SOURCE_POT[s];
      if (Math.hypot(p.re - sp.re, p.im - sp.im) < 60) return s;
    }
    return null;
  }

  private updateMotor(id: string, p: Runtime, ms: number) {
    const prm = p.def.params ?? {};
    const flc = fullLoadCurrent(prm.kW ?? 2.2, prm.volts ?? 400, prm.efficiency ?? 0.85, prm.powerFactor ?? 0.82);
    const rated = prm.ratedRpm ?? synchronousSpeed(prm.hz ?? 50, prm.poles ?? 4) * 0.96;
    const fed = this.vfdFor(id);
    if (fed && fed.drive.drv.output) {
      // Fed by a drive: speed follows the output frequency.
      const m = p.motor;
      const d = fed.drive.drv;
      const f = d.freq * fed.sense;
      const prev = m.state;
      m.rpm = Math.round((f / (prm.hz ?? 50)) * rated);
      m.amps = Math.round(d.current * 10) / 10;
      m.direction = f > 0.05 ? 'forward' : f < -0.05 ? 'reverse' : null;
      const target = this.vfdTarget(fed.drive);
      m.state = Math.abs(f) < 0.05 ? 'stopped' : Math.abs(Math.abs(d.freq) - Math.abs(target)) > 0.3 ? 'starting' : 'running';
      if (prev !== m.state && m.state === 'running') this.note(`${id} running ${m.direction} at ${Math.abs(d.freq).toFixed(1)} Hz: ${Math.abs(m.rpm)} rpm, ${m.amps} A.`);
      return;
    }
    const u = this.phaseAt(key(id, 'U1'));
    const v = this.phaseAt(key(id, 'V1'));
    const w = this.phaseAt(key(id, 'W1'));
    let distinct = new Set([u, v, w].filter(Boolean));
    const m = p.motor;
    const prev = m.state;
    // 6-terminal motors: the windings must actually have voltage across them (star or delta links fitted).
    let ratio = 1;
    if (p.def.type === 'motor6') {
      // An open winding can show voltage across it but carries no current, so it does not count.
      const wv = (['U', 'V', 'W'] as const).map((x) =>
        this.faults.some((f) => f.kind === 'winding-open' && f.part === id && f.winding === x) ? 0 : this.voltage(key(id, `${x}1`), key(id, `${x}2`)).ac,
      );
      const live = wv.filter((x) => x >= 100);
      ratio = live.length ? live.reduce((a2, b) => a2 + b, 0) / live.length / (prm.windingVolts ?? 400) : 0;
      if (live.length === 0) distinct = new Set();
      else if (live.length < 3 && distinct.size === 3) distinct = new Set([u, v]);
      m.connection = live.length < 3 ? null : ratio < 0.8 ? 'low' : ratio > 1.25 ? 'high' : 'correct';
    }
    const ss = this.softStarterFor(id);
    const startAmps = Math.min(START_MULTIPLE * flc * Math.min(1, ratio * ratio), ss ? (ss.def.params?.currentLimit ?? 3) * flc : Infinity);
    const accel = ss ? ss.def.params?.rampMs ?? 5000 : ACCEL_MS / Math.max(0.33, Math.min(1, ratio * ratio));
    const runAmps = (m.connection === 'low' ? 1.3 * flc : m.connection === 'high' ? 2.5 * flc : flc) * (prm.loadFactor ?? 1);
    if (u && v && w && distinct.size === 3 && prm.jammed) {
      // The driven machine is jammed: full voltage, no rotation, locked-rotor current.
      if (m.state !== 'stalled') this.note(`${id} is jammed: it cannot turn and draws locked-rotor current.`);
      m.state = 'stalled';
      m.amps = START_MULTIPLE * flc;
      m.rpm = 0;
    } else if (u && v && w && distinct.size === 3) {
      const dir = rotation(u, v, w) as 'forward' | 'reverse';
      const target = (dir === 'forward' ? 1 : -1) * rated;
      if (m.state !== 'running' || Math.sign(m.rpm) !== Math.sign(target)) {
        if (m.state !== 'starting') this.note(`${id} starting (${dir})${m.connection === 'low' ? ', windings at reduced voltage (star)' : ''}.`);
        m.state = 'starting';
        m.direction = dir;
        m.amps = startAmps;
        const stepRpm = (rated * ms) / accel;
        m.rpm = target > m.rpm ? Math.min(target, m.rpm + stepRpm) : Math.max(target, m.rpm - stepRpm);
        if (m.rpm === target) {
          m.state = 'running';
          m.amps = runAmps;
          this.note(`${id} running ${dir}: ${Math.round(rated)} rpm, ${runAmps.toFixed(1)} A.`);
          if (m.connection === 'high') this.note(`${id} WARNING: windings over-voltage (connected in delta for a star rating). Current is far too high.`);
        }
      } else m.amps = runAmps;
    } else if (distinct.size === 2) {
      if (m.state === 'running' || m.state === 'starting' || m.state === 'single-phasing') {
        if (m.state !== 'single-phasing') this.note(`${id} has lost a phase: still turning on two phases, current is high.`);
        m.state = 'single-phasing';
        m.amps = SINGLE_PHASING_MULTIPLE * flc;
        m.rpm = Math.sign(m.rpm || 1) * rated * 0.95;
      } else {
        if (m.state !== 'stalled') this.note(`${id} hums but will not turn: only two phases.`);
        m.state = 'stalled';
        m.amps = STALL_TWO_PHASE_MULTIPLE * flc;
        m.rpm = 0;
      }
    } else {
      m.amps = 0;
      if (Math.abs(m.rpm) > 5) {
        if (m.state !== 'coasting') this.note(`${id} supply off: coasting to a stop.`);
        m.state = 'coasting';
        m.rpm *= Math.exp(-ms / 1500);
      } else if (prev !== 'stopped') {
        m.rpm = 0;
        m.state = 'stopped';
        m.direction = null;
        this.note(`${id} stopped.`);
      }
    }
  }

  // ---------------- measurements and status ----------------

  private get a(): Analysis {
    if (!this.cache) this.solve(true);
    return this.cache!;
  }

  nodeOf(term: string): string {
    return this.a.uf.find(term);
  }

  potAt(term: string): Pot | undefined {
    return this.a.pots.get(this.a.uf.find(term));
  }

  voltage(a: string, b: string) {
    return voltageBetween(this.potAt(a), this.potAt(b));
  }

  isLive(term: string): boolean {
    const p = this.potAt(term);
    return !!p && (Math.hypot(p.re, p.im) >= LIVE_V || Math.abs(p.dc) >= LIVE_V);
  }

  /**
   * Resistance between two terminals as an ohmmeter would read it, with loads as resistors.
   * Returns live: true if any conductor reachable from the probes is live (an unsafe test).
   */
  resistance(a: string, b: string): { ohms: number | null; live: boolean } {
    const an = this.a;
    const ra = an.uf.find(a);
    const rb = an.uf.find(b);
    const edges = this.loads()
      .map(([x, y, ohm]) => [an.uf.find(x), an.uf.find(y), 1 / ohm] as [string, string, number])
      .filter(([x, y]) => x !== y);
    const adj = new Map<string, string[]>();
    for (const [x, y] of edges) {
      adj.set(x, [...(adj.get(x) ?? []), y]);
      adj.set(y, [...(adj.get(y) ?? []), x]);
    }
    // Search outward from the probes. Supply-held nodes (such as PE) are reached but not passed through.
    const held = (r: string) => an.nodeSrc.has(r);
    const comp = new Set([ra, rb]);
    const stack = [ra, rb].filter((r) => !held(r));
    while (stack.length) {
      const n = stack.pop()!;
      for (const m of adj.get(n) ?? []) if (!comp.has(m)) {
        comp.add(m);
        if (!held(m)) stack.push(m);
      }
    }
    // Live means energised now, or still connected to a supply conductor (N and 0 V included). Earth alone is fine.
    const isLiveNode = (r: string) => {
      const p = an.pots.get(r);
      if (p && (Math.hypot(p.re, p.im) >= LIVE_V || Math.abs(p.dc) >= LIVE_V)) return true;
      return (an.nodeSrc.get(r) ?? []).some((s) => s !== 'PE');
    };
    if ([...comp].some(isLiveNode)) return { ohms: null, live: true };
    if (ra === rb) return { ohms: 0, live: false };
    // Component of ra only (through loads).
    const compA = new Set([ra]);
    const st = [ra];
    while (st.length) {
      const n = st.pop()!;
      for (const m of adj.get(n) ?? []) if (!compA.has(m)) {
        compA.add(m);
        if (m !== rb && !held(m)) st.push(m);
      }
    }
    if (!compA.has(rb)) return { ohms: null, live: false };
    const nodes = [...compA].filter((n) => n !== rb);
    const idx = new Map(nodes.map((n, i) => [n, i]));
    const A = nodes.map(() => nodes.map(() => 0));
    const B = nodes.map((n) => [n === ra ? 1 : 0]);
    for (const [x, y, g] of edges) {
      if (!compA.has(x) || !compA.has(y)) continue;
      for (const [p, q] of [
        [x, y],
        [y, x],
      ]) {
        const i = idx.get(p);
        if (i === undefined) continue;
        A[i][i] += g;
        const j = idx.get(q);
        if (j !== undefined) A[i][j] -= g;
      }
    }
    const sol = solveLinear(A, B);
    return { ohms: sol ? sol[idx.get(ra)!][0] : null, live: false };
  }

  /**
   * Current through an overload feeding this motor's U1/V1/W1.
   * A 6-terminal motor running in delta through a delta contactor (no links in its terminal box) is the star-delta case:
   * the overload is in the winding circuit and carries line current ÷ √3. Otherwise it carries line current.
   */
  private overloadAmps(motorId: string): number {
    const p = this.parts.get(motorId)!;
    const amps = p.motor.amps;
    if (p.def.type !== 'motor6') return amps;
    const own = (ref: string) => ref.startsWith(`${motorId}:`);
    const boxLinks = this.wires.some((w) => own(w.a) && own(w.b));
    const n = (t: string) => this.nodeOf(key(motorId, t));
    const star = n('U2') === n('V2') && n('V2') === n('W2');
    return !boxLinks && !star ? amps / Math.sqrt(3) : amps;
  }

  /** A soft starter whose outputs feed this motor's U1/V1/W1. */
  private softStarterFor(motorId: string): Runtime | null {
    const ins = ['U1', 'V1', 'W1'].map((t) => this.nodeOf(key(motorId, t))).sort().join('|');
    for (const [id, p] of this.parts) {
      if (p.def.type !== 'softstart') continue;
      const outs = ['2T1', '4T2', '6T3'].map((t) => this.nodeOf(key(id, t))).sort().join('|');
      if (outs === ins) return p;
    }
    return null;
  }

  /** The motor whose U1/V1/W1 are on the same nodes as this overload's 2/4/6 (any order). */
  motorFedBy(overloadId: string): string | null {
    const outs = ['2', '4', '6'].map((t) => this.nodeOf(key(overloadId, t))).sort().join('|');
    for (const [id, p] of this.parts) {
      if (!isMotor(p.def.type)) continue;
      const ins = ['U1', 'V1', 'W1'].map((t) => this.nodeOf(key(id, t))).sort().join('|');
      if (ins === outs && new Set(outs.split('|')).size === 3) return id;
    }
    return null;
  }

  /** Engineering value for an analog input or trip amplifier at a given current. */
  engValue(id: string, mA: number): number {
    const p = this.parts.get(id)!;
    const lo = p.config?.rangeLo ?? p.def.params?.rangeLo ?? 0;
    const hi = p.config?.rangeHi ?? p.def.params?.rangeHi ?? 100;
    return lo + ((mA - 4) / 16) * (hi - lo);
  }

  status(id: string): PartStatus {
    const p = this.parts.get(id);
    // An unknown part (e.g. a check written for another circuit) has no state rather than crashing the page.
    if (!p) return { id, type: 'resistor', label: id };
    const s: PartStatus = { id, type: p.def.type, label: p.def.label, params: p.def.params };
    if (isMotor(p.def.type)) s.tempC = Math.round(p.wtemp);
    switch (p.def.type) {
      case 'isolator3':
        s.on = p.on;
        s.locked = p.locked;
        break;
      case 'mpcb3':
      case 'mcb2':
      case 'mcb3':
      case 'rcd2':
        s.on = p.on && !p.tripped;
        s.tripped = p.tripped;
        s.amps = Math.round(p.amps * 10) / 10;
        s.leakMA = Math.round(p.leak * 10) / 10;
        s.tripCause = p.tripCause || undefined;
        s.thermalPct = Math.round(p.heat * 100);
        break;
      case 'heater': {
        const vv = this.voltage(key(id, 'L'), key(id, 'N')).ac;
        s.watts = Math.round((vv * vv) / (p.def.params?.ohms ?? 26.45));
        s.on = vv >= 100;
        break;
      }
      case 'vfd': {
        const q = this.vfdPrm(p);
        s.on = p.psuOn;
        s.energised = p.drv.output;
        s.tripped = !!p.drv.fault;
        s.tripCause = p.drv.fault ?? undefined;
        s.hz = Math.round(p.drv.freq * 10) / 10;
        s.amps = Math.round(p.drv.current * 10) / 10;
        s.dcBus = Math.round(p.drv.dcBus);
        s.pv = Math.round(p.drv.pv * 100) / 100;
        s.mode = !p.psuOn ? 'OFF' : p.drv.fault ? 'FAULT' : p.drv.output ? (Math.abs(this.vfdTarget(p) - p.drv.freq) > 0.3 ? 'RAMP' : 'RUN') : 'READY';
        s.value = q.refSource === 'PID' ? q.setpoint : undefined;
        break;
      }
      case 'pot':
        s.value = p.value;
        break;
      case 'ptcrelay':
        s.energised = p.energised;
        s.tripped = p.tripped;
        s.tripCause = p.tripCause || undefined;
        {
          const r = this.ptcSensorOhms(id);
          s.ohms = r === null ? undefined : Math.round(r);
        }
        break;
      case 'psu24':
        s.psuOn = p.psuOn && !p.tripped;
        s.tripped = p.tripped;
        break;
      case 'contactor':
        s.energised = p.energised;
        s.burnt = p.burnt;
        break;
      case 'overload':
        s.tripped = p.tripped;
        s.thermalPct = Math.min(100, Math.round((p.thermal / OL_TRIP) * 100));
        break;
      case 'pb_no':
      case 'pb_nc':
        s.pressed = p.pressed;
        break;
      case 'sw_no':
        s.on = p.on;
        break;
      case 'lamp24': {
        const vv = this.voltage(key(id, 'X1'), key(id, 'X2'));
        s.lit = !p.burnt && !this.coilOpen(id) && Math.abs(vv.dc) >= PICK_UP_V;
        s.burnt = p.burnt;
        break;
      }
      case 'tx2w':
        s.value = round2(p.value);
        s.unit = p.def.params?.unit;
        s.rangeLo = p.def.params?.rangeLo;
        s.rangeHi = p.def.params?.rangeHi;
        s.mA = round2(p.loopA * 1000);
        break;
      case 'ai':
      case 'trip': {
        const mA = (this.voltage(key(id, '+'), key(id, '-')).dc / AI_OHMS) * 1000;
        s.mA = round2(mA);
        s.raw = rawCount(mA);
        s.eng = round2(this.engValue(id, mA));
        s.unit = p.def.params?.unit;
        s.rangeLo = p.config?.rangeLo ?? p.def.params?.rangeLo;
        s.rangeHi = p.config?.rangeHi ?? p.def.params?.rangeHi;
        s.signal = signalStatus(mA);
        if (p.def.type === 'trip') s.relays = { ...p.relays };
        break;
      }
      case 'prox_pnp':
      case 'prox_npn':
        s.value = p.value;
        s.output = p.energised;
        break;
      case 'di':
        s.inputs = Object.fromEntries(['I0', 'I1'].map((t) => [t, Math.abs(this.voltage(key(id, t), key(id, 'M')).dc) >= DI_ON_V]));
        break;
      case 'timer':
        s.energised = p.energised;
        s.elapsedMs = p.elapsed;
        s.done = p.done;
        break;
      case 'softstart':
        s.energised = p.energised;
        s.mode = p.ssFault ? 'FAULT: phase loss' : p.energised ? 'RUN' : 'OFF';
        break;
      case 'motor6':
      case 'motor3':
        s.motor = { ...p.motor, rpm: Math.round(p.motor.rpm), amps: Math.round(p.motor.amps * 10) / 10 };
        break;
    }
    return s;
  }

  allStatus(): PartStatus[] {
    return [...this.parts.keys()].map((id) => this.status(id));
  }

  private note(text: string) {
    this.log.push({ t: this.t, text });
    if (this.log.length > 300) this.log.shift();
  }

  /** A fresh copy with the same wiring and faults, for running checks without touching the learner's circuit. */
  clone(): Circuit {
    return new Circuit(this.def, this.faults.filter((f) => f.kind !== 'wire-moved'), this.wires);
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function classifyPhase(p: Pot): PhaseName | null {
  if (p.dc !== 0 || Math.hypot(p.re, p.im) < 150) return null;
  for (const s of ['L1', 'L2', 'L3'] as PhaseName[]) {
    const sp = SOURCE_POT[s];
    if (Math.hypot(p.re - sp.re, p.im - sp.im) < 60) return s;
  }
  return null;
}

export function voltageBetween(pa: Pot | undefined, pb: Pot | undefined): { ac: number; dc: number; floating: boolean } {
  if (!pa || !pb) return { ac: 0, dc: 0, floating: true };
  return { ac: Math.hypot(pa.re - pb.re, pa.im - pb.im), dc: pa.dc - pb.dc, floating: false };
}
