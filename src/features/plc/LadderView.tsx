import { Fragment, useState } from 'react';
import type { Plc } from '../../engines/plc/plc';
import type { CmpOp, Contact, ContactKind, Output, Program, Rung, RungMonitor, Value } from '../../engines/plc/types';

type Sel = { rung: number; at: ['c', number, number, number] | ['o', number] } | null;
const SYM: Record<ContactKind, string> = { NO: '┤ ├', NC: '┤/├', P: '┤P├', N: '┤N├', CMP: 'CMP' };
const CONTACT_KINDS: { id: ContactKind; label: string }[] = [
  { id: 'NO', label: 'NO contact: TRUE when the tag is TRUE' },
  { id: 'NC', label: 'NC contact: TRUE when the tag is FALSE' },
  { id: 'P', label: 'P: rising edge (TRUE for one scan)' },
  { id: 'N', label: 'N: falling edge (TRUE for one scan)' },
  { id: 'CMP', label: 'Compare (>, <, ==…)' },
];
const OUT_KINDS: Output['kind'][] = ['COIL', 'SET', 'RESET', 'TON', 'TOF', 'TP', 'CTU', 'MOVE', 'MATH'];
const OPS: CmpOp[] = ['>', '>=', '<', '<=', '==', '<>'];

function fmt(v: Value | undefined) {
  if (v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function outText(o: Output) {
  switch (o.kind) {
    case 'COIL':
      return { top: o.tag, sym: '( )' };
    case 'SET':
      return { top: o.tag, sym: '(S)' };
    case 'RESET':
      return { top: o.tag, sym: '(R)' };
    case 'TON':
    case 'TOF':
    case 'TP':
      return { top: o.tag, sym: `${o.kind} ${o.pt / 1000} s` };
    case 'CTU':
      return { top: o.tag, sym: `CTU PV ${o.pv}${o.reset ? ` R:${o.reset}` : ''}` };
    case 'MOVE':
      return { top: o.dst, sym: `MOVE ${o.src}` };
    case 'MATH':
      return { top: o.dst, sym: `${o.a} ${o.op} ${o.b}` };
  }
}

/** Tag names the editor offers: program tags, plus members of timers and counters used. */
export function tagChoices(p: Program): string[] {
  const names = p.tags.map((t) => t.name);
  for (const r of p.rungs)
    for (const o of r.outputs) {
      if (o.kind === 'TON' || o.kind === 'TOF' || o.kind === 'TP') names.push(`${o.tag}.Q`, `${o.tag}.ET`);
      if (o.kind === 'CTU') names.push(`${o.tag}.Q`, `${o.tag}.CV`);
    }
  return [...new Set(names)];
}

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

export function LadderView({
  program,
  monitor,
  plc,
  editable,
  onChange,
}: {
  program: Program;
  monitor?: RungMonitor[] | null;
  plc?: Plc | null;
  editable: boolean;
  onChange?: (p: Program) => void;
}) {
  const [sel, setSel] = useState<Sel>(null);
  const tags = tagChoices(program);
  const firstBool = program.tags.find((t) => t.type === 'BOOL')?.name ?? 'I0.0';
  const edit = (fn: (p: Program) => void) => {
    const next = clone(program);
    fn(next);
    onChange?.(next);
  };
  const forced = (tag: string) => !!plc && plc.forces.has(plc.addr(tag));

  return (
    <div className="ladder" aria-label="Ladder program">
      <datalist id="plc-tags">{tags.map((t) => <option key={t} value={t} />)}</datalist>
      {program.rungs.map((r, ri) => {
        const m = monitor?.[ri];
        return (
          <section key={r.id + ri} className="rung" aria-label={`Rung ${ri + 1}`}>
            <header className="rung-head">
              <strong>Rung {ri + 1}</strong>
              {editable ? (
                <input className="rung-comment" aria-label={`Rung ${ri + 1} comment`} value={r.comment ?? ''} placeholder="Comment: what this rung does" onChange={(e) => edit((p) => { p.rungs[ri].comment = e.target.value; })} />
              ) : (
                r.comment && <span className="hint">{r.comment}</span>
              )}
              {editable && (
                <span className="rung-tools">
                  <button type="button" aria-label={`Delete rung ${ri + 1}`} onClick={() => { setSel(null); edit((p) => { p.rungs.splice(ri, 1); }); }}>Delete rung</button>
                </span>
              )}
            </header>
            <div className={`rung-body ${m?.power ? 'pf' : ''}`}>
              <span className={`rail ${monitor ? 'pf' : ''}`} aria-hidden="true" />
              {r.blocks.length === 0 && <span className="wire pf-always" aria-hidden="true">always</span>}
              {r.blocks.map((block, bi) => (
                <Fragment key={bi}>
                {bi > 0 && <span className="wire" aria-hidden="true" />}
                <div className={`block ${block.length > 1 ? 'parallel' : ''}`}>
                  {block.map((branch, ki) => (
                    <div key={ki} className="branch">
                      {branch.map((c, ci) => {
                        const flow = m?.flow[bi]?.[ki]?.[ci];
                        const closed = m?.closed[bi]?.[ki]?.[ci];
                        const isSel = sel?.rung === ri && sel.at[0] === 'c' && sel.at[1] === bi && sel.at[2] === ki && sel.at[3] === ci;
                        const val = plc ? plc.read(c.tag) : undefined;
                        return (
                          <button
                            type="button"
                            key={ci}
                            className={`cell contact ${flow ? 'flow' : ''} ${closed ? 'closed' : ''} ${isSel ? 'sel' : ''}`}
                            aria-label={`${c.kind === 'CMP' ? `compare ${c.tag} ${c.op} ${c.value}` : `${c.kind} contact ${c.tag}`}${monitor ? `, ${closed ? 'TRUE' : 'FALSE'}` : ''}`}
                            onClick={() => editable && setSel(isSel ? null : { rung: ri, at: ['c', bi, ki, ci] })}
                          >
                            <span className="cell-tag">{c.tag}{forced(c.tag) ? ' F' : ''}</span>
                            <span className="cell-sym">{c.kind === 'CMP' ? `${c.op} ${c.value}` : SYM[c.kind]}</span>
                            {monitor && <span className="cell-val">{fmt(val)}</span>}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
                </Fragment>
              ))}
              <span className="wire" aria-hidden="true" />
              <div className="outs">
                {r.outputs.map((o, oi) => {
                  const t = outText(o);
                  const isSel = sel?.rung === ri && sel.at[0] === 'o' && sel.at[1] === oi;
                  const extra =
                    plc && (o.kind === 'TON' || o.kind === 'TOF' || o.kind === 'TP')
                      ? ` ET ${((plc.read(`${o.tag}.ET`) as number) / 1000).toFixed(1)} s Q ${fmt(plc.read(`${o.tag}.Q`))}`
                      : plc && o.kind === 'CTU'
                        ? ` CV ${fmt(plc.read(`${o.tag}.CV`))}`
                        : plc && 'tag' in o
                          ? ` ${fmt(plc.read(o.tag))}`
                          : plc && 'dst' in o
                            ? ` = ${fmt(plc.read(o.dst))}`
                            : '';
                  return (
                    <button type="button" key={oi} className={`cell out ${m?.power ? 'flow' : ''} ${isSel ? 'sel' : ''}`} aria-label={`output ${o.kind} ${t.top}${monitor ? `, rung ${m?.power ? 'TRUE' : 'FALSE'}` : ''}`} onClick={() => editable && setSel(isSel ? null : { rung: ri, at: ['o', oi] })}>
                      <span className="cell-tag">{t.top}</span>
                      <span className="cell-sym">{t.sym}</span>
                      {monitor && <span className="cell-val">{extra.trim()}</span>}
                    </button>
                  );
                })}
              </div>
              <span className={`rail ${monitor ? 'pf' : ''}`} aria-hidden="true" />
            </div>
            {editable && (
              <div className="rung-add">
                <button type="button" onClick={() => { setSel({ rung: ri, at: ['c', r.blocks.length, 0, 0] }); edit((p) => { p.rungs[ri].blocks.push([[{ kind: 'NO', tag: firstBool }]]); }); }}>+ contact in series</button>
                <button type="button" onClick={() => { setSel({ rung: ri, at: ['o', r.outputs.length] }); edit((p) => { p.rungs[ri].outputs.push({ kind: 'COIL', tag: firstBool }); }); }}>+ output</button>
              </div>
            )}
            {editable && sel?.rung === ri && sel.at[0] === 'c' && (
              <ContactEditor
                c={r.blocks[sel.at[1]][sel.at[2]][sel.at[3]]}
                onChange={(c) => edit((p) => { const [, bi, ki, ci] = sel.at as ['c', number, number, number]; p.rungs[ri].blocks[bi][ki][ci] = c; })}
                onDelete={() => {
                  const [, bi, ki, ci] = sel.at as ['c', number, number, number];
                  setSel(null);
                  edit((p) => {
                    const blk = p.rungs[ri].blocks[bi];
                    blk[ki].splice(ci, 1);
                    if (!blk[ki].length) blk.splice(ki, 1);
                    if (!blk.length) p.rungs[ri].blocks.splice(bi, 1);
                  });
                }}
                onSeries={() => {
                  const [, bi, ki, ci] = sel.at as ['c', number, number, number];
                  setSel({ rung: ri, at: ['c', bi, ki, ci + 1] });
                  edit((p) => { p.rungs[ri].blocks[bi][ki].splice(ci + 1, 0, { kind: 'NO', tag: firstBool }); });
                }}
                onParallel={() => {
                  const [, bi] = sel.at as ['c', number, number, number];
                  setSel({ rung: ri, at: ['c', bi, r.blocks[bi].length, 0] });
                  edit((p) => { p.rungs[ri].blocks[bi].push([{ kind: 'NO', tag: firstBool }]); });
                }}
              />
            )}
            {editable && sel?.rung === ri && sel.at[0] === 'o' && (
              <OutputEditor
                o={r.outputs[sel.at[1]]}
                onChange={(o) => edit((p) => { p.rungs[ri].outputs[(sel.at as ['o', number])[1]] = o; })}
                onDelete={() => { const oi = (sel.at as ['o', number])[1]; setSel(null); edit((p) => { p.rungs[ri].outputs.splice(oi, 1); }); }}
              />
            )}
          </section>
        );
      })}
      {editable && (
        <button type="button" onClick={() => { setSel({ rung: program.rungs.length, at: ['c', 0, 0, 0] }); edit((p) => { p.rungs.push({ id: `R${Date.now().toString(36)}`, blocks: [[[{ kind: 'NO', tag: firstBool }]]], outputs: [{ kind: 'COIL', tag: firstBool }] }); }); }}>
          + Add rung
        </button>
      )}
    </div>
  );
}

function ContactEditor({ c, onChange, onDelete, onSeries, onParallel }: { c: Contact; onChange: (c: Contact) => void; onDelete: () => void; onSeries: () => void; onParallel: () => void }) {
  return (
    <div className="el-editor" role="group" aria-label="Edit contact">
      <label>
        Type{' '}
        <select aria-label="Contact type" value={c.kind} onChange={(e) => onChange({ ...c, kind: e.target.value as ContactKind, ...(e.target.value === 'CMP' ? { op: c.op ?? '>', value: c.value ?? 0 } : { op: undefined, value: undefined }) })}>
          {CONTACT_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
        </select>
      </label>
      <label>
        Tag <input aria-label="Contact tag" list="plc-tags" value={c.tag} onChange={(e) => onChange({ ...c, tag: e.target.value.trim() })} />
      </label>
      {c.kind === 'CMP' && (
        <>
          <label>
            Op{' '}
            <select aria-label="Compare operator" value={c.op} onChange={(e) => onChange({ ...c, op: e.target.value as CmpOp })}>
              {OPS.map((o) => <option key={o}>{o}</option>)}
            </select>
          </label>
          <label>
            Value <input aria-label="Compare value" list="plc-tags" value={String(c.value ?? '')} onChange={(e) => onChange({ ...c, value: Number.isNaN(Number(e.target.value)) || e.target.value === '' ? e.target.value : Number(e.target.value) })} />
          </label>
        </>
      )}
      <span className="actions">
        <button type="button" onClick={onSeries}>+ series after</button>
        <button type="button" onClick={onParallel}>+ parallel branch</button>
        <button type="button" className="danger" onClick={onDelete}>Delete contact</button>
      </span>
    </div>
  );
}

function OutputEditor({ o, onChange, onDelete }: { o: Output; onChange: (o: Output) => void; onDelete: () => void }) {
  const change = (kind: Output['kind']) => {
    const tag = 'tag' in o ? o.tag : 'dst' in o ? o.dst : 'Q0.0';
    if (kind === 'COIL' || kind === 'SET' || kind === 'RESET') onChange({ kind, tag });
    else if (kind === 'TON' || kind === 'TOF' || kind === 'TP') onChange({ kind, tag: /^T\d/.test(tag) ? tag : 'T1', pt: 1000 });
    else if (kind === 'CTU') onChange({ kind, tag: /^C\d/.test(tag) ? tag : 'C1', pv: 5 });
    else if (kind === 'MOVE') onChange({ kind, src: 0, dst: tag });
    else onChange({ kind, op: '+', a: 0, b: 0, dst: tag });
  };
  const num = (v: string) => (v.trim() !== '' && !Number.isNaN(Number(v)) ? Number(v) : v.trim());
  return (
    <div className="el-editor" role="group" aria-label="Edit output">
      <label>
        Instruction{' '}
        <select aria-label="Output instruction" value={o.kind} onChange={(e) => change(e.target.value as Output['kind'])}>
          {OUT_KINDS.map((k) => <option key={k}>{k}</option>)}
        </select>
      </label>
      {'tag' in o && (
        <label>
          {o.kind === 'TON' || o.kind === 'TOF' || o.kind === 'TP' ? 'Timer' : o.kind === 'CTU' ? 'Counter' : 'Tag'}{' '}
          <input aria-label="Output tag" list="plc-tags" value={o.tag} onChange={(e) => onChange({ ...o, tag: e.target.value.trim() })} />
        </label>
      )}
      {(o.kind === 'TON' || o.kind === 'TOF' || o.kind === 'TP') && (
        <label>
          Preset (s) <input aria-label="Timer preset seconds" inputMode="decimal" value={o.pt / 1000} onChange={(e) => { const n = Number(e.target.value); if (n > 0) onChange({ ...o, pt: Math.round(n * 1000) }); }} />
        </label>
      )}
      {o.kind === 'CTU' && (
        <>
          <label>
            Preset PV <input aria-label="Counter preset" inputMode="numeric" value={o.pv} onChange={(e) => { const n = Number(e.target.value); if (n > 0) onChange({ ...o, pv: Math.round(n) }); }} />
          </label>
          <label>
            Reset tag <input aria-label="Counter reset tag" list="plc-tags" value={o.reset ?? ''} onChange={(e) => onChange({ ...o, reset: e.target.value.trim() || undefined })} />
          </label>
        </>
      )}
      {o.kind === 'MOVE' && (
        <>
          <label>
            Source <input aria-label="Move source" list="plc-tags" value={String(o.src)} onChange={(e) => onChange({ ...o, src: num(e.target.value) })} />
          </label>
          <label>
            Destination <input aria-label="Move destination" list="plc-tags" value={o.dst} onChange={(e) => onChange({ ...o, dst: e.target.value.trim() })} />
          </label>
        </>
      )}
      {o.kind === 'MATH' && (
        <>
          <label>
            A <input aria-label="Math A" list="plc-tags" value={String(o.a)} onChange={(e) => onChange({ ...o, a: num(e.target.value) })} />
          </label>
          <label>
            Op{' '}
            <select aria-label="Math operator" value={o.op} onChange={(e) => onChange({ ...o, op: e.target.value as '+' })}>
              {['+', '-', '*', '/'].map((x) => <option key={x}>{x}</option>)}
            </select>
          </label>
          <label>
            B <input aria-label="Math B" list="plc-tags" value={String(o.b)} onChange={(e) => onChange({ ...o, b: num(e.target.value) })} />
          </label>
          <label>
            Result in <input aria-label="Math destination" list="plc-tags" value={o.dst} onChange={(e) => onChange({ ...o, dst: e.target.value.trim() })} />
          </label>
        </>
      )}
      <button type="button" className="danger" onClick={onDelete}>Delete output</button>
    </div>
  );
}

export type { Rung };
