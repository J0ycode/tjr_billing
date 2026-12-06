CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'staff')),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT INTO settings (key, value) VALUES ('opening_cash', '0'), ('opening_bank', '0'),
  ('shop_name', 'My Shop'), ('shop_address', ''), ('shop_phone', '')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS items (
  id SERIAL PRIMARY KEY,
  name TEXT UNIQUE NOT NULL
);

CREATE TABLE IF NOT EXISTS grades (
  id SERIAL PRIMARY KEY,
  item_id INT NOT NULL REFERENCES items(id),
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'kg',
  active BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (item_id, name)
);

INSERT INTO items (name) VALUES ('Rubber Sheet'), ('Rubber Scrap'), ('Spices'), ('Coconut')
ON CONFLICT (name) DO NOTHING;

INSERT INTO grades (item_id, name, unit)
SELECT i.id, g.name, g.unit FROM (VALUES
  ('Rubber Sheet', 'RSS1', 'kg'), ('Rubber Sheet', 'RSS2', 'kg'), ('Rubber Sheet', 'RSS3', 'kg'),
  ('Rubber Sheet', 'RSS4', 'kg'), ('Rubber Sheet', 'RSS5', 'kg'), ('Rubber Sheet', 'ISNR', 'kg'),
  ('Rubber Scrap', 'Ottupal', 'kg'), ('Rubber Scrap', 'Latex Scrap', 'kg'),
  ('Spices', 'Pepper', 'kg'), ('Spices', 'Cardamom', 'kg'), ('Spices', 'Nutmeg', 'kg'),
  ('Coconut', 'Coconut', 'nos')
) AS g(item, name, unit)
JOIN items i ON i.name = g.item
ON CONFLICT (item_id, name) DO NOTHING;

-- supplier = customer we buy stock from; dealer = buyer we sell to
CREATE TABLE IF NOT EXISTS parties (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('supplier', 'dealer')),
  phone TEXT,
  address TEXT,
  gstin TEXT,
  bank_holder TEXT,
  bank_name TEXT,
  bank_account TEXT,
  bank_ifsc TEXT,
  upi_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS daily_prices (
  grade_id INT NOT NULL REFERENCES grades(id),
  price_date DATE NOT NULL,
  buy_rate NUMERIC(12,2) NOT NULL CHECK (buy_rate >= 0),
  PRIMARY KEY (grade_id, price_date)
);

-- stock received from a supplier; billed fully or partly on later days
CREATE TABLE IF NOT EXISTS intakes (
  id SERIAL PRIMARY KEY,
  party_id INT NOT NULL REFERENCES parties(id),
  grade_id INT NOT NULL REFERENCES grades(id),
  entry_date DATE NOT NULL,
  gross_qty NUMERIC(12,3) NOT NULL CHECK (gross_qty > 0),
  deduction_qty NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (deduction_qty >= 0),
  net_qty NUMERIC(12,3) GENERATED ALWAYS AS (gross_qty - deduction_qty) STORED,
  billed_qty NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (billed_qty >= 0),
  note TEXT,
  created_by INT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (deduction_qty < gross_qty),
  CHECK (billed_qty <= gross_qty - deduction_qty)
);
CREATE INDEX IF NOT EXISTS intakes_party_idx ON intakes (party_id);
CREATE INDEX IF NOT EXISTS intakes_grade_idx ON intakes (grade_id);

-- bill_amount = lines total - amount_cut (credited to supplier ledger)
-- payable = bill_amount - advance_adjusted (cash/bank actually due now)
CREATE TABLE IF NOT EXISTS purchase_bills (
  id SERIAL PRIMARY KEY,
  party_id INT NOT NULL REFERENCES parties(id),
  bill_date DATE NOT NULL,
  lines_total NUMERIC(14,2) NOT NULL,
  amount_cut NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (amount_cut >= 0),
  bill_amount NUMERIC(14,2) NOT NULL CHECK (bill_amount >= 0),
  advance_adjusted NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (advance_adjusted >= 0),
  payable NUMERIC(14,2) NOT NULL CHECK (payable >= 0),
  note TEXT,
  created_by INT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purchase_bills_date_idx ON purchase_bills (bill_date);

CREATE TABLE IF NOT EXISTS purchase_bill_lines (
  id SERIAL PRIMARY KEY,
  bill_id INT NOT NULL REFERENCES purchase_bills(id) ON DELETE CASCADE,
  intake_id INT NOT NULL REFERENCES intakes(id),
  grade_id INT NOT NULL REFERENCES grades(id),
  qty NUMERIC(12,3) NOT NULL CHECK (qty > 0),
  rate NUMERIC(12,2) NOT NULL,
  rate_cut NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (rate_cut >= 0),
  amount NUMERIC(14,2) NOT NULL
);

CREATE TABLE IF NOT EXISTS sales (
  id SERIAL PRIMARY KEY,
  party_id INT NOT NULL REFERENCES parties(id),
  sale_date DATE NOT NULL,
  total NUMERIC(14,2) NOT NULL,
  note TEXT,
  created_by INT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sales_date_idx ON sales (sale_date);

CREATE TABLE IF NOT EXISTS sale_lines (
  id SERIAL PRIMARY KEY,
  sale_id INT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  grade_id INT NOT NULL REFERENCES grades(id),
  qty NUMERIC(12,3) NOT NULL CHECK (qty > 0),
  rate NUMERIC(12,2) NOT NULL CHECK (rate >= 0),
  amount NUMERIC(14,2) NOT NULL
);
CREATE INDEX IF NOT EXISTS sale_lines_grade_idx ON sale_lines (grade_id);

-- kind: paid (to supplier against bills), advance (to supplier before billing), received (from dealer)
-- bank payouts start 'pending' until admin transfers and marks paid with UTR
CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  party_id INT NOT NULL REFERENCES parties(id),
  pay_date DATE NOT NULL,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  mode TEXT NOT NULL CHECK (mode IN ('cash', 'bank')),
  kind TEXT NOT NULL CHECK (kind IN ('paid', 'advance', 'received')),
  status TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('pending', 'paid')),
  bill_id INT REFERENCES purchase_bills(id),
  utr TEXT,
  note TEXT,
  paid_at TIMESTAMPTZ,
  created_by INT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payments_party_idx ON payments (party_id);
CREATE INDEX IF NOT EXISTS payments_date_idx ON payments (pay_date);

CREATE TABLE IF NOT EXISTS day_closes (
  day DATE PRIMARY KEY,
  expected_cash NUMERIC(14,2) NOT NULL,
  counted_cash NUMERIC(14,2) NOT NULL CHECK (counted_cash >= 0),
  difference NUMERIC(14,2) NOT NULL,
  denominations JSONB,
  note TEXT,
  closed_by INT REFERENCES users(id),
  closed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- physical weigh/count per grade, kept beside the system figure (no adjustment)
CREATE TABLE IF NOT EXISTS stock_counts (
  id SERIAL PRIMARY KEY,
  count_date DATE NOT NULL,
  grade_id INT NOT NULL REFERENCES grades(id),
  system_qty NUMERIC(12,3) NOT NULL,
  counted_qty NUMERIC(12,3) NOT NULL CHECK (counted_qty >= 0),
  note TEXT,
  counted_by INT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stock_counts_grade_idx ON stock_counts (grade_id, count_date DESC);

CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY,
  exp_date DATE NOT NULL,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  mode TEXT NOT NULL CHECK (mode IN ('cash', 'bank')),
  note TEXT NOT NULL,
  created_by INT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---- upgrades (idempotent) ----
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'owner', 'staff'));

-- carried = copied from the last day's price because nobody entered one yet
ALTER TABLE daily_prices ADD COLUMN IF NOT EXISTS carried BOOLEAN NOT NULL DEFAULT false;
-- day_rate = the day's price; rate = what the biller actually used for this grade
ALTER TABLE purchase_bill_lines ADD COLUMN IF NOT EXISTS day_rate NUMERIC(12,2);
-- accessories the customer took, cut from this bill (stored as a sale linked to the bill)
ALTER TABLE purchase_bills ADD COLUMN IF NOT EXISTS accessories_total NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS bill_id INT REFERENCES purchase_bills(id) ON DELETE CASCADE;

INSERT INTO items (name) VALUES ('Accessories') ON CONFLICT (name) DO NOTHING;
INSERT INTO grades (item_id, name, unit)
SELECT i.id, g.name, g.unit FROM (VALUES ('Coconut Oil', 'ltr'), ('Acid', 'ltr'), ('Chill', 'nos')) AS g(name, unit)
JOIN items i ON i.name = 'Accessories'
ON CONFLICT (item_id, name) DO NOTHING;

-- Cash added to the drawer is stored with expenses as kind 'cash_in' (positive in the cash book).
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense', 'cash_in'));
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE parties ADD COLUMN IF NOT EXISTS bank_branch TEXT;
ALTER TABLE parties ADD COLUMN IF NOT EXISTS bank_phone TEXT;

-- Day selling price per grade (to dealers / customers); either rate may be left empty.
ALTER TABLE daily_prices ADD COLUMN IF NOT EXISTS sell_rate NUMERIC(12,2) CHECK (sell_rate >= 0);
ALTER TABLE daily_prices ALTER COLUMN buy_rate DROP NOT NULL;
