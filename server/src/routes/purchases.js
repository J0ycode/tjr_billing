import { Router } from 'express';
import { q, tx } from '../db.js';
import { ownerUp } from '../auth.js';
import {
  HttpError, addPayments, assertParty, date, ensurePrices, id, money, num, oneOf, partyBalance, round2, round3, str, writableDay } from '../util.js';
import { createSale } from './sales.js';

const r = Router();

// ---- intakes (stock received from a customer, held until billed) ----
r.get('/intakes', async (req, res) => {
  const partyId = req.query.party_id ? id(req.query.party_id, 'party') : null;
  const pending = req.query.pending === '1';
  const { rows } = await q(
    `SELECT n.*, n.net_qty - n.billed_qty AS remaining, p.name AS party, i.name AS item, g.name AS grade, g.unit
     FROM intakes n JOIN parties p ON p.id = n.party_id JOIN grades g ON g.id = n.grade_id JOIN items i ON i.id = g.item_id
     WHERE ($1::int IS NULL OR n.party_id = $1) AND (NOT $2 OR n.billed_qty < n.net_qty)
       AND ($3::date IS NULL OR n.entry_date >= $3) AND ($4::date IS NULL OR n.entry_date <= $4)
     ORDER BY n.entry_date DESC, n.id DESC LIMIT 500`,
    [partyId, pending, req.query.from ? date(req.query.from) : null, req.query.to ? date(req.query.to) : null],
  );
  res.json(rows);
});

r.post('/intakes', async (req, res) => {
  const b = req.body || {};
  const row = await tx(async (c) => {
    await assertParty(c, id(b.party_id, 'party'), 'supplier');
    const gross = num(b.gross_qty, 'gross qty');
    const ded = b.deduction_qty ? num(b.deduction_qty, 'deduction', { allowZero: true }) : 0;
    if (ded >= gross) throw new HttpError(400, 'Deduction must be less than gross qty');
    const { rows } = await c.query(
      `INSERT INTO intakes (party_id, grade_id, entry_date, gross_qty, deduction_qty, note, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [b.party_id, id(b.grade_id, 'grade'), writableDay(req, date(b.entry_date)), gross, ded, str(b.note, 'note', { optional: true }), req.user.id],
    );
    return rows[0];
  });
  res.status(201).json(row);
});

r.delete('/intakes/:id', ownerUp, async (req, res) => {
  const { rowCount } = await q('DELETE FROM intakes WHERE id = $1 AND billed_qty = 0', [id(req.params.id, 'intake')]);
  if (!rowCount) throw new HttpError(400, 'Only fully unbilled entries can be deleted (delete the bill first)');
  res.json({ ok: true });
});

// ---- purchase bills ----
r.get('/bills', async (req, res) => {
  const { rows } = await q(
    `SELECT b.*, p.name AS party FROM purchase_bills b JOIN parties p ON p.id = b.party_id
     WHERE ($1::date IS NULL OR b.bill_date >= $1) AND ($2::date IS NULL OR b.bill_date <= $2)
       AND ($3::int IS NULL OR b.party_id = $3)
     ORDER BY b.bill_date DESC, b.id DESC LIMIT 500`,
    [req.query.from ? date(req.query.from) : null, req.query.to ? date(req.query.to) : null,
      req.query.party_id ? id(req.query.party_id, 'party') : null],
  );
  res.json(rows);
});

r.get('/bills/:id', async (req, res) => {
  const billId = id(req.params.id, 'bill');
  const { rows } = await q(
    'SELECT b.*, row_to_json(p) AS party FROM purchase_bills b JOIN parties p ON p.id = b.party_id WHERE b.id = $1',
    [billId],
  );
  if (!rows[0]) throw new HttpError(404, 'Bill not found');
  const [lines, acc, pays] = await Promise.all([
    q(`SELECT l.*, i.name AS item, g.name AS grade, g.unit, n.entry_date, n.gross_qty, n.deduction_qty
       FROM purchase_bill_lines l JOIN grades g ON g.id = l.grade_id JOIN items i ON i.id = g.item_id
       JOIN intakes n ON n.id = l.intake_id WHERE l.bill_id = $1 ORDER BY l.id`, [billId]),
    q(`SELECT l.*, g.name AS grade, g.unit FROM sale_lines l JOIN sales s ON s.id = l.sale_id
       JOIN grades g ON g.id = l.grade_id WHERE s.bill_id = $1 ORDER BY l.id`, [billId]),
    q('SELECT * FROM payments WHERE bill_id = $1 ORDER BY id', [billId]),
  ]);
  res.json({ ...rows[0], lines: lines.rows, accessories: acc.rows, payments: pays.rows });
});

// Shared by preview and create. Rate per line defaults to the bill day's price; the biller may change it.
async function computeBill(c, b) {
  const partyId = id(b.party_id, 'party');
  await assertParty(c, partyId, 'supplier');
  const billDate = date(b.bill_date, 'bill date');
  await ensurePrices(c, billDate);
  if (!Array.isArray(b.lines) || !b.lines.length) throw new HttpError(400, 'Select at least one stock entry');
  const lines = [];
  for (const l of b.lines) {
    const { rows } = await c.query(
      'SELECT *, net_qty - billed_qty AS remaining FROM intakes WHERE id = $1 AND party_id = $2 FOR UPDATE',
      [id(l.intake_id, 'intake'), partyId],
    );
    const n = rows[0];
    if (!n) throw new HttpError(400, 'Stock entry not found for this customer');
    const qty = round3(num(l.qty, 'qty'));
    const already = lines.filter((x) => x.intake_id === n.id).reduce((s, x) => s + x.qty, 0);
    if (qty + already > Number(n.remaining)) throw new HttpError(400, `Only ${n.remaining} left to bill in entry #${n.id}`);
    const pr = await c.query('SELECT buy_rate FROM daily_prices WHERE grade_id = $1 AND price_date = $2', [n.grade_id, billDate]);
    const dayRate = pr.rows[0] ? Number(pr.rows[0].buy_rate) : null;
    const rate = l.rate === '' || l.rate == null ? dayRate : num(l.rate, 'rate', { allowZero: true });
    if (rate == null) throw new HttpError(400, `No price for a grade in entry #${n.id}: enter the rate`);
    const rateCut = l.rate_cut ? num(l.rate_cut, 'rate cut', { allowZero: true }) : 0;
    if (rateCut > rate) throw new HttpError(400, 'Rate cut cannot exceed rate');
    lines.push({ intake_id: n.id, grade_id: n.grade_id, qty, rate, day_rate: dayRate, rate_cut: rateCut,
      amount: round2(qty * (rate - rateCut)) });
  }
  const accessories = (Array.isArray(b.accessories) ? b.accessories : []).filter((a) => a.grade_id).map((a) => {
    const qty = round3(num(a.qty, 'accessory qty'));
    const rate = num(a.rate, 'accessory rate', { allowZero: true });
    return { grade_id: id(a.grade_id, 'accessory'), qty, rate, amount: round2(qty * rate) };
  });
  const linesTotal = round2(lines.reduce((s, l) => s + l.amount, 0));
  const amountCut = money(b.amount_cut, 'amount cut');
  if (amountCut > linesTotal) throw new HttpError(400, 'Amount cut cannot exceed bill total');
  const billAmount = round2(linesTotal - amountCut);
  const accessoriesTotal = round2(accessories.reduce((s, a) => s + a.amount, 0));
  const balance = await partyBalance(c, partyId);
  const duesAvailable = round2(Math.max(0, -balance));
  const advanceAdjusted = money(b.advance_adjusted, 'advance adjusted');
  const maxAdj = round2(Math.min(duesAvailable, billAmount - accessoriesTotal));
  if (advanceAdjusted > Math.max(0, maxAdj)) throw new HttpError(400, `Advance/dues to cut cannot exceed ${Math.max(0, maxAdj)}`);
  const payable = round2(billAmount - accessoriesTotal - advanceAdjusted);
  if (payable < 0) throw new HttpError(400, 'Accessories exceed the bill. Make a separate accessories sale instead.');
  const cash = money(b.cash_amount, 'cash');
  const bank = money(b.bank_amount, 'bank');
  if (round2(cash + bank) > payable) throw new HttpError(400, `Cash + bank cannot exceed payable ${payable}`);
  return { partyId, billDate, lines, accessories, linesTotal, amountCut, billAmount, accessoriesTotal,
    advanceAvailable: duesAvailable, advanceAdjusted, payable, cash, bank, later: round2(payable - cash - bank) };
}

r.post('/bills/preview', async (req, res) => {
  // computeBill locks rows; roll back so a preview changes nothing
  const out = await tx(async (c) => {
    const x = await computeBill(c, req.body || {});
    await c.query('ROLLBACK');
    await c.query('BEGIN');
    return x;
  });
  res.json(out);
});

export async function insertBill(c, b, userId) {
  const x = await computeBill(c, b);
  const { rows } = await c.query(
    `INSERT INTO purchase_bills (party_id, bill_date, lines_total, amount_cut, bill_amount, accessories_total,
       advance_adjusted, payable, note, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
    [x.partyId, x.billDate, x.linesTotal, x.amountCut, x.billAmount, x.accessoriesTotal, x.advanceAdjusted, x.payable,
      str(b.note, 'note', { optional: true }), userId],
  );
  const billId = rows[0].id;
  for (const l of x.lines) {
    await c.query(
      `INSERT INTO purchase_bill_lines (bill_id, intake_id, grade_id, qty, rate, day_rate, rate_cut, amount)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [billId, l.intake_id, l.grade_id, l.qty, l.rate, l.day_rate, l.rate_cut, l.amount],
    );
    await c.query('UPDATE intakes SET billed_qty = billed_qty + $1 WHERE id = $2', [l.qty, l.intake_id]);
  }
  if (x.accessories.length) {
    await createSale(c, { partyId: x.partyId, saleDate: x.billDate, lines: x.accessories, billId,
      note: `Cut from bill #${billId}`, userId });
  }
  await addPayments(c, { partyId: x.partyId, day: x.billDate, kind: 'paid', cash: x.cash, bank: x.bank, billId, userId });
  return rows[0];
}

r.post('/bills', async (req, res) => {
  writableDay(req, date(req.body?.bill_date, 'bill date'));
  const bill = await tx(async (c) => insertBill(c, req.body || {}, req.user.id));
  res.status(201).json(bill);
});

// Existing customer, a new one typed at the counter, or the shared walk-in customer (finish only).
async function resolveParty(c, b, action) {
  if (b.party_id) {
    const pid = id(b.party_id, 'customer');
    await assertParty(c, pid, 'supplier');
    return pid;
  }
  if (b.new_party?.name) {
    const { rows } = await c.query(
      `INSERT INTO parties (name, type, phone, bank_holder, bank_account, bank_ifsc, bank_branch, bank_phone)
       VALUES ($1, 'supplier', $2, $1, $3, $4, $5, $6) RETURNING id`,
      [str(b.new_party.name, 'customer name'), ...['phone', 'bank_account', 'bank_ifsc', 'bank_branch', 'bank_phone']
        .map((k) => str(b.new_party[k], k, { optional: true }))],
    );
    return rows[0].id;
  }
  if (action === 'hold') throw new HttpError(400, 'Enter the customer name to hold stock');
  const w = await c.query("SELECT id FROM parties WHERE type = 'supplier' AND name = 'Walk-in Customer' ORDER BY id LIMIT 1");
  if (w.rows[0]) return w.rows[0].id;
  const { rows } = await c.query("INSERT INTO parties (name, type) VALUES ('Walk-in Customer', 'supplier') RETURNING id");
  return rows[0].id;
}

// One-screen billing: new items are weighed in as stock, then either held or billed at once with any held lots.
r.post('/bills/quick', async (req, res) => {
  const b = req.body || {};
  const action = oneOf(b.action, 'action', ['finish', 'hold']);
  const out = await tx(async (c) => {
    const partyId = await resolveParty(c, b, action);
    const day = writableDay(req, date(b.bill_date, 'date'));
    const all = (Array.isArray(b.items) ? b.items : []).filter((x) => x.grade_id);
    // Rows marked sell (spices, coconut, accessories given to the customer) become a sale on the same bill.
    const sells = all.filter((x) => x.side === 'sell').map((x) => ({
      grade_id: x.grade_id,
      qty: round3(num(x.gross_qty, 'sell qty') - (x.deduction_qty ? num(x.deduction_qty, 'deduction', { allowZero: true }) : 0)),
      rate: x.rate,
    }));
    if (action === 'hold' && sells.length) throw new HttpError(400, 'Only bought items can be held. Remove the sell rows or finish the bill.');
    const created = [];
    for (const it of all.filter((x) => x.side !== 'sell')) {
      const gross = num(it.gross_qty, 'gross qty');
      const ded = it.deduction_qty ? num(it.deduction_qty, 'deduction', { allowZero: true }) : 0;
      if (ded >= gross) throw new HttpError(400, 'Deduction must be less than gross qty');
      const { rows } = await c.query(
        `INSERT INTO intakes (party_id, grade_id, entry_date, gross_qty, deduction_qty, note, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [partyId, id(it.grade_id, 'grade'), day, gross, ded, str(b.note, 'note', { optional: true }), req.user.id],
      );
      created.push({ intake: rows[0], rate: it.rate });
    }
    if (action === 'hold') {
      if (!created.length) throw new HttpError(400, 'Add at least one item to hold');
      return { held: true, party_id: partyId, intakes: created.map((x) => x.intake) };
    }
    const body = {
      ...b, party_id: partyId, bill_date: day,
      lines: [...created.map((x) => ({ intake_id: x.intake.id, qty: x.intake.net_qty, rate: x.rate })),
        ...(Array.isArray(b.held) ? b.held : [])],
    };
    const sellTotal = round2(sells.reduce((s, x) => s + num(x.qty, 'qty') * num(x.rate, 'sell rate', { allowZero: true }), 0));
    let buy = null;
    if (body.lines.length) buy = await computeBill(c, { ...body, accessories: [], amount_cut: 0, advance_adjusted: 0, cash_amount: 0, bank_amount: 0 });
    const buyTotal = buy ? buy.billAmount : 0;
    if (!buy && !sells.length) throw new HttpError(400, 'Add at least one item');
    const net = round2(buyTotal - sellTotal); // >0 we pay them, <0 they pay us
    const cash = money(b.cash_amount, 'cash');
    const bank = money(b.bank_amount, 'bank');
    if (round2(cash + bank) > Math.abs(net)) throw new HttpError(400, `Cash + bank cannot exceed ${Math.abs(net)}`);
    const summary = { party_id: partyId, lines: buy ? buy.lines : [], linesTotal: buyTotal, billAmount: buyTotal,
      sells, sellTotal, net, payable: net, cash, bank, later: round2(Math.abs(net) - cash - bank) };
    if (b.preview) {
      await c.query('ROLLBACK'); // a preview must not keep the new stock or customer
      await c.query('BEGIN');
      return summary;
    }
    let bill = null;
    if (buy && net >= 0) {
      // Sells are cut from the bill (stored as a sale linked to it).
      bill = await insertBill(c, { ...body, accessories: sells, cash_amount: cash, bank_amount: bank }, req.user.id);
    } else {
      if (buy) bill = await insertBill(c, { ...body, accessories: [], cash_amount: 0, bank_amount: 0 }, req.user.id);
      const sale = await createSale(c, { partyId, saleDate: day, lines: sells, billId: bill?.id ?? null,
        note: str(b.note, 'note', { optional: true }), userId: req.user.id });
      await addPayments(c, { partyId, day, kind: 'received', cash, bank, billId: bill?.id ?? null, userId: req.user.id });
      if (!bill) return { sale_id: sale.id, ...summary };
    }
    return { ...bill, ...summary, id: bill.id };
  });
  res.status(b.preview ? 200 : 201).json(out);
});

r.delete('/bills/:id', ownerUp, async (req, res) => {
  const billId = id(req.params.id, 'bill');
  await tx(async (c) => {
    const paid = await c.query("SELECT 1 FROM payments WHERE bill_id = $1 AND status = 'paid'", [billId]);
    if (paid.rows[0]) throw new HttpError(400, 'Bill has a completed payment. Delete that payment first.');
    const lines = await c.query('SELECT intake_id, qty FROM purchase_bill_lines WHERE bill_id = $1', [billId]);
    for (const l of lines.rows) {
      await c.query('UPDATE intakes SET billed_qty = billed_qty - $1 WHERE id = $2', [l.qty, l.intake_id]);
    }
    await c.query('DELETE FROM payments WHERE bill_id = $1', [billId]);
    const { rowCount } = await c.query('DELETE FROM purchase_bills WHERE id = $1', [billId]);
    if (!rowCount) throw new HttpError(404, 'Bill not found');
  });
  res.json({ ok: true });
});

export default r;
