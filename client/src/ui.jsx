import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';

export function useLoad(path) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const reload = useCallback(() => {
    if (!path) return;
    setError('');
    api(path).then(setData).catch((e) => setError(e.message));
  }, [path]);
  useEffect(reload, [reload]);
  return [data, reload, error];
}

export function Msg({ error, ok }) {
  if (error) return <p className="msg err">{error}</p>;
  if (ok) return <p className="msg ok">{ok}</p>;
  return null;
}

export function PartySelect({ type, value, onChange }) {
  const [parties] = useLoad(type ? `/parties?type=${type}` : '/parties');
  const label = type === 'supplier' ? 'customer' : type === 'dealer' ? 'dealer' : 'customer or dealer';
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} required>
      <option value="">— select {label} —</option>
      {parties?.map((p) => <option key={p.id} value={p.id}>{p.name}{p.phone ? ` (${p.phone})` : ''}{type ? '' : p.type === 'dealer' ? ' · dealer' : ' · customer'}</option>)}
    </select>
  );
}

export function GradeSelect({ value, onChange }) {
  const [items] = useLoad('/items');
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} required>
      <option value="">— grade —</option>
      {items?.map((i) => (
        <optgroup key={i.id} label={i.name}>
          {i.grades.filter((g) => g.active).map((g) => <option key={g.id} value={g.id}>{g.name} ({g.unit})</option>)}
        </optgroup>
      ))}
    </select>
  );
}

// cash + bank split inputs; whatever is left stays on the party's account
export function MoneySplit({ value, onChange, total, label = 'Pay now' }) {
  const set = (k) => (e) => onChange({ ...value, [k]: e.target.value });
  const rest = total == null ? null : Math.round((total - Number(value.cash_amount || 0) - Number(value.bank_amount || 0)) * 100) / 100;
  return (
    <div className="row">
      <label>{label} — cash ₹<input type="number" step="0.01" min="0" value={value.cash_amount} onChange={set('cash_amount')} /></label>
      <label>Bank ₹<input type="number" step="0.01" min="0" value={value.bank_amount} onChange={set('bank_amount')} /></label>
      {total != null && (
        <>
          <button type="button" className="sec" onClick={() => onChange({ cash_amount: total, bank_amount: '' })}>All cash</button>
          <button type="button" className="sec" onClick={() => onChange({ cash_amount: '', bank_amount: total })}>All bank</button>
          <span className="muted">{rest > 0 ? `₹${rest} left on account` : rest < 0 ? 'More than total!' : 'Fully paid'}</span>
        </>
      )}
    </div>
  );
}

// run an async action with error/ok state
export function useAction() {
  const [state, setState] = useState({ error: '', ok: '', busy: false });
  const run = async (fn, okMsg) => {
    setState({ error: '', ok: '', busy: true });
    try {
      const r = await fn();
      setState({ error: '', ok: okMsg || '', busy: false });
      return r;
    } catch (e) {
      setState({ error: e.message, ok: '', busy: false });
    }
  };
  return [state, run];
}
