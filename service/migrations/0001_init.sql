CREATE TABLE IF NOT EXISTS cursor (id INTEGER PRIMARY KEY CHECK (id = 1), block INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS events (
  block INTEGER NOT NULL,
  log_index INTEGER NOT NULL,
  tx TEXT NOT NULL,
  ts INTEGER NOT NULL,
  name TEXT NOT NULL,
  series_id TEXT,
  account TEXT,
  counterparty TEXT,
  quantity TEXT,
  amount_a TEXT,
  amount_b TEXT,
  order_hash TEXT,
  args TEXT NOT NULL,
  PRIMARY KEY (block, log_index)
);
CREATE INDEX IF NOT EXISTS events_series ON events (series_id, block);
CREATE INDEX IF NOT EXISTS events_account ON events (account, block);
CREATE INDEX IF NOT EXISTS events_counterparty ON events (counterparty, block);
CREATE INDEX IF NOT EXISTS events_order ON events (order_hash);
CREATE TABLE IF NOT EXISTS series (
  id TEXT PRIMARY KEY,
  underlying TEXT NOT NULL,
  strike_asset TEXT NOT NULL,
  strike_price TEXT NOT NULL,
  contract_size TEXT NOT NULL,
  expiry INTEGER NOT NULL,
  option_type INTEGER NOT NULL,
  exercise_style INTEGER NOT NULL,
  created_block INTEGER NOT NULL,
  created_tx TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  hash TEXT PRIMARY KEY,
  maker TEXT NOT NULL,
  series_id TEXT NOT NULL,
  is_buy INTEGER NOT NULL,
  write_on_fill INTEGER NOT NULL,
  quantity TEXT NOT NULL,
  premium_per_option TEXT NOT NULL,
  premium_token TEXT NOT NULL,
  nonce TEXT NOT NULL,
  deadline INTEGER NOT NULL,
  verifying_contract TEXT NOT NULL,
  chain_id TEXT NOT NULL,
  signature TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_series ON orders (series_id, deadline);
CREATE INDEX IF NOT EXISTS orders_maker ON orders (maker);
