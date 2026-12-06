import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, balanceText, isOwner, money, qty, today } from '../api.js';
import { GradeSelect, MoneySplit, Msg, PartySelect, useAction, useLoad } from '../ui.jsx';

export function Intake() {
  const blank = { party_id: '', grade_id: '', entry_date: today(), gross_qty: '', deduction_qty: '', note: '' };
  const [f, setF] = useState(blank);
  const [saved, setSaved] = useState(null);
  const [st, run] = useAction();
  const [list, reload] = useLoad(`/intakes?from=${f.entry_date}&to=${f.entry_date}`);
  const set = (k) => (v) => setF({ ...f, [k]: v?.target ? v.target.value : v });
  const net = Math.max(0, Number(f.gross_qty || 0) - Number(f.deduction_qty || 0));
  const submit = async (e) => {
    e.preventDefault();
    const row = await run(() => api('/intakes', { method: 'POST', body: f }), 'Stock saved and held for billing');
    if (row) {
      setSaved(row);
      setF({ ...blank, entry_date: f.entry_date, party_id: f.party_id });
      reload();
    }
  };
  const del = (id) => confirm('Delete this stock entry?') && run(() => api(`/intakes/${id}`, { method: 'DELETE' }), 'Deleted').then(reload);
  return (
    <>
      <form className="card" onSubmit={submit}>
        <h2>Stock in from customer</h2>
        <div className="row">
          <label>Customer<PartySelect type="supplier" value={f.party_id} onChange={set('party_id')} /></label>
          <label>Grade<GradeSelect value={f.grade_id} onChange={set('grade_id')} /></label>
          <label>Date<input type="date" value={f.entry_date} onChange={set('entry_date')} required /></label>
          <label>Gross weight/qty<input type="number" inputMode="decimal" step="0.001" min="0" value={f.gross_qty} onChange={set('gross_qty')} required /></label>
          <label>Deduction (bag/moisture)<input type="number" inputMode="decimal" step="0.001" min="0" value={f.deduction_qty} onChange={set('deduction_qty')} /></label>
          <label>Net<input value={qty(net)} readOnly style={{ width: 100 }} /></label>
          <label>Note<input value={f.note} onChange={set('note')} /></label>
          <button disabled={st.busy}>Save stock</button>
        </div>
        <Msg {...st} />
        {saved && st.ok && (
          <p style={{ marginTop: 10 }}>
            Customer selling now? <Link to={`/billing?party=${saved.party_id}`}><b>Bill now →</b></Link>
            <span className="muted"> Otherwise it stays held in the customer's stock for a later day.</span>
          </p>
        )}
      </form>
      <div className="card">
        <h3>Stock received on {f.entry_date}</h3>
        <table>
          <thead><tr><th>#</th><th>Customer</th><th>Grade</th><th className="n">Gross</th><th className="n">Deduct</th><th className="n">Net</th><th className="n">Held</th><th /></tr></thead>
          <tbody>
            {list?.map((n) => (
              <tr key={n.id}>
                <td>{n.id}</td><td><Link to={`/parties/${n.party_id}`}>{n.party}</Link></td><td>{n.item} / {n.grade}</td>
                <td className="n">{qty(n.gross_qty)}</td><td className="n">{qty(n.deduction_qty)}</td><td className="n">{qty(n.net_qty)} {n.unit}</td>
                <td className="n">{Number(n.remaining) > 0 ? <span className="tag pending">{qty(n.remaining)}</span> : <span className="tag paid">billed</span>}</td>
                <td>{isOwner() && Number(n.billed_qty) === 0 && <button className="link" onClick={() => del(n.id)}>delete</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

let uid = 0;
const key = () => ++uid;
const blankItem = () => ({ key: key(), grade_id: '', gross_qty: '', deduction_qty: '', rate: '', side: 'buy' });
const num = (v) => Number(v || 0);
const r2 = (v) => Math.round(v * 100) / 100;

export function Billing() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [mode, setMode] = useState(params.get('party') ? 'existing' : 'walkin');
  const [partyId, setPartyId] = useState(params.get('party') || '');
  const [newParty, setNewParty] = useState({ name: '', phone: '', bank_account: '', bank_ifsc: '', bank_branch: '', bank_phone: '' });
  const [billDate, setBillDate] = useState(today());
  const [parties] = useLoad('/parties?type=supplier');
  const [pending, reloadPending] = useLoad(mode === 'existing' && partyId ? `/intakes?party_id=${partyId}&pending=1` : null);
  const [prices] = useLoad(`/prices?date=${billDate}`);
  const [held, setHeld] = useState({});
  const [items, setItems] = useState([blankItem()]);
  const [summary, , summaryError] = useLoad(mode === 'existing' && partyId ? `/parties/${partyId}/summary` : null);
  const [pay, setPay] = useState({ cash_amount: '', bank_amount: '' });
  const [preview, setPreview] = useState(null);
  const [st, run] = useAction();
  const dayRate = (gid, side = 'buy') => prices?.find((p) => String(p.grade_id) === String(gid))?.[side === 'sell' ? 'sell_rate' : 'buy_rate'] ?? '';
  const isWalkin = mode === 'walkin';

  const chooseMode = (m) => { setMode(m); setHeld({}); setPreview(null); };
  const choosePartyId = (id) => { setPartyId(id); setHeld({}); setPreview(null); };
  const toggleHeld = (n) => setHeld((s) => {
    const c = { ...s };
    if (c[n.id]) delete c[n.id];
    else c[n.id] = { qty: n.remaining, rate: dayRate(n.grade_id) };
    return c;
  });
  const setHeldLine = (id, k, v) => setHeld((s) => ({ ...s, [id]: { ...s[id], [k]: v } }));
  const setItem = (k, f, v) => setItems((l) => l.map((it) => (it.key === k
    ? { ...it, [f]: v, ...(f === 'grade_id' ? { rate: dayRate(v, it.side) } : f === 'side' ? { rate: dayRate(it.grade_id, v) } : {}) } : it)));

  const itemNet = (it) => Math.max(0, num(it.gross_qty) - num(it.deduction_qty));
  const sideTotal = (side) => items.filter((it) => it.side === side).reduce((s, it) => s + itemNet(it) * num(it.rate), 0);
  const buyTotal = r2(sideTotal('buy') + Object.values(held).reduce((s, l) => s + num(l.qty) * num(l.rate), 0));
  const sellTotal = r2(sideTotal('sell'));
  const net = r2(buyTotal - sellTotal);
  const netText = (n) => (n < 0 ? `Customer pays ${money(-n)}` : `Pay customer ${money(n)}`);

  const filledItems = items.filter((it) => it.grade_id && num(it.gross_qty) > 0)
    .map(({ grade_id, gross_qty, deduction_qty, rate, side }) => ({ side, grade_id, gross_qty, deduction_qty: deduction_qty || 0, rate }));
  const buyItems = filledItems.filter((it) => it.side === 'buy');
  const hasSell = filledItems.length > buyItems.length;
  const who = () => (mode === 'existing' ? { party_id: partyId } : mode === 'new' ? { new_party: newParty } : {});
  const body = (action, extraBody = {}) => ({
    action, bill_date: billDate, ...who(), items: action === 'hold' ? buyItems : filledItems,
    held: action === 'hold' ? [] : Object.entries(held).map(([intake_id, l]) => ({ intake_id, qty: l.qty, rate: l.rate })),
    ...extraBody,
  });
  const reset = () => {
    setItems([blankItem()]); setHeld({});
    setPay({ cash_amount: '', bank_amount: '' }); setPreview(null); setNewParty({ name: '', phone: '', bank_account: '', bank_ifsc: '', bank_branch: '', bank_phone: '' });
  };
  const name = mode === 'new' ? newParty.name : parties?.find((p) => String(p.id) === String(partyId))?.name || 'customer';
  const hold = async () => {
    const r = await run(() => api('/bills/quick', { method: 'POST', body: body('hold') }), `Stock held for ${name}`);
    if (r) { reset(); reloadPending(); }
  };
  const finish = async () => {
    const p = await run(() => api('/bills/quick', { method: 'POST', body: body('finish', { preview: true }) }));
    if (p) { setPreview(p); setPay({ cash_amount: '', bank_amount: '' }); }
  };
  const confirmBill = async () => {
    const b = await run(() => api('/bills/quick', { method: 'POST', body: body('finish', pay) }));
    if (b) nav(b.id ? `/bills/${b.id}` : `/sales/${b.sale_id}`);
  };
  const big = { fontSize: '1.2rem', padding: '0.8rem 1.6rem' };

  return (
    <>
      <div className="page-head"><div><h2>Billing</h2><p>Buy from customers, settle held stock and print the bill.</p></div></div>
      <div className="card">
        <p className="section-title">Customer</p>
        <div className="tabs" role="group" aria-label="Customer type">
          {[['existing', 'Existing customer'], ['new', 'New customer'], ['walkin', 'Walk-in (no details)']].map(([m, l]) => (
            <button key={m} type="button" className={mode === m ? 'on' : ''} aria-pressed={mode === m} onClick={() => chooseMode(m)}>{l}</button>
          ))}
        </div>
        <div className="row">
          {mode === 'existing' && <label>Customer<PartySelect type="supplier" value={partyId} onChange={choosePartyId} /></label>}
          {mode === 'new' && (
            <>
              <label>Name<input value={newParty.name} onChange={(e) => setNewParty({ ...newParty, name: e.target.value })} required /></label>
              <label>Phone<input type="tel" value={newParty.phone} onChange={(e) => setNewParty({ ...newParty, phone: e.target.value })} /></label>
              <fieldset className="row"><legend>Bank details</legend>
                <label>Account no<input inputMode="numeric" value={newParty.bank_account} onChange={(e) => setNewParty({ ...newParty, bank_account: e.target.value })} /></label>
                <label>IFSC code<input value={newParty.bank_ifsc} onChange={(e) => setNewParty({ ...newParty, bank_ifsc: e.target.value.toUpperCase() })} /></label>
                <label>Branch name<input value={newParty.bank_branch} onChange={(e) => setNewParty({ ...newParty, bank_branch: e.target.value })} /></label>
                <label>Account holder phone<input type="tel" value={newParty.bank_phone} onChange={(e) => setNewParty({ ...newParty, bank_phone: e.target.value })} /></label>
              </fieldset>
            </>
          )}
          <label>Date<input type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} /></label>
        </div>
      </div>

      {mode === 'existing' && partyId && (
        <div className="card" aria-live="polite">
          {summaryError && <Msg error="Could not load customer details." />}
          {!summary && !summaryError && <p className="muted">Loading customer…</p>}
          {summary && (
            <>
              <h3>{summary.party.name}{summary.party.phone && <span className="muted"> · {summary.party.phone}</span>}</h3>
              <div className="stats">
                <div className="stat"><span>Total sold to us</span><b>{money(summary.total_sold)} ({summary.bill_count} bills)</b></div>
                <div className="stat"><span>Last visit</span><b>{summary.last_visit || 'First visit'}</b></div>
                <div className="stat"><span>Balance</span><b>{balanceText(summary.balance)}</b></div>
                <div className="stat"><span>Stock held</span><b>{summary.held.length ? summary.held.map((h) => `${h.grade} ${qty(h.qty)} ${h.unit}`).join(', ') : 'None'}</b></div>
              </div>
              {summary.party.bank_account || summary.party.upi_id ? (
                <p className="muted">
                  Bank: {[summary.party.bank_holder, summary.party.bank_name, summary.party.bank_account, summary.party.bank_ifsc, summary.party.bank_branch, summary.party.bank_phone && `Ph ${summary.party.bank_phone}`].filter(Boolean).join(' · ')}
                  {summary.party.upi_id && ` · UPI ${summary.party.upi_id}`}
                </p>
              ) : <p><span className="tag pending" style={{ color: 'crimson' }}>No bank details</span></p>}
              <Link to={`/parties/${partyId}`}>View customer</Link>
            </>
          )}
        </div>
      )}

      {mode === 'existing' && pending?.length > 0 && (
        <div className="card">
          <h3>Held stock</h3>
          <table>
            <thead><tr><th>Bill</th><th>Date</th><th>Grade</th><th className="n">Held</th><th className="n">Qty</th><th className="n">Rate</th><th className="n">Amount</th></tr></thead>
            <tbody>
              {pending.map((n) => {
                const l = held[n.id];
                return (
                  <tr key={n.id}>
                    <td><input type="checkbox" aria-label={`Bill ${n.grade} from ${n.entry_date}`} checked={!!l} onChange={() => toggleHeld(n)} /></td>
                    <td>{n.entry_date}</td><td>{n.item} {n.grade}</td><td className="n">{qty(n.remaining)} {n.unit}</td>
                    <td className="n">{l && <input type="number" inputMode="decimal" step="0.001" min="0" max={n.remaining} aria-label="Qty" value={l.qty} onChange={(e) => setHeldLine(n.id, 'qty', e.target.value)} />}</td>
                    <td className="n">{l && <input type="number" inputMode="decimal" step="0.01" min="0" aria-label="Rate" value={l.rate} onChange={(e) => setHeldLine(n.id, 'rate', e.target.value)} />}</td>
                    <td className="n">{l && money(num(l.qty) * num(l.rate))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="card">
        <h3>Items</h3>
        <table className="items-table">
          <thead><tr><th>Type</th><th>Grade</th><th className="n">Gross</th><th className="n">Deduction</th><th className="n">Net</th><th className="n">Rate</th><th className="n">Amount</th><th /></tr></thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.key}>
                <td className="it-side"><select aria-label="Buy or sell" value={it.side} onChange={(e) => setItem(it.key, 'side', e.target.value)}><option value="buy">Buy</option><option value="sell">Sell</option></select></td>
                <td className="it-grade" data-label="Grade"><GradeSelect value={it.grade_id} onChange={(v) => setItem(it.key, 'grade_id', v)} /></td>
                <td className="n it-num" data-label="Gross"><input type="number" inputMode="decimal" step="0.001" min="0" aria-label="Gross" value={it.gross_qty} onChange={(e) => setItem(it.key, 'gross_qty', e.target.value)} /></td>
                <td className="n it-num" data-label="Deduction"><input type="number" inputMode="decimal" step="0.001" min="0" aria-label="Deduction" value={it.deduction_qty} onChange={(e) => setItem(it.key, 'deduction_qty', e.target.value)} /></td>
                <td className="n it-net" data-label="Net">{qty(itemNet(it))}</td>
                <td className="n it-num" data-label="Rate"><input type="number" inputMode="decimal" step="0.01" min="0" aria-label="Rate" value={it.rate} onChange={(e) => setItem(it.key, 'rate', e.target.value)} /></td>
                <td className="n it-amt" data-label="Amount">{money(itemNet(it) * num(it.rate))}</td>
                <td className="it-del"><button type="button" className="sec" aria-label="Remove item" onClick={() => setItems((l) => l.filter((x) => x.key !== it.key))}>✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" className="sec" onClick={() => setItems((l) => [...l, blankItem()])}>+ Add item</button>
      </div>

      <div className="card">
        <p>Buy: {money(buyTotal)} · Sell: {money(sellTotal)}</p>
        <p className="grand" style={{ fontSize: '1.6rem' }}>{netText(net)}</p>
        <div className="row actionbar">
          <button type="button" className="sec" style={big} disabled={isWalkin || st.busy || !buyItems.length || hasSell} onClick={hold}>Hold stock</button>
          <button type="button" style={big} disabled={st.busy} onClick={finish}>Finish bill</button>
        </div>
        {isWalkin && <p className="muted">Walk-in customers cannot hold stock.</p>}
        {!isWalkin && hasSell && <p className="muted">Remove sell rows to hold stock.</p>}
        <Msg error={st.error} ok={st.ok} />
      </div>

      {preview && (
        <div className="card">
          <h3>Payment</h3>
          <div className="totals">
            <p>Buy: {money(preview.linesTotal)}</p>
            <p>Sell: {money(preview.sellTotal)}</p>
            <p className="grand">{netText(num(preview.net))}</p>
          </div>
          <MoneySplit value={pay} onChange={setPay} total={Math.abs(num(preview.net))} />
          <div className="row actionbar">
            <button type="button" className="sec" onClick={() => setPreview(null)}>Back</button>
            <button type="button" style={big} disabled={st.busy} onClick={confirmBill}>Confirm &amp; print</button>
          </div>
        </div>
      )}
    </>
  );
}

export function StockHeld() {
  const [lots, , error] = useLoad('/intakes?pending=1');
  const [q, setQ] = useState('');
  const groups = [];
  const term = q.trim().toLowerCase();
  (lots || []).filter((l) => !term || `${l.party} ${l.item} ${l.grade}`.toLowerCase().includes(term)).forEach((l) => {
    let g = groups.find((x) => x.party_id === l.party_id);
    if (!g) { g = { party_id: l.party_id, party: l.party, lots: [], totals: {} }; groups.push(g); }
    g.lots.push(l);
    const k = `${l.item} ${l.grade}`;
    g.totals[k] = { qty: (g.totals[k]?.qty || 0) + num(l.remaining), unit: l.unit };
  });
  return (
    <div className="card">
      <h2>Stock held</h2>
      <label>Search<input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Customer or grade" /></label>
      <Msg error={error} />
      {!lots && !error && <p className="muted">Loading…</p>}
      {lots && !groups.length && <p className="muted">No held stock.</p>}
      {groups.map((g) => (
        <section key={g.party_id} className="card">
          <div className="row">
            <h3><Link to={`/parties/${g.party_id}`}>{g.party}</Link></h3>
            <Link className="link" to={`/billing?party=${g.party_id}`}>Bill</Link>
          </div>
          <table className="cards">
            <thead><tr><th>Date</th><th>Grade</th><th className="n">Held</th></tr></thead>
            <tbody>
              {g.lots.map((l) => <tr key={l.id}><td data-label="Date">{l.entry_date}</td><td data-label="Grade">{l.item} {l.grade}</td><td className="n" data-label="Held">{qty(l.remaining)} {l.unit}</td></tr>)}
            </tbody>
          </table>
          <p className="totals">Total: {Object.entries(g.totals).map(([k, t]) => `${k} ${qty(t.qty)} ${t.unit}`).join(' · ')}</p>
        </section>
      ))}
    </div>
  );
}

export function Bills() {
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [rows] = useLoad(`/bills?from=${from}&to=${to}`);
  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 12 }}>
        <h2 style={{ margin: 0 }}>Purchase bills</h2>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <table className="cards">
        <thead><tr><th>Bill</th><th>Date</th><th>Customer</th><th className="n">Bill amount</th><th className="n">Payable</th></tr></thead>
        <tbody>
          {rows?.map((b) => (
            <tr key={b.id}>
              <td data-label="Bill"><Link to={`/bills/${b.id}`}>#{b.id}</Link></td><td data-label="Date">{b.bill_date}</td><td data-label="Customer"><Link to={`/parties/${b.party_id}`}>{b.party}</Link></td>
              <td className="n" data-label="Bill amount">{money(b.bill_amount)}</td><td className="n" data-label="Payable">{money(b.payable)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ShopHead({ title, no, date }) {
  const [s] = useLoad('/settings');
  return (
    <div className="head">
      <div className="shop-id"><img src="/logo.png" alt="TJ Rubbers" className="bill-logo" /><div><h2 style={{ margin: 0 }}>{s?.shop_name}</h2><div className="muted">{s?.shop_address}{s?.shop_phone ? ` · ${s.shop_phone}` : ''}</div></div></div>
      <div style={{ textAlign: 'right' }}><b>{title}</b><div>No. {no}</div><div>{date}</div></div>
    </div>
  );
}

export function BillPrint() {
  const { id } = useParams();
  const nav = useNavigate();
  const [b, , error] = useLoad(`/bills/${id}`);
  const [st, run] = useAction();
  if (error) return <Msg error={error} />;
  if (!b) return null;
  const del = async () => confirm('Delete this bill? Stock goes back to held.') &&
    (await run(() => api(`/bills/${id}`, { method: 'DELETE' }))) && nav('/bills');
  return (
    <>
      <div className="row noprint" style={{ marginBottom: 12 }}>
        <button onClick={() => window.print()}>Print</button>
        {isOwner() && <button className="danger" onClick={del}>Delete bill</button>}
        <Msg {...st} />
      </div>
      <div className="print">
        <ShopHead title="PURCHASE BILL" no={b.id} date={b.bill_date} />
        <p><b>{b.party.name}</b>{b.party.phone ? ` · ${b.party.phone}` : ''}<br />{b.party.address}</p>
        <table>
          <thead><tr><th>Received</th><th>Item</th><th className="n">Gross</th><th className="n">Deduct</th><th className="n">Qty billed</th><th className="n">Rate</th><th className="n">Amount</th></tr></thead>
          <tbody>
            {b.lines.map((l) => (
              <tr key={l.id}>
                <td>{l.entry_date}</td><td>{l.item} / {l.grade}</td>
                <td className="n">{qty(l.gross_qty)}</td><td className="n">{qty(l.deduction_qty)}</td>
                <td className="n">{qty(l.qty)} {l.unit}</td><td className="n">{money(l.rate - l.rate_cut)}</td><td className="n">{money(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table className="totals">
          <tbody>
            <tr><td>Total</td><td className="n">{money(b.lines_total)}</td></tr>
            {Number(b.amount_cut) > 0 && <tr><td>Less: amount cut</td><td className="n">− {money(b.amount_cut)}</td></tr>}
            {b.accessories.map((a) => <tr key={a.id}><td>Less: {a.grade} {qty(a.qty)} {a.unit} × {money(a.rate)}</td><td className="n">− {money(a.amount)}</td></tr>)}
            {Number(b.advance_adjusted) > 0 && <tr><td>Less: advance/dues</td><td className="n">− {money(b.advance_adjusted)}</td></tr>}
            <tr className="grand"><td>Payable</td><td className="n">{money(b.payable)}</td></tr>
            {b.payments.map((p) => <tr key={p.id}><td className="muted">Paid {p.mode}{p.status === 'pending' ? ' (transfer pending)' : ''}{p.utr ? ` · UTR ${p.utr}` : ''}</td><td className="n muted">{money(p.amount)}</td></tr>)}
          </tbody>
        </table>
        {b.note && <p className="muted">Note: {b.note}</p>}
      </div>
    </>
  );
}
