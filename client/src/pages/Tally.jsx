import { useState } from 'react';
import { download, money, qty, today } from '../api.js';
import { Msg, useAction, useLoad } from '../ui.jsx';

function Book({ mode }) {
  const [d, setD] = useState(today());
  const [b, , error] = useLoad(`/tally/book?mode=${mode}&date=${d}`);
  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>{mode === 'cash' ? 'Cash' : 'Bank'} book</h3>
        <input type="date" value={d} onChange={(e) => setD(e.target.value)} />
      </div>
      <Msg error={error} />
      {b && (
        <>
          <div className="stats">
            <div className="stat"><span>Opening</span><b>{money(b.opening)}</b></div>
            <div className="stat"><span>In</span><b>{money(b.inflow)}</b></div>
            <div className="stat"><span>Out</span><b>{money(b.outflow)}</b></div>
            <div className="stat"><span>Closing</span><b>{money(b.closing)}</b></div>
          </div>
          <table>
            <thead><tr><th>Party / expense</th><th>Type</th><th>Note</th><th className="n">In</th><th className="n">Out</th></tr></thead>
            <tbody>
              {b.entries.map((e) => (
                <tr key={`${e.src}${e.ref}`}>
                  <td>{e.party || 'Expense'}</td><td>{e.kind}</td><td>{e.note}</td>
                  <td className="n">{Number(e.amount) > 0 ? money(e.amount) : ''}</td>
                  <td className="n">{Number(e.amount) < 0 ? money(-e.amount) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

function StockRegister() {
  const [from, setFrom] = useState(today().slice(0, 8) + '01');
  const [to, setTo] = useState(today());
  const [rows, , error] = useLoad(`/tally/stock-register?from=${from}&to=${to}`);
  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>Stock register</h3>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <Msg error={error} />
      <table>
        <thead><tr><th>Item</th><th>Grade</th><th className="n">Opening</th><th className="n">In</th><th className="n">Out</th><th className="n">Closing</th><th className="n">Bought ₹</th><th className="n">Sold ₹</th></tr></thead>
        <tbody>
          {rows?.map((r) => (
            <tr key={r.grade_id}>
              <td>{r.item}</td><td>{r.grade} <span className="muted">{r.unit}</span></td>
              <td className="n">{qty(r.opening)}</td><td className="n">{qty(r.qty_in)}</td><td className="n">{qty(r.qty_out)}</td><td className="n"><b>{qty(r.closing)}</b></td>
              <td className="n">{money(r.purchase_amount)}</td><td className="n">{money(r.sale_amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Export() {
  const [from, setFrom] = useState(today().slice(0, 8) + '01');
  const [to, setTo] = useState(today());
  const [st, run] = useAction();
  return (
    <div className="card">
      <h3>Day book export for Tally (opens in Excel)</h3>
      <div className="row">
        <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button disabled={st.busy} onClick={() => run(() => download(`/tally/daybook.csv?from=${from}&to=${to}`, `daybook_${from}_${to}.csv`))}>Download Excel (CSV)</button>
      </div>
      <Msg {...st} />
    </div>
  );
}

const SUM_COLS = ['purchases', 'sales', 'expenses', 'paid_out', 'received', 'close_difference'];

function DailySummary() {
  const [from, setFrom] = useState(() => {
    const d = new Date(today());
    d.setDate(d.getDate() - 29);
    return d.toISOString().slice(0, 10);
  });
  const [to, setTo] = useState(today());
  const [rows, , error] = useLoad(`/tally/summary?from=${from}&to=${to}`);
  const total = (k) => (rows || []).reduce((s, r) => s + Number(r[k] || 0), 0);
  const diff = (v) => <span style={Number(v) ? { color: '#c62828', fontWeight: 600 } : undefined}>{money(v)}</span>;
  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>Daily summary</h3>
        <input type="date" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input type="date" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <Msg error={error} />
      {!rows && !error && <p className="muted">Loading…</p>}
      {rows?.length === 0 && <p className="muted">No activity in this range.</p>}
      {rows?.length > 0 && (
        <table>
          <thead><tr><th>Day</th><th className="n">Purchases</th><th className="n">Sales</th><th className="n">Expenses</th><th className="n">Paid out</th><th className="n">Received</th><th className="n">Close diff</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.day}>
                <td>{String(r.day).slice(0, 10)}</td>
                {SUM_COLS.slice(0, 5).map((k) => <td key={k} className="n">{money(r[k])}</td>)}
                <td className="n">{diff(r.close_difference)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>Total</th>
              {SUM_COLS.slice(0, 5).map((k) => <th key={k} className="n">{money(total(k))}</th>)}
              <th className="n">{diff(Math.round(total('close_difference') * 100) / 100)}</th>
            </tr>
          </tfoot>
        </table>
      )}
    </div>
  );
}

export function Tally() {
  const [tab, setTab] = useState('summary');
  const tabs = [['summary', 'Daily summary'], ['cash', 'Cash book'], ['bank', 'Bank book'], ['stock', 'Stock register'], ['export', 'Export to Excel']];
  return (
    <>
      <h2>Reports</h2>
      <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'summary' && <DailySummary />}
      {tab === 'cash' && <Book mode="cash" />}
      {tab === 'bank' && <Book mode="bank" />}
      {tab === 'stock' && <StockRegister />}
      {tab === 'export' && <Export />}
    </>
  );
}
