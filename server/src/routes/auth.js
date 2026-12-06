import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { q } from '../db.js';
import { sign } from '../auth.js';
import { HttpError } from '../util.js';

const r = Router();

r.post('/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    throw new HttpError(400, 'Username and password are required');
  }
  const { rows } = await q(
    'SELECT id, name, role, password_hash FROM users WHERE username = $1 AND active',
    [username.trim()],
  );
  const u = rows[0];
  if (!u || !(await bcrypt.compare(password, u.password_hash))) {
    throw new HttpError(401, 'Invalid username or password');
  }
  res.json({ token: sign(u), user: { id: u.id, name: u.name, role: u.role } });
});

export default r;
