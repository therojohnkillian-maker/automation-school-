import { describe, expect, it } from 'vitest';
import basicJson from '../../content/circuits/m5-vfd-basic.json';
import ctlJson from '../../content/circuits/m5-vfd-control.json';
import pidJson from '../../content/circuits/m5-vfd-pid.json';
import { Circuit } from '../../src/engines/wiring/circuit';
import type { CircuitJson, FaultJson } from '../../src/engines/wiring/types';

const basic = basicJson as unknown as CircuitJson;
const ctl = ctlJson as unknown as CircuitJson;
const pid = pidJson as unknown as CircuitJson;
const run = (c: Circuit, ms: number) => {
  for (let t = 0; t < ms; t += 10) c.step(10);
};
const set = (part: string, param: string, value: number | string): FaultJson => ({ id: 'x', kind: 'setting', part, param, value, report: '' });

describe('M5 drive basics (keypad)', () => {
  it('ramps to 50 Hz, the motor follows at rated speed and FLC-ish current, then ramps down without a trip', () => {
    const c = new Circuit(basic);
    expect(c.status('T1').mode).toBe('READY');
    c.command({ kind: 'switch', part: 'T1', on: true });
    run(c, 5000);
    expect(c.status('T1').hz).toBeGreaterThan(20);
    expect(c.status('T1').hz).toBeLessThan(30);
    run(c, 10000);
    expect(c.status('T1').hz).toBe(50);
    expect(c.status('M1').motor!).toMatchObject({ state: 'running', rpm: 1430, direction: 'forward' });
    expect(c.status('T1').amps).toBeGreaterThan(3.5);
    expect(c.status('T1').amps).toBeLessThan(4.7);
    c.command({ kind: 'set', part: 'T1', value: 25 });
    run(c, 12000);
    expect(c.status('M1').motor!.rpm).toBe(715);
    c.command({ kind: 'switch', part: 'T1', on: false });
    run(c, 15000);
    expect(c.status('T1').tripped).toBe(false);
    expect(c.status('T1').mode).toBe('READY');
  });
  it('acceleration too short on a heavy fan: overcurrent trip', () => {
    const c = new Circuit(basic, [set('T1', 'accelS', 2)]);
    c.command({ kind: 'switch', part: 'T1', on: true });
    run(c, 3000);
    expect(c.status('T1').tripCause).toMatch(/overcurrent/);
  });
  it('deceleration too short: DC bus overvoltage trip; a braking resistor or coast stop avoids it', () => {
    for (const [faults, trips] of [[[set('T1', 'decelS', 5)], true], [[set('T1', 'decelS', 5), set('T1', 'brakingResistor', 1)], false], [[set('T1', 'decelS', 5), set('T1', 'stopMode', 'coast')], false]] as const) {
      const c = new Circuit(basic, [...faults]);
      c.command({ kind: 'switch', part: 'T1', on: true });
      run(c, 20000);
      c.command({ kind: 'switch', part: 'T1', on: false });
      run(c, 8000);
      expect(!!c.status('T1').tripped, JSON.stringify(faults)).toBe(trips);
      if (trips) expect(c.status('T1').tripCause).toMatch(/overvoltage/);
    }
  });
  it('motor current set too low in the drive: motor overload trip in normal running', () => {
    const c = new Circuit(basic, [set('T1', 'motorAmps', 2)]);
    c.command({ kind: 'switch', part: 'T1', on: true });
    run(c, 90000);
    expect(c.status('T1').tripCause).toMatch(/motor overload/);
  });
  it('a motor wire missing: output phase loss; a missing supply phase: input phase loss', () => {
    const a = new Circuit(basic, [{ id: 'w', kind: 'wire-open', wire: 'p9', report: '' }]);
    a.command({ kind: 'switch', part: 'T1', on: true });
    run(a, 500);
    expect(a.status('T1').tripCause).toMatch(/output phase loss/);
    const b = new Circuit(basic, [{ id: 'q', kind: 'contact-open', part: 'Q1', a: '5', b: '6', report: '' }]);
    expect(b.status('T1').on).toBe(true);
    b.command({ kind: 'switch', part: 'T1', on: true });
    run(b, 5000);
    expect(b.status('T1').tripCause).toMatch(/input phase loss/);
  });
  it('two motor wires swapped: the motor runs in reverse', () => {
    const c = new Circuit(basic, [{ id: 'm', kind: 'wire-moved', wire: 'p7', end: 'b', to: 'M1:V1', report: '' }, { id: 'n', kind: 'wire-moved', wire: 'p8', end: 'b', to: 'M1:U1', report: '' }]);
    c.command({ kind: 'switch', part: 'T1', on: true });
    run(c, 15000);
    expect(c.status('M1').motor!.direction).toBe('reverse');
  });
});

describe('M5 terminal control', () => {
  it('run switch, speed pot (10–50 Hz), reverse, run lamp', () => {
    const c = new Circuit(ctl);
    expect(c.voltage('T1:AI1', 'T1:AGND').dc).toBeCloseTo(5, 0); // slightly under 5 V: the input loads the pot
    c.command({ kind: 'switch', part: 'S1', on: true });
    run(c, 6000);
    expect(c.status('T1').hz).toBeGreaterThan(29);
    expect(c.status('T1').hz).toBeLessThan(31);
    expect(c.status('H1').lit).toBe(true);
    c.command({ kind: 'set', part: 'P1', value: 100 });
    run(c, 4000);
    expect(c.status('T1').hz).toBe(50);
    c.command({ kind: 'switch', part: 'S2', on: true });
    run(c, 25000);
    expect(c.status('T1').hz).toBe(-50);
    expect(c.status('M1').motor!.direction).toBe('reverse');
    c.command({ kind: 'switch', part: 'S1', on: false });
    run(c, 12000);
    expect(c.status('H1').lit).toBe(false);
  });
  it('a broken wiper wire leaves the drive at minimum speed; the fault lamp lights on a trip', () => {
    const c = new Circuit(ctl, [{ id: 'w', kind: 'wire-open', wire: 'c6', report: '' }]);
    c.command({ kind: 'switch', part: 'S1', on: true });
    run(c, 6000);
    expect(c.status('T1').hz).toBe(10);
    const d = new Circuit(ctl, [set('M1', 'jammed', 1)]);
    d.command({ kind: 'switch', part: 'S1', on: true });
    run(d, 500);
    expect(d.status('T1').tripped).toBe(true);
    expect(d.status('H2').lit).toBe(true);
  });
});

describe('M5 PID pump', () => {
  it('holds 4 bar, and follows a change in demand by changing speed', () => {
    const c = new Circuit(pid);
    c.command({ kind: 'switch', part: 'S1', on: true });
    run(c, 30000);
    expect(c.status('T1').pv).toBeGreaterThan(3.8);
    expect(c.status('T1').pv).toBeLessThan(4.2);
    const hz1 = c.status('T1').hz!;
    expect(hz1).toBeGreaterThan(38);
    expect(hz1).toBeLessThan(44);
    c.command({ kind: 'setting', part: 'T1', param: 'demand', value: 1 });
    run(c, 30000);
    expect(c.status('T1').pv).toBeGreaterThan(3.8);
    expect(c.status('T1').hz!).toBeGreaterThan(hz1 + 4);
  });
  it('a broken transmitter wire: AI2 signal loss fault', () => {
    const c = new Circuit(pid, [{ id: 'w', kind: 'wire-open', wire: 'c5', report: '' }]);
    c.command({ kind: 'switch', part: 'S1', on: true });
    run(c, 500);
    expect(c.status('T1').tripCause).toMatch(/AI2 signal lost/);
  });
  it('AI2 range set wrong (16 bar): the real pressure settles well below the setpoint', () => {
    const c = new Circuit(pid, [set('T1', 'ai2Max', 16)]);
    c.command({ kind: 'switch', part: 'S1', on: true });
    run(c, 30000);
    expect(c.status('PT1').value!).toBeLessThan(3);
    expect(c.status('T1').pv).toBeGreaterThan(3.8);
  });
});
