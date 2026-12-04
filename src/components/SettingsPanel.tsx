import { useState } from 'react';
import type { PartStatus, PartType } from '../engines/wiring/types';

/** Adjustable settings per device type, as a learner would set them on the real device. */
type Spec = { param: string; label: string; unit?: string; options?: (string | number)[]; step?: number; help?: string };
export const SETTINGS: Partial<Record<PartType, Spec[]>> = {
  mcb2: [
    { param: 'curve', label: 'Curve (type)', options: ['B', 'C', 'D'], help: 'B for resistive loads; C or D where there is inrush (motors, transformers).' },
    { param: 'rating', label: 'Rated current In', unit: 'A', options: [2, 4, 6, 10, 13, 16, 20, 25, 32, 40] },
  ],
  mcb3: [
    { param: 'curve', label: 'Curve (type)', options: ['B', 'C', 'D'] },
    { param: 'rating', label: 'Rated current In', unit: 'A', options: [2, 4, 6, 10, 13, 16, 20, 25, 32, 40] },
  ],
  mpcb3: [{ param: 'setting', label: 'Current setting Ir', unit: 'A', step: 0.1, help: 'Set to the motor nameplate full-load current.' }],
  overload: [
    { param: 'setting', label: 'Current setting Ir', unit: 'A', step: 0.1, help: 'Set to the motor nameplate full-load current for the connection used.' },
    { param: 'tripClass', label: 'Trip class', options: [10, 20, 30], help: 'Class 10 for normal starting; 20 or 30 for long, heavy starts.' },
  ],
  rcd2: [{ param: 'idn', label: 'Rated residual current IΔn', unit: 'mA', options: [10, 30, 100, 300] }],
  vfd: [
    { param: 'motorVolts', label: 'Motor rated voltage', unit: 'V', step: 1 },
    { param: 'motorAmps', label: 'Motor rated current', unit: 'A', step: 0.1, help: 'Motor data comes from the nameplate. The drive protects the motor using the rated current.' },
    { param: 'motorHz', label: 'Motor rated frequency', unit: 'Hz', options: [50, 60] },
    { param: 'motorRpm', label: 'Motor rated speed', unit: 'rpm', step: 1 },
    { param: 'accelS', label: 'Acceleration time (0 → rated Hz)', unit: 's', step: 0.5 },
    { param: 'decelS', label: 'Deceleration time (rated Hz → 0)', unit: 's', step: 0.5, help: 'A heavy, high-inertia load needs longer ramps, or a braking resistor to stop quickly.' },
    { param: 'minHz', label: 'Minimum frequency', unit: 'Hz', step: 1 },
    { param: 'maxHz', label: 'Maximum frequency', unit: 'Hz', step: 1 },
    { param: 'controlSource', label: 'Start/stop from', options: ['terminal', 'keypad'] },
    { param: 'refSource', label: 'Speed reference from', options: ['AI1', 'AI2', 'keypad', 'PID'] },
    { param: 'stopMode', label: 'Stop mode', options: ['ramp', 'coast'] },
    { param: 'setpoint', label: 'PID setpoint', unit: 'bar', step: 0.1 },
    { param: 'kp', label: 'PID gain Kp', unit: 'Hz/bar', step: 0.5 },
    { param: 'ti', label: 'PID integral time Ti', unit: 's', step: 0.5 },
    { param: 'ai2Max', label: 'AI2 range: 20 mA =', unit: 'bar', step: 0.5, help: 'AI2 scaling must match the transmitter range (4 mA = 0).' },
  ],
};

/** Some settings only matter in some set-ups: show what the lesson asks for. */
export function settingsFor(type: PartType, only?: string[]): Spec[] {
  const all = SETTINGS[type] ?? [];
  return only?.length ? all.filter((s) => only.includes(s.param)) : all;
}

export function SettingsPanel({ part, status, onApply, only }: { part: string; status: PartStatus; onApply: (param: string, value: string | number) => void; only?: string[] }) {
  const spec = settingsFor(status.type, only);
  const current = (status.params ?? {}) as Record<string, string | number | undefined>;
  const [draft, setDraft] = useState<Record<string, string>>({});
  if (!spec.length) return null;
  return (
    <div className="config-panel">
      <h3>{part} settings</h3>
      {spec.map((s) => {
        const id = `set-${part}-${s.param}`;
        const v = draft[s.param] ?? String(current[s.param] ?? '');
        return (
          <div key={s.param} className="reading-row">
            <label htmlFor={id}>{s.label}</label>
            {s.options ? (
              <select id={id} value={v} onChange={(e) => { setDraft({ ...draft, [s.param]: e.target.value }); const n = Number(e.target.value); onApply(s.param, Number.isNaN(n) ? e.target.value : n); }}>
                {v === '' && <option value="">choose…</option>}
                {s.options.map((o) => <option key={o} value={String(o)}>{o}</option>)}
              </select>
            ) : (
              <input
                id={id}
                inputMode="decimal"
                value={v}
                onChange={(e) => setDraft({ ...draft, [s.param]: e.target.value })}
                onBlur={() => { const n = Number(v); if (v.trim() !== '' && !Number.isNaN(n) && n > 0) onApply(s.param, n); }}
              />
            )}
            {s.unit && <span className="unit">{s.unit}</span>}
          </div>
        );
      })}
      {spec.filter((s) => s.help).map((s) => <p key={s.param} className="hint">{s.help}</p>)}
    </div>
  );
}
