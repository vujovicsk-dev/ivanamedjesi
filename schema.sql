-- Tabele za porudžbine (D1 baza "orders", binding DB).
-- Pokretanje: npx wrangler d1 execute orders --remote --file=schema.sql
-- Imena tabela počinju sa "app_" da se ne sudare sa tabelama koje možda već postoje u bazi.

CREATE TABLE IF NOT EXISTS app_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_no TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'slanje',
  total INTEGER NOT NULL DEFAULT 0,
  photo_count INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  upload_token_hash TEXT NOT NULL,
  photos_deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_app_orders_created ON app_orders (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_orders_status ON app_orders (status);

CREATE TABLE IF NOT EXISTS app_order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES app_orders(id),
  position INTEGER NOT NULL,
  kind TEXT NOT NULL,            -- 'product' ili 'package'
  ref TEXT NOT NULL,             -- ID proizvoda ili redni broj paketa
  title TEXT NOT NULL,
  options TEXT NOT NULL DEFAULT '[]',  -- JSON niz tekstova, npr. ["Format: 13×18"]
  qty INTEGER NOT NULL,
  unit_price INTEGER NOT NULL,
  line_total INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_app_items_order ON app_order_items (order_id);

CREATE TABLE IF NOT EXISTS app_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES app_orders(id),
  item_id INTEGER NOT NULL REFERENCES app_order_items(id),
  group_label TEXT NOT NULL,     -- naziv proizvoda ili boksa paketa
  position INTEGER NOT NULL,
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  copies INTEGER NOT NULL DEFAULT 1,
  r2_key TEXT NOT NULL,
  thumb_key TEXT,
  upload_id TEXT,
  parts TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'ceka',  -- ceka | primljeno | obrisano
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_app_photos_order ON app_photos (order_id);

CREATE TABLE IF NOT EXISTS app_status_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_login_attempts (
  ip TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_app_login_ip ON app_login_attempts (ip, at);

-- Dodatni podaci o fotografijama (CRC32 za ZIP i vreme preuzimanja). Bezbedno za ponovno pokretanje.
CREATE TABLE IF NOT EXISTS app_photo_extra (
  photo_id INTEGER PRIMARY KEY,
  crc32 TEXT,
  downloaded_at TEXT
);
