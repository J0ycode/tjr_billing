const MAX = 2000;
const since = new Date().toISOString();
const durations = new Array(MAX);
let filled = 0;
let pos = 0;
let requests = 0;
let errors = 0;
const paths = new Map();
const minutes = new Map();
let slowest = [];

const MAX_PATHS = 200;
// Only matched route templates become labels; any other URL shares one bucket so random paths cannot grow memory.
const label = (req) =>
  req.route?.path && typeof req.route.path === 'string' ? `${req.method} ${req.baseUrl}${req.route.path}` : 'unmatched';

export function metricsMiddleware(req, res, next) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    requests++;
    if (res.statusCode >= 500) errors++;
    durations[pos] = ms;
    pos = (pos + 1) % MAX;
    if (filled < MAX) filled++;
    const p = label(req);
    const e = paths.get(p) || (paths.size < MAX_PATHS ? { count: 0, total: 0 } : null);
    if (!e) return;
    e.count++;
    e.total += ms;
    paths.set(p, e);
    const min = Math.floor(Date.now() / 60000);
    minutes.set(min, (minutes.get(min) || 0) + 1);
    for (const k of minutes.keys()) if (k < min - 15) minutes.delete(k);
    if (slowest.length < 10 || ms > slowest[slowest.length - 1].ms) {
      slowest.push({ path: p, method: req.method, ms: Math.round(ms), status: res.statusCode, at: new Date().toISOString() });
      slowest.sort((a, b) => b.ms - a.ms);
      slowest = slowest.slice(0, 10);
    }
  });
  next();
}

export function snapshot() {
  const arr = durations.slice(0, filled).sort((a, b) => a - b);
  const pct = (p) => (arr.length ? Math.round(arr[Math.min(arr.length - 1, Math.floor((p / 100) * arr.length))]) : 0);
  const avg = arr.length ? Math.round(arr.reduce((s, v) => s + v, 0) / arr.length) : 0;
  const now = Math.floor(Date.now() / 60000);
  const per_minute = [];
  for (let m = now - 14; m <= now; m++) per_minute.push({ minute: new Date(m * 60000).toISOString(), count: minutes.get(m) || 0 });
  const top_paths = [...paths.entries()]
    .map(([path, e]) => ({ path, count: e.count, avg_ms: Math.round(e.total / e.count) }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);
  return { since, requests, errors, avg_ms: avg, p50_ms: pct(50), p95_ms: pct(95), p99_ms: pct(99), per_minute, top_paths, slowest: [...slowest] };
}
