import { Router } from 'express';
import { q, tx } from '../db.js';
import { adminOnly, ownerUp } from '../auth.js';
import { HttpError, addPayments, date, id, money, num, oneOf, round2, str, writableDay } from '../util.js';

const r = Router();

r.get('/payments', async (req, res) => {
  const { rows } = await q(
    `SELECT pm.*, p.name AS party, p.type AS party_type FROM payments pm JOIN parties p ON p.id = pm.party_id
     WHERE ($1::date IS NULL OR pm.pay_date >= $1) AND ($2::date IS NULL OR pm.pay_date <= $2)
       AND ($3::int IS NULL OR pm.party_id = $3)
     ORDER BY pm.pay_date DESC, pm.id DESC LIMIT 500`,
    [req.query.from ? date(req.query.from) : null, req.query.to ? date(req.query.to) : null,
      req.query.party_id ? id(req.query.party_id, 'party') : null],
  );
  res.json(rows);
});

// kind: paid (to customer against bills), advance (to customer), received (from dealer or customer).
// Money may be split: cash_amount + bank_amount. Outgoing bank money goes to the bank section as pending.
r.post('/payments', async (req, res) => {
  const b = req.body || {};
  const rows = await tx(async (c) => {
    const partyId = id(b.party_id, 'party');
    const p = await c.query('SELECT type FROM parties WHERE id = $1', [partyId]);
    if (!p.rows[0]) throw new HttpError(400, 'Party not found');
    const kind = oneOf(b.kind || (p.rows[0].type === 'dealer' ? 'received' : 'paid'), 'kind', ['paid', 'advance', 'received']);
    const cash = money(b.cash_amount, 'cash');
    const bank = money(b.bank_amount, 'bank');
    if (!round2(cash + bank)) throw new HttpError(400, 'Enter a cash or bank amount');
    return addPayments(c, { partyId, day: writableDay(req, date(b.pay_date, 'date')), kind, cash, bank,
      note: str(b.note, 'note', { optional: true }), userId: req.user.id });
  });
  res.status(201).json(rows);
});

// owner/admin: all pending bank payouts with customer bank details
r.get('/bank-queue', async (req, res) => {
  const { rows } = await q(
    `SELECT pm.*, p.name AS party, p.phone, p.bank_holder, p.bank_name, p.bank_account, p.bank_ifsc, p.upi_id
     FROM payments pm JOIN parties p ON p.id = pm.party_id
     WHERE pm.status = 'pending' ORDER BY pm.pay_date, pm.id`,
  );
  res.json(rows);
});

r.post('/payments/:id/mark-paid', adminOnly, async (req, res) => {
  const b = req.body || {};
  const { rowCount } = await q(
    `UPDATE payments SET status = 'paid', utr = $1, pay_date = $2, paid_at = now()
     WHERE id = $3 AND status = 'pending'`,
    [str(b.utr, 'UTR number', { max: 60 }), date(b.pay_date, 'transfer date'), id(req.params.id, 'payment')],
  );
  if (!rowCount) throw new HttpError(400, 'Payment not found or already paid');
  res.json({ ok: true });
});

r.delete('/payments/:id', ownerUp, async (req, res) => {
  const { rowCount } = await q('DELETE FROM payments WHERE id = $1', [id(req.params.id, 'payment')]);
  if (!rowCount) throw new HttpError(404, 'Payment not found');
  res.json({ ok: true });
});

// ---- shop expenses ----
r.get('/expenses', async (req, res) => {
  const { rows } = await q(
    `SELECT e.*, u.name AS by_name FROM expenses e LEFT JOIN users u ON u.id = e.created_by
     WHERE ($1::date IS NULL OR exp_date >= $1) AND ($2::date IS NULL OR exp_date <= $2)
       AND ($3::text IS NULL OR kind = $3) AND ($4::text IS NULL OR category = $4)
     ORDER BY exp_date DESC, e.id DESC LIMIT 1000`,
    [req.query.from ? date(req.query.from) : null, req.query.to ? date(req.query.to) : null,
      req.query.kind ? oneOf(req.query.kind, 'kind', ['expense', 'cash_in']) : null, req.query.category || null],
  );
  res.json(rows);
});

r.post('/expenses', async (req, res) => {
  const b = req.body || {};
  const { rows } = await q(
    `INSERT INTO expenses (exp_date, amount, mode, note, kind, category, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [writableDay(req, date(b.exp_date, 'date')), num(b.amount, 'amount'), oneOf(b.mode || 'cash', 'mode', ['cash', 'bank']),
      str(b.note, 'note', { optional: true }) || '', oneOf(b.kind || 'expense', 'kind', ['expense', 'cash_in']),
      str(b.category, 'category', { optional: true }), req.user.id],
  );
  res.status(201).json(rows[0]);
});

r.delete('/expenses/:id', ownerUp, async (req, res) => {
  const { rowCount } = await q('DELETE FROM expenses WHERE id = $1', [id(req.params.id, 'expense')]);
  if (!rowCount) throw new HttpError(404, 'Expense not found');
  res.json({ ok: true });
});

export default r;
