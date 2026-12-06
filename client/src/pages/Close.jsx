import { useState } from 'react';
import { api, isOwner, money, qty, today } from '../api.js';
import { Msg, useAction, useLoad } from '../ui.jsx';

const NOTES = [500, 200, 100, 50, 20, 10, 5, 2, 1];
const round2 = (n) => Math.round(n * 100) / 100;

function Diff({ value }) {
  const d = round2(Number(value) || 0);
  if (d === 0) return <span className="tag paid">Matches</span>;
  return <b style={{ color: '#c62828' }}>{d < 0 ? `Short ${money(-d)}` : `Excess ${money(d)}`}</b>;
}

export function DayClose() {
  const owner = isOwner();
  const [date, setDate] = useState(today());
  const [data, reload, error] = useLoad(`/tally/day-close?date=${owner ? date : today()}`);
  const [counts, setCounts] = useState({});
  const [coins, setCoins] = useState('');
  const [note, setNote] = useState('');
  const [showEntries, setShowEntries] = useState(false);
  const [st, run] = useAction();

  const counted = round2(NOTES.reduce((s, n) => s + n * (Number(counts[n]) || 0), 0) + (Number(coins) || 0));
  const book = data?.book;
  const close = data?.close;

  const submit = async (e) => {
    e.preventDefault();
    const denominations = {};
    NOTES.forEach((n) => { if (Number(counts[n])) denominations[String(n)] = Number(counts[n]); });
    if (Number(coins)) denominations.coins = Number(coins);
    const r = await run(() => api('/tally/day-close', { method: 'POST', body: { date: owner ? date : today(), counted_cash: counted, denominations, note } }), 'Day closed');
    if (r) reload();
  };

  return (
    <>
      <div className="page-head"><div><h2>Day close</h2><p>Reconcile the cash book and lock the day.</p></div></div>
      <div className="card">
        <div className="card-head">
          <h3 style={{ margin: 0 }}>Cash book</h3>
          {owner ? <label>Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label> : <span className="muted">{today()}</span>}
        </div>
        <Msg error={error} />
        {!data && !error && <p className="muted">Loading…</p>}
        {book && (
          <>
            <div className="stats">
              <div className="stat"><span>Opening</span><b>{money(book.opening)}</b></div>
              <div className="stat"><span>In</span><b>{money(book.inflow)}</b></div>
              <div className="stat"><span>Out</span><b>{money(book.outflow)}</b></div>
              <div className="stat"><span>Expected closing</span><b>{money(book.closing)}</b></div>
            </div>
            <button type="button" className="sec" aria-expanded={showEntries} onClick={() => setShowEntries(!showEntries)}>
              {showEntries ? 'Hide' : 'Show'} cash entries ({book.entries.length})
            </button>
            {showEntries && (book.entries.length === 0 ? <p className="muted">No cash entries.</p> : (
              <table>
                <thead><tr><th>Party / expense</th><th>Type</th><th>Note</th><th className="n">In</th><th className="n">Out</th></tr></thead>
                <tbody>
                  {book.entries.map((e, i) => (
                    <tr key={`${e.kind}-${e.party}-${i}`}>
                      <td>{e.party || 'Expense'}</td><td>{e.kind}</td><td>{e.note}</td>
                      <td className="n">{Number(e.amount) > 0 ? money(e.amount) : ''}</td>
                      <td className="n">{Number(e.amount) < 0 ? money(-e.amount) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          </>
        )}
      </div>

      {close && (
        <div className="card">
          <h3>Already closed</h3>
          <p>
            By <b>{close.closed_by_name}</b> at {new Date(close.closed_at).toLocaleString()} — counted {money(close.counted_cash)} vs expected {money(close.expected_cash)}: <Diff value={close.difference} />
          </p>
          {close.note && <p className="muted">{close.note}</p>}
          <p className="muted">Closing again updates this record.</p>
        </div>
      )}

      {book && (
        <form className="card" onSubmit={submit}>
          <h3>Count cash</h3>
          <table className="denoms">
            <thead><tr><th className="n">Note ₹</th><th>Count</th><th className="n">Amount</th></tr></thead>
            <tbody>
              {NOTES.map((n) => (
                <tr key={n}>
                  <td className="n d-note">₹{n}</td>
                  <td className="d-count"><input type="number" inputMode="decimal" min="0" step="1" aria-label={`Count of ₹${n}`} value={counts[n] || ''} onChange={(e) => setCounts({ ...counts, [n]: e.target.value })} /></td>
                  <td className="n d-amt">{money(n * (Number(counts[n]) || 0))}</td>
                </tr>
              ))}
              <tr>
                <td className="n d-note">Coins/other ₹</td>
                <td className="d-count"><input type="number" inputMode="decimal" min="0" step="0.01" aria-label="Coins or other amount" value={coins} onChange={(e) => setCoins(e.target.value)} /></td>
                <td className="n d-amt">{money(Number(coins) || 0)}</td>
              </tr>
            </tbody>
          </table>
          <div className="stats">
            <div className="stat"><span>Counted</span><b>{money(counted)}</b></div>
            <div className="stat"><span>Expected</span><b>{money(book.closing)}</b></div>
            <div className="stat"><span>Difference</span><b><Diff value={counted - Number(book.closing)} /></b></div>
          </div>
          <div className="row">
            <label>Note<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
            <button disabled={st.busy}>{close ? 'Close day again' : 'Close day'}</button>
          </div>
          <Msg {...st} />
        </form>
      )}

      {owner && data?.recent && (
        <div className="card">
          <h3>Recent closes</h3>
          {data.recent.length === 0 ? <p className="muted">No closes yet.</p> : (
            <table>
              <thead><tr><th>Day</th><th className="n">Expected</th><th className="n">Counted</th><th className="n">Difference</th><th>Closed by</th></tr></thead>
              <tbody>
                {data.recent.map((r) => (
                  <tr key={r.day}>
                    <td>{String(r.day).slice(0, 10)}</td><td className="n">{money(r.expected_cash)}</td><td className="n">{money(r.counted_cash)}</td>
                    <td className="n"><Diff value={r.difference} /></td><td>{r.closed_by_name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </>
  );
}

function CountEntry() {
  const [rows, reload, error] = useLoad('/tally/stock-counts');
  const [date, setDate] = useState(today());
  const [vals, setVals] = useState({});
  const [saved, setSaved] = useState(null);
  const [st, run] = useAction();
  const set = (id, k) => (e) => setVals({ ...vals, [id]: { ...vals[id], [k]: e.target.value } });

  const save = async (e) => {
    e.preventDefault();
    const counts = rows.filter((r) => (vals[r.grade_id]?.qty ?? '') !== '')
      .map((r) => ({ grade_id: r.grade_id, counted_qty: Number(vals[r.grade_id].qty), note: vals[r.grade_id].note || '' }));
    if (!counts.length) return run(() => Promise.reject(new Error('Enter at least one count')));
    const snap = {};
    rows.forEach((r) => { const c = counts.find((x) => x.grade_id === r.grade_id); if (c) snap[r.grade_id] = c.counted_qty - Number(r.stock); });
    const r = await run(() => api('/tally/stock-counts', { method: 'POST', body: { date, counts } }), `Saved ${counts.length} count(s)`);
    if (r !== undefined) { setSaved(snap); setVals({}); reload(); }
  };

  return (
    <form className="card" onSubmit={save}>
      <div className="row" style={{ marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>Stock count</h3>
        <label>Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      </div>
      <Msg error={error} />
      {!rows && !error && <p className="muted">Loading…</p>}
      {rows?.length === 0 && <p className="muted">No grades to count.</p>}
      {rows?.length > 0 && (
        <table>
          <thead><tr><th>Item</th><th>Grade</th><th className="n">System stock</th><th>Last count</th><th>Counted</th><th>Note</th><th className="n">Diff</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const d = saved?.[r.grade_id];
              const ld = r.last ? round2(Number(r.last.counted_qty) - Number(r.last.system_qty)) : 0;
              return (
                <tr key={r.grade_id}>
                  <td>{r.item}</td><td>{r.grade} <span className="muted">{r.unit}</span></td>
                  <td className="n">{qty(r.stock)}</td>
                  <td>{r.last ? <>{String(r.last.count_date).slice(0, 10)}: {qty(r.last.counted_qty)} <span style={{ color: ld ? '#c62828' : '#2e7d32' }}>({ld > 0 ? '+' : ''}{qty(ld)})</span></> : <span className="muted">never</span>}</td>
                  <td><input type="number" inputMode="decimal" step="0.001" aria-label={`Counted ${r.item} ${r.grade}`} value={vals[r.grade_id]?.qty ?? ''} onChange={set(r.grade_id, 'qty')} /></td>
                  <td><input aria-label={`Note ${r.item} ${r.grade}`} value={vals[r.grade_id]?.note ?? ''} onChange={set(r.grade_id, 'note')} /></td>
                  <td className="n">{d !== undefined && <b style={{ color: round2(d) ? '#c62828' : '#2e7d32' }}>{d > 0 ? '+' : ''}{qty(round2(d))}</b>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div className="row"><button disabled={st.busy || !rows}>Save count</button></div>
      <Msg {...st} />
    </form>
  );
}

function CountHistory() {
  const [grades] = useLoad('/tally/stock-counts');
  const [gid, setGid] = useState('');
  const [rows, , error] = useLoad(`/tally/stock-counts/history${gid ? `?grade_id=${gid}` : ''}`);
  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>Count history</h3>
        <label>Grade
          <select value={gid} onChange={(e) => setGid(e.target.value)}>
            <option value="">All</option>
            {grades?.map((g) => <option key={g.grade_id} value={g.grade_id}>{g.item} {g.grade}</option>)}
          </select>
        </label>
      </div>
      <Msg error={error} />
      {!rows && !error && <p className="muted">Loading…</p>}
      {rows?.length === 0 && <p className="muted">No counts yet.</p>}
      {rows?.length > 0 && (
        <table>
          <thead><tr><th>Date</th><th>Grade</th><th className="n">System</th><th className="n">Counted</th><th className="n">Diff</th><th>By</th><th>Note</th></tr></thead>
          <tbody>
            {rows.map((r, i) => {
              const d = round2(Number(r.counted_qty) - Number(r.system_qty));
              return (
                <tr key={`${r.count_date}-${r.grade}-${i}`}>
                  <td>{String(r.count_date).slice(0, 10)}</td><td>{r.grade} <span className="muted">{r.unit}</span></td>
                  <td className="n">{qty(r.system_qty)}</td><td className="n">{qty(r.counted_qty)}</td>
                  <td className="n" style={{ color: d ? '#c62828' : '#2e7d32' }}>{d > 0 ? '+' : ''}{qty(d)}</td>
                  <td>{r.counted_by_name}</td><td>{r.note}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function StockCount() {
  const [tab, setTab] = useState('count');
  const tabs = [['count', 'Count stock'], ['history', 'History']];
  return (
    <>
      <div className="page-head"><div><h2>Stock count</h2><p>Record physical counts and review variances.</p></div></div>
      <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === 'count' ? <CountEntry /> : <CountHistory />}
    </>
  );
}
