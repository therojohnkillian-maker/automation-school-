import { describe, expect, it } from 'vitest';
import { Plc, validate } from '../../src/engines/plc/plc';
import { PlcSim } from '../../src/engines/plc/sim';
import type { Program } from '../../src/engines/plc/types';

const motor: Program = {
  tags: [
    { name: 'START', address: 'I0.0', type: 'BOOL' },
    { name: 'STOP', address: 'I0.1', type: 'BOOL' },
    { name: 'OL_OK', address: 'I0.2', type: 'BOOL' },
    { name: 'KM1', address: 'Q0.0', type: 'BOOL' },
    { name: 'RUN_LAMP', address: 'Q0.1', type: 'BOOL' },
    { name: 'FAULT_LAMP', address: 'Q0.2', type: 'BOOL' },
  ],
  rungs: [
    { id: 'R1', blocks: [[[{ kind: 'NO', tag: 'START' }], [{ kind: 'NO', tag: 'KM1' }]], [[{ kind: 'NO', tag: 'STOP' }]], [[{ kind: 'NO', tag: 'OL_OK' }]]], outputs: [{ kind: 'COIL', tag: 'KM1' }] },
    { id: 'R2', blocks: [[[{ kind: 'NO', tag: 'KM1' }]]], outputs: [{ kind: 'COIL', tag: 'RUN_LAMP' }] },
    { id: 'R3', blocks: [[[{ kind: 'NC', tag: 'OL_OK' }]]], outputs: [{ kind: 'COIL', tag: 'FAULT_LAMP' }] },
  ],
};
const tap = (s: PlcSim, c: string) => {
  s.command({ kind: 'press', control: c });
  s.step(200);
  s.command({ kind: 'release', control: c });
  s.step(200);
};

describe('PLC scan and ladder logic', () => {
  it('start/stop with seal-in, NC-wired STOP examined with a NO contact, overload, no auto restart', () => {
    const s = new PlcSim('motor-station', motor);
    s.step(100);
    expect(s.machine.on('Q0.0')).toBe(false);
    tap(s, 'START');
    expect(s.machine.on('Q0.0')).toBe(true);
    expect(s.machine.on('Q0.1')).toBe(true);
    tap(s, 'STOP');
    expect(s.machine.on('Q0.0')).toBe(false);
    tap(s, 'START');
    s.command({ kind: 'toggle', control: 'OL' });
    s.step(100);
    expect(s.machine.on('Q0.0')).toBe(false);
    expect(s.machine.on('Q0.2')).toBe(true);
    s.command({ kind: 'toggle', control: 'OL' });
    s.step(100);
    expect(s.machine.on('Q0.0')).toBe(false);
  });
  it('a broken STOP wire (input FALSE) stops the motor: the NC wiring is fail-safe', () => {
    const s = new PlcSim('motor-station', motor, [{ id: 'f', kind: 'input-stuck', address: 'I0.1', value: false, report: '' }]);
    tap(s, 'START');
    expect(s.machine.on('Q0.0')).toBe(false);
  });
  it('STOP mode turns outputs off; forcing an output drives it, and is reported', () => {
    const s = new PlcSim('motor-station', motor);
    tap(s, 'START');
    s.plc.setRunning(false);
    s.step(20);
    expect(s.machine.on('Q0.0')).toBe(false);
    s.plc.force('Q0.1', true);
    s.step(20);
    expect(s.machine.on('Q0.1')).toBe(true);
  });
  it('TON, TOF, TP and CTU with reset', () => {
    const p: Program = {
      tags: [{ name: 'A', address: 'I0.0', type: 'BOOL' }, { name: 'R', address: 'I0.1', type: 'BOOL' }, { name: 'Q1', address: 'Q0.0', type: 'BOOL' }],
      rungs: [
        { id: 'a', blocks: [[[{ kind: 'NO', tag: 'A' }]]], outputs: [{ kind: 'TON', tag: 'T1', pt: 1000 }, { kind: 'TOF', tag: 'T2', pt: 500 }, { kind: 'TP', tag: 'T3', pt: 300 }, { kind: 'CTU', tag: 'C1', pv: 3, reset: 'R' }] },
      ],
    };
    const plc = new Plc(p);
    plc.setRunning(true);
    const scan = (a: boolean, r = false, n = 1) => {
      for (let i = 0; i < n; i++) plc.scan({ 'I0.0': a, 'I0.1': r });
    };
    scan(true, false, 50);
    expect(plc.read('T1.Q')).toBe(false);
    expect(plc.read('T2.Q')).toBe(true);
    expect(plc.read('T3.Q')).toBe(false);
    scan(true, false, 60);
    expect(plc.read('T1.Q')).toBe(true);
    scan(false, false, 30);
    expect(plc.read('T1.Q')).toBe(false);
    expect(plc.read('T2.Q')).toBe(true);
    scan(false, false, 30);
    expect(plc.read('T2.Q')).toBe(false);
    for (let i = 0; i < 3; i++) {
      scan(true);
      scan(false);
    }
    expect(plc.read('C1.CV')).toBe(4);
    expect(plc.read('C1.Q')).toBe(true);
    scan(false, true);
    expect(plc.read('C1.CV')).toBe(0);
  });
  it('compare and math scale an analog input', () => {
    const p: Program = {
      tags: [{ name: 'RAW', address: 'IW64', type: 'INT' }, { name: 'PCT', address: 'MD10', type: 'REAL' }, { name: 'HI', address: 'Q0.0', type: 'BOOL' }],
      rungs: [
        { id: 'a', blocks: [], outputs: [{ kind: 'MATH', op: '/', a: 'RAW', b: 276.48, dst: 'PCT' }] },
        { id: 'b', blocks: [[[{ kind: 'CMP', tag: 'PCT', op: '>', value: 80 }]]], outputs: [{ kind: 'COIL', tag: 'HI' }] },
      ],
    };
    const plc = new Plc(p);
    plc.setRunning(true);
    plc.scan({ IW64: 13824 });
    expect(plc.read('PCT')).toBeCloseTo(50);
    expect(plc.read('HI')).toBe(false);
    plc.scan({ IW64: 24000 });
    expect(plc.read('HI')).toBe(true);
  });
  it('flags a double coil', () => {
    expect(validate({ ...motor, rungs: [...motor.rungs, { id: 'R9', blocks: [], outputs: [{ kind: 'COIL', tag: 'KM1' }] }] })[0]).toMatch(/double coil/);
  });
});
