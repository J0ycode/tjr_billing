import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, money, qty } from '../api.js';
import { Msg, useAction, useLoad } from '../ui.jsx';

const DASH = '—';
const PALETTE = ['#1a6bf0', '#0b3d91', '#7fb2ff'];

const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const show = (v, f = (x) => x) => (num(v) == null ? DASH : f(num(v)));
const fmtMoney = (v) => show(v, money);
const fmtBytes = (v) => show(v, (b) => {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toFixed(i ? 1 : 0)} ${u[i]}`;
});
const fmtDur = (v) => show(v, (s) => {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m ${Math.floor(s % 60)}s`;
});
const ago = (t) => {
  if (!t) return 'never';
  const s = (Date.now() - new Date(t).getTime()) / 1000;
  if (Number.isNaN(s)) return DASH;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};
const level = (s) => (s === 'fail' || s === 'error' || s === 'down' ? 'fail' : s === 'warn' || s === 'warning' ? 'warn' : 'ok');

const Stat = ({ label, value }) => <div className="stat"><span>{label}</span><b>{value}</b></div>;

function BarChart({ groups, series, height = 220 }) {
  const w = Math.max(320, groups.length * (series.length * 14 + 16));
  const pad = 30;
  const max = Math.max(1, ...groups.flatMap((g) => series.map((s) => num(g[s.key]) || 0)));
  const gw = (w - pad) / Math.max(1, groups.length);
  const bw = Math.max(2, (gw - 8) / series.length);
  const ih = height - 40;
  return (
    <figure>
      <svg className="chart" viewBox={`0 0 ${w} ${height}`} role="img" aria-label={series.map((s) => s.label).join(', ') + ' chart'}>
        <line x1={pad} y1={ih + 10} x2={w} y2={ih + 10} stroke="#cbd5e1" />
        <text x="0" y="16" fontSize="10" fill="#64748b">{qty(max)}</text>
        {groups.map((g, i) => (
          <g key={g.label}>
            {series.map((s, j) => {
              const h = ((num(g[s.key]) || 0) / max) * ih;
              return <rect key={s.key} x={pad + i * gw + 4 + j * bw} y={ih + 10 - h} width={bw - 1} height={h} fill={s.color}><title>{`${g.label} ${s.label}: ${qty(g[s.key])}`}</title></rect>;
            })}
            {(groups.length <= 14 || i % Math.ceil(groups.length / 12) === 0) && <text x={pad + i * gw + gw / 2} y={height - 8} fontSize="10" textAnchor="middle" fill="#64748b">{g.label}</text>}
          </g>
        ))}
      </svg>
      {series.length > 1 && <Legend series={series} />}
    </figure>
  );
}

function LineChart({ points, series, height = 220 }) {
  const w = 640, pad = 30, ih = height - 40;
  const max = Math.max(1, ...points.flatMap((p) => series.map((s) => num(p[s.key]) || 0)));
  const x = (i) => pad + (i * (w - pad - 10)) / Math.max(1, points.length - 1);
  const y = (v) => ih + 10 - ((num(v) || 0) / max) * ih;
  return (
    <figure>
      <svg className="chart" viewBox={`0 0 ${w} ${height}`} role="img" aria-label="Daily purchases vs sales">
        <line x1={pad} y1={ih + 10} x2={w} y2={ih + 10} stroke="#cbd5e1" />
        <text x="0" y="16" fontSize="10" fill="#64748b">{qty(max)}</text>
        {series.map((s) => (
          <polyline key={s.key} fill="none" stroke={s.color} strokeWidth="2" points={points.map((p, i) => `${x(i)},${y(p[s.key])}`).join(' ')} />
        ))}
        {points.map((p, i) => (i % 5 === 0 || i === points.length - 1) && (
          <text key={p.label} x={x(i)} y={height - 8} fontSize="10" textAnchor="middle" fill="#64748b">{p.label}</text>
        ))}
      </svg>
      <Legend series={series} />
    </figure>
  );
}

const Legend = ({ series }) => (
  <figcaption className="legend">{series.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}</figcaption>
);

function Health({ h, reload }) {
  const [st, run] = useAction();
  const [took, setTook] = useState(null);
  const db = h.db || {};
  const checks = h.checks || [];
  const worst = checks.reduce((w, c) => {
    const l = level(c.status);
    return l === 'fail' || w === 'fail' ? 'fail' : l === 'warn' || w === 'warn' ? 'warn' : 'ok';
  }, 'ok');
  const bannerText = { ok: 'All systems healthy', warn: 'Some checks need attention', fail: 'System problem detected' }[worst];
  const conn = db.connections || {};
  const maint = (action) => {
    if (action === 'VACUUM' && !confirm('Run VACUUM now? It may slow the database briefly.')) return;
    const t0 = performance.now();
    run(() => api('/admin/maintenance', { method: 'POST', body: { action } }), `${action} done`).then((r) => {
      if (r !== undefined) { setTook(r?.ms ?? Math.round(performance.now() - t0)); reload(); }
    });
  };
  const tables = db.tables || [];
  const unused = db.unused_indexes || [];
  const longQ = db.long_queries || [];
  return (
    <>
      <div className={`banner ${worst}`} role="status">{bannerText}</div>
      <div className="card">
        <h2>Checks</h2>
        {checks.length ? (
          <table className="cards">
            <tbody>{checks.map((c) => (
              <tr key={c.name}><td data-label="Check"><span className={`dot ${level(c.status)}`} aria-hidden="true" /><b>{c.name}</b> <span className="muted">({level(c.status)})</span></td><td data-label="Detail">{c.detail ?? DASH}</td></tr>
            ))}</tbody>
          </table>
        ) : <p className="empty">No checks reported.</p>}
      </div>
      <div className="stats">
        <Stat label="DB latency" value={show(db.latency_ms, (v) => `${v} ms`)} />
        <Stat label="DB size" value={fmtBytes(db.size_bytes ?? db.size)} />
        <Stat label="Connections" value={`${conn.active ?? DASH} / ${conn.max ?? DASH}`} />
        <Stat label="Cache hit" value={show(db.cache_hit_pct ?? db.cache_hit, (v) => `${v.toFixed(1)}%`)} />
        <Stat label="DB uptime" value={fmtDur(db.uptime_s)} />
        <Stat label="Server uptime" value={fmtDur(h.server?.uptime_s)} />
        <Stat label="Memory RSS" value={fmtBytes(h.server?.memory?.rss)} />
        <Stat label="Disk free" value={show((h.disk?.total ? (h.disk.free / h.disk.total) * 100 : null), (v) => `${v.toFixed(1)}%`)} />
      </div>
      <div className="card">
        <div className="card-head"><h2>Maintenance</h2></div>
        <div className="row">
          <button type="button" disabled={st.busy} onClick={() => maint('ANALYZE')}>Run ANALYZE</button>
          <button type="button" className="sec" disabled={st.busy} onClick={() => maint('VACUUM')}>Run VACUUM</button>
          {took != null && <span className="muted">took {took} ms</span>}
        </div>
        <Msg {...st} />
      </div>
      <div className="card">
        <h2>Tables</h2>
        {tables.length ? (
          <table className="cards">
            <thead><tr><th>Name</th><th className="n">Rows</th><th className="n">Dead rows</th><th className="n">Size</th><th>Last vacuum</th><th>Last analyze</th></tr></thead>
            <tbody>{tables.map((t) => (
              <tr key={t.name}>
                <td data-label="Name">{t.name}</td>
                <td className="n" data-label="Rows">{show(t.rows, qty)}</td>
                <td className="n" data-label="Dead rows">{show(t.dead_rows, qty)}</td>
                <td className="n" data-label="Size">{fmtBytes(t.total_bytes ?? t.size_bytes)}</td>
                <td data-label="Last vacuum">{ago(t.last_vacuum)}</td>
                <td data-label="Last analyze">{ago(t.last_analyze)}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="empty">No table stats.</p>}
      </div>
      {unused.length > 0 && (
        <div className="card">
          <h2>Unused indexes</h2>
          <table className="cards">
            <thead><tr><th>Index</th><th>Table</th><th className="n">Size</th></tr></thead>
            <tbody>{unused.map((u) => (
              <tr key={u.name ?? u.index}><td data-label="Index">{u.name ?? u.index}</td><td data-label="Table">{u.table ?? DASH}</td><td className="n" data-label="Size">{fmtBytes(u.bytes ?? u.size_bytes)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {longQ.length > 0 && (
        <div className="card">
          <h2>Long-running queries</h2>
          <table className="cards">
            <thead><tr><th>PID</th><th className="n">Duration</th><th>State</th><th>Query</th></tr></thead>
            <tbody>{longQ.map((q) => (
              <tr key={q.pid}><td data-label="PID">{q.pid}</td><td className="n" data-label="Duration">{fmtDur(q.duration_s ?? q.seconds)}</td><td data-label="State">{q.state ?? DASH}</td><td data-label="Query"><code>{q.query}</code></td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Performance({ h }) {
  const a = h.api || {};
  const s = h.server || {};
  const p = h.pool || {};
  const perMin = (a.per_minute || []).map((m) => ({ label: String(m.minute).slice(-5), count: m.count }));
  const top = a.top_paths || [];
  const slow = a.slowest || [];
  const errPct = num(a.requests) ? ((num(a.errors) || 0) / num(a.requests)) * 100 : null;
  return (
    <>
      <p className="muted">Counters reset when the app restarts.{a.since ? ` Counting since ${new Date(a.since).toLocaleString()}.` : ''}</p>
      <div className="stats">
        <Stat label="Requests" value={show(a.requests, qty)} />
        <Stat label="Errors" value={`${a.errors ?? DASH}${errPct != null ? ` (${errPct.toFixed(1)}%)` : ''}`} />
        <Stat label="Avg / p50" value={`${show(a.avg_ms, (v) => v.toFixed(0))} / ${show(a.p50_ms)} ms`} />
        <Stat label="p95 / p99" value={`${show(a.p95_ms)} / ${show(a.p99_ms)} ms`} />
        <Stat label="Heap used / total" value={`${fmtBytes(s.memory?.heap_used)} / ${fmtBytes(s.memory?.heap_total)}`} />
        <Stat label="Load avg (1/5/15)" value={(s.loadavg || []).map((l) => Number(l).toFixed(2)).join(' / ') || DASH} />
        <Stat label="System memory free" value={`${fmtBytes(s.freemem)} / ${fmtBytes(s.totalmem)}`} />
        <Stat label="CPUs · Node" value={`${s.cpus ?? DASH} · ${s.node ?? DASH}`} />
        <Stat label="DB pool (total/idle/waiting)" value={`${p.total ?? DASH} / ${p.idle ?? DASH} / ${p.waiting ?? DASH}`} />
      </div>
      <div className="card">
        <h2>Requests per minute</h2>
        {perMin.length ? <BarChart groups={perMin} series={[{ key: 'count', label: 'Requests', color: PALETTE[0] }]} /> : <p className="empty">No traffic yet.</p>}
      </div>
      <div className="card">
        <h2>Top endpoints</h2>
        {top.length ? (
          <table className="cards">
            <thead><tr><th>Path</th><th className="n">Count</th><th className="n">Avg ms</th></tr></thead>
            <tbody>{top.map((t) => (
              <tr key={t.path}><td data-label="Path"><code>{t.path}</code></td><td className="n" data-label="Count">{qty(t.count)}</td><td className="n" data-label="Avg ms">{show(t.avg_ms, (v) => v.toFixed(1))}</td></tr>
            ))}</tbody>
          </table>
        ) : <p className="empty">No requests recorded.</p>}
      </div>
      <div className="card">
        <h2>Slowest requests</h2>
        {slow.length ? (
          <table className="cards">
            <thead><tr><th>When</th><th>Method</th><th>Path</th><th className="n">ms</th><th>Status</th></tr></thead>
            <tbody>{slow.map((r) => (
              <tr key={`${r.at}-${r.method}-${r.path}`}>
                <td data-label="When">{ago(r.at)}</td><td data-label="Method">{r.method}</td><td data-label="Path"><code>{r.path}</code></td>
                <td className="n" data-label="ms">{show(r.ms)}</td><td data-label="Status">{r.status}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="empty">No requests recorded.</p>}
      </div>
    </>
  );
}

function Business() {
  const [months, setMonths] = useState(6);
  const [d, , error] = useLoad(`/admin/analytics?months=${months}`);
  const k = d?.kpis || {};
  const pm = d?.payment_mix || {};
  const monthly = (d?.monthly || []).map((m) => ({ ...m, label: String(m.month).slice(0, 7) }));
  const daily = (d?.daily || []).slice(-30).map((x) => ({ ...x, label: String(x.day).slice(5, 10) }));
  return (
    <>
      <div className="row">
        <label>Period
          <select value={months} onChange={(e) => setMonths(Number(e.target.value))}>
            {[3, 6, 12].map((m) => <option key={m} value={m}>Last {m} months</option>)}
          </select>
        </label>
      </div>
      <Msg error={error} />
      {!d && !error && <p className="muted">Loading…</p>}
      {d && (
        <>
          <div className="stats">
            <Stat label="Purchases" value={fmtMoney(k.purchases)} />
            <Stat label="Sales" value={fmtMoney(k.sales)} />
            <Stat label="Gross margin" value={fmtMoney(k.gross_margin ?? k.margin)} />
            <Stat label="Expenses" value={fmtMoney(k.expenses)} />
            <Stat label="Active customers" value={show(k.active_customers ?? k.customers, qty)} />
            <Stat label="Active dealers" value={show(k.active_dealers ?? k.dealers, qty)} />
            <Stat label="Avg bill" value={fmtMoney(k.avg_bill)} />
            <Stat label="Held lots" value={`${show(k.held_lots, qty)} · ${fmtMoney(k.held_value)}`} />
            <Stat label="Pending bank" value={`${show(k.pending_bank_count, qty)} · ${fmtMoney(k.pending_bank_amount)}`} />
          </div>
          <div className="card">
            <h2>Monthly purchases vs sales vs expenses</h2>
            {monthly.length ? <BarChart groups={monthly} series={[
              { key: 'purchases', label: 'Purchases', color: PALETTE[0] },
              { key: 'sales', label: 'Sales', color: PALETTE[1] },
              { key: 'expenses', label: 'Expenses', color: PALETTE[2] },
            ]} /> : <p className="empty">No data for this period.</p>}
          </div>
          <div className="card">
            <h2>Last 30 days</h2>
            {daily.length > 1 ? <LineChart points={daily} series={[
              { key: 'purchases', label: 'Purchases', color: PALETTE[0] },
              { key: 'sales', label: 'Sales', color: PALETTE[1] },
            ]} /> : <p className="empty">Not enough daily data.</p>}
          </div>
          <h2>Payment mix</h2>
          <div className="stats">
            <Stat label="Cash out" value={fmtMoney(pm.cash_out)} />
            <Stat label="Bank out" value={fmtMoney(pm.bank_out)} />
            <Stat label="Cash in" value={fmtMoney(pm.cash_in)} />
            <Stat label="Bank in" value={fmtMoney(pm.bank_in)} />
          </div>
          <div className="card">
            <h2>Top customers</h2>
            {d.top_customers?.length ? (
              <table className="cards">
                <thead><tr><th>Name</th><th className="n">Total</th><th className="n">Bills</th><th>Last visit</th></tr></thead>
                <tbody>{d.top_customers.map((c) => (
                  <tr key={c.id}><td data-label="Name"><Link to={`/parties/${c.id}`}>{c.name}</Link></td><td className="n" data-label="Total">{fmtMoney(c.total)}</td><td className="n" data-label="Bills">{c.bills ?? DASH}</td><td data-label="Last visit">{c.last_visit ? ago(c.last_visit) : DASH}</td></tr>
                ))}</tbody>
              </table>
            ) : <p className="empty">No customers in this period.</p>}
          </div>
          <div className="card">
            <h2>Top dealers</h2>
            {d.top_dealers?.length ? (
              <table className="cards">
                <thead><tr><th>Name</th><th className="n">Total</th><th className="n">Sales</th></tr></thead>
                <tbody>{d.top_dealers.map((x) => (
                  <tr key={x.id}><td data-label="Name"><Link to={`/parties/${x.id}`}>{x.name}</Link></td><td className="n" data-label="Total">{fmtMoney(x.total)}</td><td className="n" data-label="Sales">{x.sales ?? DASH}</td></tr>
                ))}</tbody>
              </table>
            ) : <p className="empty">No dealers in this period.</p>}
          </div>
          <div className="card">
            <h2>Grade-wise</h2>
            {d.by_grade?.length ? (
              <table className="cards">
                <thead><tr><th>Item / grade</th><th className="n">Bought</th><th className="n">Avg buy</th><th className="n">Sold</th><th className="n">Avg sell</th></tr></thead>
                <tbody>{d.by_grade.map((g) => (
                  <tr key={`${g.item}-${g.grade}`}>
                    <td data-label="Grade">{g.item} · {g.grade}</td>
                    <td className="n" data-label="Bought">{show(g.bought_qty, qty)} {g.unit} · {fmtMoney(g.bought_amount)}</td>
                    <td className="n" data-label="Avg buy">{fmtMoney(g.avg_buy)}</td>
                    <td className="n" data-label="Sold">{show(g.sold_qty, qty)} {g.unit} · {fmtMoney(g.sold_amount)}</td>
                    <td className="n" data-label="Avg sell">{fmtMoney(g.avg_sell)}</td>
                  </tr>
                ))}</tbody>
              </table>
            ) : <p className="empty">No grade activity.</p>}
          </div>
          <div className="card">
            <h2>Staff activity</h2>
            {d.staff?.length ? (
              <table className="cards">
                <thead><tr><th>Name</th><th>Role</th><th className="n">Bills</th><th className="n">Sales</th><th className="n">Expenses entered</th></tr></thead>
                <tbody>{d.staff.map((s) => (
                  <tr key={s.name}><td data-label="Name">{s.name}</td><td data-label="Role">{s.role ?? DASH}</td><td className="n" data-label="Bills">{s.bills ?? DASH}</td><td className="n" data-label="Sales">{s.sales ?? DASH}</td><td className="n" data-label="Expenses">{s.expenses_entered ?? DASH}</td></tr>
                ))}</tbody>
              </table>
            ) : <p className="empty">No staff activity.</p>}
          </div>
        </>
      )}
    </>
  );
}

export function System() {
  const [tab, setTab] = useState('Health');
  const [health, reload, error] = useLoad('/admin/health');
  const [updated, setUpdated] = useState(null);
  useEffect(() => { if (health) setUpdated(new Date()); }, [health]);
  useEffect(() => {
    const t = setInterval(reload, 30000);
    return () => clearInterval(t);
  }, [reload]);
  return (
    <>
      <div className="page-head">
        <h1>System &amp; Analytics</h1>
        <div className="row">
          {updated && <span className="muted">Last updated {updated.toLocaleTimeString()}</span>}
          <button type="button" className="sec" onClick={reload}>Refresh</button>
        </div>
      </div>
      <div className="tabs" role="tablist">
        {['Health', 'Performance', 'Business'].map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>
      {tab === 'Business' ? <Business /> : (
        <>
          <Msg error={error} />
          {!health && !error && <p className="muted">Loading…</p>}
          {health && (tab === 'Health' ? <Health h={health} reload={reload} /> : <Performance h={health} />)}
        </>
      )}
    </>
  );
}
