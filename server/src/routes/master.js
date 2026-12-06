import { Router } from 'express';
import { q, tx } from '../db.js';
import { adminOnly, ownerUp } from '../auth.js';
import { HttpError, balanceSql, date, ensurePrices, id, num, oneOf, str } from '../util.js';

const r = Router();

r.get('/me', (req, res) => res.json(req.user));

// ---- settings ----
r.get('/settings', async (req, res) => {
  const { rows } = await q('SELECT key, value FROM settings');
  res.json(Object.fromEntries(rows.map((x) => [x.key, x.value])));
});

const SETTING_KEYS = ['opening_cash', 'opening_bank', 'shop_name', 'shop_address', 'shop_phone'];
r.put('/settings', adminOnly, async (req, res) => {
  const b = req.body || {};
  await tx(async (c) => {
    for (const key of SETTING_KEYS) {
      if (b[key] === undefined) continue;
      const value = key.startsWith('opening_') ? String(num(b[key], key, { allowZero: true })) : String(b[key]).slice(0, 300);
      await c.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2', [key, value]);
    }
  });
  res.json({ ok: true });
});

// ---- items & grades ----
r.get('/items', async (req, res) => {
  const { rows } = await q(
    `SELECT i.id, i.name, COALESCE(json_agg(json_build_object('id', g.id, 'name', g.name, 'unit', g.unit, 'active', g.active)
       ORDER BY g.id) FILTER (WHERE g.id IS NOT NULL), '[]') AS grades
     FROM items i LEFT JOIN grades g ON g.item_id = i.id GROUP BY i.id ORDER BY i.id`,
  );
  res.json(rows);
});

r.post('/items', adminOnly, async (req, res) => {
  const { rows } = await q('INSERT INTO items (name) VALUES ($1) RETURNING *', [str(req.body?.name, 'name')]);
  res.status(201).json(rows[0]);
});

r.post('/grades', adminOnly, async (req, res) => {
  const b = req.body || {};
  const { rows } = await q(
    'INSERT INTO grades (item_id, name, unit) VALUES ($1, $2, $3) RETURNING *',
    [id(b.item_id, 'item'), str(b.name, 'name'), str(b.unit, 'unit', { optional: true }) || 'kg'],
  );
  res.status(201).json(rows[0]);
});

r.patch('/grades/:id', adminOnly, async (req, res) => {
  const b = req.body || {};
  const { rowCount } = await q(
    'UPDATE grades SET name = COALESCE($1, name), unit = COALESCE($2, unit), active = COALESCE($3, active) WHERE id = $4',
    [str(b.name, 'name', { optional: true }), str(b.unit, 'unit', { optional: true }),
      typeof b.active === 'boolean' ? b.active : null, id(req.params.id, 'grade')],
  );
  if (!rowCount) throw new HttpError(404, 'Grade not found');
  res.json({ ok: true });
});

// ---- daily prices ----
r.get('/prices/history', async (req, res) => {
  const { rows } = await q(
    `SELECT dp.price_date, dp.grade_id, dp.buy_rate, dp.sell_rate, dp.carried FROM daily_prices dp
     WHERE dp.price_date BETWEEN $1 AND $2 ORDER BY dp.price_date DESC`,
    [date(req.query.from, 'from'), date(req.query.to, 'to')],
  );
  res.json(rows);
});

r.get('/prices', async (req, res) => {
  const d = date(req.query.date);
  await ensurePrices({ query: q }, d);
  const { rows } = await q(
    `SELECT g.id AS grade_id, i.name AS item, g.name AS grade, g.unit, dp.buy_rate, dp.sell_rate, dp.carried,
       (SELECT buy_rate FROM daily_prices p2 WHERE p2.grade_id = g.id AND p2.price_date < $1
        ORDER BY price_date DESC LIMIT 1) AS last_rate
     FROM grades g JOIN items i ON i.id = g.item_id
     LEFT JOIN daily_prices dp ON dp.grade_id = g.id AND dp.price_date = $1
     WHERE g.active ORDER BY i.id, g.id`,
    [d],
  );
  res.json(rows);
});

// any logged-in role may enter the day's prices; saving marks them entered (not carried)
r.put('/prices', async (req, res) => {
  const d = date(req.body?.date);
  const rates = Array.isArray(req.body?.rates) ? req.body.rates : [];
  await tx(async (c) => {
    for (const x of rates) {
      const gid = id(x.grade_id, 'grade');
      const empty = (v) => v === '' || v == null;
      if (empty(x.buy_rate) && empty(x.sell_rate)) {
        await c.query('DELETE FROM daily_prices WHERE grade_id = $1 AND price_date = $2', [gid, d]);
      } else {
        await c.query(
          `INSERT INTO daily_prices (grade_id, price_date, buy_rate, sell_rate, carried) VALUES ($1, $2, $3, $4, false)
           ON CONFLICT (grade_id, price_date) DO UPDATE SET buy_rate = $3, sell_rate = $4, carried = false`,
          [gid, d, empty(x.buy_rate) ? null : num(x.buy_rate, 'buy rate', { allowZero: true }),
            empty(x.sell_rate) ? null : num(x.sell_rate, 'sell rate', { allowZero: true })],
        );
      }
    }
  });
  res.json({ ok: true });
});

// ---- parties (suppliers / dealers) ----
const PARTY_FIELDS = ['phone', 'address', 'gstin', 'bank_holder', 'bank_name', 'bank_account', 'bank_ifsc', 'bank_branch', 'bank_phone', 'upi_id'];

r.get('/parties', async (req, res) => {
  const type = req.query.type ? oneOf(req.query.type, 'type', ['supplier', 'dealer']) : null;
  const { rows } = await q(
    `SELECT p.*, ${balanceSql('p.id')} AS balance,
       (SELECT COUNT(*) FROM intakes WHERE party_id = p.id AND billed_qty < net_qty)::int AS unbilled_lots
     FROM parties p WHERE ($1::text IS NULL OR p.type = $1) ORDER BY p.name`,
    [type],
  );
  res.json(rows);
});

r.get('/parties/:id', async (req, res) => {
  const { rows } = await q('SELECT * FROM parties WHERE id = $1', [id(req.params.id, 'party')]);
  if (!rows[0]) throw new HttpError(404, 'Party not found');
  res.json(rows[0]);
});

// staff may add parties; editing (incl. bank details) is admin-only to prevent payout fraud
r.post('/parties', async (req, res) => {
  const b = req.body || {};
  const vals = [str(b.name, 'name'), oneOf(b.type, 'type', ['supplier', 'dealer']),
    ...PARTY_FIELDS.map((f) => str(b[f], f, { optional: true }))];
  const { rows } = await q(
    `INSERT INTO parties (name, type, ${PARTY_FIELDS.join(', ')})
     VALUES (${vals.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    vals,
  );
  res.status(201).json(rows[0]);
});

// Customer card shown while billing: totals sold to us, bank details, held stock, last visit.
r.get('/parties/:id/summary', async (req, res) => {
  const pid = id(req.params.id, 'party');
  const p = await q(`SELECT p.*, ${balanceSql('p.id')} AS balance FROM parties p WHERE p.id = $1`, [pid]);
  if (!p.rows[0]) throw new HttpError(404, 'Not found');
  const [tot, qty, held, last] = await Promise.all([
    q('SELECT COALESCE(SUM(bill_amount), 0) AS total_sold, COUNT(*)::int AS bill_count FROM purchase_bills WHERE party_id = $1', [pid]),
    q(`SELECT g.name AS grade, g.unit, SUM(l.qty) AS qty FROM purchase_bill_lines l
         JOIN purchase_bills b ON b.id = l.bill_id JOIN grades g ON g.id = l.grade_id
        WHERE b.party_id = $1 GROUP BY g.id ORDER BY g.name`, [pid]),
    q(`SELECT g.name AS grade, g.unit, SUM(n.net_qty - n.billed_qty) AS qty FROM intakes n
         JOIN grades g ON g.id = n.grade_id
        WHERE n.party_id = $1 AND n.net_qty > n.billed_qty GROUP BY g.id ORDER BY g.name`, [pid]),
    q(`SELECT MAX(d)::text AS last_visit FROM (
         SELECT MAX(entry_date) AS d FROM intakes WHERE party_id = $1
         UNION ALL SELECT MAX(bill_date) FROM purchase_bills WHERE party_id = $1
         UNION ALL SELECT MAX(sale_date) FROM sales WHERE party_id = $1) x`, [pid]),
  ]);
  const { balance, ...party } = p.rows[0];
  res.json({ party, balance: Number(balance), total_sold: Number(tot.rows[0].total_sold), bill_count: tot.rows[0].bill_count,
    total_qty: qty.rows, held: held.rows, last_visit: last.rows[0].last_visit });
});

r.patch('/parties/:id', ownerUp, async (req, res) => {
  const b = req.body || {};
  const vals = [str(b.name, 'name'), ...PARTY_FIELDS.map((f) => str(b[f], f, { optional: true })), id(req.params.id, 'party')];
  const sets = ['name = $1', ...PARTY_FIELDS.map((f, i) => `${f} = $${i + 2}`)];
  const { rowCount } = await q(`UPDATE parties SET ${sets.join(', ')} WHERE id = $${vals.length}`, vals);
  if (!rowCount) throw new HttpError(404, 'Party not found');
  res.json({ ok: true });
});

export default r;
