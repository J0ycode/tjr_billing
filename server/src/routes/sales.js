import { Router } from 'express';
import { q, tx } from '../db.js';
import { ownerUp } from '../auth.js';
import { HttpError, addPayments, date, id, money, num, round2, round3, str, writableDay } from '../util.js';

const r = Router();

// Insert a sale after checking stock (all received net qty - all sold qty). lines: [{grade_id, qty, rate}]
export async function createSale(c, { partyId, saleDate, lines, billId = null, note = null, userId }) {
  if (!lines.length) throw new HttpError(400, 'Add at least one line');
  const need = {};
  for (const l of lines) need[l.grade_id] = (need[l.grade_id] || 0) + l.qty;
  for (const gid of Object.keys(need).map(Number).sort((a, z) => a - z)) {
    const g = await c.query('SELECT name FROM grades WHERE id = $1 FOR UPDATE', [gid]);
    if (!g.rows[0]) throw new HttpError(400, 'Grade not found');
    const s = await c.query(
      `SELECT COALESCE((SELECT SUM(net_qty) FROM intakes WHERE grade_id = $1), 0)
            - COALESCE((SELECT SUM(qty) FROM sale_lines WHERE grade_id = $1), 0) AS stock`,
      [gid],
    );
    if (need[gid] > Number(s.rows[0].stock)) {
      throw new HttpError(400, `Not enough stock of ${g.rows[0].name}: ${s.rows[0].stock} available`);
    }
  }
  const total = round2(lines.reduce((s, l) => s + l.amount, 0));
  const { rows } = await c.query(
    'INSERT INTO sales (party_id, sale_date, total, note, bill_id, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
    [partyId, saleDate, total, note, billId, userId],
  );
  for (const l of lines) {
    await c.query(
      'INSERT INTO sale_lines (sale_id, grade_id, qty, rate, amount) VALUES ($1, $2, $3, $4, $5)',
      [rows[0].id, l.grade_id, l.qty, l.rate, l.amount],
    );
  }
  return rows[0];
}

r.get('/', async (req, res) => {
  const { rows } = await q(
    `SELECT s.*, p.name AS party, p.type AS party_type,
       (SELECT string_agg(g.name || ' ' || l.qty || ' ' || g.unit, ', ') FROM sale_lines l
        JOIN grades g ON g.id = l.grade_id WHERE l.sale_id = s.id) AS items
     FROM sales s JOIN parties p ON p.id = s.party_id
     WHERE ($1::date IS NULL OR s.sale_date >= $1) AND ($2::date IS NULL OR s.sale_date <= $2)
       AND ($3::int IS NULL OR s.party_id = $3)
     ORDER BY s.sale_date DESC, s.id DESC LIMIT 500`,
    [req.query.from ? date(req.query.from) : null, req.query.to ? date(req.query.to) : null,
      req.query.party_id ? id(req.query.party_id, 'party') : null],
  );
  res.json(rows);
});

r.get('/:id', async (req, res) => {
  const saleId = id(req.params.id, 'sale');
  const { rows } = await q(
    'SELECT s.*, row_to_json(p) AS party FROM sales s JOIN parties p ON p.id = s.party_id WHERE s.id = $1',
    [saleId],
  );
  if (!rows[0]) throw new HttpError(404, 'Sale not found');
  const lines = await q(
    `SELECT l.*, i.name AS item, g.name AS grade, g.unit FROM sale_lines l
     JOIN grades g ON g.id = l.grade_id JOIN items i ON i.id = g.item_id WHERE l.sale_id = $1 ORDER BY l.id`,
    [saleId],
  );
  res.json({ ...rows[0], lines: lines.rows });
});

// Sale to a dealer or a customer (e.g. accessories). Money received now can be split cash/bank; rest stays on account.
r.post('/', async (req, res) => {
  const b = req.body || {};
  const sale = await tx(async (c) => {
    const partyId = id(b.party_id, 'party');
    const p = await c.query('SELECT id FROM parties WHERE id = $1', [partyId]);
    if (!p.rows[0]) throw new HttpError(400, 'Party not found');
    const saleDate = writableDay(req, date(b.sale_date, 'sale date'));
    const lines = (Array.isArray(b.lines) ? b.lines : []).map((l) => {
      const qty = round3(num(l.qty, 'qty'));
      const rate = num(l.rate, 'rate', { allowZero: true });
      return { grade_id: id(l.grade_id, 'grade'), qty, rate, amount: round2(qty * rate) };
    });
    const s = await createSale(c, { partyId, saleDate, lines, note: str(b.note, 'note', { optional: true }), userId: req.user.id });
    const cash = money(b.cash_amount, 'cash');
    const bank = money(b.bank_amount, 'bank');
    if (round2(cash + bank) > Number(s.total)) throw new HttpError(400, 'Money received cannot exceed the sale total');
    await addPayments(c, { partyId, day: saleDate, kind: 'received', cash, bank, note: `Sale #${s.id}`, userId: req.user.id });
    return s;
  });
  res.status(201).json(sale);
});

r.delete('/:id', ownerUp, async (req, res) => {
  const { rowCount } = await q('DELETE FROM sales WHERE id = $1 AND bill_id IS NULL', [id(req.params.id, 'sale')]);
  if (!rowCount) throw new HttpError(400, 'Sale not found, or it was cut from a purchase bill (delete that bill instead)');
  res.json({ ok: true });
});

export default r;
