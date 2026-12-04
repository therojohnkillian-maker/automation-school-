/** Data shapes for circuits. Circuits are content (JSON), the engine never hard-codes a circuit. */

export type PartType =
  | 'supply3'
  | 'isolator3'
  | 'mpcb3'
  | 'mcb2'
  | 'psu24'
  | 'contactor'
  | 'overload'
  | 'pb_no'
  | 'pb_nc'
  | 'lamp24'
  | 'motor3'
  | 'resistor'
  | 'sw_no'
  | 'tstrip'
  | 'tx2w'
  | 'ai'
  | 'trip'
  | 'prox_pnp'
  | 'prox_npn'
  | 'di'
  | 'motor6'
  | 'timer'
  | 'softstart'
  | 'mcb3'
  | 'rcd2'
  | 'heater'
  | 'ptcrelay'
  | 'vfd'
  | 'pot';

export interface PartJson {
  id: string;
  type: PartType;
  /** Shown on the drawing, e.g. "KM1 Main contactor". */
  label: string;
  /** Where each terminal is drawn. Terminals without a position exist but cannot be wired. */
  pins: Record<string, [number, number]>;
  labelAt?: [number, number];
  params?: {
    kW?: number;
    volts?: number;
    efficiency?: number;
    powerFactor?: number;
    poles?: number;
    hz?: number;
    ratedRpm?: number;
    windingOhms?: number;
    /** Overload current setting in amps. */
    setting?: number;
    /** Plant tag shown on isolators, e.g. "P-101 PUMP". */
    tag?: string;
    /** Resistor value in ohms. */
    ohms?: number;
    /** Number of terminals on a terminal strip (named 1..count). */
    count?: number;
    /** Analog range in engineering units (transmitters, analog inputs, trip amplifiers). */
    rangeLo?: number;
    rangeHi?: number;
    unit?: string;
    /** Trip amplifier set points and hysteresis, in engineering units. */
    setHi?: number;
    setLo?: number;
    hyst?: number;
    /** Minimum voltage a loop-powered transmitter needs across its terminals. */
    minVolts?: number;
    /** Rated voltage of one motor winding: 400 for a 400 V Δ / 690 V Y motor, 230 for a 230 V Δ / 400 V Y motor. */
    windingVolts?: number;
    /** Motor insulation resistance to earth, in megohms (healthy default 500). */
    insulationMOhm?: number;
    /** On-delay timer preset, ms. */
    delayMs?: number;
    /** Soft starter current limit (× motor full-load current) and ramp time, ms. */
    currentLimit?: number;
    rampMs?: number;
    /** MCB tripping curve and rated current In (A). */
    curve?: 'B' | 'C' | 'D';
    rating?: number;
    /** RCD rated residual operating current, mA. */
    idn?: number;
    /** RCD mechanism faulty: never trips (1). */
    stuck?: number;
    /** Overload relay trip class (10, 20, 30). */
    tripClass?: number;
    /** Motor fitted with PTC thermistors at T1-T2 (1 = yes). Motor cooling factor (1 = normal, 2 = blocked). */
    ptc?: number;
    cooling?: number;
    /** Driven machine jammed (1); load as a multiple of rated (1 = full load). */
    jammed?: number;
    loadFactor?: number;
    /** VFD parameters (generic names, not a vendor's parameter numbers). */
    motorAmps?: number;
    motorHz?: number;
    motorRpm?: number;
    motorVolts?: number;
    accelS?: number;
    decelS?: number;
    minHz?: number;
    maxHz?: number;
    controlSource?: 'terminal' | 'keypad';
    refSource?: 'AI1' | 'AI2' | 'keypad' | 'PID';
    keypadHz?: number;
    stopMode?: 'ramp' | 'coast';
    brakingResistor?: number;
    setpoint?: number;
    kp?: number;
    ti?: number;
    ai2Max?: number;
    /** The driven load: torque at rated speed (× rated), how it varies with speed, inertia (1 = normal). */
    loadType?: 'constant' | 'variable';
    loadTorque?: number;
    inertia?: number;
    /** PID process: the transmitter the pump pressure is measured with, and the demand (0–1). */
    pidTx?: string;
    demand?: number;
  };
  init?: { on?: boolean; tripped?: boolean; value?: number };
}

export interface WireJson {
  id: string;
  a: string; // "PART:TERMINAL"
  b: string;
  /** Optional y level for the horizontal run of the wire, for a tidy drawing. */
  route?: number;
  /** Optional corner points for a hand-drawn route (content wires only). */
  via?: [number, number][];
}

export interface CircuitJson {
  id: string;
  version: string;
  title: string;
  size: [number, number];
  parts: PartJson[];
  wires: WireJson[];
  /** Free text drawn on the canvas, e.g. "Power circuit". */
  notes?: { at: [number, number]; text: string }[];
  /** Offer the 500 V insulation tester range on the meter for this circuit. */
  irTester?: boolean;
  /** Parts whose on-drawing controls are hidden (e.g. a transmitter driven by a process model). */
  noControls?: string[];
}

export type FaultJson =
  | { id: string; kind: 'wire-open'; wire: string; report: string }
  | { id: string; kind: 'wire-moved'; wire: string; end: 'a' | 'b'; to: string; report: string }
  | { id: string; kind: 'contact-open'; part: string; a: string; b: string; report: string }
  | { id: string; kind: 'contact-closed'; part: string; a: string; b: string; report: string }
  | { id: string; kind: 'coil-open'; part: string; report: string }
  | { id: string; kind: 'load-open'; part: string; report: string }
  | { id: string; kind: 'high-resistance'; wire: string; ohms: number; report: string }
  | { id: string; kind: 'extra-wire'; a: string; b: string; report: string }
  | { id: string; kind: 'tx-failed'; part: string; report: string }
  | { id: string; kind: 'config'; part: string; rangeLo: number; rangeHi: number; report: string }
  | { id: string; kind: 'insulation'; part: string; megohms: number; report: string }
  | { id: string; kind: 'winding-open'; part: string; winding: 'U' | 'V' | 'W'; report: string }
  /** A wrong setting, e.g. an MCB of the wrong curve or an overload set too low. */
  | { id: string; kind: 'setting'; part: string; param: string; value: number | string; more?: Record<string, number | string>; report: string }
  | { id: string; kind: 'labels-swapped'; parts: [string, string]; report: string }
  | { id: string; kind: 'tester-faulty'; report: string };

export type Command =
  | { kind: 'press'; part: string }
  | { kind: 'release'; part: string }
  | { kind: 'switch'; part: string; on: boolean }
  | { kind: 'trip-test'; part: string }
  | { kind: 'reset'; part: string }
  | { kind: 'lock'; part: string }
  | { kind: 'unlock'; part: string }
  | { kind: 'set'; part: string; value: number }
  | { kind: 'config'; part: string; rangeLo: number; rangeHi: number }
  | { kind: 'setting'; part: string; param: string; value: number | string };

export type MotorState = 'stopped' | 'starting' | 'running' | 'stalled' | 'single-phasing' | 'coasting';

export interface PartStatus {
  id: string;
  type: PartType;
  label: string;
  on?: boolean;
  tripped?: boolean;
  locked?: boolean;
  pressed?: boolean;
  energised?: boolean;
  lit?: boolean;
  psuOn?: boolean;
  burnt?: boolean;
  motor?: { state: MotorState; rpm: number; amps: number; direction: 'forward' | 'reverse' | null; connection?: 'correct' | 'low' | 'high' | null };
  thermalPct?: number;
  /** Process value (transmitters) or target present 0/1 (proximity sensors). */
  value?: number;
  /** Analog signals. */
  mA?: number;
  raw?: number;
  eng?: number;
  unit?: string;
  rangeLo?: number;
  rangeHi?: number;
  signal?: string;
  /** Digital input states. */
  inputs?: Record<string, boolean>;
  /** Trip amplifier relays. */
  relays?: { hi: boolean; lo: boolean };
  /** Sensor output switched / LED on. */
  output?: boolean;
  /** Timer: elapsed time and whether the delay has run out. */
  elapsedMs?: number;
  done?: boolean;
  /** Soft starter state text. */
  mode?: string;
  /** Protective devices: current through the device (A), RCD residual current (mA), why it tripped. */
  amps?: number;
  leakMA?: number;
  tripCause?: string;
  /** Live settings (after any 'setting' command). */
  params?: PartJson['params'];
  /** Heater power (W); motor winding temperature (°C); PTC chain resistance (Ω). */
  watts?: number;
  tempC?: number;
  ohms?: number;
  /** VFD: output frequency (Hz), DC bus (V), process value from the PID feedback. */
  hz?: number;
  dcBus?: number;
  pv?: number;
}

export interface LogEntry {
  t: number; // ms of simulated time
  text: string;
}

export interface SafetyEvent {
  t: number;
  critical: boolean;
  text: string;
}
