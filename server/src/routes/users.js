import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { q } from '../db.js';
import { HttpError, id, oneOf, str } from '../util.js';

const r = Router();

const password = (v) => {
  if (typeof v !== 'string' || v.length < 8 || v.length > 100) throw new HttpError(400, 'Password must be 8+ characters');
  return bcrypt.hash(v, 12);
};

r.get('/', async (req, res) => {
  const { rows } = await q('SELECT id, name, username, role, active, created_at FROM users ORDER BY id');
  res.json(rows);
});

r.post('/', async (req, res) => {
  const b = req.body || {};
  const { rows } = await q(
    'INSERT INTO users (name, username, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id',
    [str(b.name, 'name'), str(b.username, 'username', { max: 50 }), await password(b.password), oneOf(b.role, 'role', ['admin', 'owner', 'staff'])],
  );
  res.status(201).json(rows[0]);
});

r.patch('/:id', async (req, res) => {
  const userId = id(req.params.id, 'user');
  const b = req.body || {};
  if (userId === req.user.id && (b.active === false || (b.role && b.role !== 'admin'))) {
    throw new HttpError(400, 'You cannot deactivate or demote yourself');
  }
  const sets = [];
  const vals = [];
  const add = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  if (b.name !== undefined) add('name', str(b.name, 'name'));
  if (b.role !== undefined) add('role', oneOf(b.role, 'role', ['admin', 'owner', 'staff']));
  if (b.active !== undefined) add('active', Boolean(b.active));
  if (b.password) add('password_hash', await password(b.password));
  if (!sets.length) throw new HttpError(400, 'Nothing to update');
  vals.push(userId);
  const { rowCount } = await q(`UPDATE users SET ${sets.join(', ')} WHERE id = $${vals.length}`, vals);
  if (!rowCount) throw new HttpError(404, 'User not found');
  res.json({ ok: true });
});

export default r;
