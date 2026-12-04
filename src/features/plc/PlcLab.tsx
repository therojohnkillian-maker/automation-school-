import type { Machine } from '../../engines/plc/machines';
import type { PlcSim } from '../../engines/plc/sim';
import type { Value } from '../../engines/plc/types';

const fmt = (v: Value | undefined) => (v === undefined ? '—' : typeof v === 'boolean' ? (v ? '1' : '0') : String(Math.round(v)));

/** The machine: a picture of what it is doing, and its operator controls. */
export function MachinePanel({ machine, onCommand }: { machine: Machine; onCommand: (c: Parameters<Machine['command']>[0]) => void }) {
  const st = machine.status();
  return (
    <div className="machine">
      <h3>{machine.title}</h3>
      <MachinePicture machine={machine} />
      <div className="machine-controls" role="group" aria-label="Operator controls">
        {machine.controls.map((c) =>
          c.kind === 'momentary' ? (
            <button
              key={c.id}
              type="button"
              className={`hw-btn ${c.id === 'STOP' ? 'stop' : ''} ${machine.pressed.has(c.id) ? 'down' : ''}`}
              data-control={`M:${c.id}`}
              onPointerDown={() => onCommand({ kind: 'press', control: c.id })}
              onPointerUp={() => onCommand({ kind: 'release', control: c.id })}
              onPointerLeave={() => machine.pressed.has(c.id) && onCommand({ kind: 'release', control: c.id })}
              onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && onCommand({ kind: 'press', control: c.id })}
              onKeyUp={(e) => (e.key === ' ' || e.key === 'Enter') && onCommand({ kind: 'release', control: c.id })}
            >
              {c.label}
            </button>
          ) : (
            <button key={c.id} type="button" aria-pressed={machine.toggled.has(c.id)} className={`hw-btn toggle ${machine.toggled.has(c.id) ? 'on' : ''}`} data-control={`M:${c.id}`} onClick={() => onCommand({ kind: 'toggle', control: c.id })}>
              {c.label}: {machine.toggled.has(c.id) ? 'ON' : 'off'}
            </button>
          ),
        )}
      </div>
      {'level' in st && (
        <div className="reading-row">
          <span className="hint">Level {st.level} %</span>
          <button type="button" data-control="M:level-low" onClick={() => onCommand({ kind: 'set', control: 'level', value: 20 })}>Set 20 %</button>
          <button type="button" data-control="M:level-high" onClick={() => onCommand({ kind: 'set', control: 'level', value: 92 })}>Set 92 %</button>
        </div>
      )}
    </div>
  );
}

function Lamp({ x, y, on, label, color = '#ffd23f' }: { x: number; y: number; on: boolean; label: string; color?: string }) {
  return (
    <g>
      <circle cx={x} cy={y} r={11} fill={on ? color : '#fff'} stroke="#1d2733" strokeWidth={2} />
      <text x={x} y={y + 26} textAnchor="middle" className="tlabel">{label}</text>
    </g>
  );
}

function MachinePicture({ machine }: { machine: Machine }) {
  const st = machine.status();
  const o = (a: string) => machine.on(a);
  if (machine.id === 'motor-station')
    return (
      <svg viewBox="0 0 320 110" className="machine-pic" role="img" aria-label={`Motor ${st.running ? `running ${st.rpm} rpm` : 'stopped'}`}>
        <rect x={20} y={20} width={60} height={30} rx={4} fill={o('Q0.0') ? '#e5f4ea' : '#fff'} stroke="#1d2733" strokeWidth={2} />
        <text x={50} y={40} textAnchor="middle" className="tlabel">KM1</text>
        <circle cx={140} cy={40} r={26} fill={st.running ? '#e5f4ea' : '#fff'} stroke="#1d2733" strokeWidth={2.5} />
        <text x={140} y={45} textAnchor="middle" className="state">M</text>
        <text x={140} y={88} textAnchor="middle" className="tlabel">{st.rpm} rpm{st.overload ? ' · OVERLOAD TRIPPED' : ''}</text>
        <Lamp x={230} y={35} on={o('Q0.1')} label="H1 RUN" color="#7ed957" />
        <Lamp x={285} y={35} on={o('Q0.2')} label="H2 FAULT" color="#ff6b6b" />
      </svg>
    );
  if (machine.id === 'conveyor') {
    const c = machine as unknown as { boxes: number[] };
    return (
      <svg viewBox="0 0 320 120" className="machine-pic" role="img" aria-label={`Conveyor ${o('Q0.0') ? 'running' : 'stopped'}, ${st.delivered} boxes delivered`}>
        <rect x={10} y={60} width={300} height={14} rx={7} fill={o('Q0.0') ? '#d7ecdc' : '#e6e9ed'} stroke="#1d2733" strokeWidth={2} />
        {c.boxes.map((b, i) => <rect key={i} x={10 + (b / 100) * 280} y={38} width={22} height={22} fill="#c8a165" stroke="#1d2733" strokeWidth={1.5} />)}
        <line x1={10 + 0.87 * 280 + 11} y1={20} x2={10 + 0.87 * 280 + 11} y2={60} stroke="#d1242f" strokeDasharray="3 3" strokeWidth={2} />
        <text x={10 + 0.87 * 280 + 16} y={22} className="tlabel">B1</text>
        <text x={12} y={100} className="tlabel">Delivered: {st.delivered}</text>
        <Lamp x={190} y={20} on={o('Q0.1')} label="horn" color="#ffb347" />
        <Lamp x={140} y={20} on={o('Q0.2')} label="batch" color="#7ed957" />
      </svg>
    );
  }
  if (machine.id === 'tank' || machine.id === 'pump-station') {
    const lvl = Number(st.level);
    const ps = machine.id === 'pump-station';
    return (
      <svg viewBox="0 0 320 140" className="machine-pic" role="img" aria-label={`Level ${lvl} percent`}>
        <rect x={40} y={10} width={90} height={110} fill="#fff" stroke="#1d2733" strokeWidth={2.5} />
        <rect x={42} y={10 + 110 * (1 - lvl / 100)} width={86} height={110 * (lvl / 100)} fill="#9cc9f5" />
        {[30, 70, 80, 90].map((m) => <line key={m} x1={130} y1={10 + 110 * (1 - m / 100)} x2={138} y2={10 + 110 * (1 - m / 100)} stroke="#1d2733" />)}
        <text x={85} y={68} textAnchor="middle" className="state">{lvl} %</text>
        {st.spilled && <text x={85} y={136} textAnchor="middle" className="state state-warn">OVERFLOW</text>}
        {ps ? (
          <>
            <circle cx={200} cy={50} r={18} fill={o('Q0.0') ? '#e5f4ea' : '#fff'} stroke="#1d2733" strokeWidth={2} />
            <text x={200} y={55} textAnchor="middle" className="tlabel">P1</text>
            <text x={200} y={86} textAnchor="middle" className="tlabel">starts {st.p1Starts}</text>
            <circle cx={260} cy={50} r={18} fill={o('Q0.1') ? '#e5f4ea' : '#fff'} stroke="#1d2733" strokeWidth={2} />
            <text x={260} y={55} textAnchor="middle" className="tlabel">P2</text>
            <text x={260} y={86} textAnchor="middle" className="tlabel">starts {st.p2Starts}</text>
            <Lamp x={230} y={115} on={o('Q0.2')} label="" color="#ff6b6b" />
          </>
        ) : (
          <>
            <circle cx={210} cy={60} r={20} fill={o('Q0.0') ? '#e5f4ea' : '#fff'} stroke="#1d2733" strokeWidth={2} />
            <text x={210} y={65} textAnchor="middle" className="tlabel">P1</text>
            <Lamp x={280} y={50} on={o('Q0.1')} label="HIGH" color="#ff6b6b" />
          </>
        )}
      </svg>
    );
  }
  return null;
}

/** I/O table with live values and forcing. */
export function IoPanel({ sim, onForce, version: _v }: { sim: PlcSim; onForce?: (address: string, v: Value | null) => void; version: number }) {
  const { plc, machine } = sim;
  const inputs = machine.readInputs();
  const row = (address: string, name: string, note: string | undefined, isIn: boolean, analog = false) => {
    const field = isIn ? inputs[address] : machine.out[address];
    const forced = plc.forces.has(address);
    const imageV = plc.image.get(address);
    return (
      <tr key={address} className={forced ? 'forced' : ''}>
        <td><span className={`led ${(analog ? false : !!field) ? 'on' : ''}`} aria-hidden="true" /> {address}</td>
        <td>{name}{note && <><br /><span className="hint">{note}</span></>}</td>
        <td>{analog ? fmt(field) : field ? 'TRUE' : 'FALSE'}{forced && <strong> · FORCED {fmt(plc.forces.get(address))}</strong>}{!analog && isIn && !forced && imageV !== field ? '' : ''}</td>
        {onForce && (
          <td className="force">
            {analog ? (
              <button type="button" aria-label={`Force ${address} to 50 %`} onClick={() => onForce(address, 13824)}>F 50%</button>
            ) : (
              <>
                <button type="button" aria-label={`Force ${address} TRUE`} onClick={() => onForce(address, true)}>F1</button>
                <button type="button" aria-label={`Force ${address} FALSE`} onClick={() => onForce(address, false)}>F0</button>
              </>
            )}
            {forced && <button type="button" aria-label={`Remove force on ${address}`} onClick={() => onForce(address, null)}>×</button>}
          </td>
        )}
      </tr>
    );
  };
  return (
    <table className="matrix io-table">
      <thead>
        <tr><th>Address</th><th>Signal</th><th>Value</th>{onForce && <th>Force</th>}</tr>
      </thead>
      <tbody>
        <tr><th colSpan={onForce ? 4 : 3}>Inputs (field → PLC)</th></tr>
        {machine.inputs.map((i) => row(i.address, i.name, i.note, true, i.analog))}
        <tr><th colSpan={onForce ? 4 : 3}>Outputs (PLC → field)</th></tr>
        {machine.outputs.map((o) => row(o.address, o.name, o.note, false))}
      </tbody>
    </table>
  );
}

export function PlcControls({ sim, apply, onScan }: { sim: PlcSim; apply: (fn: (s: PlcSim) => void) => void; onScan?: () => void }) {
  return (
    <div className="plc-ctl" role="group" aria-label="PLC mode">
      <span className={`plc-mode ${sim.plc.running ? 'run' : 'stop'}`}>{sim.plc.running ? 'RUN' : 'STOP'}</span>
      <button type="button" onClick={() => apply((s) => s.plc.setRunning(!s.plc.running))}>{sim.plc.running ? 'Switch PLC to STOP' : 'Switch PLC to RUN'}</button>
      {!sim.plc.running && (
        <button
          type="button"
          onClick={() => {
            apply((s) => s.singleScan());
            onScan?.();
          }}
        >
          Single scan
        </button>
      )}
      <span className="hint">Scans: {sim.plc.scans}</span>
    </div>
  );
}

export function MachineLog({ machine }: { machine: Machine }) {
  return (
    <>
      <h3>Event log</h3>
      <ul className="event-log plc-log">
        {machine.log.slice(-8).reverse().map((l, i) => <li key={i}><code>{(l.t / 1000).toFixed(1)} s</code> {l.text}</li>)}
        {machine.log.length === 0 && <li>Nothing yet.</li>}
      </ul>
    </>
  );
}
