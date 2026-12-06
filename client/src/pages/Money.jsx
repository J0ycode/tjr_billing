import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, isAdmin, isOwner, money, today } from '../api.js';
import { Msg, useAction, useLoad } from '../ui.jsx';

export function Payments() {
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [rows, reload] = useLoad(`/payments?from=${from}&to=${to}`);
  const [st, run] = useAction();
  const del = (id) => confirm('Delete this payment?') && run(() => api(`/payments/${id}`, { method: 'DELETE' }), 'Deleted').then(reload);
  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 10 }}>
        <h2 style={{ margin: 0 }}>Payments</h2>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <p className="muted">To add a payment, open the customer or dealer from Customers & Dealers.</p>
      <table className="cards">
        <thead><tr><th>Date</th><th>Party</th><th>Type</th><th>Mode</th><th>Status</th><th className="n">Amount</th><th /></tr></thead>
        <tbody>
          {rows?.map((p) => (
            <tr key={p.id}>
              <td data-label="Date">{p.pay_date}</td><td data-label="Party"><Link to={`/parties/${p.party_id}`}>{p.party}</Link></td><td data-label="Type">{p.kind}{p.bill_id ? ` (bill #${p.bill_id})` : ''}</td>
              <td data-label="Mode">{p.mode}{p.utr ? ` · ${p.utr}` : ''}</td><td data-label="Status"><span className={`tag ${p.status}`}>{p.status}</span></td>
              <td className="n" data-label="Amount">{money(p.amount)}</td>
              <td>{isOwner() && <button className="link" onClick={() => del(p.id)}>delete</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Msg {...st} />
    </div>
  );
}

function MarkPaid({ p, onDone }) {
  const [utr, setUtr] = useState('');
  const [d, setD] = useState(today());
  const [st, run] = useAction();
  const go = async () => (await run(() => api(`/payments/${p.id}/mark-paid`, { method: 'POST', body: { utr, pay_date: d } }))) && onDone();
  return (
    <div className="row">
      <input placeholder="UTR / ref no" value={utr} onChange={(e) => setUtr(e.target.value)} />
      <input type="date" value={d} onChange={(e) => setD(e.target.value)} />
      <button onClick={go} disabled={!utr || st.busy}>Mark paid</button>
      <Msg {...st} />
    </div>
  );
}

export function BankQueue() {
  const [rows, reload] = useLoad('/bank-queue');
  const total = rows?.reduce((s, p) => s + Number(p.amount), 0) || 0;
  return (
    <div className="card">
      <h2>Bank section — transfers to do — {money(total)}</h2>
      <p className="muted">Transfer in your bank app, then enter the UTR and mark paid.</p>
      <table className="cards">
        <thead><tr><th>Date</th><th>Customer</th><th>Bank details</th><th className="n">Amount</th><th>Done</th></tr></thead>
        <tbody>
          {rows?.map((p) => (
            <tr key={p.id}>
              <td data-label="Date">{p.pay_date}</td>
              <td data-label="Customer"><Link to={`/parties/${p.party_id}`}>{p.party}</Link><div className="muted">{p.phone}{p.bill_id ? ` · bill #${p.bill_id}` : ''} · {p.kind}</div></td>
              <td data-label="Bank">{p.bank_account
                ? <>{p.bank_holder}<br />{p.bank_name} · A/c <b>{p.bank_account}</b><br />IFSC <b>{p.bank_ifsc}</b></>
                : <span className="msg err">No bank details</span>}{p.upi_id && <div>UPI {p.upi_id}</div>}</td>
              <td className="n" data-label="Amount"><b>{money(p.amount)}</b></td>
              <td data-label="Done">{isAdmin() ? <MarkPaid p={p} onDone={reload} /> : <span className="tag pending">waiting for admin</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows && !rows.length && <p className="muted">Nothing pending.</p>}
    </div>
  );
}

const CATEGORIES = ['Loading/Unloading', 'Tea & Food', 'Transport', 'Salary/Wages', 'Electricity', 'Rent', 'Repairs', 'Other'];
const monthStart = () => `${today().slice(0, 8)}01`;

export function Expenses() {
  const [tab, setTab] = useState('expense');
  const blank = { exp_date: today(), amount: '', mode: 'cash', category: '', note: '' };
  const [f, setF] = useState(blank);
  const [flt, setFlt] = useState({ from: monthStart(), to: today(), kind: '' });
  const q = new URLSearchParams({ from: flt.from, to: flt.to, ...(flt.kind && { kind: flt.kind }) });
  const [rows, reload, loadErr] = useLoad(`/expenses?${q}`);
  const [st, run] = useAction();
  const isCash = tab === 'cash_in';
  const submit = async (e) => {
    e.preventDefault();
    const body = isCash ? { ...f, kind: 'cash_in', mode: 'cash', category: 'Cash added' } : { ...f, kind: 'expense' };
    if (await run(() => api('/expenses', { method: 'POST', body }), 'Saved')) { setF({ ...f, amount: '', category: '', note: '' }); reload(); }
  };
  const del = (id) => confirm('Delete?') && run(() => api(`/expenses/${id}`, { method: 'DELETE' })).then(reload);
  const sum = (k) => rows?.filter((x) => x.kind === k).reduce((s, x) => s + Number(x.amount), 0) || 0;
  const spent = sum('expense');
  const added = sum('cash_in');
  const byCat = Object.entries((rows || []).filter((x) => x.kind === 'expense')
    .reduce((m, x) => ({ ...m, [x.category || 'Other']: (m[x.category || 'Other'] || 0) + Number(x.amount) }), {}))
    .sort((a, b) => b[1] - a[1]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <form className="card" onSubmit={submit}>
        <h2>Expenses &amp; Cash</h2>
        <div className="tabs" role="group" aria-label="Entry type">
          <button type="button" className={!isCash ? 'on' : ''} aria-pressed={!isCash} onClick={() => setTab('expense')}>Add expense</button>
          <button type="button" className={isCash ? 'on' : ''} aria-pressed={isCash} onClick={() => setTab('cash_in')}>Add cash</button>
        </div>
        <div className="row">
          <label>Date<input type="date" value={f.exp_date} onChange={set('exp_date')} required /></label>
          <label>Amount<input type="number" inputMode="decimal" step="0.01" min="0.01" value={f.amount} onChange={set('amount')} required /></label>
          {isCash ? (
            <label>From (owner, bank withdrawal…)<input value={f.note} onChange={set('note')} required /></label>
          ) : (
            <>
              <label>Mode<select value={f.mode} onChange={set('mode')}><option value="cash">Cash</option><option value="bank">Bank</option></select></label>
              <label>Category<input list="exp-cats" value={f.category} onChange={set('category')} required /></label>
              <datalist id="exp-cats">{CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
              <label>Note<input value={f.note} onChange={set('note')} /></label>
            </>
          )}
          <button disabled={st.busy}>{isCash ? 'Add cash' : 'Add expense'}</button>
        </div>
        <Msg {...st} />
      </form>
      <div className="card">
        <div className="row">
          <label>From<input type="date" value={flt.from} onChange={(e) => setFlt({ ...flt, from: e.target.value })} /></label>
          <label>To<input type="date" value={flt.to} onChange={(e) => setFlt({ ...flt, to: e.target.value })} /></label>
          <label>Show<select value={flt.kind} onChange={(e) => setFlt({ ...flt, kind: e.target.value })}>
            <option value="">All</option><option value="expense">Expenses</option><option value="cash_in">Cash added</option>
          </select></label>
        </div>
        <Msg error={loadErr} />
        {!rows && !loadErr && <p className="muted">Loading…</p>}
        {rows && (
          <>
            <div className="stats">
              <div className="stat"><span>Total expenses</span><b>{money(spent)}</b></div>
              <div className="stat"><span>Total cash added</span><b>{money(added)}</b></div>
              <div className="stat"><span>Net</span><b>{money(added - spent)}</b></div>
            </div>
            {byCat.length > 0 && (
              <table>
                <thead><tr><th>Category</th><th className="n">Total</th></tr></thead>
                <tbody>{byCat.map(([c, t]) => <tr key={c}><td>{c}</td><td className="n">{money(t)}</td></tr>)}</tbody>
              </table>
            )}
            {rows.length ? (
              <table className="cards">
                <thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Note</th><th>Mode</th><th className="n">Amount</th><th>By</th><th /></tr></thead>
                <tbody>
                  {rows.map((x) => (
                    <tr key={x.id}>
                      <td data-label="Date">{x.exp_date}</td>
                      <td data-label="Type"><span className="tag">{x.kind === 'cash_in' ? 'Cash added' : 'Expense'}</span></td>
                      <td data-label="Category">{x.category}</td><td data-label="Note">{x.note}</td><td data-label="Mode">{x.mode}</td>
                      <td className="n" data-label="Amount">{money(x.amount)}</td><td data-label="By">{x.by_name}</td>
                      <td>{isOwner() && <button className="link" onClick={() => del(x.id)}>delete</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <p className="muted">No entries in this period.</p>}
          </>
        )}
      </div>
    </>
  );
}
