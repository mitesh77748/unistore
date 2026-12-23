// SQLite database (Node's built-in node:sqlite). One file: data/unistore.db
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const dir = path.join(__dirname, '..', 'data');
fs.mkdirSync(dir, { recursive: true });
const db = new DatabaseSync(process.env.DB_FILE || path.join(dir, 'unistore.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE, phone TEXT UNIQUE,
  password_hash TEXT, role TEXT NOT NULL CHECK (role IN ('customer','seller','delivery','support','admin')),
  status TEXT NOT NULL DEFAULT 'active', failed_logins INTEGER DEFAULT 0, locked_until INTEGER DEFAULT 0,
  loyalty_points INTEGER DEFAULT 0, birthday TEXT, marketing_opt_out INTEGER DEFAULT 0,
  zone TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS otp_codes (phone TEXT PRIMARY KEY, code TEXT, expires_at INTEGER, tries INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS sellers (
  user_id INTEGER PRIMARY KEY REFERENCES users(id), store_name TEXT, gstin TEXT, pan TEXT,
  kyc_status TEXT DEFAULT 'pending', pickup_pincode TEXT, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS addresses (
  id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), name TEXT, phone TEXT, line1 TEXT,
  city TEXT, state TEXT, pincode TEXT, is_default INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS pincodes (pincode TEXT PRIMARY KEY, city TEXT, zone TEXT, courier_days INTEGER, cod_ok INTEGER);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, slug TEXT UNIQUE, icon TEXT,
  attributes_json TEXT DEFAULT '[]', variant_axes_json TEXT DEFAULT '[]',
  return_days INTEGER DEFAULT 7, gst_rate REAL DEFAULT 18, commission_pct REAL DEFAULT 10,
  product_type TEXT DEFAULT 'physical'
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY, seller_id INTEGER REFERENCES users(id), category_id INTEGER REFERENCES categories(id),
  title TEXT, slug TEXT UNIQUE, brand TEXT, description TEXT, highlights_json TEXT DEFAULT '[]',
  attributes_json TEXT DEFAULT '{}', images_json TEXT DEFAULT '[]', product_type TEXT DEFAULT 'physical',
  warranty TEXT, max_per_order INTEGER DEFAULT 5, status TEXT DEFAULT 'pending',
  rating_avg REAL DEFAULT 0, rating_count INTEGER DEFAULT 0, sold_count INTEGER DEFAULT 0, boost REAL DEFAULT 0,
  inventory_ref TEXT, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS variants (
  id INTEGER PRIMARY KEY, product_id INTEGER REFERENCES products(id), sku TEXT UNIQUE, options_json TEXT DEFAULT '{}',
  mrp REAL, price REAL, stock INTEGER DEFAULT 0, reserved INTEGER DEFAULT 0, reorder_level INTEGER DEFAULT 5,
  weight_g INTEGER DEFAULT 500, handling_days INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS price_history (variant_id INTEGER, price REAL, at INTEGER);
CREATE TABLE IF NOT EXISTS stock_moves (id INTEGER PRIMARY KEY, variant_id INTEGER, delta INTEGER, reason TEXT, ref TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS cart_items (
  user_id INTEGER, variant_id INTEGER, qty INTEGER, saved_for_later INTEGER DEFAULT 0, price_at_add REAL, added_at INTEGER,
  PRIMARY KEY (user_id, variant_id)
);
CREATE TABLE IF NOT EXISTS wishlist (user_id INTEGER, product_id INTEGER, price_at_add REAL, added_at INTEGER, PRIMARY KEY (user_id, product_id));
CREATE TABLE IF NOT EXISTS notify_me (user_id INTEGER, variant_id INTEGER, created_at INTEGER, notified_at INTEGER, PRIMARY KEY (user_id, variant_id));
CREATE TABLE IF NOT EXISTS product_views (user_id INTEGER, product_id INTEGER, viewed_at INTEGER, PRIMARY KEY (user_id, product_id));
CREATE TABLE IF NOT EXISTS reservations (id INTEGER PRIMARY KEY, user_id INTEGER, variant_id INTEGER, qty INTEGER, expires_at INTEGER, order_id INTEGER);
CREATE TABLE IF NOT EXISTS coupons (
  code TEXT PRIMARY KEY, description TEXT, type TEXT CHECK (type IN ('percent','flat','freeship','bxgy')),
  value REAL, max_discount REAL, min_cart REAL DEFAULT 0, starts_at INTEGER, ends_at INTEGER,
  usage_limit INTEGER, per_user_limit INTEGER DEFAULT 1, used_count INTEGER DEFAULT 0,
  category_id INTEGER, first_order_only INTEGER DEFAULT 0, user_id INTEGER, active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS coupon_uses (code TEXT, user_id INTEGER, order_id INTEGER, at INTEGER);
CREATE TABLE IF NOT EXISTS flash_sales (id INTEGER PRIMARY KEY, variant_id INTEGER, sale_price REAL, qty_limit INTEGER, sold INTEGER DEFAULT 0, starts_at INTEGER, ends_at INTEGER);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY, user_id INTEGER, address_json TEXT, subtotal REAL, mrp_total REAL, discount REAL, coupon_code TEXT,
  points_used INTEGER DEFAULT 0, points_earned INTEGER DEFAULT 0, delivery_fee REAL, cod_fee REAL, gst REAL, total REAL,
  payment_method TEXT, payment_status TEXT DEFAULT 'pending', status TEXT DEFAULT 'pending_payment',
  idempotency_key TEXT UNIQUE, cf_order_id TEXT, cf_payment_session TEXT, fraud_hold INTEGER DEFAULT 0,
  created_at INTEGER, updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS shipments (
  id INTEGER PRIMARY KEY, order_id INTEGER, seller_id INTEGER, status TEXT, awb TEXT, courier TEXT,
  delivery_partner_id INTEGER, attempts INTEGER DEFAULT 0, delivery_otp TEXT, proof_photo TEXT,
  expected_at INTEGER, delivered_at INTEGER, updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY, order_id INTEGER, shipment_id INTEGER, variant_id INTEGER, product_id INTEGER, seller_id INTEGER,
  title TEXT, options_json TEXT, image TEXT, qty INTEGER, price REAL, mrp REAL, gst_rate REAL, return_days INTEGER,
  return_status TEXT
);
CREATE TABLE IF NOT EXISTS status_history (id INTEGER PRIMARY KEY, order_id INTEGER, shipment_id INTEGER, status TEXT, note TEXT, by_user INTEGER, at INTEGER);
CREATE TABLE IF NOT EXISTS returns (
  id INTEGER PRIMARY KEY, order_item_id INTEGER, user_id INTEGER, type TEXT DEFAULT 'return', reason TEXT, photo TEXT,
  exchange_variant_id INTEGER, status TEXT DEFAULT 'requested', refund_method TEXT, amount REAL, created_at INTEGER, updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS refunds (id INTEGER PRIMARY KEY, order_id INTEGER, return_id INTEGER, amount REAL, method TEXT, status TEXT, ref TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS wallet (user_id INTEGER PRIMARY KEY, balance REAL DEFAULT 0);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY, product_id INTEGER, user_id INTEGER, order_item_id INTEGER, rating INTEGER, title TEXT, body TEXT,
  images_json TEXT DEFAULT '[]', helpful INTEGER DEFAULT 0, reports INTEGER DEFAULT 0, status TEXT DEFAULT 'published',
  verified INTEGER DEFAULT 0, ip TEXT, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS review_votes (review_id INTEGER, user_id INTEGER, PRIMARY KEY (review_id, user_id));
CREATE TABLE IF NOT EXISTS order_feedback (order_id INTEGER PRIMARY KEY, user_id INTEGER, seller_rating INTEGER, delivery_rating INTEGER, nps INTEGER, comment TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS questions (id INTEGER PRIMARY KEY, product_id INTEGER, user_id INTEGER, question TEXT, answer TEXT, answered_by INTEGER, at INTEGER);
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY, user_id INTEGER, order_id INTEGER, subject TEXT, status TEXT DEFAULT 'open', priority TEXT DEFAULT 'normal',
  assigned_to INTEGER, sla_due INTEGER, created_at INTEGER, updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS ticket_messages (id INTEGER PRIMARY KEY, ticket_id INTEGER, from_user INTEGER, body TEXT, internal INTEGER DEFAULT 0, at INTEGER);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY, user_id INTEGER, phone TEXT, channel TEXT DEFAULT 'whatsapp', event TEXT, message TEXT,
  payload_json TEXT, status TEXT, error TEXT, at INTEGER
);
CREATE TABLE IF NOT EXISTS offers_sent (user_id INTEGER, kind TEXT, ref TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS payouts (
  id INTEGER PRIMARY KEY, seller_id INTEGER, shipment_id INTEGER, gross REAL, commission REAL, shipping REAL, gateway_fee REAL,
  net REAL, due_at INTEGER, status TEXT DEFAULT 'scheduled'
);
CREATE TABLE IF NOT EXISTS banners (id INTEGER PRIMARY KEY, title TEXT, subtitle TEXT, link TEXT, color TEXT, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS activity_log (id INTEGER PRIMARY KEY, user_id INTEGER, role TEXT, action TEXT, entity TEXT, entity_id TEXT, details TEXT, at INTEGER);
CREATE INDEX IF NOT EXISTS ix_products_cat ON products(category_id, status);
CREATE INDEX IF NOT EXISTS ix_variants_prod ON variants(product_id);
CREATE INDEX IF NOT EXISTS ix_items_order ON order_items(order_id);
`);

// migrations for databases created by an older version
const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
if (!cols('users').includes('google_sub')) db.exec('ALTER TABLE users ADD COLUMN google_sub TEXT');
if (!cols('banners').includes('image')) db.exec('ALTER TABLE banners ADD COLUMN image TEXT; ALTER TABLE banners ADD COLUMN kicker TEXT');
if (!cols('orders').includes('cf_link_id')) db.exec('ALTER TABLE orders ADD COLUMN cf_link_id TEXT; ALTER TABLE orders ADD COLUMN cf_link_url TEXT');
const add = (table, defs) => { const have = cols(table); for (const [c, type] of Object.entries(defs)) if (!have.includes(c)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${c} ${type}`); };
// who changed a status and how (see status.js), and the WhatsApp message it caused
add('status_history', { kind: 'TEXT', prev: 'TEXT', actor: 'TEXT', via: 'TEXT', return_id: 'INTEGER', refund_id: 'INTEGER', message_id: 'INTEGER' });
// who changed the stock, how, and the count after the change
add('stock_moves', { balance: 'INTEGER', by_user: 'INTEGER', actor: 'TEXT', via: 'TEXT' });
add('orders', { wallet_used: 'REAL DEFAULT 0', gift: 'INTEGER DEFAULT 0', gift_message: 'TEXT', delivery_note: 'TEXT', buyer_gstin: 'TEXT', buyer_company: 'TEXT', replaces_order: 'INTEGER' });
add('shipments', { cod_collected: 'REAL' });
add('addresses', { label: 'TEXT' });
add('reviews', { reply: 'TEXT', reply_at: 'INTEGER' });
add('returns', { partner_id: 'INTEGER', pickup_at: 'INTEGER', note: 'TEXT', new_order_id: 'INTEGER' });
add('refunds', { error: 'TEXT', attempts: 'INTEGER DEFAULT 0', updated_at: 'INTEGER', reason: 'TEXT' });
add('tickets', { rating: 'INTEGER', first_reply_at: 'INTEGER', closed_at: 'INTEGER' });
db.exec(`
CREATE TABLE IF NOT EXISTS credit_moves (id INTEGER PRIMARY KEY, user_id INTEGER, kind TEXT, delta REAL, balance REAL, reason TEXT, order_id INTEGER, at INTEGER);
CREATE INDEX IF NOT EXISTS ix_credit_user ON credit_moves(user_id, id);
CREATE TABLE IF NOT EXISTS cash_deposits (id INTEGER PRIMARY KEY, partner_id INTEGER, amount REAL, note TEXT, by_user INTEGER, at INTEGER);
CREATE INDEX IF NOT EXISTS ix_history_order ON status_history(order_id, at);
CREATE INDEX IF NOT EXISTS ix_history_at ON status_history(at);
CREATE INDEX IF NOT EXISTS ix_moves_variant ON stock_moves(variant_id, id);
CREATE INDEX IF NOT EXISTS ix_items_product ON order_items(product_id);
`);

// small helpers
const now = () => Date.now();
const all = (sql, ...p) => db.prepare(sql).all(...p);
const get = (sql, ...p) => db.prepare(sql).get(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
const J = (s, d = null) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

function log(user, action, entity, entityId, details) {
  run('INSERT INTO activity_log (user_id, role, action, entity, entity_id, details, at) VALUES (?,?,?,?,?,?,?)',
    user ? user.id : null, user ? user.role : 'system', action, entity, String(entityId ?? ''), details ? JSON.stringify(details) : null, now());
}

module.exports = { db, all, get, run, tx, now, J, log };
