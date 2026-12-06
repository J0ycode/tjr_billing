import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, isOwner, money, qty, today } from '../api.js';
import { GradeSelect, MoneySplit, Msg, PartySelect, useAction, useLoad } from '../ui.jsx';
import { ShopHead } from './Buying.jsx';

let lineSeq = 0;
const blankLine = () => ({ key: ++lineSeq, grade_id: '', qty: '', rate: '' });
const TABS = [
  { who: 'dealer', label: 'Sell to dealer' },
  { who: 'supplier', label: 'Sell to customer (accessories, coconut…)' },
];

export function Sales() {
  const nav = useNavigate();
  const [who, setWho] = useState('dealer');
  const [f, setF] = useState({ party_id: '', sale_date: today(), note: '' });
  const [lines, setLines] = useState([blankLine()]);
  const [pay, setPay] = useState({ cash_amount: '', bank_amount: '' });
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [list, , listErr] = useLoad(`/sales?from=${from}&to=${to}`);
  const [prices] = useLoad(`/prices?date=${f.sale_date}`);
  const [st, run] = useAction();
  const pickGrade = (i, v) => setLines(lines.map((l, j) => {
    if (j !== i) return l;
    const p = prices?.find((r) => String(r.grade_id) === String(v));
    return { ...l, grade_id: v, rate: l.rate === '' && p?.sell_rate != null ? String(p.sell_rate) : l.rate };
  }));
  const setLine = (i, k, v) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const total = lines.reduce((s, l) => s + Number(l.qty || 0) * Number(l.rate || 0), 0);
  const switchTab = (w) => { setWho(w); setF({ ...f, party_id: '' }); };
  const submit = async (e) => {
    e.preventDefault();
    const body = {
      ...f,
      cash_amount: Number(pay.cash_amount || 0),
      bank_amount: Number(pay.bank_amount || 0),
      lines: lines.map(({ grade_id, qty: q, rate }) => ({ grade_id, qty: q, rate })),
    };
    const s = await run(() => api('/sales', { method: 'POST', body }));
    if (s) nav(`/sales/${s.id}`);
  };
  return (
    <>
      <div className="row" role="tablist" style={{ marginBottom: 10 }}>
        {TABS.map((t) => (
          <button key={t.who} type="button" role="tab" aria-selected={who === t.who} className={who === t.who ? '' : 'sec'} onClick={() => switchTab(t.who)}>{t.label}</button>
        ))}
      </div>
      <form className="card" onSubmit={submit}>
        <h2>{TABS.find((t) => t.who === who).label}</h2>
        <div className="row" style={{ marginBottom: 10 }}>
          <label>{who === 'dealer' ? 'Dealer' : 'Customer'}<PartySelect key={who} type={who} value={f.party_id} onChange={(v) => setF({ ...f, party_id: v })} /></label>
          <label>Date<input type="date" value={f.sale_date} onChange={(e) => setF({ ...f, sale_date: e.target.value })} /></label>
          <label>Note / vehicle no<input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        </div>
        {lines.map((l, i) => (
          <div className="row" key={l.key} style={{ marginBottom: 6 }}>
            <GradeSelect value={l.grade_id} onChange={(v) => pickGrade(i, v)} />
            <input type="number" inputMode="decimal" step="0.001" min="0" placeholder="Qty" aria-label="Qty" value={l.qty} onChange={(e) => setLine(i, 'qty', e.target.value)} required />
            <input type="number" inputMode="decimal" step="0.01" min="0" placeholder="Rate" aria-label="Rate" value={l.rate} onChange={(e) => setLine(i, 'rate', e.target.value)} required />
            <span className="muted">{money(Number(l.qty || 0) * Number(l.rate || 0))}</span>
            {lines.length > 1 && <button type="button" className="link" onClick={() => setLines(lines.filter((_, j) => j !== i))}>remove</button>}
          </div>
        ))}
        <div className="row" style={{ marginBottom: 10 }}>
          <button type="button" className="sec" onClick={() => setLines([...lines, blankLine()])}>+ Line</button>
          <b style={{ marginLeft: 'auto' }}>Total {money(total)}</b>
        </div>
        <MoneySplit label="Received now" value={pay} onChange={setPay} total={total} />
        <div className="row">
          <button disabled={st.busy}>Save & print bill</button>
        </div>
        <Msg {...st} />
      </form>
      <div className="card">
        <div className="row" style={{ marginBottom: 10 }}>
          <h3 style={{ margin: 0 }}>Sales</h3>
          <input type="date" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} />
          <input type="date" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        {listErr && <Msg error={listErr} />}
        <table className="cards">
          <thead><tr><th>No</th><th>Date</th><th>Party</th><th>Items</th><th className="n">Total</th></tr></thead>
          <tbody>
            {list?.map((s) => (
              <tr key={s.id}>
                <td data-label="No"><Link to={`/sales/${s.id}`}>#{s.id}</Link></td><td data-label="Date">{s.sale_date}</td>
                <td data-label="Party"><Link to={`/parties/${s.party_id}`}>{s.party}</Link> <span className="tag">{s.party_type === 'dealer' ? 'dealer' : 'customer'}</span></td>
                <td data-label="Items">{s.items}</td><td className="n" data-label="Total">{money(s.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {list && !list.length && <p className="muted">No sales.</p>}
      </div>
    </>
  );
}

export function SalePrint() {
  const { id } = useParams();
  const nav = useNavigate();
  const [s, , error] = useLoad(`/sales/${id}`);
  const [st, run] = useAction();
  if (error) return <Msg error={error} />;
  if (!s) return null;
  const del = async () => confirm('Delete this sale? Stock is returned.') &&
    (await run(() => api(`/sales/${id}`, { method: 'DELETE' }))) && nav('/sales');
  return (
    <>
      <div className="row noprint" style={{ marginBottom: 12 }}>
        <button onClick={() => window.print()}>Print</button>
        {isOwner() && !s.bill_id && <button className="danger" onClick={del}>Delete sale</button>}
        <Msg {...st} />
      </div>
      <div className="print">
        <ShopHead title="SALE BILL" no={s.id} date={s.sale_date} />
        <p>Bill to: <b>{s.party.name}</b>{s.party.gstin ? ` · GSTIN ${s.party.gstin}` : ''}<br />{s.party.address}</p>
        <table>
          <thead><tr><th>#</th><th>Item</th><th className="n">Qty</th><th className="n">Rate</th><th className="n">Amount</th></tr></thead>
          <tbody>
            {s.lines.map((l, i) => (
              <tr key={l.id}><td>{i + 1}</td><td>{l.item} / {l.grade}</td><td className="n">{qty(l.qty)} {l.unit}</td><td className="n">{money(l.rate)}</td><td className="n">{money(l.amount)}</td></tr>
            ))}
          </tbody>
        </table>
        <table className="totals"><tbody><tr className="grand"><td>Total</td><td className="n">{money(s.total)}</td></tr></tbody></table>
        {s.note && <p className="muted">Note: {s.note}</p>}
      </div>
    </>
  );
}
