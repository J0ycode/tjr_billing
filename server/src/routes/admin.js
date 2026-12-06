import { Router } from 'express';
import os from 'node:os';
import fs from 'node:fs';
import { q, pool } from '../db.js';
import { adminOnly } from '../auth.js';
import { snapshot } from '../metrics.js';

const r = Router();
r.use(adminOnly);

const n = (v) => Number(v) || 0;
const safe = (p) => p.then((x) => x.rows).catch(() => null);

r.get('/health', async (req, res) => {
  const mem = process.memoryUsage();
  const server = {
    uptime_s: Math.round(process.uptime()),
    node: process.version,
    platform: process.platform,
    memory: { rss: mem.rss, heap_used: mem.heapUsed, heap_total: mem.heapTotal },
    loadavg: os.loadavg(),
    cpus: os.cpus().length,
    totalmem: os.totalmem(),
    freemem: os.freemem(),
  };
  let disk = null;
  try {
    const s = await fs.promises.statfs('/');
    disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch {
    disk = null;
  }
  const api = snapshot();

  const t0 = performance.now();
  const ping = await q('SELECT 1').then(() => true).catch(() => false);
  const latency_ms = Math.round((performance.now() - t0) * 10) / 10;

  let db = { ok: ping, latency_ms };
  if (ping) {
    const [info, conns, stat, tables, idx, longq] = await Promise.all([
      safe(q(`SELECT version() AS version, pg_database_size(current_database()) AS size_bytes,
        EXTRACT(EPOCH FROM now() - pg_postmaster_start_time())::int AS uptime_s,
        current_setting('max_connections')::int AS max_conn`)),
      safe(q(`SELECT count(*)::int AS total, count(*) FILTER (WHERE state = 'active')::int AS active,
        count(*) FILTER (WHERE state = 'idle')::int AS idle
        FROM pg_stat_activity WHERE datname = current_database()`)),
      safe(q(`SELECT blks_hit, blks_read, deadlocks FROM pg_stat_database WHERE datname = current_database()`)),
      safe(q(`SELECT relname AS name, n_live_tup::bigint AS rows, n_dead_tup::bigint AS dead_rows,
        pg_total_relation_size(relid) AS total_bytes,
        GREATEST(last_vacuum, last_autovacuum) AS last_vacuum,
        GREATEST(last_analyze, last_autoanalyze) AS last_analyze
        FROM pg_stat_user_tables ORDER BY pg_total_relation_size(relid) DESC`)),
      safe(q(`SELECT s.relname AS table, s.indexrelname AS index, pg_relation_size(s.indexrelid) AS bytes
        FROM pg_stat_user_indexes s JOIN pg_index i ON i.indexrelid = s.indexrelid
        WHERE s.idx_scan = 0 AND NOT i.indisunique AND NOT i.indisprimary
        ORDER BY bytes DESC`)),
      safe(q(`SELECT pid, EXTRACT(EPOCH FROM now() - query_start)::int AS seconds, state, left(query, 120) AS query
        FROM pg_stat_activity WHERE state = 'active' AND pid <> pg_backend_pid()
        AND now() - query_start > interval '5 seconds' ORDER BY query_start`)),
    ]);
    const i = info?.[0] || {};
    const c = conns?.[0] || {};
    const s = stat?.[0];
    const hit = s ? n(s.blks_hit) / Math.max(1, n(s.blks_hit) + n(s.blks_read)) : null;
    db = {
      ...db,
      version: i.version ?? null,
      size_bytes: i.size_bytes != null ? n(i.size_bytes) : null,
      uptime_s: i.uptime_s ?? null,
      connections: { total: c.total ?? null, active: c.active ?? null, idle: c.idle ?? null, max: i.max_conn ?? null },
      cache_hit_ratio: hit != null ? Math.round(hit * 10000) / 10000 : null,
      deadlocks: s ? n(s.deadlocks) : null,
      tables: (tables || []).map((t) => ({ ...t, rows: n(t.rows), dead_rows: n(t.dead_rows), total_bytes: n(t.total_bytes) })),
      unused_indexes: (idx || []).map((x) => ({ ...x, bytes: n(x.bytes) })),
      long_queries: longq || [],
    };
  }
  const poolInfo = { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount };

  const checks = [];
  const add = (name, status, detail) => checks.push({ name, status, detail });
  add('DB reachable', ping ? 'ok' : 'fail', ping ? 'Connected' : 'Database unreachable');
  if (ping) {
    add('DB latency', latency_ms > 50 ? 'warn' : 'ok', `${latency_ms} ms`);
    if (db.cache_hit_ratio != null)
      add('Cache hit', db.cache_hit_ratio < 0.95 ? 'warn' : 'ok', `${(db.cache_hit_ratio * 100).toFixed(1)}%`);
    const { total, max } = db.connections;
    if (max) add('Connections', total > 0.8 * max ? 'warn' : 'ok', `${total} / ${max}`);
    const bloated = db.tables.filter((t) => t.dead_rows > 1000 && t.dead_rows > 0.2 * t.rows);
    add('Dead rows', bloated.length ? 'warn' : 'ok', bloated.length ? `Needs vacuum: ${bloated.map((t) => t.name).join(', ')}` : 'Healthy');
    add('Long queries', db.long_queries.length ? 'warn' : 'ok', `${db.long_queries.length} running over 5s`);
  }
  if (disk && disk.total) {
    const f = disk.free / disk.total;
    add('Disk free', f < 0.05 ? 'fail' : f < 0.15 ? 'warn' : 'ok', `${(f * 100).toFixed(1)}% free`);
  } else add('Disk free', 'warn', 'Disk stats unavailable');
  const rssMb = mem.rss / 1048576;
  add('Memory RSS', rssMb > 400 ? 'warn' : 'ok', `${rssMb.toFixed(0)} MB`);
  const errRate = api.requests ? api.errors / api.requests : 0;
  add('API error rate', errRate > 0.02 ? 'warn' : 'ok', `${(errRate * 100).toFixed(2)}%`);
  add('API p95', api.p95_ms > 800 ? 'warn' : 'ok', `${api.p95_ms} ms`);
  // nightly dumps land in /backups (mounted read-only from /opt/tjr/backups)
  try {
    const files = (await fs.promises.readdir('/backups')).filter((f) => /^tjr-.*\.sql\.gz$/.test(f));
    const stats = await Promise.all(files.map((f) => fs.promises.stat(`/backups/${f}`)));
    const newest = stats.sort((x, y) => y.mtimeMs - x.mtimeMs)[0];
    if (!newest) add('Backups', 'fail', 'No backup found');
    else {
      const hours = (Date.now() - newest.mtimeMs) / 3600000;
      const detail = `Last ${hours.toFixed(1)} h ago · ${(newest.size / 1024).toFixed(0)} KB · ${files.length} kept`;
      add('Backups', hours > 50 ? 'fail' : hours > 26 ? 'warn' : 'ok', detail);
    }
  } catch {
    add('Backups', 'fail', 'Backup folder not mounted');
  }

  res.json({ server, disk, api, db, pool: poolInfo, checks, generated_at: new Date().toISOString() });
});

r.get('/analytics', async (req, res) => {
  const m = Math.trunc(Number(req.query.months ?? 6));
  if (!Number.isFinite(m) || m < 1 || m > 36) return res.status(400).json({ error: 'months must be 1-36' });
  const from = `(date_trunc('month', CURRENT_DATE) - make_interval(months => $1::int - 1))::date`;
  const p = [m];
  const rows = (sql, params = p) => q(sql, params).then((x) => x.rows);

  const [kpi, monthly, daily, topCust, topDealers, byGrade, staff, mix, stock, pending] = await Promise.all([
    rows(`WITH f AS (SELECT ${from} AS d),
      avgbuy AS (SELECT grade_id, SUM(amount) / NULLIF(SUM(qty), 0) AS r FROM purchase_bill_lines GROUP BY grade_id),
      sold AS (SELECT sl.grade_id, SUM(sl.qty) AS qty, SUM(sl.amount) AS amt FROM sale_lines sl
        JOIN sales s ON s.id = sl.sale_id, f WHERE s.sale_date >= f.d GROUP BY sl.grade_id)
      SELECT
        (SELECT COALESCE(SUM(bill_amount), 0) FROM purchase_bills, f WHERE bill_date >= f.d) AS purchases,
        (SELECT COALESCE(SUM(total), 0) FROM sales, f WHERE sale_date >= f.d) AS sales,
        (SELECT COALESCE(SUM(sold.amt - sold.qty * COALESCE(avgbuy.r, 0)), 0) FROM sold LEFT JOIN avgbuy USING (grade_id)) AS gross_margin,
        (SELECT COALESCE(SUM(amount), 0) FROM expenses, f WHERE kind = 'expense' AND exp_date >= f.d) AS expenses,
        (SELECT COUNT(DISTINCT party_id) FROM purchase_bills, f WHERE bill_date >= f.d) AS active_customers,
        (SELECT COUNT(DISTINCT s.party_id) FROM sales s JOIN parties p ON p.id = s.party_id AND p.type = 'dealer', f WHERE s.sale_date >= f.d) AS active_dealers,
        (SELECT COALESCE(AVG(bill_amount), 0) FROM purchase_bills, f WHERE bill_date >= f.d) AS avg_bill`),
    rows(`WITH mo AS (SELECT generate_series(${from}, date_trunc('month', CURRENT_DATE)::date, interval '1 month')::date AS m)
      SELECT to_char(mo.m, 'YYYY-MM') AS month,
        COALESCE((SELECT SUM(bill_amount) FROM purchase_bills WHERE date_trunc('month', bill_date) = mo.m), 0) AS purchases,
        COALESCE((SELECT SUM(total) FROM sales WHERE date_trunc('month', sale_date) = mo.m), 0) AS sales,
        COALESCE((SELECT SUM(amount) FROM expenses WHERE kind = 'expense' AND date_trunc('month', exp_date) = mo.m), 0) AS expenses,
        (SELECT COUNT(*) FROM purchase_bills WHERE date_trunc('month', bill_date) = mo.m)::int AS bills,
        (SELECT COUNT(*) FROM sales WHERE date_trunc('month', sale_date) = mo.m)::int AS sales_count
      FROM mo ORDER BY mo.m`),
    rows(`WITH d AS (SELECT generate_series(CURRENT_DATE - 29, CURRENT_DATE, interval '1 day')::date AS day)
      SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
        COALESCE((SELECT SUM(bill_amount) FROM purchase_bills WHERE bill_date = d.day), 0) AS purchases,
        COALESCE((SELECT SUM(total) FROM sales WHERE sale_date = d.day), 0) AS sales,
        COALESCE((SELECT SUM(amount) FROM expenses WHERE kind = 'expense' AND exp_date = d.day), 0) AS expenses
      FROM d ORDER BY d.day`, []),
    rows(`SELECT p.id, p.name, SUM(b.bill_amount) AS total, COUNT(*)::int AS bills, MAX(b.bill_date) AS last_visit
      FROM purchase_bills b JOIN parties p ON p.id = b.party_id WHERE b.bill_date >= ${from}
      GROUP BY p.id ORDER BY total DESC LIMIT 10`),
    rows(`SELECT p.id, p.name, SUM(s.total) AS total, COUNT(*)::int AS sales
      FROM sales s JOIN parties p ON p.id = s.party_id WHERE s.sale_date >= ${from}
      GROUP BY p.id ORDER BY total DESC LIMIT 10`),
    rows(`WITH b AS (SELECT l.grade_id, SUM(l.qty) AS qty, SUM(l.amount) AS amt FROM purchase_bill_lines l
        JOIN purchase_bills pb ON pb.id = l.bill_id WHERE pb.bill_date >= ${from} GROUP BY l.grade_id),
      s AS (SELECT l.grade_id, SUM(l.qty) AS qty, SUM(l.amount) AS amt FROM sale_lines l
        JOIN sales sa ON sa.id = l.sale_id WHERE sa.sale_date >= ${from} GROUP BY l.grade_id)
      SELECT i.name AS item, g.name AS grade, g.unit,
        COALESCE(b.qty, 0) AS bought_qty, COALESCE(b.amt, 0) AS bought_amount, ROUND(b.amt / NULLIF(b.qty, 0), 2) AS avg_buy,
        COALESCE(s.qty, 0) AS sold_qty, COALESCE(s.amt, 0) AS sold_amount, ROUND(s.amt / NULLIF(s.qty, 0), 2) AS avg_sell
      FROM grades g JOIN items i ON i.id = g.item_id LEFT JOIN b ON b.grade_id = g.id LEFT JOIN s ON s.grade_id = g.id
      WHERE b.qty IS NOT NULL OR s.qty IS NOT NULL ORDER BY i.name, g.name`),
    rows(`SELECT u.name, u.role,
        (SELECT COUNT(*) FROM purchase_bills WHERE created_by = u.id AND bill_date >= ${from})::int AS bills,
        (SELECT COUNT(*) FROM sales WHERE created_by = u.id AND sale_date >= ${from})::int AS sales,
        (SELECT COUNT(*) FROM expenses WHERE created_by = u.id AND exp_date >= ${from})::int AS expenses_entered
      FROM users u ORDER BY bills DESC, u.name`),
    rows(`SELECT
        COALESCE(SUM(amount) FILTER (WHERE kind IN ('paid', 'advance') AND mode = 'cash'), 0) AS cash_out,
        COALESCE(SUM(amount) FILTER (WHERE kind IN ('paid', 'advance') AND mode = 'bank'), 0) AS bank_out,
        COALESCE(SUM(amount) FILTER (WHERE kind = 'received' AND mode = 'cash'), 0) AS cash_in,
        COALESCE(SUM(amount) FILTER (WHERE kind = 'received' AND mode = 'bank'), 0) AS bank_in
      FROM payments WHERE status = 'paid' AND pay_date >= ${from}`),
    rows(`SELECT COUNT(*)::int AS lots, COALESCE(SUM((i.net_qty - i.billed_qty) * COALESCE(dp.buy_rate, 0)), 0) AS value
      FROM intakes i LEFT JOIN LATERAL (SELECT buy_rate FROM daily_prices WHERE grade_id = i.grade_id
        ORDER BY price_date DESC LIMIT 1) dp ON true WHERE i.net_qty > i.billed_qty`, []),
    rows(`SELECT COUNT(*)::int AS count, COALESCE(SUM(amount), 0) AS amount FROM payments
      WHERE status = 'pending' AND mode = 'bank'`, []),
  ]);
  const k = kpi[0];
  res.json({
    months: m,
    kpis: {
      purchases: n(k.purchases), sales: n(k.sales), gross_margin: Math.round(n(k.gross_margin) * 100) / 100,
      expenses: n(k.expenses), active_customers: n(k.active_customers), active_dealers: n(k.active_dealers),
      avg_bill: Math.round(n(k.avg_bill) * 100) / 100,
      held_lots: stock[0].lots, held_value: Math.round(n(stock[0].value) * 100) / 100,
      pending_bank_count: pending[0].count, pending_bank_amount: n(pending[0].amount),
    },
    monthly: monthly.map((x) => ({ ...x, purchases: n(x.purchases), sales: n(x.sales), expenses: n(x.expenses) })),
    daily: daily.map((x) => ({ ...x, purchases: n(x.purchases), sales: n(x.sales), expenses: n(x.expenses) })),
    top_customers: topCust.map((x) => ({ ...x, total: n(x.total) })),
    top_dealers: topDealers.map((x) => ({ ...x, total: n(x.total) })),
    by_grade: byGrade.map((x) => ({
      ...x, bought_qty: n(x.bought_qty), bought_amount: n(x.bought_amount), avg_buy: x.avg_buy == null ? null : n(x.avg_buy),
      sold_qty: n(x.sold_qty), sold_amount: n(x.sold_amount), avg_sell: x.avg_sell == null ? null : n(x.avg_sell),
    })),
    staff,
    payment_mix: Object.fromEntries(Object.entries(mix[0]).map(([a, b]) => [a, n(b)])),
  });
});

r.post('/maintenance', async (req, res) => {
  const action = req.body?.action;
  if (action !== 'analyze' && action !== 'vacuum') return res.status(400).json({ error: 'action must be analyze or vacuum' });
  const t0 = performance.now();
  await pool.query(action === 'vacuum' ? 'VACUUM (ANALYZE)' : 'ANALYZE');
  res.json({ ok: true, ms: Math.round(performance.now() - t0) });
});

export default r;
