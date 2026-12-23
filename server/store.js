// Things every online store has besides the catalogue:
//  • store settings (legal name, address, GSTIN, grievance officer, support contacts) used by the policy pages,
//    the footer and invoices – India's Consumer Protection (E-Commerce) Rules 2020 require these to be shown
//  • GST tax invoice per order (printable)
//  • order tracking without logging in (order number + phone)
//  • newsletter sign-up
//  • security headers, simple rate limits, robots.txt / sitemap / web app manifest, daily database backups
const fs = require('fs');
const path = require('path');
const express = require('express');
const { db, all, get, run, now, J } = require('./db');
const { need, optional } = require('./auth');
const { cfg, fail } = require('./util');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS newsletter (email TEXT PRIMARY KEY, user_id INTEGER, source TEXT, at INTEGER, unsubscribed_at INTEGER);
`);
const pcols = all('PRAGMA table_info(products)').map((c) => c.name);
if (!pcols.includes('country_of_origin')) db.exec("ALTER TABLE products ADD COLUMN country_of_origin TEXT DEFAULT 'India'; ALTER TABLE products ADD COLUMN manufacturer TEXT");
const ccols = all('PRAGMA table_info(categories)').map((c) => c.name);
if (!ccols.includes('hsn')) db.exec('ALTER TABLE categories ADD COLUMN hsn TEXT');
const ocols = all('PRAGMA table_info(orders)').map((c) => c.name);
if (!ocols.includes('invoice_no')) db.exec('ALTER TABLE orders ADD COLUMN invoice_no TEXT; ALTER TABLE orders ADD COLUMN invoice_at INTEGER');

// ---------- settings ----------
const FIELDS = {
  store_name: 'Store name', legal_name: 'Registered business name', address: 'Registered address', state: 'State (for GST)',
  gstin: 'GSTIN', pan: 'PAN', cin: 'CIN / registration no.', support_email: 'Customer support email', support_phone: 'Customer support phone / WhatsApp',
  support_hours: 'Support hours', grievance_name: 'Grievance officer name', grievance_designation: 'Grievance officer designation',
  grievance_email: 'Grievance officer email', grievance_phone: 'Grievance officer phone', dpo_email: 'Privacy / data protection email',
  invoice_prefix: 'Invoice number prefix', social_instagram: 'Instagram link', social_facebook: 'Facebook link', social_youtube: 'YouTube link', social_x: 'X (Twitter) link',
};
const DEFAULTS = { store_name: 'UniStore', support_hours: 'Mon–Sat, 9 AM – 8 PM', invoice_prefix: 'US', state: '' };
const REQUIRED = ['legal_name', 'address', 'state', 'support_email', 'support_phone', 'grievance_name', 'grievance_email'];
function settings() {
  const s = { ...DEFAULTS };
  for (const r of all('SELECT key, value FROM settings')) s[r.key] = r.value;
  return s;
}
// sample values (put in so pages look complete) still count as missing until real details replace them
const isSample = (v) => /\(sample\)|example\.(com|in)\b/i.test(String(v || ''));
const missing = (s = settings()) => REQUIRED.filter((k) => !s[k] || isSample(s[k])).map((k) => FIELDS[k]);

// ---------- rate limits (per IP, in memory) ----------
const hits = new Map();
function limit(max, windowMs, key = 'x') {
  return (req, res, next) => {
    const k = key + '|' + (req.ip || '');
    const t = now(), arr = (hits.get(k) || []).filter((x) => x > t - windowMs);
    if (arr.length >= max) return res.status(429).json({ error: 'Too many attempts. Please wait a minute and try again.' });
    arr.push(t); hits.set(k, arr); next();
  };
}
setInterval(() => { const t = now() - 36e5; for (const [k, v] of hits) if (!v.some((x) => x > t)) hits.delete(k); }, 6e5).unref();

// ---------- security headers ----------
function securityHeaders(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self), payment=(self)',
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups', // Google sign-in popup needs this
  });
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
}

// ---------- invoices ----------
const r2 = (n) => Math.round(n * 100) / 100;
const STATE_CODES = { 'jammu and kashmir': '01', 'himachal pradesh': '02', punjab: '03', chandigarh: '04', uttarakhand: '05', haryana: '06', delhi: '07', rajasthan: '08', 'uttar pradesh': '09', bihar: '10', sikkim: '11', 'arunachal pradesh': '12', nagaland: '13', manipur: '14', mizoram: '15', tripura: '16', meghalaya: '17', assam: '18', 'west bengal': '19', jharkhand: '20', odisha: '21', chhattisgarh: '22', 'madhya pradesh': '23', gujarat: '24', 'dadra and nagar haveli and daman and diu': '26', maharashtra: '27', karnataka: '29', goa: '30', lakshadweep: '31', kerala: '32', 'tamil nadu': '33', puducherry: '34', 'andaman and nicobar islands': '35', telangana: '36', 'andhra pradesh': '37', ladakh: '38' };
const stateKey = (s) => String(s || '').trim().toLowerCase().replace(/&/g, 'and').replace(/\s+/g, ' ');
const NO_INVOICE = ['pending_payment', 'payment_failed', 'cancelled'];
function invoiceNo(o, s) {
  if (o.invoice_no) return o.invoice_no;
  const d = new Date(o.created_at), fy = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; // Indian financial year Apr–Mar
  const no = `${s.invoice_prefix || 'US'}/${String(fy).slice(2)}-${String(fy + 1).slice(2)}/${String(o.id).padStart(6, '0')}`;
  run('UPDATE orders SET invoice_no=?, invoice_at=? WHERE id=?', no, now(), o.id);
  return no;
}
function invoiceData(orderId, user) {
  const o = get('SELECT * FROM orders WHERE id=?', orderId);
  if (!o) fail(404, 'Order not found');
  if (user.role === 'customer' && o.user_id !== user.id) fail(404, 'Order not found');
  if (!['customer', 'admin', 'support'].includes(user.role)) fail(403, 'Access denied');
  if (NO_INVOICE.includes(o.status)) fail(400, 'The invoice is ready once the order is confirmed');
  const s = settings(), a = J(o.address_json, {});
  const intra = s.state && a.state && stateKey(s.state) === stateKey(a.state);
  const items = all(`SELECT i.*, c.hsn, s2.store_name, s2.gstin seller_gstin FROM order_items i LEFT JOIN products p ON p.id=i.product_id
    LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN sellers s2 ON s2.user_id=i.seller_id WHERE i.order_id=?`, o.id).map((i) => {
    const gross = i.price * i.qty, rate = i.gst_rate || 0, taxable = r2(gross / (1 + rate / 100)), tax = r2(gross - taxable);
    return { title: i.title, options: Object.values(J(i.options_json, {})).join(' / '), hsn: i.hsn || '', qty: i.qty, price: i.price, mrp: i.mrp, rate, taxable, tax, gross, seller: i.store_name, seller_gstin: i.seller_gstin, ret: i.return_status };
  });
  const sum = (k) => r2(items.reduce((t, i) => t + i[k], 0));
  return {
    store: { name: s.store_name, legal: s.legal_name, address: s.address, state: s.state, code: STATE_CODES[stateKey(s.state)] || '', gstin: s.gstin, pan: s.pan, email: s.support_email, phone: s.support_phone },
    no: invoiceNo(o, s), date: o.invoice_at || now(), order: { id: o.id, at: o.created_at, payment: o.payment_method, paid: o.payment_status },
    buyer: a, placeOfSupply: `${a.state || ''}${STATE_CODES[stateKey(a.state)] ? ' (' + STATE_CODES[stateKey(a.state)] + ')' : ''}`, intra,
    items, taxable: sum('taxable'), tax: sum('tax'), gross: sum('gross'),
    charges: [o.delivery_fee ? ['Delivery charges', o.delivery_fee] : null, o.cod_fee ? ['Cash on delivery fee', o.cod_fee] : null].filter(Boolean),
    less: [o.discount ? [`Coupon ${o.coupon_code || ''}`.trim(), o.discount] : null, o.points_used ? ['UniPoints', o.points_used] : null].filter(Boolean),
    total: o.total, missing: missing(s),
  };
}

// ---------- backups ----------
// live store: <project>/backup/auto. A test database (DB_FILE) keeps its backups beside itself, never in the live folder.
const BACKUP_DIR = process.env.DB_FILE ? path.join(path.dirname(path.resolve(process.env.DB_FILE)), 'backup-auto') : path.join(__dirname, '..', 'backup', 'auto');
const KEEP_BACKUPS = 14;
function backup(force = false) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const day = new Date().toISOString().slice(0, 10), file = path.join(BACKUP_DIR, `unistore-${day}.db`);
  if (fs.existsSync(file) && !force) return null;
  if (fs.existsSync(file)) fs.unlinkSync(file);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const old = fs.readdirSync(BACKUP_DIR).filter((f) => /^unistore-\d{4}-\d\d-\d\d\.db$/.test(f)).sort().reverse().slice(KEEP_BACKUPS);
  old.forEach((f) => fs.unlinkSync(path.join(BACKUP_DIR, f)));
  return { file: path.relative(path.join(__dirname, '..'), file).replace(/\\/g, '/'), bytes: fs.statSync(file).size };
}
const listBackups = () => (fs.existsSync(BACKUP_DIR) ? fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.db')).sort().reverse()
  .map((f) => ({ name: f, bytes: fs.statSync(path.join(BACKUP_DIR, f)).size, at: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs })) : []);

// ---------- routes ----------
const r = express.Router();
const PUBLIC_KEYS = ['store_name', 'legal_name', 'address', 'state', 'gstin', 'cin', 'support_email', 'support_phone', 'support_hours', 'grievance_name', 'grievance_designation', 'grievance_email', 'grievance_phone', 'dpo_email', 'social_instagram', 'social_facebook', 'social_youtube', 'social_x'];
r.get('/info', (_req, res) => { const s = settings(); res.json(Object.fromEntries(PUBLIC_KEYS.map((k) => [k, s[k] || '']))); });

r.post('/track-order', limit(10, 60e3, 'track'), (req, res) => {
  const id = parseInt(String((req.body || {}).orderId || '').replace(/\D/g, ''), 10);
  const phone = String((req.body || {}).phone || '').replace(/\D/g, '').slice(-10);
  const o = id ? get('SELECT o.*, u.phone uphone FROM orders o LEFT JOIN users u ON u.id=o.user_id WHERE o.id=?', id) : null;
  const a = o ? J(o.address_json, {}) : {};
  const match = o && phone.length === 10 && [String(a.phone || '').replace(/\D/g, '').slice(-10), String(o.uphone || '').replace(/\D/g, '').slice(-10)].includes(phone);
  if (!match) return res.status(404).json({ error: 'No order found with that order number and mobile number.' });
  const ships = all('SELECT id, status, courier, awb, expected_at, delivered_at FROM shipments WHERE order_id=?', o.id).map((s) => ({
    ...s, items: all('SELECT title, qty FROM order_items WHERE shipment_id=?', s.id),
  }));
  res.json({ id: o.id, status: o.status, placed: o.created_at, total: o.total, payment: o.payment_method, city: a.city, pincode: a.pincode, shipments: ships,
    history: all('SELECT status, note, at FROM status_history WHERE order_id=? ORDER BY at', o.id).map((h) => ({ status: h.status, at: h.at })) });
});

r.post('/newsletter', limit(5, 60e3, 'news'), optional, (req, res) => {
  const email = String((req.body || {}).email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(email) || email.length > 120) fail(400, 'Please enter a valid email address');
  run('INSERT INTO newsletter (email, user_id, source, at) VALUES (?,?,?,?) ON CONFLICT(email) DO UPDATE SET unsubscribed_at=NULL', email, req.user ? req.user.id : null, 'footer', now());
  res.json({ ok: true });
});
r.get('/newsletter/unsubscribe', (req, res) => {
  run('UPDATE newsletter SET unsubscribed_at=? WHERE email=?', now(), String(req.query.email || '').toLowerCase());
  res.json({ ok: true });
});

r.get('/invoice/:id', need(), (req, res) => res.json(invoiceData(+req.params.id, req.user)));

// admin
const admin = express.Router();
admin.use(need('admin'));
admin.get('/settings', (_req, res) => res.json({ values: settings(), fields: FIELDS, required: REQUIRED, missing: missing(), backups: listBackups(),
  subscribers: get('SELECT COUNT(*) n FROM newsletter WHERE unsubscribed_at IS NULL').n }));
admin.put('/settings', (req, res) => {
  const b = req.body || {};
  for (const k of Object.keys(FIELDS)) if (k in b) {
    const v = String(b[k] ?? '').trim().slice(0, 400);
    if (k === 'gstin' && v && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v.toUpperCase())) fail(400, 'GSTIN should look like 27ABCDE1234F1Z5');
    if (/_email$/.test(k) && v && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v)) fail(400, `${FIELDS[k]} is not a valid email`);
    run('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, k === 'gstin' ? v.toUpperCase() : v);
  }
  require('./db').log(req.user, 'settings.update', 'settings', '', { keys: Object.keys(b).filter((k) => k in FIELDS) });
  res.json({ ok: true, missing: missing() });
});
admin.post('/backup', (req, res) => { const b = backup(true); require('./db').log(req.user, 'backup', 'database', b.file); res.json(b); });
admin.get('/newsletter.csv', (_req, res) => {
  const rows = all('SELECT email, source, at FROM newsletter WHERE unsubscribed_at IS NULL ORDER BY at DESC');
  res.set({ 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="unistore-newsletter.csv"' })
    .send('email,source,joined\n' + rows.map((x) => `${x.email},${x.source},${new Date(x.at).toISOString()}`).join('\n') + '\n');
});

// ---------- crawl files ----------
function crawlFiles(app) {
  const base = () => (cfg.appUrl || '').replace(/\/$/, '');
  app.get('/robots.txt', (_req, res) => res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ${base()}/sitemap.xml\n`));
  app.get('/sitemap.xml', (_req, res) => {
    const urls = ['/', '/#/about', '/#/policy/returns', '/#/policy/shipping', '/#/policy/privacy', '/#/policy/terms', '/#/contact']
      .concat(all('SELECT slug FROM categories').map((c) => '/#/c/' + c.slug))
      .concat(all("SELECT slug FROM products WHERE status='active'").map((p) => '/#/p/' + p.slug));
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${base()}${u}</loc></url>`).join('\n')}\n</urlset>\n`);
  });
  app.get('/manifest.webmanifest', (_req, res) => res.type('application/manifest+json').send(JSON.stringify({
    name: settings().store_name || 'UniStore', short_name: 'UniStore', start_url: '/', display: 'standalone', background_color: '#ffffff', theme_color: '#0b5cff',
    icons: [{ src: '/img/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
  })));
}

module.exports = { router: r, admin, securityHeaders, limit, crawlFiles, backup, settings, missing };
