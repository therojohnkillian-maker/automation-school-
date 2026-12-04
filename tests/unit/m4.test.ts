import { describe, expect, it } from 'vitest';
import ocJson from '../../content/circuits/m4-overcurrent.json';
import rcdJson from '../../content/circuits/m4-rcd.json';
import mpJson from '../../content/circuits/m4-motor-prot.json';
import { Circuit, ptcOhms } from '../../src/engines/wiring/circuit';
import type { CircuitJson, FaultJson } from '../../src/engines/wiring/types';

const oc = ocJson as unknown as CircuitJson;
const rcd = rcdJson as unknown as CircuitJson;
const mp = mpJson as unknown as CircuitJson;
const run = (c: Circuit, ms: number) => {
  for (let t = 0; t < ms; t += 10) c.step(10);
};
const set = (part: string, param: string, value: number | string): FaultJson => ({ id: 'x', kind: 'setting', part, param, value, report: '' });

describe('M4 overcurrent: MCB curves and discrimination', () => {
  it('a C10 MCB starts the 2.2 kW motor; the heater draws about 13 A on its B16', () => {
    const c = new Circuit(oc);
    c.command({ kind: 'switch', part: 'S1', on: true });
    run(c, 3000);
    expect(c.status('M1').motor!.state).toBe('running');
    expect(c.status('F2').tripped).toBe(false);
    expect(c.status('F1').amps).toBeCloseTo(13.1, 0);
    expect(c.status('F0').amps).toBeGreaterThan(13);
  });
  it('a type B 6 A MCB trips instantly on the motor starting current (nuisance tripping)', () => {
    const c = new Circuit(oc, [set('F2', 'curve', 'B'), set('F2', 'rating', 6)]);
    c.command({ kind: 'switch', part: 'S1', on: true });
    run(c, 500);
    expect(c.status('F2').tripped).toBe(true);
    expect(c.status('F2').tripCause).toMatch(/magnetic/);
  });
  it('a jammed pump trips the C10 thermally, not instantly', () => {
    const c = new Circuit(oc, [set('M1', 'jammed', 1)]);
    c.command({ kind: 'switch', part: 'S1', on: true });
    run(c, 2000);
    expect(c.status('F2').tripped).toBe(false);
    run(c, 60000);
    expect(c.status('F2').tripped).toBe(true);
    expect(c.status('F2').tripCause).toMatch(/thermal/);
  });
  it('a short in the heater trips F1, not the main breaker F0 (discrimination)', () => {
    const c = new Circuit(oc, [{ id: 's', kind: 'extra-wire', a: 'H1:L', b: 'H1:N', report: '' }]);
    expect(c.status('F1').tripped).toBe(true);
    expect(c.status('F0').tripped).toBe(false);
  });
});

describe('M4 RCD and earthing', () => {
  it('healthy: no residual current, and the test button trips it', () => {
    const c = new Circuit(rcd);
    run(c, 100);
    expect(c.status('Q1').tripped).toBe(false);
    expect(c.status('Q1').leakMA).toBeLessThan(1);
    c.command({ kind: 'trip-test', part: 'Q1' });
    expect(c.status('Q1').tripped).toBe(true);
  });
  it('an insulation fault to an earthed frame trips the RCD', () => {
    const c = new Circuit(rcd, [{ id: 'f', kind: 'insulation', part: 'H1', megohms: 0.002, report: '' }]);
    run(c, 100);
    expect(c.status('Q1').tripped).toBe(true);
    expect(c.status('Q1').tripCause).toMatch(/earth leakage/);
  });
  it('with the earth wire broken the fault does not trip, and the frame is live', () => {
    const c = new Circuit(rcd, [{ id: 'f', kind: 'insulation', part: 'H2', megohms: 0.002, report: '' }, { id: 'g', kind: 'wire-open', wire: 'e2', report: '' }]);
    run(c, 100);
    expect(c.status('Q1').tripped).toBe(false);
    expect(c.voltage('H2:PE', 'SUP:PE').ac).toBeGreaterThan(200);
  });
  it('a neutral that bypasses the RCD makes it trip as soon as the load runs', () => {
    const c = new Circuit(rcd, [{ id: 'n', kind: 'wire-moved', wire: 'a4', end: 'a', to: 'SUP:N', report: '' }]);
    run(c, 100);
    expect(c.status('Q1').tripped).toBe(true);
  });
  it('a faulty RCD does not trip on test', () => {
    const c = new Circuit(rcd, [set('Q1', 'stuck', 1)]);
    c.command({ kind: 'trip-test', part: 'Q1' });
    expect(c.status('Q1').tripped).toBe(false);
  });
});

describe('M4 motor protection: overload and thermistors', () => {
  const start = (c: Circuit) => {
    c.command({ kind: 'press', part: 'S1' });
    run(c, 200);
    c.command({ kind: 'release', part: 'S1' });
  };
  it('PTC curve rises steeply above the response temperature', () => {
    expect(ptcOhms(100)).toBe(250);
    expect(ptcOhms(150)).toBeCloseTo(4000, -1);
    expect(ptcOhms(155)).toBeGreaterThan(5000);
  });
  it('runs at full load with the winding about 120 °C and no trips', () => {
    const c = new Circuit(mp);
    start(c);
    run(c, 200000);
    expect(c.status('M1').motor!.state).toBe('running');
    expect(c.status('M1').tempC).toBeGreaterThan(110);
    expect(c.status('M1').tempC).toBeLessThan(125);
    expect(c.status('F3').tripped).toBe(false);
    expect(c.status('F2').tripped).toBe(false);
  });
  it('blocked cooling: the overload sees normal current, the thermistor relay stops the motor; no reset until it cools', () => {
    const c = new Circuit(mp, [set('M1', 'cooling', 2.5)]);
    start(c);
    for (let t = 0; t < 90000 && !c.status('F3').tripped; t += 10) c.step(10);
    expect(c.status('M1').tempC).toBeGreaterThan(140);
    run(c, 100);
    expect(c.status('F2').tripped).toBe(false);
    expect(c.status('F3').tripped).toBe(true);
    expect(c.status('F3').tripCause).toMatch(/too hot/);
    expect(c.status('KM1').energised).toBe(false);
    expect(c.status('H1').lit).toBe(true);
    c.command({ kind: 'reset', part: 'F3' });
    expect(c.status('F3').tripped).toBe(true);
    run(c, 120000);
    c.command({ kind: 'reset', part: 'F3' });
    expect(c.status('F3').tripped).toBe(false);
    expect(c.status('KM1').energised).toBe(false); // no automatic restart
  });
  it('a broken sensor wire trips the relay at once (fail-safe)', () => {
    const c = new Circuit(mp, [{ id: 'w', kind: 'wire-open', wire: 't1', report: '' }]);
    run(c, 100);
    expect(c.status('F3').tripped).toBe(true);
    start(c);
    run(c, 500);
    expect(c.status('KM1').energised).toBe(false);
  });
  it('a jam trips the class 10 overload in well under 30 s; set to 10 A it takes far longer', () => {
    const c = new Circuit(mp, [set('M1', 'jammed', 1)]);
    start(c);
    run(c, 25000);
    expect(c.status('F2').tripped).toBe(true);
    const d = new Circuit(mp, [set('M1', 'jammed', 1), set('F2', 'setting', 10)]);
    start(d);
    run(d, 25000);
    expect(d.status('F2').tripped).toBe(false);
  });
});
