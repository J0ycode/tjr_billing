import { Router } from 'express';
import { q, tx } from '../db.js';
import { isOwnerUp, ownerUp } from '../auth.js';
import { HttpError, date, ensurePrices, id, num, oneOf, round2, round3, str, todayStr } from '../util.js';

const r = Router();

// staff see analytics for today only; owner/admin any day
const dayFor = (req, v) => {
  const d = date(v || todayStr());
  if (!isOwnerUp(req) && d !== todayStr()) throw new HttpError(403, 'Staff can view today only');
  return d;
};

const STOCK_SQL = `
  SELECT g.id AS grade_id, i.name AS item, g.name AS grade, g.unit,
    COALESCE((SELECT SUM(net_qty) FROM intakes WHERE grade_id = g.id), 0)
      - COALESCE((SELECT SUM(qty) FROM sale_lines WHERE grade_id = g.id), 0) AS stock,
    COALESCE((SELECT SUM(net_qty - billed_qty) FROM intakes WHERE grade_id = g.id), 0) AS unbilled
  FROM grades g JOIN items i ON i.id = g.item_id WHERE g.active ORDER BY i.id, g.id`;

r.get('/dashboard', async (req, res) => {
  const d = dayFor(req, req.query.date);
  await ensurePrices({ query: q }, d);
  const [stock, prices, today, pendingBank, close] = await Promise.all([
    q(STOCK_SQL),
    q('SELECT grade_id, buy_rate, carried FROM daily_prices WHERE price_date = $1', [d]),
    q(
      `SELECT
        (SELECT COUNT(*) FROM intakes WHERE entry_date = $1)::int AS intake_count,
        (SELECT COALESCE(SUM(bill_amount), 0) FROM purchase_bills WHERE bill_date = $1) AS bills_total,
        (SELECT COUNT(*) FROM purchase_bills WHERE bill_date = $1)::int AS bills_count,
        (SELECT COALESCE(SUM(total), 0) FROM sales WHERE sale_date = $1) AS sales_total,
        (SELECT COUNT(*) FROM sales WHERE sale_date = $1)::int AS sales_count,
        (SELECT COALESCE(SUM(amount), 0) FROM expenses WHERE exp_date = $1 AND kind = 'expense') AS expenses_total,
        (SELECT COALESCE(SUM(amount), 0) FROM expenses WHERE exp_date = $1 AND kind = 'cash_in') AS cash_added`,
      [d],
    ),
    q("SELECT COUNT(*)::int AS n, COALESCE(SUM(amount), 0) AS total FROM payments WHERE status = 'pending'"),
    q('SELECT * FROM day_closes WHERE day = $1', [d]),
  ]);
  const priceMap = Object.fromEntries(prices.rows.map((p) => [p.grade_id, p]));
  const book = await cashBook('cash', d);
  res.json({
    date: d,
    stock: stock.rows.map((s) => ({ ...s, buy_rate: priceMap[s.grade_id]?.buy_rate ?? null, carried: priceMap[s.grade_id]?.carried ?? false })),
    prices_pending: stock.rows.some((s) => !priceMap[s.grade_id] || priceMap[s.grade_id].carried),
    today: { ...today.rows[0], cash_closing: book.closing },
    pending_bank: isOwnerUp(req) ? pendingBank.rows[0] : null,
    day_close: close.rows[0] || null,
  });
});

async function cashBook(mode, d) {
  const moves = `
    SELECT pm.pay_date AS day, pm.id AS ref, 'payment' AS src, p.name AS party, pm.kind AS kind,
      CASE WHEN pm.kind = 'received' THEN pm.amount ELSE -pm.amount END AS amount,
      COALESCE(pm.note, '') || CASE WHEN pm.utr IS NOT NULL THEN ' UTR ' || pm.utr ELSE '' END AS note
    FROM payments pm JOIN parties p ON p.id = pm.party_id WHERE pm.status = 'paid' AND pm.mode = $1
    UNION ALL
    SELECT exp_date, id, 'expense', NULL, kind, CASE WHEN kind = 'cash_in' THEN amount ELSE -amount END,
      COALESCE(category || ': ', '') || note FROM expenses WHERE mode = $1`;
  const [setting, before, rows] = await Promise.all([
    q('SELECT value FROM settings WHERE key = $1', [`opening_${mode}`]),
    q(`SELECT COALESCE(SUM(amount), 0) AS s FROM (${moves}) m WHERE day < $2`, [mode, d]),
    q(`SELECT * FROM (${moves}) m WHERE day = $2 ORDER BY src, ref`, [mode, d]),
  ]);
  const opening = round2(Number(setting.rows[0]?.value || 0) + Number(before.rows[0].s));
  const inflow = round2(rows.rows.filter((x) => Number(x.amount) > 0).reduce((s, x) => s + Number(x.amount), 0));
  const outflow = round2(rows.rows.filter((x) => Number(x.amount) < 0).reduce((s, x) => s - Number(x.amount), 0));
  return { date: d, mode, opening, inflow, outflow, closing: round2(opening + inflow - outflow), entries: rows.rows };
}

r.get('/book', async (req, res) => {
  res.json(await cashBook(oneOf(req.query.mode || 'cash', 'mode', ['cash', 'bank']), dayFor(req, req.query.date)));
});

// ---- day close: biller counts the cash drawer; we keep counted vs expected ----
r.get('/day-close', async (req, res) => {
  const d = dayFor(req, req.query.date);
  const [book, close, recent] = await Promise.all([
    cashBook('cash', d),
    q('SELECT c.*, u.name AS closed_by_name FROM day_closes c LEFT JOIN users u ON u.id = c.closed_by WHERE day = $1', [d]),
    q(`SELECT c.day, c.expected_cash, c.counted_cash, c.difference, u.name AS closed_by_name
       FROM day_closes c LEFT JOIN users u ON u.id = c.closed_by ORDER BY day DESC LIMIT 14`),
  ]);
  res.json({ book, close: close.rows[0] || null, recent: isOwnerUp(req) ? recent.rows : [] });
});

r.post('/day-close', async (req, res) => {
  const b = req.body || {};
  const d = dayFor(req, b.date);
  const book = await cashBook('cash', d);
  const counted = round2(num(b.counted_cash, 'counted cash', { allowZero: true }));
  const denom = b.denominations && typeof b.denominations === 'object' ? JSON.stringify(b.denominations) : null;
  const { rows } = await q(
    `INSERT INTO day_closes (day, expected_cash, counted_cash, difference, denominations, note, closed_by, closed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now())
     ON CONFLICT (day) DO UPDATE SET expected_cash = $2, counted_cash = $3, difference = $4, denominations = $5,
       note = $6, closed_by = $7, closed_at = now()
     RETURNING *`,
    [d, book.closing, counted, round2(counted - book.closing), denom, str(b.note, 'note', { optional: true, max: 500 }), req.user.id],
  );
  res.json(rows[0]);
});

// ---- physical stock count vs system stock ----
r.get('/stock-counts', async (req, res) => {
  const [stock, last] = await Promise.all([
    q(STOCK_SQL),
    q(`SELECT DISTINCT ON (grade_id) sc.*, u.name AS counted_by_name FROM stock_counts sc
       LEFT JOIN users u ON u.id = sc.counted_by ORDER BY grade_id, count_date DESC, id DESC`),
  ]);
  const lastMap = Object.fromEntries(last.rows.map((x) => [x.grade_id, x]));
  res.json(stock.rows.map((s) => ({ ...s, last: lastMap[s.grade_id] || null })));
});

r.get('/stock-counts/history', async (req, res) => {
  const { rows } = await q(
    `SELECT sc.*, g.name AS grade, g.unit, u.name AS counted_by_name FROM stock_counts sc
     JOIN grades g ON g.id = sc.grade_id LEFT JOIN users u ON u.id = sc.counted_by
     WHERE ($1::int IS NULL OR sc.grade_id = $1) ORDER BY sc.count_date DESC, sc.id DESC LIMIT 200`,
    [req.query.grade_id ? id(req.query.grade_id, 'grade') : null],
  );
  res.json(rows);
});

r.post('/stock-counts', async (req, res) => {
  const b = req.body || {};
  const d = dayFor(req, b.date);
  const counts = (Array.isArray(b.counts) ? b.counts : []).filter((x) => x.counted_qty !== '' && x.counted_qty != null);
  if (!counts.length) throw new HttpError(400, 'Enter at least one counted quantity');
  await tx(async (c) => {
    for (const x of counts) {
      const gid = id(x.grade_id, 'grade');
      const s = await c.query(
        `SELECT COALESCE((SELECT SUM(net_qty) FROM intakes WHERE grade_id = $1), 0)
              - COALESCE((SELECT SUM(qty) FROM sale_lines WHERE grade_id = $1), 0) AS stock`,
        [gid],
      );
      await c.query(
        `INSERT INTO stock_counts (count_date, grade_id, system_qty, counted_qty, note, counted_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [d, gid, s.rows[0].stock, round3(num(x.counted_qty, 'counted qty', { allowZero: true })),
          str(x.note, 'note', { optional: true }), req.user.id],
      );
    }
  });
  res.json({ ok: true });
});

// ---- party ledger: positive balance = we owe them, negative = they owe us ----
r.get('/ledger/:id', async (req, res) => {
  const partyId = id(req.params.id, 'party');
  const p = await q('SELECT * FROM parties WHERE id = $1', [partyId]);
  if (!p.rows[0]) throw new HttpError(404, 'Party not found');
  const { rows } = await q(
    `SELECT * FROM (
       SELECT bill_date AS day, 'Bill #' || id AS ref, 'Purchase bill' AS particulars, bill_amount AS amount, created_at
       FROM purchase_bills WHERE party_id = $1
       UNION ALL
       SELECT sale_date, 'Inv #' || id, COALESCE(note, 'Sale'), -total, created_at FROM sales WHERE party_id = $1
       UNION ALL
       SELECT pay_date, 'Pay #' || id, INITCAP(kind) || ' (' || mode || ')' || COALESCE(' UTR ' || utr, ''),
         CASE WHEN kind = 'received' THEN amount ELSE -amount END, created_at
       FROM payments WHERE party_id = $1 AND status = 'paid'
     ) x ORDER BY day, created_at`,
    [partyId],
  );
  let bal = 0;
  const entries = rows.map((e) => ({ ...e, balance: (bal = round2(bal + Number(e.amount))) }));
  const pending = await q("SELECT COALESCE(SUM(amount), 0) AS s FROM payments WHERE party_id = $1 AND status = 'pending'", [partyId]);
  res.json({ party: p.rows[0], entries, balance: bal, pending_bank: Number(pending.rows[0].s) });
});

// ---- owner analytics ----
r.get('/stock-register', ownerUp, async (req, res) => {
  const from = date(req.query.from, 'from');
  const to = date(req.query.to, 'to');
  const { rows } = await q(
    `SELECT g.id AS grade_id, i.name AS item, g.name AS grade, g.unit,
       COALESCE((SELECT SUM(net_qty) FROM intakes WHERE grade_id = g.id AND entry_date < $1), 0)
         - COALESCE((SELECT SUM(l.qty) FROM sale_lines l JOIN sales s ON s.id = l.sale_id WHERE l.grade_id = g.id AND s.sale_date < $1), 0) AS opening,
       COALESCE((SELECT SUM(net_qty) FROM intakes WHERE grade_id = g.id AND entry_date BETWEEN $1 AND $2), 0) AS qty_in,
       COALESCE((SELECT SUM(l.qty) FROM sale_lines l JOIN sales s ON s.id = l.sale_id WHERE l.grade_id = g.id AND s.sale_date BETWEEN $1 AND $2), 0) AS qty_out,
       COALESCE((SELECT SUM(l.amount) FROM purchase_bill_lines l JOIN purchase_bills b ON b.id = l.bill_id WHERE l.grade_id = g.id AND b.bill_date BETWEEN $1 AND $2), 0) AS purchase_amount,
       COALESCE((SELECT SUM(l.amount) FROM sale_lines l JOIN sales s ON s.id = l.sale_id WHERE l.grade_id = g.id AND s.sale_date BETWEEN $1 AND $2), 0) AS sale_amount
     FROM grades g JOIN items i ON i.id = g.item_id ORDER BY i.id, g.id`,
    [from, to],
  );
  res.json(rows.map((x) => ({ ...x, closing: round3(Number(x.opening) + Number(x.qty_in) - Number(x.qty_out)) })));
});

r.get('/summary', ownerUp, async (req, res) => {
  const { rows } = await q(
    `SELECT d::date AS day,
       COALESCE((SELECT SUM(bill_amount) FROM purchase_bills WHERE bill_date = d), 0) AS purchases,
       COALESCE((SELECT SUM(total) FROM sales WHERE sale_date = d), 0) AS sales,
       COALESCE((SELECT SUM(amount) FROM expenses WHERE exp_date = d AND kind = 'expense'), 0) AS expenses,
       COALESCE((SELECT SUM(amount) FROM payments WHERE pay_date = d AND status = 'paid' AND kind <> 'received'), 0) AS paid_out,
       COALESCE((SELECT SUM(amount) FROM payments WHERE pay_date = d AND status = 'paid' AND kind = 'received'), 0) AS received,
       (SELECT difference FROM day_closes WHERE day = d) AS close_difference
     FROM generate_series($1::date, $2::date, interval '1 day') d ORDER BY d DESC`,
    [date(req.query.from, 'from'), date(req.query.to, 'to')],
  );
  res.json(rows);
});

// Excel-readable day book (CSV)
const cell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // block spreadsheet formula injection
  return `"${s.replace(/"/g, '""')}"`;
};

r.get('/daybook.csv', ownerUp, async (req, res) => {
  const from = date(req.query.from, 'from');
  const to = date(req.query.to, 'to');
  const { rows } = await q(
    `SELECT * FROM (
       SELECT b.bill_date AS day, 'Purchase' AS voucher, 'P-' || b.id AS no, p.name AS party,
         (SELECT string_agg(g.name || ' ' || l.qty || ' @ ' || (l.rate - l.rate_cut), '; ')
          FROM purchase_bill_lines l JOIN grades g ON g.id = l.grade_id WHERE l.bill_id = b.id)
           || CASE WHEN b.amount_cut > 0 THEN '; cut ' || b.amount_cut ELSE '' END AS particulars,
         b.bill_amount AS debit, NULL::numeric AS credit, NULL AS mode
       FROM purchase_bills b JOIN parties p ON p.id = b.party_id WHERE b.bill_date BETWEEN $1 AND $2
       UNION ALL
       SELECT s.sale_date, 'Sales', 'S-' || s.id, p.name,
         (SELECT string_agg(g.name || ' ' || l.qty || ' @ ' || l.rate, '; ')
          FROM sale_lines l JOIN grades g ON g.id = l.grade_id WHERE l.sale_id = s.id),
         NULL, s.total, NULL
       FROM sales s JOIN parties p ON p.id = s.party_id WHERE s.sale_date BETWEEN $1 AND $2
       UNION ALL
       SELECT pm.pay_date, CASE WHEN pm.kind = 'received' THEN 'Receipt' ELSE 'Payment' END, 'R-' || pm.id, p.name,
         INITCAP(pm.kind) || COALESCE(' UTR ' || pm.utr, '') || COALESCE(' ' || pm.note, ''),
         CASE WHEN pm.kind = 'received' THEN NULL ELSE pm.amount END,
         CASE WHEN pm.kind = 'received' THEN pm.amount ELSE NULL END, pm.mode
       FROM payments pm JOIN parties p ON p.id = pm.party_id WHERE pm.status = 'paid' AND pm.pay_date BETWEEN $1 AND $2
       UNION ALL
       SELECT exp_date, CASE WHEN kind = 'cash_in' THEN 'Cash added' ELSE 'Expense' END, 'E-' || id, NULL,
         COALESCE(category || ': ', '') || note, CASE WHEN kind = 'cash_in' THEN NULL ELSE amount END,
         CASE WHEN kind = 'cash_in' THEN amount ELSE NULL END, mode
       FROM expenses WHERE exp_date BETWEEN $1 AND $2
     ) x ORDER BY day, voucher, no`,
    [from, to],
  );
  const head = ['Date', 'Voucher', 'No', 'Party', 'Particulars', 'Debit', 'Credit', 'Mode'];
  const body = rows.map((x) => [x.day, x.voucher, x.no, x.party, x.particulars, x.debit, x.credit, x.mode].map(cell).join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="daybook_${from}_${to}.csv"`);
  res.send('﻿' + [head.map(cell).join(','), ...body].join('\r\n'));
});

export default r;
