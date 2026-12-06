import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, isOwner, money, qty, today } from '../api.js';
import { Msg, useAction, useLoad } from '../ui.jsx';

export function Dashboard() {
  const owner = isOwner();
  const [d, setD] = useState(today());
  const [data, , error] = useLoad(`/tally/dashboard?date=${owner ? d : today()}`);
  const t = data?.today;
  return (
    <>
      <div className="page-head">
        <div><h2>Dashboard</h2><p>Today's buying, selling and cash at a glance.</p></div>
        {owner ? <input type="date" value={d} onChange={(e) => setD(e.target.value)} /> : <span className="muted">Today</span>}
      </div>
      <Msg error={error} />
      {data?.prices_pending && (
        <p className="msg err">Today's prices are not entered yet — yesterday's prices are being used. <Link to="/prices">Enter prices</Link></p>
      )}
      {data && !data.day_close && data.date === today() && <p className="msg ok">Day not closed yet. <Link to="/day-close">Close the day</Link> after counting the cash.</p>}
      {t && (
        <div className="stats">
          <div className="stat"><span>Stock entries</span><b>{t.intake_count}</b></div>
          <div className="stat"><span>Purchase bills ({t.bills_count})</span><b>{money(t.bills_total)}</b></div>
          <div className="stat"><span>Sales ({t.sales_count})</span><b>{money(t.sales_total)}</b></div>
          <div className="stat"><span>Expenses</span><b>{money(t.expenses_total)}</b></div>
          <div className="stat"><span>Cash in hand (book)</span><b>{money(t.cash_closing)}</b></div>
          {data.pending_bank && (
            <Link to="/bank" className="stat" style={{ color: 'inherit', textDecoration: 'none' }}>
              <span>Bank transfers pending ({data.pending_bank.n})</span><b>{money(data.pending_bank.total)}</b>
            </Link>
          )}
        </div>
      )}
      <div className="card">
        <h3>Stock & today's price</h3>
        <table>
          <thead><tr><th>Item</th><th>Grade</th><th className="n">In stock</th><th className="n">Held for billing</th><th className="n">Buy rate</th></tr></thead>
          <tbody>
            {data?.stock.map((s) => (
              <tr key={s.grade_id}>
                <td>{s.item}</td><td>{s.grade}</td>
                <td className="n">{qty(s.stock)} {s.unit}</td>
                <td className="n">{Number(s.unbilled) > 0 ? <span className="tag pending">{qty(s.unbilled)} {s.unit}</span> : '—'}</td>
                <td className="n">{s.buy_rate != null ? <>{money(s.buy_rate)}{s.carried && <span className="tag pending" style={{ marginLeft: 6 }}>yesterday's</span>}</> : <span className="muted">not set</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function PriceHistory() {
  const [from, setFrom] = useState(() => new Date(Date.now() - 13 * 864e5).toLocaleDateString('en-CA'));
  const [to, setTo] = useState(today());
  const [rows] = useLoad(`/prices/history?from=${from}&to=${to}`);
  const [grades] = useLoad(`/prices?date=${to}`);
  const byDay = useMemo(() => {
    const m = {};
    rows?.forEach((r) => { (m[r.price_date] ||= {})[r.grade_id] = r; });
    return Object.entries(m);
  }, [rows]);
  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>Price history</h3>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <table>
        <thead><tr><th>Date</th>{grades?.map((g) => <th key={g.grade_id} className="n">{g.grade}</th>)}</tr></thead>
        <tbody>
          {byDay.map(([day, m]) => (
            <tr key={day}>
              <td>{day}</td>
              {grades?.map((g) => <td key={g.grade_id} className="n">{m[g.grade_id] ? <span style={{ opacity: m[g.grade_id].carried ? 0.55 : 1 }}>{m[g.grade_id].buy_rate != null ? Number(m[g.grade_id].buy_rate) : '—'}{m[g.grade_id].sell_rate != null && <span className="muted"> / {Number(m[g.grade_id].sell_rate)}</span>}</span> : '—'}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">Faded = carried from the previous day (not entered).</p>
    </div>
  );
}

export function Prices() {
  const [params] = useSearchParams();
  const [tab, setTab] = useState('today');
  const [d, setD] = useState(today());
  const [rows, reload] = useLoad(`/prices?date=${d}`);
  const [edit, setEdit] = useState({});
  const [st, run] = useAction();
  useEffect(() => {
    if (rows) setEdit(Object.fromEntries(rows.map((r) => [r.grade_id, { buy_rate: r.buy_rate ?? '', sell_rate: r.sell_rate ?? '' }])));
  }, [rows]);
  const save = async () => {
    const ok = await run(
      () => api('/prices', { method: 'PUT', body: { date: d, rates: Object.entries(edit).map(([grade_id, v]) => ({ grade_id, ...v })) } }),
      'Prices saved for ' + d,
    );
    if (ok) reload();
  };
  let lastItem = '';
  return (
    <>
      <div className="tabs">
        <button className={tab === 'today' ? 'on' : ''} onClick={() => setTab('today')}>Day prices</button>
        <button className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>History</button>
      </div>
      {tab === 'history' ? <PriceHistory /> : (
        <div className="card">
          {params.get('first') && <p className="msg ok">Good morning. Check today's prices and save before billing.</p>}
          <div className="row" style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>Day prices</h2>
            <input type="date" value={d} onChange={(e) => setD(e.target.value)} />
          </div>
          <p className="muted">Empty days take yesterday's price automatically. Change what moved and press Save.</p>
          <table className="prices-table">
            <thead><tr><th>Item</th><th>Grade</th><th className="n">Buy rate</th><th className="n">Sell rate</th><th /></tr></thead>
            <tbody>
              {rows?.map((r) => {
                const showItem = r.item !== lastItem;
                lastItem = r.item;
                return (
                  <tr key={r.grade_id}>
                    <td className="p-item">{showItem ? <b>{r.item}</b> : ''}</td><td className="p-grade">{r.grade} <span className="muted">/{r.unit}</span></td>
                    {['buy_rate', 'sell_rate'].map((k) => (
                      <td key={k} className="n p-rate" data-label={k === 'buy_rate' ? 'Buy' : 'Sell'}><input type="number" inputMode="decimal" step="0.01" min="0" aria-label={`${r.grade} ${k === 'buy_rate' ? 'buy' : 'sell'} rate`} value={edit[r.grade_id]?.[k] ?? ''} onChange={(e) => setEdit({ ...edit, [r.grade_id]: { ...edit[r.grade_id], [k]: e.target.value } })} /></td>
                    ))}
                    <td className="p-tag">{r.carried && <span className="tag pending">same as yesterday</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div style={{ marginTop: 12 }}><button onClick={save} disabled={st.busy}>Save prices</button></div>
          <Msg {...st} />
        </div>
      )}
    </>
  );
}
