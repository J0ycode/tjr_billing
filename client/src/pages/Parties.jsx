import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, balanceText, isOwner, money, qty, today } from '../api.js';
import { MoneySplit, Msg, useAction, useLoad } from '../ui.jsx';

const FIELDS = [['phone', 'Phone'], ['address', 'Address'], ['gstin', 'GSTIN']];
const BANK = [['bank_holder', 'Account holder'], ['bank_name', 'Bank'], ['bank_account', 'Account no'], ['bank_ifsc', 'IFSC'], ['bank_branch', 'Branch'], ['bank_phone', 'Holder phone'], ['upi_id', 'UPI ID']];
const EDITABLE = ['name', 'phone', 'address', 'gstin', 'bank_holder', 'bank_name', 'bank_account', 'bank_ifsc', 'bank_branch', 'bank_phone', 'upi_id'];

function PartyForm({ initial, type, onSave, label }) {
  const [f, setF] = useState(initial);
  useEffect(() => setF(initial), [initial]);
  const fields = type === 'supplier' ? [...FIELDS, ...BANK] : FIELDS;
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSave(f); }}>
      <div className="row">
        <label>Name<input value={f.name || ''} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
        {fields.map(([k, l]) => <label key={k}>{l}<input value={f[k] || ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}
        <button>{label}</button>
      </div>
    </form>
  );
}

export function Parties() {
  const [type, setType] = useState('supplier');
  const [rows, reload, error] = useLoad(`/parties?type=${type}`);
  const [st, run] = useAction();
  const [search, setSearch] = useState('');
  const add = async (f) => (await run(() => api('/parties', { method: 'POST', body: { ...f, type } }), 'Saved')) && reload();
  const shown = rows?.filter((p) => !search || `${p.name} ${p.phone || ''}`.toLowerCase().includes(search.toLowerCase()));
  const supplier = type === 'supplier';
  return (
    <>
      <div className="tabs">
        <button className={supplier ? 'on' : ''} onClick={() => setType('supplier')}>Customers (we buy)</button>
        <button className={!supplier ? 'on' : ''} onClick={() => setType('dealer')}>Dealers (we sell)</button>
      </div>
      <div className="card">
        <h3>Add {supplier ? 'customer' : 'dealer'}</h3>
        <PartyForm key={type} initial={{}} type={type} onSave={add} label="Add" />
        <Msg {...st} />
      </div>
      <div className="card">
        <label>Search<input placeholder="Name / phone" value={search} onChange={(e) => setSearch(e.target.value)} style={{ marginBottom: 10 }} /></label>
        {error && <Msg error={error} />}
        {!rows && !error && <p className="muted">Loading…</p>}
        {shown && !shown.length && <p className="muted">No {supplier ? 'customers' : 'dealers'} found.</p>}
        {shown?.length > 0 && (
          <table className="cards">
            <thead><tr><th>Name</th><th>Phone</th>{supplier && <th>Bank</th>}{supplier && <th className="n">Held lots</th>}<th className="n">Balance</th></tr></thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.id}>
                  <td data-label="Name"><Link to={`/parties/${p.id}`}>{p.name}</Link></td><td data-label="Phone">{p.phone}</td>
                  {supplier && <td className="muted" data-label="Bank">{p.bank_account ? `${p.bank_name || ''} ${p.bank_account}` : '—'}</td>}
                  {supplier && <td className="n" data-label="Held lots">{p.unbilled_lots || '—'}</td>}
                  <td className="n" data-label="Balance">{balanceText(p.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

const blankPay = () => ({ kind: '', cash_amount: '', bank_amount: '', pay_date: today(), note: '' });

export function Ledger() {
  const { id } = useParams();
  const [data, reloadLedger, error] = useLoad(`/tally/ledger/${id}`);
  const [held, reloadHeld] = useLoad(`/intakes?party_id=${id}&pending=1`);
  const [bills, reloadBills] = useLoad(`/bills?party_id=${id}`);
  const [sales, reloadSales] = useLoad(`/sales?party_id=${id}`);
  const [st, run] = useAction();
  const [pay, setPay] = useState(blankPay);
  if (error) return <Msg error={error} />;
  if (!data) return <p className="muted">Loading…</p>;
  const p = data.party;
  const supplier = p.type === 'supplier';
  const kind = supplier ? pay.kind || 'paid' : 'received';
  const reloadAll = () => { reloadLedger(); reloadHeld(); reloadBills(); reloadSales(); };
  const save = async (f) => {
    const body = Object.fromEntries(EDITABLE.map((k) => [k, f[k] ?? '']));
    if (await run(() => api(`/parties/${id}`, { method: 'PATCH', body }), 'Updated')) reloadAll();
  };
  const addPay = async (e) => {
    e.preventDefault();
    const body = { party_id: Number(id), pay_date: pay.pay_date, kind, cash_amount: Number(pay.cash_amount) || 0, bank_amount: Number(pay.bank_amount) || 0, note: pay.note };
    const outBank = kind !== 'received' && body.bank_amount > 0;
    if (await run(() => api('/payments', { method: 'POST', body }), outBank ? 'Saved — bank part pending transfer' : 'Payment saved')) {
      setPay(blankPay());
      reloadAll();
    }
  };
  const refLink = (ref) => {
    const m = /^(Bill|Inv) #(\d+)$/.exec(ref);
    return m ? <Link to={`/${m[1] === 'Bill' ? 'bills' : 'sales'}/${m[2]}`}>{ref}</Link> : ref;
  };
  return (
    <>
      <div className="card">
        <h2>{p.name} <span className="tag">{supplier ? 'customer' : 'dealer'}</span></h2>
        <p className="muted">{[p.phone, p.address].filter(Boolean).join(' · ') || '—'}</p>
        {supplier && (p.bank_account || p.upi_id) && (
          <p className="muted">{[p.bank_holder, p.bank_name, p.bank_account, p.bank_ifsc, p.bank_branch, p.bank_phone && `Ph ${p.bank_phone}`, p.upi_id && `UPI ${p.upi_id}`].filter(Boolean).join(' · ')}</p>
        )}
        <p style={{ fontSize: '1.5em', fontWeight: 600 }}>{balanceText(data.balance)}</p>
        {data.pending_bank > 0 && <p className="tag">{money(data.pending_bank)} bank transfer pending</p>}
        {supplier && <p><Link to={`/billing?party=${id}`}>Bill now →</Link></p>}
        {isOwner() && <PartyForm initial={p} type={p.type} onSave={save} label="Save changes" />}
      </div>
      {supplier && (
        <div className="card">
          <h3>Held stock</h3>
          {!held ? <p className="muted">Loading…</p> : !held.length ? <p className="muted">No held stock.</p> : (
            <table>
              <thead><tr><th>Date</th><th>Item</th><th>Grade</th><th className="n">Net</th><th className="n">Held</th><th /></tr></thead>
              <tbody>
                {held.map((r) => (
                  <tr key={r.id}>
                    <td>{r.entry_date}</td><td>{r.item}</td><td>{r.grade}</td>
                    <td className="n">{qty(r.net_qty)} {r.unit}</td><td className="n">{qty(r.remaining)} {r.unit}</td>
                    <td><span className="tag">pending</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
      {supplier && (
        <div className="card">
          <h3>Bills</h3>
          {!bills ? <p className="muted">Loading…</p> : !bills.length ? <p className="muted">No bills.</p> : (
            <table>
              <thead><tr><th>Bill</th><th>Date</th><th className="n">Amount</th><th className="n">Payable</th></tr></thead>
              <tbody>
                {bills.slice(0, 20).map((b) => (
                  <tr key={b.id}><td><Link to={`/bills/${b.id}`}>#{b.id}</Link></td><td>{b.bill_date}</td><td className="n">{money(b.bill_amount)}</td><td className="n">{money(b.payable)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
      <div className="card">
        <h3>Sales</h3>
        {!sales ? <p className="muted">Loading…</p> : !sales.length ? <p className="muted">No sales.</p> : (
          <table>
            <thead><tr><th>Invoice</th><th>Date</th><th>Items</th><th className="n">Total</th></tr></thead>
            <tbody>
              {sales.slice(0, 20).map((s) => (
                <tr key={s.id}><td><Link to={`/sales/${s.id}`}>#{s.id}</Link></td><td>{s.sale_date}</td><td>{s.items}</td><td className="n">{money(s.total)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <form className="card" onSubmit={addPay}>
        <h3>{supplier ? 'Payment' : 'Receive from dealer'}</h3>
        <div className="row">
          {supplier && (
            <label>Kind<select value={kind} onChange={(e) => setPay({ ...pay, kind: e.target.value })}>
              <option value="paid">Pay against bills</option>
              <option value="advance">Advance</option>
              <option value="received">Received from customer</option>
            </select></label>
          )}
          <MoneySplit value={{ cash_amount: pay.cash_amount, bank_amount: pay.bank_amount }} onChange={(v) => setPay({ ...pay, ...v })} label="Amount" />
          <label>Date<input type="date" value={pay.pay_date} onChange={(e) => setPay({ ...pay, pay_date: e.target.value })} required /></label>
          <label>Note<input value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} /></label>
          <button disabled={st.busy}>Save</button>
        </div>
        <Msg {...st} />
      </form>
      <div className="card">
        <h3>Ledger</h3>
        {!data.entries.length ? <p className="muted">No entries yet.</p> : (
          <table>
            <thead><tr><th>Date</th><th>Ref</th><th>Particulars</th><th className="n">Amount</th><th className="n">Balance</th></tr></thead>
            <tbody>
              {data.entries.map((e) => (
                <tr key={`${e.day}-${e.ref}`}>
                  <td>{e.day}</td><td>{refLink(e.ref)}</td><td>{e.particulars}</td>
                  <td className="n">{money(e.amount)}</td><td className="n">{balanceText(e.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
