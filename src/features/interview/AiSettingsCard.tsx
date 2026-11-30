import { useEffect, useState } from 'react';
import { Card, Field, Notice, useAction } from '../../components/ui';
import { AI_MODELS, aiAssess, loadAi, saveAi, type AiSettings } from './ai';

/** Trainer-only: switch interview AI mode on for this device. */
export function AiSettingsCard() {
  const [s, setS] = useState<AiSettings | null>(null);
  const [key, setKey] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const { busy, run, error } = useAction();
  useEffect(() => void loadAi().then((x) => { setS(x); setKey(x.key); }), []);
  if (!s) return null;
  const update = (p: Partial<AiSettings>) =>
    run(async () => {
      await saveAi(p);
      setS(await loadAi());
      setMsg('Saved on this device.');
    });

  return (
    <Card title="Interview practice: AI mode">
      <p>
        Off by default: the interview practice works offline with a reviewed question bank. With AI mode on, learners can choose to let Claude read the advert,
        write the questions and give feedback.
      </p>
      <Notice kind="warn">
        AI mode needs internet, sends the job advert and the learner&apos;s answers to Anthropic, and is charged to the API key per use. The key is stored only on
        this device, is never put in backups or progress files, and anyone using this device can use it. On a shared device, use a key with a low spending limit.
      </Notice>
      <label className="check">
        <input
          type="checkbox"
          checked={s.enabled}
          onChange={(e) => {
            setS({ ...s, enabled: e.target.checked });
            void update({ enabled: e.target.checked });
          }}
        />
        <span>Allow AI mode for interview practice on this device</span>
      </label>
      <Field label="Anthropic API key" hint="Starts with sk-ant-. Create one in the Claude Console.">
        {(id) => <input id={id} type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" />}
      </Field>
      <Field label="Model">
        {(id) => (
          <select id={id} value={s.model} onChange={(e) => update({ model: e.target.value })}>
            {AI_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        )}
      </Field>
      <div className="actions">
        <button className="primary" disabled={busy} onClick={() => update({ key })}>Save key</button>
        <button
          disabled={busy || !key}
          onClick={() =>
            run(async () => {
              await saveAi({ key });
              const cur = await loadAi();
              await aiAssess({ ...cur, enabled: true }, 'technician', { id: 't', category: 'motivation', difficulty: 'easy', skills: [], text: 'Tell me about yourself.', keyPoints: [], model: '' }, 'I am an apprentice electrician.');
              setMsg('Connection works.');
            })
          }
        >
          Test connection
        </button>
        <button className="danger" disabled={busy || !s.key} onClick={() => { setKey(''); void update({ key: '', enabled: false }); }}>Remove key</button>
      </div>
      {msg && !error && <p className="hint" role="status">{msg}</p>}
      {error && <Notice kind="error">{error}</Notice>}
    </Card>
  );
}
