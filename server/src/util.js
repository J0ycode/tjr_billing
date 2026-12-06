export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const round2 = (n) => Math.round(n * 100) / 100;
export const round3 = (n) => Math.round(n * 1000) / 1000;

export function num(v, name, { allowZero = false } = {}) {
  const n = Number(v);
  if (v === '' || v == null || !Number.isFinite(n) || n < 0 || (!allowZero && n === 0)) {
    throw new HttpError(400, `${name} must be a ${allowZero ? 'non-negative' : 'positive'} number`);
  }
  return n;
}

export function date(v, name = 'date') {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(Date.parse(v))) {
    throw new HttpError(400, `${name} must be YYYY-MM-DD`);
  }
  return v;
}

export function str(v, name, { optional = false, max = 200 } = {}) {
  if (v == null || v === '') {
    if (optional) return null;
    throw new HttpError(400, `${name} is required`);
  }
  if (typeof v !== 'string' || v.length > max) throw new HttpError(400, `${name} is invalid`);
  return v.trim() || (optional ? null : (() => { throw new HttpError(400, `${name} is required`); })());
}

export function id(v, name) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new HttpError(400, `${name} is invalid`);
  return n;
}

export function oneOf(v, name, values) {
  if (!values.includes(v)) throw new HttpError(400, `${name} must be one of ${values.join(', ')}`);
  return v;
}

export async function assertParty(client, partyId, type) {
  const { rows } = await client.query('SELECT * FROM parties WHERE id = $1 AND type = $2', [partyId, type]);
  if (!rows[0]) throw new HttpError(400, `Party must be a ${type}`);
  return rows[0];
}

// One sign for every party: positive = we owe them, negative = they owe us (advance given or goods taken).
export const balanceSql = (p) => `(
  COALESCE((SELECT SUM(bill_amount) FROM purchase_bills WHERE party_id = ${p}), 0)
  - COALESCE((SELECT SUM(total) FROM sales WHERE party_id = ${p}), 0)
  - COALESCE((SELECT SUM(amount) FROM payments WHERE party_id = ${p} AND status = 'paid' AND kind <> 'received'), 0)
  + COALESCE((SELECT SUM(amount) FROM payments WHERE party_id = ${p} AND status = 'paid' AND kind = 'received'), 0))`;

export async function partyBalance(client, partyId) {
  const { rows } = await client.query(`SELECT ${balanceSql('$1')} AS balance`, [partyId]);
  return Number(rows[0]?.balance ?? 0);
}

export const todayStr = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

// A day without entered prices takes each grade's last known price (marked carried); future days are left empty.
export async function ensurePrices(client, day) {
  if (day > todayStr()) return;
  await client.query(
    `INSERT INTO daily_prices (grade_id, price_date, buy_rate, sell_rate, carried)
     SELECT g.id, $1, last.buy_rate, last.sell_rate, true FROM grades g
     JOIN LATERAL (SELECT buy_rate, sell_rate FROM daily_prices p WHERE p.grade_id = g.id AND p.price_date < $1
                   ORDER BY price_date DESC LIMIT 1) last ON true
     WHERE g.active
     ON CONFLICT (grade_id, price_date) DO NOTHING`,
    [day],
  );
}

// Record cash and/or bank money for a party in one go. Outgoing bank money waits in the bank section.
export async function addPayments(client, { partyId, day, kind, cash, bank, billId = null, note = null, userId }) {
  const rows = [];
  for (const [mode, amount] of [['cash', cash], ['bank', bank]]) {
    if (!amount) continue;
    const pending = mode === 'bank' && kind !== 'received';
    const { rows: r } = await client.query(
      `INSERT INTO payments (party_id, pay_date, amount, mode, kind, status, bill_id, note, paid_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [partyId, day, amount, mode, kind, pending ? 'pending' : 'paid', billId, note, pending ? null : new Date(), userId],
    );
    rows.push(r[0]);
  }
  return rows;
}

export function money(v, name) {
  return v === '' || v == null ? 0 : round2(num(v, name, { allowZero: true }));
}

// Staff may only enter today's records; owner/admin may enter or correct any day.
export function writableDay(req, d) {
  if (req.user.role === 'owner' || req.user.role === 'admin') return d;
  if (d !== todayStr()) throw new HttpError(403, "Staff can only enter today's date. Ask the owner to enter older days.");
  return d;
}
