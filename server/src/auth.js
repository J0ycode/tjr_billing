import jwt from 'jsonwebtoken';
import { q } from './db.js';

const SECRET = process.env.JWT_SECRET;
if (!SECRET || SECRET.length < 32) throw new Error('JWT_SECRET must be set (32+ characters)');

export const sign = (u) => jwt.sign({ id: u.id }, SECRET, { expiresIn: '12h', algorithm: 'HS256' });

export async function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  let payload;
  try {
    payload = jwt.verify(token, SECRET, { algorithms: ['HS256'] });
  } catch {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  // re-check so deactivated users / role changes take effect immediately
  const { rows } = await q('SELECT id, name, role FROM users WHERE id = $1 AND active', [payload.id]);
  if (!rows[0]) return res.status(401).json({ error: 'Unauthorized' });
  req.user = rows[0];
  next();
}

// roles: staff (daily work) < owner (all reports, payouts, edits) < admin (users, settings, grades)
const allow = (roles, label) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ error: `${label} only` });
export const adminOnly = allow(['admin'], 'Admin');
export const ownerUp = allow(['owner', 'admin'], 'Owner');
export const isOwnerUp = (req) => req.user.role === 'owner' || req.user.role === 'admin';
