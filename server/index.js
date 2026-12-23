const path = require('path');
const express = require('express');
const { cfg, HttpError } = require('./util');
const { all, get, run, now, J } = require('./db');
const auth = require('./auth');
const shop = require('./shop');
const panels = require('./panels');
const chat = require('./chat');
const jobs = require('./jobs');
const pay = require('./payments');
const L = require('./logic');

if (!get('SELECT 1 FROM categories LIMIT 1')) { console.log('Empty database: run "npm run seed" first.'); }

const app = express();
app.set('trust proxy', true);
const tracking = require('./tracking');
const store = require('./store');
app.use(store.securityHeaders);
store.crawlFiles(app); // robots.txt, sitemap.xml, manifest.webmanifest
app.use(tracking.requestLogger); // request log, sign-in history and shopping events for every /api call

// Cashfree webhook needs the raw body to verify the signature
app.post('/api/payments/cashfree/webhook', express.raw({ type: '*/*' }), async (req, res) => {
  const raw = req.body.toString('utf8');
  if (!pay.verifyWebhook(raw, req.headers['x-webhook-timestamp'], req.headers['x-webhook-signature'])) return res.status(401).end();
  let evt; try { evt = JSON.parse(raw); } catch { return res.status(400).end(); }
  const cfId = evt?.data?.order?.order_id;
  const o = cfId && get('SELECT * FROM orders WHERE cf_order_id=?', cfId);
  // SUCCESS: paid (also when it arrives after the hold ended: the order goes ahead or is refunded).
  // FAILED / USER_DROPPED is one attempt only: the customer can still pay until the hold ends, so nothing changes yet.
  if (o && evt?.data?.payment?.payment_status === 'SUCCESS') await shop.paymentReceived(o, 'Cashfree webhook');
  res.json({ ok: true });
});

// Cashfree payment-link webhook (PAYMENT_LINK_EVENT). JSON or form data; signature checked when keys are set.
app.post('/api/payments/cashfree/link-webhook', express.raw({ type: '*/*' }), async (req, res) => {
  const raw = req.body.toString('utf8');
  if (!pay.live() || !pay.verifyWebhook(raw, req.headers['x-webhook-timestamp'], req.headers['x-webhook-signature'])) return res.status(401).end();
  let evt; try { evt = JSON.parse(raw); } catch { evt = Object.fromEntries(new URLSearchParams(raw)); }
  const d = evt.data || evt;
  const r = await shop.captureLink({ linkId: d.link_id || d.linkId, status: d.link_status || (d.order && d.order.transaction_status), source: 'cashfree webhook' });
  res.json(r);
});

app.use(express.json({ limit: '3mb' }));

// Auto Appy captures the Cashfree "Payment via Link" event and calls this (header x-autoappy-secret).
// Body: { link_id, link_status } (or order_id). The store re-checks the link with Cashfree before marking paid.
app.post('/api/payments/autoappy', async (req, res) => {
  if (!process.env.AUTOAPPY_SHARED_SECRET || req.headers['x-autoappy-secret'] !== process.env.AUTOAPPY_SHARED_SECRET) return res.status(401).json({ error: 'Bad secret' });
  const b = req.body || {};
  const d = b.data || b;
  res.json(await shop.captureLink({ linkId: d.link_id || (d.link && d.link.link_id), orderId: d.order_id || (d.link_notes && d.link_notes.store_order_id),
    status: d.link_status || d.status || (d.order && d.order.transaction_status), source: 'auto appy' }));
});

app.use('/api/track', tracking.router); // page views and other events sent by the browser
app.use('/api/auth', store.limit(60, 60e3, 'auth'), auth.router);
app.use('/api/store', store.router);
app.use('/api/admin/store', store.admin);
app.use('/api/chat', store.limit(30, 60e3, 'chat'), chat.router);
app.use('/api/seller', panels.seller);
app.use('/api/delivery', panels.delivery);
app.use('/api/support', panels.support);
app.use('/api/admin', panels.admin);
app.use('/api', shop.router);
app.get('/api/config', (_req, res) => res.json({ cashfreeLive: pay.live(), cashfreeMode: pay.mode(), freeDeliveryAbove: cfg.freeDeliveryAbove, whatsappLive: require('./notify').channelOn(), whatsappDirect: require('./notify').waDirect(), googleClientId: cfg.googleClientId || null }));

app.use('/api/inventory', require('./inventory').router); // events from Auto Appy Inventory + admin sync page

// ---- Inventory bridge for Auto Appy Inventory (header: x-api-key = INVENTORY_API_KEY) ----
const inv = express.Router();
inv.use((req, res, next) => (process.env.INVENTORY_API_KEY && req.headers['x-api-key'] === process.env.INVENTORY_API_KEY ? next() : res.status(401).json({ error: 'Bad API key' })));
inv.get('/items', (_req, res) => res.json(all(`SELECT v.sku, v.stock, v.reserved, v.reorder_level, v.price, v.mrp, v.options_json, p.title, p.brand, p.inventory_ref, c.name category
  FROM variants v JOIN products p ON p.id=v.product_id JOIN categories c ON c.id=p.category_id`).map((x) => ({ ...x, options: J(x.options_json, {}), options_json: undefined, available: x.stock - x.reserved }))));
// set absolute stock from the inventory system: [{ sku, stock }]
inv.post('/stock', (req, res) => {
  const out = [];
  for (const it of [].concat(req.body.items || req.body)) {
    const v = get('SELECT * FROM variants WHERE sku=?', String(it.sku));
    if (!v) { out.push({ sku: it.sku, error: 'unknown sku' }); continue; }
    const to = Math.max(0, Math.floor(+it.stock));
    if (to !== v.stock) L.moveStock(v.id, to - v.stock, 'inventory_sync', 'autoappy');
    out.push({ sku: v.sku, stock: to });
  }
  res.json(out);
});
app.use('/api/inventory', inv);

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));

// errors
app.use((err, _req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
  console.error(err);
  tracking.logError(err, _req);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});
// async route errors in Express 4
process.on('unhandledRejection', (e) => console.error('unhandled', e));

const server = app.listen(cfg.port, () => {
  console.log(`UniStore running at ${cfg.appUrl}`);
  console.log(`Cashfree: ${pay.live() ? cfg.cashfree.env : 'OFF (no keys in .env), so checkout offers cash on delivery only'} | WhatsApp: ${require('./notify').waDirect() ? 'on (direct WhatsApp Cloud API)' : cfg.autoappyEvents ? 'on (via Auto Appy)' : 'off (messages are logged only)'}`);
  jobs.start();
});
require('./media').attach(server); // Muse photo intake over a local WebSocket (needs MEDIA_UPLOAD_TOKEN)
