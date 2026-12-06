import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { pool } from '../src/db.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const sql = fs.readFileSync(path.join(here, '../db/schema.sql'), 'utf8');

await pool.query(sql);
console.log('Schema applied');

const { rows } = await pool.query("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1");
if (!rows[0]) {
  const { ADMIN_USERNAME, ADMIN_PASSWORD } = process.env;
  if (!ADMIN_USERNAME || !ADMIN_PASSWORD || ADMIN_PASSWORD.length < 8) {
    console.error('No admin exists. Set ADMIN_USERNAME and ADMIN_PASSWORD (8+ chars) in .env and rerun.');
    process.exitCode = 1;
  } else {
    await pool.query(
      "INSERT INTO users (name, username, password_hash, role) VALUES ('Admin', $1, $2, 'admin')",
      [ADMIN_USERNAME, await bcrypt.hash(ADMIN_PASSWORD, 12)],
    );
    console.log(`Admin '${ADMIN_USERNAME}' created. Remove ADMIN_PASSWORD from .env now.`);
  }
}
await pool.end();
