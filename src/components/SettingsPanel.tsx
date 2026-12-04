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
};

export function SettingsPanel({ part, status, onApply }: { part: string; status: PartStatus; onApply: (param: string, value: string | number) => void }) {
  const spec = SETTINGS[status.type] ?? [];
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
