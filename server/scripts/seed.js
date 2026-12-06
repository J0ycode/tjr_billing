// Test data for the last 30 days. Every row it makes is tagged [TEST] so it can be removed again.
//   node scripts/seed.js           add one month of test data
//   node scripts/seed.js --remove  delete all [TEST] data (prices are left alone)
import { pool, tx } from '../src/db.js';
import { insertBill } from '../src/routes/purchases.js';
import { createSale } from '../src/routes/sales.js';
import { addPayments, round2, round3 } from '../src/util.js';

const TAG = '[TEST]';
const DAYS = 30;

let seed = 20261207;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const between = (lo, hi) => lo + rnd() * (hi - lo);

const BASE = {
  RSS1: 196, RSS2: 192, RSS3: 188, RSS4: 184, RSS5: 178, ISNR: 172, Ottupal: 124, 'Latex Scrap': 112,
  Pepper: 640, Cardamom: 2250, Nutmeg: 460, Coconut: 32, 'Coconut Oil': 210, Acid: 85, Chill: 38,
};
const ACCESSORY = ['Coconut Oil', 'Acid', 'Chill'];

const CUSTOMERS = [
  ['Rajan K', 'Federal Bank', 'Kanjirappally'], ['Thomas Mathew', 'SBI', 'Pala'], ['Suresh Kumar', 'Canara Bank', 'Erattupetta'],
  ['Mary Joseph', 'South Indian Bank', 'Mundakayam'], ['Biju Varghese', 'Federal Bank', 'Ponkunnam'],
  ['Annamma Chacko', 'SBI', 'Kottayam'], ['Shaji P', 'ICICI Bank', 'Pala'], ['Joseph Kurian', 'Canara Bank', 'Kanjirappally'],
  ['Lissy George', 'Federal Bank', 'Erattupetta'], ['Vinod Nair', 'SBI', 'Ponkunnam'],
  ['Saji Thomas', null, null], ['Rosamma Jacob', null, null],
];
const DEALERS = ['Malabar Rubber Traders', 'Kochi Spice Exports', 'Highrange Latex Co', 'Kerala Agro Mart'];
const EXPENSES = [['Loading/Unloading', 600, 1800], ['Tea & Food', 150, 450], ['Transport', 800, 3500],
  ['Salary/Wages', 1500, 3000], ['Electricity', 2500, 4000], ['Repairs', 300, 2500]];

const dayStr = (offset) => {
  const d = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));
  d.setDate(d.getDate() - offset);
  return d.toISOString().slice(0, 10);
};

async function remove() {
  await tx(async (c) => {
    const parties = "SELECT id FROM parties WHERE name LIKE '[TEST]%'";
    const bills = `SELECT id FROM purchase_bills WHERE party_id IN (${parties})`;
    const n = {};
    n.payments = (await c.query(`DELETE FROM payments WHERE party_id IN (${parties}) OR bill_id IN (${bills})`)).rowCount;
    n.sales = (await c.query(`DELETE FROM sales WHERE party_id IN (${parties}) OR bill_id IN (${bills})`)).rowCount;
    n.bills = (await c.query(`DELETE FROM purchase_bills WHERE party_id IN (${parties})`)).rowCount;
    n.intakes = (await c.query(`DELETE FROM intakes WHERE party_id IN (${parties})`)).rowCount;
    n.parties = (await c.query("DELETE FROM parties WHERE name LIKE '[TEST]%'")).rowCount;
    n.expenses = (await c.query("DELETE FROM expenses WHERE note LIKE '[TEST]%'")).rowCount;
    n.day_closes = (await c.query("DELETE FROM day_closes WHERE note = '[TEST]'")).rowCount;
    n.stock_counts = (await c.query("DELETE FROM stock_counts WHERE note = '[TEST]'")).rowCount;
    console.log('Removed', n);
  });
}

async function expectedCash(c, day) {
  const { rows } = await c.query(
    `SELECT COALESCE((SELECT value::numeric FROM settings WHERE key = 'opening_cash'), 0)
      + COALESCE((SELECT SUM(CASE WHEN kind = 'received' THEN amount ELSE -amount END) FROM payments
                  WHERE mode = 'cash' AND status = 'paid' AND pay_date <= $1), 0)
      + COALESCE((SELECT SUM(CASE WHEN kind = 'cash_in' THEN amount ELSE -amount END) FROM expenses
                  WHERE mode = 'cash' AND exp_date <= $1), 0) AS cash`,
    [day],
  );
  return Number(rows[0].cash);
}

async function add() {
  const exists = await pool.query("SELECT COUNT(*)::int AS n FROM parties WHERE name LIKE '[TEST]%'");
  if (exists.rows[0].n) throw new Error('Test data already exists. Run with --remove first.');
  const user = (await pool.query("SELECT id FROM users WHERE role = 'admin' AND active ORDER BY id LIMIT 1")).rows[0];
  if (!user) throw new Error('No active admin user');
  const grades = (await pool.query('SELECT id, name FROM grades WHERE active')).rows.filter((g) => BASE[g.name]);
  const g = Object.fromEntries(grades.map((x) => [x.name, x.id]));
  const produce = grades.filter((x) => !ACCESSORY.includes(x.name));

  await tx(async (c) => {
    const mk = async (name, type, extra = {}) => (await c.query(
      `INSERT INTO parties (name, type, phone, address, bank_holder, bank_name, bank_account, bank_ifsc, bank_branch, bank_phone)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [`${TAG} ${name}`, type, extra.phone, extra.address, extra.holder, extra.bank, extra.account, extra.ifsc, extra.branch, extra.bank ? extra.phone : null],
    )).rows[0].id;
    const phone = () => `9${Math.floor(between(100000000, 999999999))}`;
    const customers = [];
    for (const [name, bank, branch] of CUSTOMERS) {
      customers.push(await mk(name, 'supplier', bank ? {
        phone: phone(), address: branch, holder: name, bank, branch,
        account: String(Math.floor(between(1e11, 9e11))),
        ifsc: `${bank.replace(/[^A-Z]/g, '').padEnd(4, 'X').slice(0, 4)}0${Math.floor(between(100000, 999999))}`,
      } : { phone: phone(), address: 'Walk-in' }));
    }
    const dealers = [];
    for (const name of DEALERS) dealers.push(await mk(name, 'dealer', { phone: phone(), address: 'Kochi' }));
    const supplier = await mk('Kerala Agro Supplies', 'supplier', { phone: phone(), address: 'Kottayam' });

    const price = {};
    for (const x of grades) price[x.id] = BASE[x.name];
    const counts = { prices: 0, intakes: 0, bills: 0, sales: 0, expenses: 0, closes: 0 };

    for (let off = DAYS; off >= 1; off -= 1) {
      const day = dayStr(off);
      // day prices move a little each day; real prices already entered are never overwritten
      for (const x of grades) {
        price[x.id] = round2(price[x.id] * between(0.985, 1.017));
        const r = await c.query(
          `INSERT INTO daily_prices (grade_id, price_date, buy_rate, sell_rate, carried) VALUES ($1, $2, $3, $4, false)
           ON CONFLICT (grade_id, price_date) DO NOTHING`,
          [x.id, day, ACCESSORY.includes(x.name) ? null : price[x.id], round2(price[x.id] * 1.04)],
        );
        counts.prices += r.rowCount;
      }
      const rateOf = async (gid, col) => Number((await c.query(
        `SELECT ${col} AS r FROM daily_prices WHERE grade_id = $1 AND price_date = $2`, [gid, day])).rows[0]?.r || price[gid]);
      const buyRate = (gid) => rateOf(gid, 'COALESCE(buy_rate, sell_rate)');
      const sellRate = (gid) => rateOf(gid, 'COALESCE(sell_rate, buy_rate)');

      if (off === DAYS) {
        await c.query(`INSERT INTO expenses (exp_date, amount, mode, note, kind, category, created_by)
          VALUES ($1, 300000, 'cash', '${TAG} Owner cash for the month', 'cash_in', 'Cash added', $2)`, [day, user.id]);
        counts.expenses += 1;
        // accessory stock bought once from a supplier
        const lines = [];
        for (const name of ACCESSORY) {
          const r = await c.query(`INSERT INTO intakes (party_id, grade_id, entry_date, gross_qty, note, created_by)
            VALUES ($1, $2, $3, $4, '${TAG}', $5) RETURNING id, net_qty`, [supplier, g[name], day, name === 'Chill' ? 500 : 200, user.id]);
          lines.push({ intake_id: r.rows[0].id, qty: r.rows[0].net_qty, rate: round2(BASE[name] * 0.85) });
          counts.intakes += 1;
        }
        const b = await insertBill(c, { party_id: supplier, bill_date: day, lines, cash_amount: 0, bank_amount: 25000 }, user.id);
        await c.query(`UPDATE payments SET status = 'paid', utr = 'TESTUTR' || id WHERE bill_id = $1`, [b.id]);
        counts.bills += 1;
      }

      // customers bring stock; some bill now, some hold it for a later day
      const visitors = [...customers].sort(() => rnd() - 0.5).slice(0, Math.floor(between(3, 7)));
      for (const pid of visitors) {
        const items = [...produce].sort(() => rnd() - 0.5).slice(0, rnd() < 0.7 ? 1 : 2);
        const lines = [];
        for (const it of items) {
          const coconut = it.name === 'Coconut';
          const spice = ['Pepper', 'Cardamom', 'Nutmeg'].includes(it.name);
          const gross = round3(coconut ? between(300, 1500) : spice ? between(10, 80) : between(40, 350));
          const ded = coconut ? 0 : round3(gross * between(0.005, 0.03));
          const r = await c.query(`INSERT INTO intakes (party_id, grade_id, entry_date, gross_qty, deduction_qty, note, created_by)
            VALUES ($1, $2, $3, $4, $5, '${TAG}', $6) RETURNING id, net_qty`, [pid, it.id, day, gross, ded, user.id]);
          counts.intakes += 1;
          lines.push({ intake_id: r.rows[0].id, qty: r.rows[0].net_qty, rate: round2((await buyRate(it.id)) + pick([0, 0, 0, 1, -1, 2])) });
        }
        if (rnd() < 0.25) continue; // held for later
        const accessories = [];
        if (rnd() < 0.3) {
          const gid = g[pick(ACCESSORY)];
          accessories.push({ grade_id: gid, qty: Math.ceil(between(1, 6)), rate: await sellRate(gid) });
        }
        const total = lines.reduce((s, l) => s + Number(l.qty) * l.rate, 0) - accessories.reduce((s, a) => s + a.qty * a.rate, 0);
        if (total <= 0) accessories.length = 0;
        const pay = Math.floor(Math.max(0, total)) - 1;
        const mode = pick(['cash', 'cash', 'bank', 'split']);
        const drawer = Math.max(0, (await expectedCash(c, day)) - 20000); // the shop pays by bank when cash runs low
        const cash = Math.min(drawer, mode === 'cash' ? pay : mode === 'split' ? Math.floor(pay / 2) : 0);
        const bank = pay - cash;
        const bill = await insertBill(c, { party_id: pid, bill_date: day, lines, accessories,
          cash_amount: Math.max(0, cash), bank_amount: Math.max(0, bank) }, user.id);
        counts.bills += 1;
        // bank transfers of older days are already done; the last two days stay in the bank section
        if (off > 2) await c.query(`UPDATE payments SET status = 'paid', utr = 'TESTUTR' || id WHERE bill_id = $1 AND status = 'pending'`, [bill.id]);
      }

      // held stock from earlier days billed today
      if (rnd() < 0.5) {
        const held = (await c.query(`SELECT n.id, n.party_id, n.grade_id, n.net_qty - n.billed_qty AS left_qty FROM intakes n
          WHERE n.party_id = ANY($1) AND n.net_qty > n.billed_qty AND n.entry_date < $2 ORDER BY n.entry_date LIMIT 1`, [customers, day])).rows[0];
        if (held) {
          const rate = await buyRate(held.grade_id);
          const pay = Math.max(0, Math.floor(Number(held.left_qty) * rate) - 1);
          const cash = Math.min(pay, Math.max(0, (await expectedCash(c, day)) - 20000));
          const b = await insertBill(c, { party_id: held.party_id, bill_date: day, lines: [{ intake_id: held.id, qty: held.left_qty, rate }],
            cash_amount: cash, bank_amount: pay - cash }, user.id);
          if (off > 2) await c.query(`UPDATE payments SET status = 'paid', utr = 'TESTUTR' || id WHERE bill_id = $1 AND status = 'pending'`, [b.id]);
          counts.bills += 1;
        }
      }

      // sell to dealers most days, from stock on hand
      if (off % 2 === 0 || rnd() < 0.3) {
        const stock = (await c.query(`SELECT g.id, COALESCE((SELECT SUM(net_qty) FROM intakes WHERE grade_id = g.id), 0)
            - COALESCE((SELECT SUM(qty) FROM sale_lines WHERE grade_id = g.id), 0) AS qty FROM grades g WHERE g.id = ANY($1)`,
          [produce.map((x) => x.id)])).rows.filter((s) => Number(s.qty) > 20);
        if (stock.length) {
          const lines = [];
          for (const s of stock.sort(() => rnd() - 0.5).slice(0, 3)) {
            lines.push({ grade_id: s.id, qty: round3(Number(s.qty) * between(0.5, 0.9)), rate: round2((await sellRate(s.id)) + pick([0, 1, 2, -1])) });
          }
          const dealer = pick(dealers);
          for (const l of lines) l.amount = round2(l.qty * l.rate);
          const sale = await createSale(c, { partyId: dealer, saleDate: day, lines, note: TAG, userId: user.id });
          const total = Number(sale.total);
          await addPayments(c, { partyId: dealer, day, kind: 'received', cash: rnd() < 0.3 ? Math.floor(total * 0.2) : 0,
            bank: off > 3 ? Math.floor(total * between(0.6, 0.8)) : 0, userId: user.id });
          counts.sales += 1;
        }
      }

      // customers buying accessories as a separate sale
      if (rnd() < 0.4) {
        const pid = pick(customers);
        const gid = g[pick(ACCESSORY)];
        const qty = Math.ceil(between(1, 5));
        const rate = await sellRate(gid);
        await createSale(c, { partyId: pid, saleDate: day, lines: [{ grade_id: gid, qty, rate, amount: round2(qty * rate) }], note: TAG, userId: user.id });
        await addPayments(c, { partyId: pid, day, kind: 'received', cash: round2(qty * rate), bank: 0, userId: user.id });
        counts.sales += 1;
      }

      // shop expenses, plus cash drawn from the bank every Monday
      const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
      for (const [cat, lo, hi] of EXPENSES) {
        if (cat === 'Electricity' && off !== 15) continue;
        if (cat === 'Salary/Wages' && weekday !== 6) continue;
        if (cat === 'Repairs' && rnd() > 0.15) continue;
        if (cat === 'Transport' && rnd() > 0.5) continue;
        await c.query(`INSERT INTO expenses (exp_date, amount, mode, note, kind, category, created_by)
          VALUES ($1, $2, 'cash', $3, 'expense', $4, $5)`, [day, Math.round(between(lo, hi)), `${TAG} ${cat}`, cat, user.id]);
        counts.expenses += 1;
      }
      if (weekday === 1) {
        await c.query(`INSERT INTO expenses (exp_date, amount, mode, note, kind, category, created_by)
          VALUES ($1, $2, 'cash', '${TAG} Withdrawn from bank', 'cash_in', 'Cash added', $3)`, [day, pick([100000, 150000, 200000]), user.id]);
        counts.expenses += 1;
      }

      // day close: usually exact, sometimes a small short or excess
      const expected = await expectedCash(c, day);
      const counted = Math.max(0, round2(expected + (rnd() < 0.2 ? pick([-500, -200, -100, 50, 100]) : 0)));
      const r = await c.query(`INSERT INTO day_closes (day, expected_cash, counted_cash, difference, denominations, note, closed_by)
        VALUES ($1, $2, $3, $4, $5, '${TAG}', $6) ON CONFLICT (day) DO NOTHING`,
        [day, expected, counted, round2(counted - expected), JSON.stringify({ coins: counted }), user.id]);
      counts.closes += r.rowCount;
    }
    console.log('Added', counts);
  });
}

try {
  if (process.argv.includes('--remove')) await remove();
  else await add();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
