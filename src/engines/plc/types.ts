/** A small IEC 61131-3 style PLC: ladder rungs, a process image, timers, counters and forcing. */
export type DataType = 'BOOL' | 'INT' | 'REAL';
export interface TagDef {
  name: string;
  /** I0.0 inputs, Q0.0 outputs, M0.0 memory bits, IW64 analog inputs, MW10 / MD20 memory words. */
  address: string;
  type: DataType;
  comment?: string;
}
export type Operand = number | string;
export type CmpOp = '>' | '>=' | '<' | '<=' | '==' | '<>';
export type ContactKind = 'NO' | 'NC' | 'P' | 'N' | 'CMP';
export interface Contact {
  kind: ContactKind;
  /** Tag name, an address, or a timer/counter member such as T1.Q or C1.CV. */
  tag: string;
  op?: CmpOp;
  value?: Operand;
}
export type Output =
  | { kind: 'COIL' | 'SET' | 'RESET'; tag: string }
  | { kind: 'TON' | 'TOF' | 'TP'; tag: string; pt: number }
  | { kind: 'CTU'; tag: string; pv: number; reset?: string }
  | { kind: 'MOVE'; src: Operand; dst: string }
  | { kind: 'MATH'; op: '+' | '-' | '*' | '/'; a: Operand; b: Operand; dst: string };
/** A rung: blocks in series; each block is a set of parallel branches; each branch is contacts in series. */
export interface Rung {
  id: string;
  comment?: string;
  blocks: Contact[][][];
  outputs: Output[];
}
export interface Program {
  tags: TagDef[];
  rungs: Rung[];
}
export type Value = boolean | number;

/** What the editor shows when monitoring: power after each contact, and the rung result. */
export interface RungMonitor {
  power: boolean;
  /** [block][branch][contact] → is the contact closed (TRUE) and power flows through it. */
  flow: boolean[][][];
  closed: boolean[][][];
}
