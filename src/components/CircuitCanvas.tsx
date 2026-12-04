import { useEffect, useRef, useState, type ReactNode, type KeyboardEvent } from 'react';
import type { Circuit } from '../engines/wiring/circuit';
import { terminalsOf } from '../engines/wiring/circuit';
import type { Command, PartJson } from '../engines/wiring/types';

export interface CanvasProps {
  circuit: Circuit;
  /** Bumped by the parent after each change so React redraws. */
  version: number;
  onTerminal?: (ref: string) => void;
  selectedTerminal?: string | null;
  probes?: { red?: string | null; black?: string | null };
  selectedWire?: string | null;
  onWire?: (id: string) => void;
  onCommand?: (cmd: Command) => void;
  controlsEnabled?: boolean;
  showLive?: boolean;
  /** Parts whose control buttons are hidden (e.g. the lab controls isolators elsewhere). */
  hideControlsFor?: string[];
}

type XY = [number, number];
const INK = '#1d2530';
const LIVE_AC = '#b45309';
const LIVE_DC = '#c1121f';

export function CircuitCanvas(props: CanvasProps) {
  const { circuit, onTerminal, selectedTerminal, probes, selectedWire, onWire, showLive } = props;
  const [w, h] = circuit.def.size;
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const wrapRef = useRef<HTMLDivElement>(null);
  // On narrow screens, fitting the whole drawing makes terminals too small to tap: scroll instead.
  useEffect(() => {
    const cw = wrapRef.current?.clientWidth ?? w;
    if (cw < Math.min(w * 0.7, 640)) setZoom(0.85);
  }, [w]);
  const pin = (ref: string): XY | null => {
    const [pid, t] = ref.split(':');
    return circuit.def.parts.find((p) => p.id === pid)?.pins[t] ?? null;
  };

  const wireColour = (a: string) => {
    if (!showLive) return INK;
    const p = circuit.potAt(a);
    if (!p) return INK;
    if (Math.hypot(p.re, p.im) > 12) return LIVE_AC;
    if (Math.abs(p.dc) > 12) return LIVE_DC;
    return INK;
  };

  const style = zoom === 'fit' ? { width: '100%' } : { width: `${w * zoom}px` };

  return (
    <div className="canvas-wrap" ref={wrapRef}>
      <div className="canvas-tools" role="group" aria-label="Zoom">
        <button type="button" onClick={() => setZoom((z) => Math.max(0.6, (z === 'fit' ? 1 : z) - 0.2))} aria-label="Zoom out">−</button>
        <button type="button" onClick={() => setZoom('fit')}>Fit</button>
        <button type="button" onClick={() => setZoom((z) => Math.min(2.4, (z === 'fit' ? 1 : z) + 0.2))} aria-label="Zoom in">+</button>
        {showLive && <span className="hint legend"><span style={{ color: LIVE_AC }}>■</span> live AC <span style={{ color: LIVE_DC }}>■</span> live 24 V</span>}
      </div>
      <div className="canvas-scroll">
        <svg viewBox={`0 0 ${w} ${h}`} style={style} className="circuit" role="img" aria-label={circuit.def.title}>
          {circuit.def.notes?.map((n, i) => (
            <text key={i} x={n.at[0]} y={n.at[1]} className="note">{n.text}</text>
          ))}
          {/* wires under parts */}
          {circuit.wires.map((wire, idx) => {
            const a = pin(wire.a);
            const b = pin(wire.b);
            if (!a || !b) return null;
            // Stagger horizontal runs so parallel wires do not draw on top of each other.
            const my = wire.route ?? (a[1] + b[1]) / 2 + ((idx % 5) - 2) * 7;
            const d = wire.via
              ? `M${a[0]},${a[1]} ${wire.via.map(([x, y]) => `L${x},${y}`).join(' ')} L${b[0]},${b[1]}`
              : a[0] === b[0] || a[1] === b[1]
                ? `M${a[0]},${a[1]} L${b[0]},${b[1]}`
                : `M${a[0]},${a[1]} L${a[0]},${my} L${b[0]},${my} L${b[0]},${b[1]}`;
            const sel = wire.id === selectedWire;
            return (
              <g key={wire.id} className="wire" data-wire={wire.id}>
                <path d={d} stroke={sel ? '#ff8c00' : wireColour(wire.a)} strokeWidth={sel ? 6 : 3} fill="none" strokeLinejoin="round" />
                {onWire && (
                  <path
                    d={d}
                    stroke="transparent"
                    strokeWidth={18}
                    fill="none"
                    className="wire-hit"
                    role="button"
                    aria-label={`Wire ${wire.a} to ${wire.b}`}
                    onClick={() => onWire(wire.id)}
                  />
                )}
              </g>
            );
          })}
          {circuit.def.parts.map((p) => (
            <PartView key={p.id} part={p} {...props} />
          ))}
          {/* terminals on top */}
          {circuit.def.parts.flatMap((p) =>
            terminalsOf(p)
              .filter((t) => p.pins[t])
              .map((t) => {
                const ref = `${p.id}:${t}`;
                const [x, y] = p.pins[t];
                const isSel = selectedTerminal === ref;
                const isRed = probes?.red === ref;
                const isBlack = probes?.black === ref;
                return (
                  <g key={ref}>
                    <circle cx={x} cy={y} r={6} fill="#fff" stroke={INK} strokeWidth={2} />
                    {p.type !== 'supply3' && <text x={x + 8} y={y - 6} className="tlabel">{t === 'P' ? '+' : t === 'M' ? '−' : t}</text>}
                    {isSel && <circle cx={x} cy={y} r={12} fill="none" stroke="#ff8c00" strokeWidth={4} />}
                    {isRed && <ProbeMark x={x} y={y} colour="#d00000" sign="+" />}
                    {isBlack && <ProbeMark x={x} y={y} colour="#111" sign="−" />}
                    {onTerminal && (
                      <circle
                        cx={x}
                        cy={y}
                        r={17}
                        fill="transparent"
                        className="term-hit"
                        data-term={ref}
                        role="button"
                        tabIndex={0}
                        aria-label={`${p.id} terminal ${t}`}
                        onClick={() => onTerminal(ref)}
                        onKeyDown={(e) => activate(e, () => onTerminal(ref))}
                      />
                    )}
                  </g>
                );
              }),
          )}
        </svg>
      </div>
    </div>
  );
}

function ProbeMark({ x, y, colour, sign }: { x: number; y: number; colour: string; sign: string }) {
  return (
    <g pointerEvents="none">
      <circle cx={x} cy={y} r={11} fill={colour} opacity={0.85} />
      <text x={x} y={y + 5} textAnchor="middle" className="probe-sign">{sign}</text>
    </g>
  );
}

const activate = (e: KeyboardEvent, fn: () => void) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fn();
  }
};

function Btn({ x, y, w = 64, label, onClick, onDown, onUp, kind = 'normal', enabled, aria, testId }: {
  x: number; y: number; w?: number; label: string; onClick?: () => void; onDown?: () => void; onUp?: () => void;
  kind?: 'normal' | 'go' | 'stop' | 'warn'; enabled: boolean; aria: string; testId: string;
}) {
  const fill = { normal: '#fff', go: '#1f7a3a', stop: '#b3121b', warn: '#ffd23f' }[kind];
  const ink = kind === 'go' || kind === 'stop' ? '#fff' : INK;
  return (
    <g
      className={`ctl ${enabled ? '' : 'ctl-off'}`}
      role="button"
      tabIndex={enabled ? 0 : -1}
      aria-label={aria}
      aria-disabled={!enabled}
      data-control={testId}
      onClick={enabled ? onClick : undefined}
      onPointerDown={enabled && onDown ? (e) => { try { (e.target as Element).setPointerCapture?.(e.pointerId); } catch { /* synthetic events have no pointer */ } onDown(); } : undefined}
      onPointerUp={enabled ? onUp : undefined}
      onPointerCancel={enabled ? onUp : undefined}
      onKeyDown={enabled ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onDown?.(); onClick?.(); } } : undefined}
      onKeyUp={enabled ? (e) => { if (e.key === 'Enter' || e.key === ' ') onUp?.(); } : undefined}
    >
      <rect x={x} y={y} width={w} height={30} rx={6} fill={fill} stroke={INK} strokeWidth={2} />
      <text x={x + w / 2} y={y + 20} textAnchor="middle" className="ctl-text" fill={ink}>{label}</text>
    </g>
  );
}

function PartView(props: CanvasProps & { part: PartJson }) {
  const { part: p, circuit, onCommand, controlsEnabled = true, hideControlsFor = [] } = props;
  const st = circuit.status(p.id);
  const P = (t: string) => p.pins[t];
  const cmd = (c: Command) => onCommand?.(c);
  const els: ReactNode[] = [];
  const [lx, ly] = p.labelAt ?? [p.pins[Object.keys(p.pins)[0]][0], p.pins[Object.keys(p.pins)[0]][1] - 20];
  const tag = circuit.tagOf(p.id);
  const ctl = controlsEnabled && !!onCommand && !hideControlsFor.includes(p.id) && !(circuit.def.noControls ?? []).includes(p.id);
  const by = ly + 8;

  const contact = (a: string, b: string, closed: boolean, nc = false, k = a) => {
    const A = P(a);
    const B = P(b);
    if (!A || !B) return;
    const x = A[0];
    const y1 = A[1] + (B[1] - A[1]) * 0.3;
    const y2 = B[1] - (B[1] - A[1]) * 0.3;
    els.push(
      <g key={`c${k}`} stroke={INK} strokeWidth={2.5} fill="none">
        <line x1={x} y1={A[1]} x2={x} y2={y1} />
        <line x1={x} y1={y2} x2={x} y2={B[1]} />
        {nc && <line x1={x} y1={y1} x2={x + 9} y2={y1} />}
        {closed ? <line x1={x} y1={y2} x2={nc ? x + 8 : x} y2={y1} /> : <line x1={x} y1={y2} x2={nc ? x + 14 : x - 13} y2={y1 + (nc ? -6 : 3)} />}
      </g>,
    );
  };
  const thermal = (a: string, b: string) => {
    const A = P(a);
    const B = P(b);
    if (!A || !B) return;
    const x = A[0];
    const m = (A[1] + B[1]) / 2;
    els.push(
      <g key={`t${a}`} stroke={INK} strokeWidth={2.5} fill="none">
        <line x1={x} y1={A[1]} x2={x} y2={m - 9} />
        <path d={`M${x},${m - 9} h8 v9 h-16 v9 h8`} />
        <line x1={x} y1={m + 9} x2={x} y2={B[1]} />
      </g>,
    );
  };
  const box = (a: string, b: string, filled: boolean, text: string) => {
    const A = P(a);
    const B = P(b);
    if (!A || !B) return;
    const x = A[0];
    const m = (A[1] + B[1]) / 2;
    els.push(
      <g key={`b${a}`}>
        <line x1={x} y1={A[1]} x2={x} y2={m - 10} stroke={INK} strokeWidth={2.5} />
        <line x1={x} y1={m + 10} x2={x} y2={B[1]} stroke={INK} strokeWidth={2.5} />
        <rect x={x - 16} y={m - 10} width={32} height={20} fill={filled ? '#ffd23f' : '#fff'} stroke={INK} strokeWidth={2.5} />
        <text x={x + 22} y={m + 5} className="state">{text}</text>
      </g>,
    );
  };
  const link = (terms: string[], open: boolean) => {
    const pts = terms.map((t) => P(t)).filter(Boolean) as XY[];
    if (pts.length < 2) return;
    const y = pts[0][1] + 16;
    els.push(<line key={`l${terms[0]}`} x1={pts[0][0] - (open ? 8 : 0)} y1={y} x2={pts[pts.length - 1][0] - (open ? 8 : 0)} y2={y} stroke={INK} strokeDasharray="4 4" strokeWidth={1.5} />);
  };

  switch (p.type) {
    case 'supply3':
      for (const t of ['L1', 'L2', 'L3', 'N', 'PE']) {
        const A = P(t);
        if (A) els.push(<text key={t} x={A[0]} y={A[1] - 12} textAnchor="middle" className="rail">{t}</text>);
      }
      break;
    case 'isolator3':
    case 'mpcb3': {
      const closed = !!st.on;
      contact('1', '2', closed);
      contact('3', '4', closed);
      contact('5', '6', closed);
      link(['1', '3', '5'], !closed);
      const stateText =
        (p.type === 'isolator3' ? (st.locked ? 'OFF · LOCKED' : st.on ? 'ON' : 'OFF') : st.tripped ? `TRIPPED${st.tripCause ? ` (${st.tripCause})` : ''}` : st.on ? 'ON' : 'OFF') +
        (p.type === 'mpcb3' && st.params?.setting ? ` · set ${st.params.setting} A · ${st.amps ?? 0} A` : '');
      els.push(<text key="st" x={lx} y={ly + (p.type === 'isolator3' ? 74 : 56)} className={`state ${st.tripped || st.locked ? 'state-warn' : ''}`}>{stateText}</text>);
      if (ctl) {
        els.push(<Btn key="b1" x={lx} y={by} label={st.on ? 'Switch OFF' : 'Switch ON'} w={96} enabled={!(p.type === 'isolator3' && st.locked)} aria={`${p.id} switch ${st.on ? 'off' : 'on'}`} testId={`${p.id}:toggle`} onClick={() => cmd({ kind: 'switch', part: p.id, on: !st.on })} />);
        if (p.type === 'isolator3') {
          els.push(<Btn key="b2" x={lx + 102} y={by} w={78} label={st.locked ? 'Unlock' : 'Lock'} enabled={!st.on || !!st.locked} aria={`${p.id} ${st.locked ? 'remove lock' : 'fit lock and tag'}`} testId={`${p.id}:lock`} onClick={() => cmd({ kind: st.locked ? 'unlock' : 'lock', part: p.id })} />);
        }
      }
      break;
    }
    case 'mcb2': {
      const closed = !!st.on;
      contact('1', '2', closed);
      contact('3', '4', closed);
      link(['1', '3'], !closed);
      els.push(<text key="st" x={(P('3')?.[0] ?? lx) + 24} y={(P('1')?.[1] ?? ly) + 60} className={`state ${st.tripped ? 'state-warn' : ''}`}>{st.tripped ? 'TRIPPED' : st.on ? 'ON' : 'OFF'}</text>);
      if (st.params?.rating) {
        els.push(<text key="rt" x={(P('3')?.[0] ?? lx) + 24} y={(P('1')?.[1] ?? ly) + 76} className="tlabel">{st.params.curve ?? 'C'}{st.params.rating} · {st.amps ?? 0} A</text>);
        if (st.tripped && st.tripCause) els.push(<text key="tc" x={(P('3')?.[0] ?? lx) + 24} y={(P('1')?.[1] ?? ly) + 92} className="tlabel">{st.tripCause}</text>);
      }
      if (ctl) els.push(<Btn key="b1" x={(P('3')?.[0] ?? lx) + 24} y={(P('1')?.[1] ?? ly) + 10} w={84} label={st.on ? 'OFF' : 'ON'} enabled aria={`${p.id} switch ${st.on ? 'off' : 'on'}`} testId={`${p.id}:toggle`} onClick={() => cmd({ kind: 'switch', part: p.id, on: !st.on })} />);
      break;
    }
    case 'contactor': {
      const on = !!st.energised;
      contact('1', '2', on);
      contact('3', '4', on);
      contact('5', '6', on);
      link(['1', '3', '5'], !on);
      contact('13', '14', on);
      contact('43', '44', on);
      contact('21', '22', !on, true);
      box('A1', 'A2', on, st.burnt ? 'BURNT' : on ? 'ON' : 'off');
      const A1 = P('A1');
      if (A1) els.push(<text key="cl" x={A1[0] - 20} y={A1[1] + 30} textAnchor="end" className="plabel">{p.id}</text>);
      for (const [a, t] of [['13', `${p.id}`], ['43', `${p.id}`], ['21', `${p.id}`]] as const) {
        const A = P(a);
        if (A) els.push(<text key={`al${a}`} x={A[0] - 18} y={A[1] + 30} textAnchor="end" className="plabel">{t}</text>);
      }
      break;
    }
    case 'overload': {
      thermal('1', '2');
      thermal('3', '4');
      thermal('5', '6');
      contact('95', '96', !st.tripped, true);
      contact('97', '98', !!st.tripped);
      for (const a of ['95', '97']) {
        const A = P(a);
        if (A) els.push(<text key={`ol${a}`} x={A[0] - 18} y={A[1] + 30} textAnchor="end" className="plabel">{p.id}</text>);
      }
      els.push(<text key="st" x={lx} y={ly + 56} className={`state ${st.tripped ? 'state-warn' : ''}`}>{st.tripped ? 'TRIPPED' : `OK · heat ${st.thermalPct}%`} · set {st.params?.setting ?? p.params?.setting} A{st.params?.tripClass ? ` · class ${st.params.tripClass}` : ''}</text>);
      if (ctl) {
        els.push(<Btn key="t" x={lx} y={by} label="TEST" enabled aria={`${p.id} test trip`} testId={`${p.id}:test`} onClick={() => cmd({ kind: 'trip-test', part: p.id })} />);
        els.push(<Btn key="r" x={lx + 70} y={by} label="RESET" kind={st.tripped ? 'warn' : 'normal'} enabled aria={`${p.id} reset`} testId={`${p.id}:reset`} onClick={() => cmd({ kind: 'reset', part: p.id })} />);
      }
      break;
    }
    case 'pb_no':
    case 'pb_nc': {
      const nc = p.type === 'pb_nc';
      const [a, b] = nc ? ['11', '12'] : ['13', '14'];
      contact(a, b, nc ? !st.pressed : !!st.pressed, nc);
      if (ctl) {
        const A = P(a)!;
        const name = p.label.split(' ').slice(1).join(' ') || p.id;
        els.push(
          <Btn key="pb" x={A[0] - 120} y={A[1] + 2} w={86} label={st.pressed ? `${name} ●` : name} kind={nc ? 'stop' : 'go'} enabled
            aria={`${p.label}: press and hold`} testId={`${p.id}:press`}
            onDown={() => cmd({ kind: 'press', part: p.id })} onUp={() => cmd({ kind: 'release', part: p.id })} />,
        );
      }
      break;
    }
    case 'mcb3': {
      const closed = !!st.on;
      contact('1', '2', closed);
      contact('3', '4', closed);
      contact('5', '6', closed);
      link(['1', '3', '5'], !closed);
      const A5 = P('5');
      const tx = (A5?.[0] ?? lx) + 24;
      const ty = (P('1')?.[1] ?? ly) + 12;
      els.push(<text key="st" x={tx} y={ty + 50} className={`state ${st.tripped ? 'state-warn' : ''}`}>{st.tripped ? 'TRIPPED' : st.on ? 'ON' : 'OFF'}</text>);
      els.push(<text key="rt" x={tx} y={ty + 66} className="tlabel">{st.params?.curve ?? 'C'}{st.params?.rating ?? 16} · {st.amps ?? 0} A</text>);
      if (st.tripped && st.tripCause) els.push(<text key="tc" x={tx} y={ty + 82} className="tlabel">{st.tripCause}</text>);
      if (ctl) els.push(<Btn key="b1" x={tx} y={ty - 2} w={84} label={st.on ? 'OFF' : 'ON'} enabled aria={`${p.id} switch ${st.on ? 'off' : 'on'}`} testId={`${p.id}:toggle`} onClick={() => cmd({ kind: 'switch', part: p.id, on: !st.on })} />);
      break;
    }
    case 'rcd2': {
      const closed = !!st.on;
      contact('1', '2', closed);
      contact('3', '4', closed);
      link(['1', '3'], !closed);
      const A3 = P('3');
      const A1 = P('1');
      const A2 = P('2');
      if (A1 && A2 && A3) {
        // Core-balance transformer symbol across both poles.
        const m = (A1[1] + A2[1]) / 2;
        els.push(<ellipse key="ct" cx={(A1[0] + A3[0]) / 2} cy={m + 14} rx={(A3[0] - A1[0]) / 2 + 10} ry={7} fill="none" stroke={INK} strokeWidth={2} />);
      }
      const tx = (A3?.[0] ?? lx) + 24;
      const ty = (A1?.[1] ?? ly) + 12;
      els.push(<text key="st" x={tx} y={ty + 50} className={`state ${st.tripped ? 'state-warn' : ''}`}>{st.tripped ? 'TRIPPED' : st.on ? 'ON' : 'OFF'}</text>);
      els.push(<text key="rt" x={tx} y={ty + 66} className="tlabel">IΔn {st.params?.idn ?? 30} mA · residual {st.leakMA ?? 0} mA</text>);
      if (st.tripped && st.tripCause) els.push(<text key="tc" x={tx} y={ty + 82} className="tlabel">{st.tripCause}</text>);
      if (ctl) {
        els.push(<Btn key="b1" x={tx} y={ty - 2} w={70} label={st.on ? 'OFF' : 'ON'} enabled aria={`${p.id} switch ${st.on ? 'off' : 'on'}`} testId={`${p.id}:toggle`} onClick={() => cmd({ kind: 'switch', part: p.id, on: !st.on })} />);
        els.push(<Btn key="b2" x={tx + 76} y={ty - 2} w={56} label="T" enabled aria={`${p.id} press the test button`} testId={`${p.id}:test`} onClick={() => cmd({ kind: 'trip-test', part: p.id })} />);
      }
      break;
    }
    case 'heater': {
      const L = P('L');
      const N = P('N');
      const E = P('PE');
      if (L && N) {
        const x0 = Math.min(L[0], N[0]) - 20;
        const x1 = Math.max(L[0], N[0]) + 20;
        const y0 = L[1] + 18;
        const h = 46;
        els.push(
          <g key="htr">
            <line x1={L[0]} y1={L[1]} x2={L[0]} y2={y0} stroke={INK} strokeWidth={2.5} />
            <line x1={N[0]} y1={N[1]} x2={N[0]} y2={y0} stroke={INK} strokeWidth={2.5} />
            <rect x={x0} y={y0} width={x1 - x0} height={h} rx={6} fill={st.on ? '#ffe3cc' : '#fff'} stroke={INK} strokeWidth={2.5} strokeDasharray={E ? undefined : '4 3'} />
            <path d={`M${x0 + 10},${y0 + h / 2} q8,-12 16,0 t16,0 t16,0`} fill="none" stroke={INK} strokeWidth={2} />
            <text x={x1 + 8} y={y0 + 18} className="state">{st.on ? `ON · ${((st.watts ?? 0) / 1000).toFixed(1)} kW` : 'off'}</text>
            {E && <path d={`M${E[0]},${E[1]} V${y0 + h} H${x1 - 8}`} stroke="#2e7d32" strokeWidth={2} strokeDasharray="6 3" fill="none" />}
            {E && <text x={E[0] + 6} y={E[1] + 4} className="tlabel">frame</text>}
          </g>,
        );
      }
      break;
    }
    case 'ptcrelay': {
      contact('95', '96', !!st.energised && !st.tripped, true);
      contact('97', '98', !!st.energised && !!st.tripped);
      box('A1', 'A2', !!st.energised, st.energised ? 'powered' : 'no supply');
      const T1 = P('T1');
      const T2 = P('T2');
      if (T1 && T2) {
        const m = (T1[1] + T2[1]) / 2;
        els.push(<rect key="tb" x={T1[0] - 14} y={m - 14} width={28} height={28} fill="#fff" stroke={INK} strokeWidth={2} />);
        els.push(<text key="tt" x={T1[0]} y={m + 5} textAnchor="middle" className="tlabel">ϑ</text>);
        els.push(<line key="t1" x1={T1[0]} y1={T1[1]} x2={T1[0]} y2={m - 14} stroke={INK} strokeWidth={2} />);
        els.push(<line key="t2" x1={T2[0]} y1={m + 14} x2={T2[0]} y2={T2[1]} stroke={INK} strokeWidth={2} />);
      }
      for (const a of ['95', '97', 'A1']) {
        const A = P(a);
        if (A) els.push(<text key={`pl${a}`} x={A[0] - 18} y={A[1] + 30} textAnchor="end" className="plabel">{p.id}</text>);
      }
      els.push(<text key="st" x={lx} y={ly + 56} className={`state ${st.tripped ? 'state-warn' : ''}`}>{st.tripped ? `TRIPPED: ${st.tripCause ?? ''}` : st.energised ? 'OK' : 'NO SUPPLY'} · sensor {st.ohms === undefined ? 'open' : `${st.ohms} Ω`}</text>);
      if (ctl) els.push(<Btn key="r" x={lx} y={by} label="RESET" kind={st.tripped ? 'warn' : 'normal'} enabled aria={`${p.id} reset`} testId={`${p.id}:reset`} onClick={() => cmd({ kind: 'reset', part: p.id })} />);
      break;
    }
    case 'vfd': {
      const L1 = P('L1');
      const L3 = P('L3');
      const U = P('U');
      if (L1 && L3 && U) {
        const x0 = L1[0] - 30;
        const x1 = L3[0] + 30;
        const y0 = L1[1] + 16;
        const y1 = U[1] - 16;
        const fault = st.tripped;
        const mid = (y0 + y1) / 2;
        els.push(
          <g key="vfd">
            {['L1', 'L2', 'L3'].map((t) => { const A = P(t)!; return <line key={t} x1={A[0]} y1={A[1]} x2={A[0]} y2={y0} stroke={INK} strokeWidth={2.5} />; })}
            {['U', 'V', 'W'].map((t) => { const A = P(t)!; return <line key={t} x1={A[0]} y1={y1} x2={A[0]} y2={A[1]} stroke={INK} strokeWidth={2.5} />; })}
            <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} rx={6} fill={fault ? '#fde8ea' : st.energised ? '#e5f4ea' : '#fff'} stroke={INK} strokeWidth={2.5} />
            <line x1={x0} y1={y1} x2={x1} y2={y0} stroke={INK} strokeWidth={1.5} />
            <text x={x0 + 10} y={y0 + 22} className="tlabel">3~</text>
            <text x={x1 - 34} y={y1 - 10} className="tlabel">3~ f</text>
            <rect x={x1 + 12} y={mid - 44} width={176} height={88} rx={4} fill="#1c2a1f" stroke={INK} strokeWidth={1.5} />
            <text x={x1 + 20} y={mid - 24} className="vfd-lcd" style={{ fill: '#b8f5c4' }}>{st.mode}{fault ? '' : ` ${Math.abs(st.hz ?? 0).toFixed(1)} Hz${(st.hz ?? 0) < 0 ? ' REV' : ''}`}</text>
            <text x={x1 + 20} y={mid - 6} className="vfd-lcd" style={{ fill: '#b8f5c4' }}>{fault ? (st.tripCause ?? '').slice(0, 24) : `${st.amps ?? 0} A  DC ${st.dcBus ?? 0} V`}</text>
            <text x={x1 + 20} y={mid + 12} className="vfd-lcd" style={{ fill: '#b8f5c4' }}>{fault ? (st.tripCause ?? '').slice(24, 48) : st.value !== undefined ? `SP ${st.value} PV ${st.pv} bar` : `${st.params?.controlSource ?? 'terminal'} · ref ${st.params?.refSource ?? 'AI1'}`}</text>
            <text x={x1 + 20} y={mid + 30} className="vfd-lcd" style={{ fill: '#b8f5c4' }}>{fault ? (st.tripCause ?? '').slice(48, 72) : `acc ${st.params?.accelS ?? 10}s dec ${st.params?.decelS ?? 10}s`}</text>
          </g>,
        );
        if (ctl) {
          const bx = x1 + 12;
          const byy = mid + 50;
          els.push(<Btn key="rst" x={bx} y={byy} w={66} label="RESET" kind={fault ? 'warn' : 'normal'} enabled aria={`${p.id} reset fault`} testId={`${p.id}:reset`} onClick={() => cmd({ kind: 'reset', part: p.id })} />);
          if (st.params?.controlSource === 'keypad') {
            els.push(<Btn key="run" x={bx + 72} y={byy} w={52} label="RUN" enabled aria={`${p.id} keypad run`} testId={`${p.id}:run`} onClick={() => cmd({ kind: 'switch', part: p.id, on: true })} />);
            els.push(<Btn key="stop" x={bx + 130} y={byy} w={58} label="STOP" kind="warn" enabled aria={`${p.id} keypad stop`} testId={`${p.id}:stop`} onClick={() => cmd({ kind: 'switch', part: p.id, on: false })} />);
          }
          if (st.params?.refSource === 'keypad') {
            const hz = Number(st.params?.keypadHz ?? 0);
            els.push(<Btn key="hzd" x={bx} y={byy + 32} w={60} label="− 5 Hz" enabled aria={`${p.id} speed down`} testId={`${p.id}:down`} onClick={() => cmd({ kind: 'set', part: p.id, value: hz - 5 })} />);
            els.push(<Btn key="hzu" x={bx + 66} y={byy + 32} w={60} label="+ 5 Hz" enabled aria={`${p.id} speed up`} testId={`${p.id}:up`} onClick={() => cmd({ kind: 'set', part: p.id, value: hz + 5 })} />);
            els.push(<text key="hzt" x={bx + 134} y={byy + 52} className="tlabel">ref {hz} Hz</text>);
          }
          if (st.params?.pidTx) {
            const dm = Number(st.params?.demand ?? 0.5);
            els.push(<text key="dmt" x={bx} y={byy + 52 + 18} className="tlabel">Water demand {Math.round(dm * 100)}%</text>);
            els.push(<Btn key="dmd" x={bx} y={byy + 76} w={60} label="− less" enabled aria={`${p.id} less water demand`} testId={`${p.id}:demand-down`} onClick={() => cmd({ kind: 'setting', part: p.id, param: 'demand', value: Math.max(0, Math.round((dm - 0.25) * 100) / 100) })} />);
            els.push(<Btn key="dmu" x={bx + 66} y={byy + 76} w={60} label="+ more" enabled aria={`${p.id} more water demand`} testId={`${p.id}:demand-up`} onClick={() => cmd({ kind: 'setting', part: p.id, param: 'demand', value: Math.min(1, Math.round((dm + 0.25) * 100) / 100) })} />);
          }
        }
      }
      contact('RO1C', 'RO1NO', !!st.energised && !st.tripped);
      contact('RO2C', 'RO2NO', !!st.tripped);
      // Control terminal strip outline.
      const ctlPins = ['+24', 'DI1', 'DI2', 'DI3', 'DICOM', '+10', 'AI1', 'AI2', 'AGND', 'RO1C', 'RO1NO', 'RO2C', 'RO2NO'].map(P).filter(Boolean) as [number, number][];
      if (ctlPins.length) {
        const xs = ctlPins.map((q) => q[0]);
        const ys = ctlPins.map((q) => q[1]);
        els.push(<rect key="cts" x={Math.min(...xs) - 18} y={Math.min(...ys) - 22} width={Math.max(...xs) - Math.min(...xs) + 36} height={Math.max(...ys) - Math.min(...ys) + 44} fill="none" stroke="#7a8794" strokeDasharray="5 4" rx={6} />);
        els.push(<text key="ctt" x={Math.min(...xs) - 14} y={Math.min(...ys) - 28} className="tlabel">{p.id} control terminals</text>);
      }
      break;
    }
    case 'pot': {
      const A = P('1');
      const B = P('3');
      const Wp = P('2');
      if (A && B) {
        const x = A[0];
        const m = (A[1] + B[1]) / 2;
        const v = st.value ?? 0;
        const wy = B[1] - 20 - ((B[1] - A[1] - 40) * v) / 100;
        els.push(
          <g key="pot">
            <line x1={x} y1={A[1]} x2={x} y2={A[1] + 20} stroke={INK} strokeWidth={2.5} />
            <line x1={x} y1={B[1] - 20} x2={x} y2={B[1]} stroke={INK} strokeWidth={2.5} />
            <rect x={x - 9} y={A[1] + 20} width={18} height={B[1] - A[1] - 40} fill="#fff" stroke={INK} strokeWidth={2.5} />
            {Wp && (() => {
              const side = Wp[0] < x ? -1 : 1;
              return (
                <>
                  <path d={`M${Wp[0]},${Wp[1]} H${x + side * 24} V${wy} H${x + side * 14}`} stroke={INK} strokeWidth={2} fill="none" />
                  <path d={`M${x + side * 10},${wy} l${side * 8},-5 v10 z`} fill={INK} />
                </>
              );
            })()}
            <text x={Wp && Wp[0] < x ? x + 16 : x - 16} y={m + 5} textAnchor={Wp && Wp[0] < x ? 'start' : 'end'} className="state">{Math.round(v)}%</text>
          </g>,
        );
        if (ctl) {
          const bx0 = Wp && Wp[0] < x ? x + 16 : x - 120;
          els.push(<Btn key="pd" x={bx0} y={m + 14} w={48} label="−10" enabled aria={`${p.id} turn down`} testId={`${p.id}:down`} onClick={() => cmd({ kind: 'set', part: p.id, value: v - 10 })} />);
          els.push(<Btn key="pu" x={bx0 + 54} y={m + 14} w={48} label="+10" enabled aria={`${p.id} turn up`} testId={`${p.id}:up`} onClick={() => cmd({ kind: 'set', part: p.id, value: v + 10 })} />);
        }
      }
      break;
    }
    case 'lamp24': {
      const A = P('X1');
      const B = P('X2');
      if (A && B) {
        const x = A[0];
        const m = (A[1] + B[1]) / 2;
        els.push(
          <g key="lamp">
            <line x1={x} y1={A[1]} x2={x} y2={m - 12} stroke={INK} strokeWidth={2.5} />
            <line x1={x} y1={m + 12} x2={x} y2={B[1]} stroke={INK} strokeWidth={2.5} />
            <circle cx={x} cy={m} r={12} fill={st.lit ? '#ffd23f' : '#fff'} stroke={INK} strokeWidth={2.5} />
            <path d={`M${x - 8},${m - 8} L${x + 8},${m + 8} M${x + 8},${m - 8} L${x - 8},${m + 8}`} stroke={INK} strokeWidth={2} />
            <text x={x - 18} y={m + 5} textAnchor="end" className="state">{st.burnt ? 'BURNT' : st.lit ? 'LIT' : 'off'}</text>
          </g>,
        );
      }
      break;
    }
    case 'resistor': {
      box('1', '2', false, `${p.params?.ohms ?? '?'} Ω`);
      break;
    }
    case 'sw_no': {
      contact('13', '14', !!st.on);
      if (ctl) {
        const A = P('13')!;
        els.push(
          <Btn key="sw" x={A[0] - 120} y={A[1] + 2} w={86} label={st.on ? 'Turn OFF' : 'Turn ON'} kind={st.on ? 'warn' : 'normal'} enabled
            aria={`${p.label}: turn ${st.on ? 'off' : 'on'}`} testId={`${p.id}:toggle`} onClick={() => cmd({ kind: 'switch', part: p.id, on: !st.on })} />,
        );
      }
      els.push(<text key="swst" x={(P('14')?.[0] ?? lx) + 10} y={(P('14')?.[1] ?? ly) + 20} className="state">{st.on ? 'ON' : 'OFF'}</text>);
      break;
    }
    case 'tstrip': {
      const pts = Object.values(p.pins);
      if (pts.length) {
        const xs = pts.map((q) => q[0]);
        const y = pts[0][1];
        els.push(<rect key="strip" x={Math.min(...xs) - 18} y={y - 14} width={Math.max(...xs) - Math.min(...xs) + 36} height={28} rx={3} fill="#e8eefb" stroke={INK} strokeWidth={2} />);
        for (const q of pts) els.push(<line key={`d${q[0]}`} x1={q[0] + 20} y1={y - 14} x2={q[0] + 20} y2={y + 14} stroke={INK} strokeWidth={1} />);
      }
      break;
    }
    case 'tx2w': {
      const A = P('+');
      const B = P('-');
      if (A && B) {
        const x = A[0];
        const m = (A[1] + B[1]) / 2;
        const span = (p.params?.rangeHi ?? 100) - (p.params?.rangeLo ?? 0);
        const stepV = span * 0.05;
        const code = p.id.replace(/\d+$/, '');
        els.push(
          <g key="tx">
            <line x1={x} y1={A[1]} x2={x} y2={m - 14} stroke={INK} strokeWidth={2.5} />
            <line x1={x} y1={m + 14} x2={x} y2={B[1]} stroke={INK} strokeWidth={2.5} />
            <circle cx={x} cy={m} r={14} fill="#fff" stroke={INK} strokeWidth={2.5} />
            <text x={x} y={m + 4} textAnchor="middle" className="tlabel" style={{ fontWeight: 700 }}>{code}</text>
            <text x={x - 20} y={m + 36} textAnchor="end" className="state">PV {st.value} {st.unit} · {st.mA} mA</text>
          </g>,
        );
        if (ctl) {
          els.push(<Btn key="dn" x={x - 130} y={m - 16} w={44} label="−" enabled aria={`${p.id} lower the process value`} testId={`${p.id}:down`} onClick={() => cmd({ kind: 'set', part: p.id, value: (st.value ?? 0) - stepV })} />);
          els.push(<Btn key="up" x={x - 80} y={m - 16} w={44} label="+" enabled aria={`${p.id} raise the process value`} testId={`${p.id}:up`} onClick={() => cmd({ kind: 'set', part: p.id, value: (st.value ?? 0) + stepV })} />);
        }
      }
      break;
    }
    case 'ai':
    case 'trip': {
      const A = P('+');
      const B = P('-');
      if (A && B) {
        const x = A[0];
        const m = (A[1] + B[1]) / 2;
        const bad = st.signal !== 'OK';
        els.push(
          <g key="ai">
            <line x1={x} y1={A[1]} x2={x} y2={m - 12} stroke={INK} strokeWidth={2.5} />
            <line x1={x} y1={m + 12} x2={x} y2={B[1]} stroke={INK} strokeWidth={2.5} />
            <rect x={x - 18} y={m - 12} width={36} height={24} fill="#e8eefb" stroke={INK} strokeWidth={2.5} />
            <text x={x} y={m + 4} textAnchor="middle" className="tlabel" style={{ fontWeight: 700 }}>{p.type === 'ai' ? 'AI' : 'TA'}</text>
            <text x={x + 26} y={m - 6} className="state">{st.mA} mA{p.type === 'ai' ? ` · raw ${st.raw}` : ''}</text>
            <text x={x + 26} y={m + 10} className="state">{st.eng} {st.unit} (scaled {st.rangeLo}–{st.rangeHi})</text>
            {bad && <text x={x + 26} y={m + 26} className="state state-warn">{st.signal}</text>}
          </g>,
        );
        if (p.type === 'trip') {
          contact('13', '14', !!st.relays?.hi);
          contact('23', '24', !!st.relays?.lo);
          const H = P('13');
          const L = P('23');
          if (H) els.push(<text key="hl" x={H[0] - 18} y={H[1] + 30} textAnchor="end" className="plabel">HI</text>);
          if (L) els.push(<text key="ll" x={L[0] - 18} y={L[1] + 30} textAnchor="end" className="plabel">LO</text>);
          els.push(<text key="sp" x={x + 26} y={m + (bad ? 42 : 26)} className="tlabel">HI ≥ {p.params?.setHi} · LO ≤ {p.params?.setLo} · hysteresis {p.params?.hyst ?? 0}</text>);
        }
      }
      break;
    }
    case 'prox_pnp':
    case 'prox_npn': {
      const N = P('BN');
      const U = P('BU');
      const K = P('BK');
      if (N && U && K) {
        const x = N[0];
        els.push(
          <g key="prox">
            <line x1={x} y1={N[1]} x2={x} y2={N[1] + 15} stroke={INK} strokeWidth={2.5} />
            <line x1={x} y1={U[1] - 15} x2={x} y2={U[1]} stroke={INK} strokeWidth={2.5} />
            <line x1={x + 22} y1={K[1]} x2={K[0]} y2={K[1]} stroke={INK} strokeWidth={2.5} />
            <rect x={x - 22} y={N[1] + 15} width={44} height={U[1] - N[1] - 30} fill="#fff" stroke={INK} strokeWidth={2.5} rx={4} />
            <text x={x} y={(N[1] + U[1]) / 2 + 4} textAnchor="middle" className="tlabel" style={{ fontWeight: 700 }}>{p.type === 'prox_pnp' ? 'PNP' : 'NPN'}</text>
            <circle cx={x + 14} cy={N[1] + 24} r={5} fill={st.output ? '#ffb000' : '#fff'} stroke={INK} strokeWidth={1.5} />
            <text x={K[0] + 14} y={K[1] - 8} className="state">LED {st.output ? 'ON' : 'off'} · {st.value ? 'target in' : 'no target'}</text>
          </g>,
        );
        if (ctl) els.push(<Btn key="tg" x={K[0] + 14} y={N[1] - 6} w={110} label={st.value ? 'Target out' : 'Target in'} kind={st.value ? 'warn' : 'normal'} enabled aria={`${p.id}: ${st.value ? 'move the target away' : 'put a target in front'}`} testId={`${p.id}:target`} onClick={() => cmd({ kind: 'set', part: p.id, value: st.value ? 0 : 1 })} />);
      }
      break;
    }
    case 'di': {
      const pts = ['I0', 'I1', 'M'].map((t) => P(t)).filter(Boolean) as XY[];
      if (pts.length === 3) {
        const xs = pts.map((q) => q[0]);
        const y = pts[0][1];
        els.push(<rect key="card" x={Math.min(...xs) - 22} y={y - 44} width={Math.max(...xs) - Math.min(...xs) + 44} height={44} rx={4} fill="#e8eefb" stroke={INK} strokeWidth={2} />);
        (['I0', 'I1'] as const).forEach((t) => {
          const q = P(t)!;
          const on = !!st.inputs?.[t];
          els.push(<circle key={`led${t}`} cx={q[0]} cy={y - 28} r={6} fill={on ? '#1f7a3a' : '#fff'} stroke={INK} strokeWidth={1.5} />);
          els.push(<text key={`lt${t}`} x={q[0] + 10} y={y - 24} className="tlabel" style={{ fontWeight: 700 }}>{on ? 'ON' : 'off'}</text>);
        });
      }
      break;
    }
    case 'psu24': {
      const pts = ['L', 'N', 'P', 'M'].map((t) => P(t)).filter(Boolean) as XY[];
      if (pts.length === 4) {
        const x0 = Math.min(...pts.map((q) => q[0])) - 22;
        const x1 = Math.max(...pts.map((q) => q[0])) + 22;
        const y0 = Math.min(...pts.map((q) => q[1])) + 12;
        const y1 = Math.max(...pts.map((q) => q[1])) - 12;
        els.push(
          <g key="psu">
            <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill={st.psuOn ? '#e5f4ea' : '#fff'} stroke={INK} strokeWidth={2.5} rx={4} />
            <text x={(x0 + x1) / 2} y={(y0 + y1) / 2 - 3} textAnchor="middle" className="state">24 V DC</text>
            <text x={(x0 + x1) / 2} y={(y0 + y1) / 2 + 14} textAnchor="middle" className={`state ${st.psuOn ? '' : 'state-warn'}`}>{st.psuOn ? 'OUTPUT ON' : 'OUTPUT OFF'}</text>
          </g>,
        );
      }
      break;
    }
    case 'timer': {
      const on = !!st.energised;
      contact('15', '16', !st.done, true);
      contact('17', '18', !!st.done);
      box('A1', 'A2', on, st.burnt ? 'BURNT' : st.done ? 'done' : `${((st.elapsedMs ?? 0) / 1000).toFixed(1)} s`);
      for (const a of ['A1', '15', '17']) {
        const A = P(a);
        if (A) els.push(<text key={`tl${a}`} x={A[0] - 20} y={A[1] + 30} textAnchor="end" className="plabel">{p.id}</text>);
      }
      break;
    }
    case 'softstart': {
      const ins = ['1L1', '3L2', '5L3'].map(P);
      const outs = ['2T1', '4T2', '6T3'].map(P);
      if (ins.every(Boolean) && outs.every(Boolean)) {
        const x0 = ins[0]![0] - 22;
        const x1 = ins[2]![0] + 22;
        const y0 = ins[0]![1] + 18;
        const y1 = outs[0]![1] - 18;
        const fault = st.mode?.startsWith('FAULT');
        els.push(
          <g key="ss">
            {ins.map((A, i) => <line key={`i${i}`} x1={A![0]} y1={A![1]} x2={A![0]} y2={y0} stroke={INK} strokeWidth={2.5} />)}
            {outs.map((A, i) => <line key={`o${i}`} x1={A![0]} y1={y1} x2={A![0]} y2={A![1]} stroke={INK} strokeWidth={2.5} />)}
            <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill={st.energised && !fault ? '#e5f4ea' : '#fff'} stroke={INK} strokeWidth={2.5} rx={4} />
            <text x={(x0 + x1) / 2} y={(y0 + y1) / 2 - 2} textAnchor="middle" className="tlabel" style={{ fontWeight: 700 }}>SOFT START</text>
            <text x={(x0 + x1) / 2} y={(y0 + y1) / 2 + 14} textAnchor="middle" className={`state ${fault ? 'state-warn' : ''}`}>{st.mode}</text>
          </g>,
        );
      }
      const I = P('IN1');
      if (I) els.push(<text key="lim" x={I[0] + 14} y={I[1] + 4} className="tlabel">limit {p.params?.currentLimit ?? 3}×FLC · ramp {((p.params?.rampMs ?? 5000) / 1000).toFixed(0)} s</text>);
      break;
    }
    case 'motor6': {
      const U = P('U1');
      const W = P('W1');
      const U2 = P('U2');
      const E = P('PE');
      if (U && W && U2) {
        const cx = (U[0] + W[0]) / 2;
        const cy = U2[1] + 64;
        const m = st.motor!;
        const stateText: Record<string, string> = {
          stopped: 'STOPPED', starting: 'STARTING', running: 'RUNNING', stalled: 'STALLED (humming)', 'single-phasing': 'TWO PHASES ONLY', coasting: 'COASTING',
        };
        const conn = m.connection === 'low' ? ' · windings at 58% volts' : m.connection === 'high' ? ' · WINDINGS OVER-VOLTAGE' : '';
        els.push(
          <g key="mot6">
            <rect x={U[0] - 26} y={U[1] - 22} width={W[0] - U[0] + 52} height={U2[1] - U[1] + 44} fill="none" stroke="#7a8794" strokeDasharray="5 4" rx={6} />
            <text x={U[0] - 22} y={U[1] - 28} className="tlabel">terminal box</text>
            {E && <path d={`M${E[0]},${E[1]} V${cy} H${cx + 28}`} stroke="#2e7d32" strokeWidth={2.5} fill="none" strokeDasharray="6 3" />}
            <line x1={cx} y1={U2[1] + 22} x2={cx} y2={cy - 28} stroke={INK} strokeWidth={2.5} />
            <circle cx={cx} cy={cy} r={28} fill={m.state === 'running' && m.connection !== 'high' ? '#e5f4ea' : m.state === 'stalled' || m.state === 'single-phasing' || m.connection === 'high' ? '#fde8ea' : '#fff'} stroke={INK} strokeWidth={2.5} />
            <text x={cx} y={cy - 2} textAnchor="middle" className="state">M</text>
            <text x={cx} y={cy + 14} textAnchor="middle" className="tlabel">3~</text>
            <text x={cx + 40} y={cy + 40} className={`state ${m.state === 'stalled' || m.state === 'single-phasing' || m.connection === 'high' ? 'state-warn' : ''}`}>{stateText[m.state]}{m.direction ? (m.direction === 'forward' ? ' ⟳' : ' ⟲') : ''}</text>
            <text x={cx + 40} y={cy + 56} className="tlabel">{Math.abs(m.rpm)} rpm · {m.amps} A{conn}</text>
          </g>,
        );
      }
      break;
    }
    case 'motor3': {
      const U = P('U1');
      const W = P('W1');
      const E = P('PE');
      if (U && W) {
        const cx = (U[0] + W[0]) / 2;
        const cy = U[1] + 42;
        const m = st.motor!;
        const stateText: Record<string, string> = {
          stopped: 'STOPPED', starting: 'STARTING', running: 'RUNNING', stalled: 'STALLED (humming)', 'single-phasing': 'TWO PHASES ONLY', coasting: 'COASTING',
        };
        els.push(
          <g key="mot">
            {['U1', 'V1', 'W1'].map((t) => {
              const T = P(t)!;
              return <line key={t} x1={T[0]} y1={T[1]} x2={cx + (T[0] - cx) * 0.4} y2={cy - 22} stroke={INK} strokeWidth={2.5} />;
            })}
            {E && <path d={`M${E[0]},${E[1]} V${cy} H${cx + 28}`} stroke="#2e7d32" strokeWidth={2.5} fill="none" strokeDasharray="6 3" />}
            <circle cx={cx} cy={cy} r={28} fill={m.state === 'running' ? '#e5f4ea' : m.state === 'stalled' || m.state === 'single-phasing' ? '#fde8ea' : '#fff'} stroke={INK} strokeWidth={2.5} />
            <text x={cx} y={cy - 2} textAnchor="middle" className="state">M</text>
            <text x={cx} y={cy + 14} textAnchor="middle" className="tlabel">3~</text>
            <text x={cx + 40} y={cy + 36} className={`state ${m.state === 'stalled' || m.state === 'single-phasing' ? 'state-warn' : ''}`}>{stateText[m.state]}{m.direction ? (m.direction === 'forward' ? ' ⟳' : ' ⟲') : ''}</text>
            <text x={cx + 40} y={cy + 52} className="tlabel">{Math.abs(m.rpm)} rpm · {m.amps} A{p.params?.ptc || (st.tempC ?? 40) > 60 ? ` · winding ${st.tempC} °C` : ''}</text>
          </g>,
        );
      }
      break;
    }
  }

  return (
    <g data-part={p.id}>
      {els}
      <text x={lx} y={ly} className="plabel">{p.label}</text>
      {tag && <text x={lx} y={ly + 56} className="tag-label">Tag: {tag}</text>}
    </g>
  );
}
