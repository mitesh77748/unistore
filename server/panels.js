// Role panels. Every route here is locked to one role (admin can also use support routes).
const express = require('express');
const { all, get, run, tx, now, J, log } = require('./db');
const { money, fail, slugify, maskPhone } = require('./util');
const { need } = require('./auth');
const L = require('./logic');
const notify = require('./notify');
const shop = require('./shop');

const DAY = 864e5;
const SUPPORT_REFUND_LIMIT = 5000;

// ======================= SELLER =======================
const seller = express.Router();
seller.use(need('seller'));
const approvedSeller = (req) => {
  const s = get('SELECT * FROM sellers WHERE user_id=?', req.user.id);
  if (!s || s.kyc_status !== 'approved') fail(403, 'Your seller account is waiting for admin approval (KYC)');
  return s;
};
seller.get('/dashboard', (req, res) => {
  const s = get('SELECT * FROM sellers WHERE user_id=?', req.user.id);
  const id = req.user.id;
  res.json({
    seller: s,
    counts: {
      products: get('SELECT COUNT(*) n FROM products WHERE seller_id=?', id).n,
      pendingApproval: get("SELECT COUNT(*) n FROM products WHERE seller_id=? AND status='pending'", id).n,
      toConfirm: get("SELECT COUNT(*) n FROM shipments WHERE seller_id=? AND status IN ('placed','confirmed')", id).n,
      toShip: get("SELECT COUNT(*) n FROM shipments WHERE seller_id=? AND status='packed'", id).n,
      lowStock: get('SELECT COUNT(*) n FROM variants v JOIN products p ON p.id=v.product_id WHERE p.seller_id=? AND v.stock-v.reserved<=v.reorder_level AND p.product_type=\'physical\'', id).n,
      openReturns: get("SELECT COUNT(*) n FROM returns r JOIN order_items i ON i.id=r.order_item_id WHERE i.seller_id=? AND r.status NOT IN ('refunded','rejected','exchanged')", id).n,
      unanswered: get('SELECT COUNT(*) n FROM questions q JOIN products p ON p.id=q.product_id WHERE p.seller_id=? AND q.answer IS NULL', id).n,
    },
    sales30: get("SELECT COALESCE(SUM(i.price*i.qty),0) gross, COUNT(DISTINCT i.order_id) orders FROM order_items i JOIN shipments s ON s.id=i.shipment_id WHERE i.seller_id=? AND s.status NOT IN ('cancelled','pending') AND s.updated_at>?", id, now() - 30 * DAY),
    payouts: get("SELECT COALESCE(SUM(CASE WHEN status='scheduled' THEN net END),0) due, COALESCE(SUM(CASE WHEN status='paid' THEN net END),0) paid FROM payouts WHERE seller_id=?", id),
  });
});
seller.get('/products', (req, res) => {
  res.json(all('SELECT p.*, c.name cat FROM products p JOIN categories c ON c.id=p.category_id WHERE p.seller_id=? ORDER BY p.id DESC', req.user.id).map((p) => ({
    ...p, images: J(p.images_json, []), attributes: J(p.attributes_json, {}),
    variants: all('SELECT * FROM variants WHERE product_id=?', p.id).map((v) => ({ ...v, options: J(v.options_json, {}), available: L.available(v) })),
  })));
});
// create or update a product. Any category works: attributes follow the category's schema.
seller.post('/products', (req, res) => {
  approvedSeller(req);
  const b = req.body || {};
  const cat = get('SELECT * FROM categories WHERE id=?', +b.categoryId);
  if (!cat) fail(400, 'Choose a category');
  if (get('SELECT 1 FROM categories WHERE parent_id=?', cat.id)) fail(400, 'Choose a sub-category (the most specific one)');
  if (!b.title || !b.brand) fail(400, 'Title and brand are required');
  const variants = (b.variants || []).filter((v) => v.price > 0);
  if (!variants.length) fail(400, 'Add at least one variant with a price');
  for (const v of variants) if (+v.price > +v.mrp) fail(400, 'Selling price cannot be more than MRP');
  const attrs = {};
  for (const a of J(cat.attributes_json, [])) if (b.attributes && b.attributes[a.key] != null) attrs[a.key] = String(b.attributes[a.key]);
  const images = (b.images || []).filter(Boolean).slice(0, 8);
  const pid = tx(() => {
    let id = +b.id;
    if (id) {
      const p = get('SELECT * FROM products WHERE id=? AND seller_id=?', id, req.user.id);
      if (!p) fail(404, 'Product not found');
      // edits to an active listing go back to admin approval
      run("UPDATE products SET category_id=?, title=?, brand=?, description=?, highlights_json=?, attributes_json=?, images_json=?, warranty=?, max_per_order=?, status='pending' WHERE id=?",
        cat.id, b.title, b.brand, b.description || '', JSON.stringify(b.highlights || []), JSON.stringify(attrs), JSON.stringify(images.length ? images : J(p.images_json, [])), b.warranty || null, +b.maxPerOrder || 5, id);
    } else {
      id = Number(run(`INSERT INTO products (seller_id,category_id,title,slug,brand,description,highlights_json,attributes_json,images_json,product_type,warranty,max_per_order,status,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'pending', ?)`, req.user.id, cat.id, b.title, slugify(b.title) + '-' + Date.now().toString(36), b.brand, b.description || '',
        JSON.stringify(b.highlights || []), JSON.stringify(attrs), JSON.stringify(images.length ? images : ['/img/placeholder.svg']), cat.product_type, b.warranty || null, +b.maxPerOrder || 5, now()).lastInsertRowid);
    }
    run('UPDATE products SET country_of_origin=?, manufacturer=? WHERE id=?', String(b.origin || 'India').slice(0, 60), b.manufacturer ? String(b.manufacturer).slice(0, 200) : null, id);
    for (const v of variants) {
      if (v.id) {
        const old = get('SELECT * FROM variants WHERE id=? AND product_id=?', +v.id, id);
        if (!old) continue;
        if (old.price !== +v.price) run('INSERT INTO price_history VALUES (?,?,?)', old.id, +v.price, now());
        run('UPDATE variants SET options_json=?, mrp=?, price=?, reorder_level=? WHERE id=?', JSON.stringify(v.options || {}), +v.mrp, +v.price, +v.reorder_level || 5, old.id);
        if (+v.stock !== old.stock && v.stock != null) L.moveStock(old.id, +v.stock - old.stock, 'adjustment', 'seller');
      } else {
        const vid = Number(run('INSERT INTO variants (product_id,sku,options_json,mrp,price,stock,reorder_level) VALUES (?,?,?,?,?,0,?)',
          id, v.sku || `US-${id}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`, JSON.stringify(v.options || {}), +v.mrp, +v.price, +v.reorder_level || 5).lastInsertRowid);
        run('INSERT INTO price_history VALUES (?,?,?)', vid, +v.price, now());
        if (+v.stock > 0) L.moveStock(vid, +v.stock, 'initial', 'seller');
      }
    }
    return id;
  });
  log(req.user, b.id ? 'product.update' : 'product.create', 'product', pid);
  res.json({ id: pid, status: 'pending', message: 'Saved. It will go live after admin approval.' });
});
seller.patch('/variants/:id/stock', (req, res) => {
  const v = get('SELECT v.* FROM variants v JOIN products p ON p.id=v.product_id WHERE v.id=? AND p.seller_id=?', +req.params.id, req.user.id);
  if (!v) fail(404, 'Not found');
  const to = Math.max(0, Math.floor(+req.body.stock));
  if (to !== v.stock) L.moveStock(v.id, to - v.stock, 'adjustment', 'seller');
  log(req.user, 'stock.set', 'variant', v.id, { from: v.stock, to });
  res.json({ ok: true, stock: to });
});
seller.get('/orders', (req, res) => {
  const st = req.query.status;
  res.json(all(`SELECT s.*, o.payment_method, o.created_at placed_at, o.address_json, o.fraud_hold FROM shipments s JOIN orders o ON o.id=s.order_id
      WHERE s.seller_id=? AND s.status<>'pending' ${st ? 'AND s.status=?' : ''} ORDER BY s.id DESC LIMIT 200`, ...(st ? [req.user.id, st] : [req.user.id]))
    .map((s) => { const a = J(s.address_json, {}); return { ...s, address_json: undefined, ship_to: `${a.name}, ${a.city} ${a.pincode}`, phone: maskPhone(a.phone),
      items: all('SELECT title, options_json, qty, price, image FROM order_items WHERE shipment_id=?', s.id).map((i) => ({ ...i, options: J(i.options_json, {}) })) }; }));
});
// sellers may move a shipment up to "shipped"; after that only delivery partners update it
seller.post('/shipments/:id/status', (req, res) => {
  const s = get('SELECT s.*, o.fraud_hold FROM shipments s JOIN orders o ON o.id=s.order_id WHERE s.id=? AND s.seller_id=?', +req.params.id, req.user.id);
  if (!s) fail(404, 'Shipment not found');
  const to = req.body.status;
  if (!['confirmed', 'packed', 'shipped', 'cancelled'].includes(to)) fail(403, 'Sellers can only confirm, pack, ship or cancel');
  if (s.fraud_hold && to !== 'cancelled') fail(400, 'This order is on hold for review by the UniStore team');
  res.json(L.setShipmentStatus(s.id, to, req.user, req.body.note || ''));
});
seller.get('/shipments/:id/label', (req, res) => {
  const s = get('SELECT s.*, o.address_json, o.payment_method, o.total FROM shipments s JOIN orders o ON o.id=s.order_id WHERE s.id=? AND s.seller_id=?', +req.params.id, req.user.id);
  if (!s || !s.awb) fail(400, 'Label is available after the shipment is marked shipped');
  res.json({ awb: s.awb, courier: s.courier, to: J(s.address_json, {}), cod: s.payment_method === 'cod' ? s.total : 0, order: s.order_id,
    items: all('SELECT title, qty FROM order_items WHERE shipment_id=?', s.id) });
});
seller.get('/returns', (req, res) => res.json(all(`SELECT r.*, i.title, i.order_id, i.qty FROM returns r JOIN order_items i ON i.id=r.order_item_id WHERE i.seller_id=? ORDER BY r.id DESC`, req.user.id)));
seller.get('/payouts', (req, res) => res.json(all('SELECT * FROM payouts WHERE seller_id=? ORDER BY id DESC', req.user.id)));
seller.get('/questions', (req, res) => res.json(all('SELECT q.*, p.title FROM questions q JOIN products p ON p.id=q.product_id WHERE p.seller_id=? ORDER BY q.answer IS NOT NULL, q.at DESC', req.user.id)));
seller.post('/questions/:id/answer', (req, res) => {
  const q = get('SELECT q.* FROM questions q JOIN products p ON p.id=q.product_id WHERE q.id=? AND p.seller_id=?', +req.params.id, req.user.id);
  if (!q) fail(404, 'Not found');
  run('UPDATE questions SET answer=?, answered_by=? WHERE id=?', String(req.body.answer || '').slice(0, 1000), req.user.id, q.id);
  res.json({ ok: true });
});
seller.get('/reviews', (req, res) => res.json(all("SELECT r.*, p.title FROM reviews r JOIN products p ON p.id=r.product_id WHERE p.seller_id=? AND r.status='published' ORDER BY r.id DESC LIMIT 100", req.user.id)));

// ======================= DELIVERY PARTNER =======================
const delivery = express.Router();
delivery.use(need('delivery'));
delivery.get('/tasks', (req, res) => {
  const rows = all(`SELECT s.*, o.address_json, o.payment_method, o.total, o.payment_status FROM shipments s JOIN orders o ON o.id=s.order_id
     WHERE s.delivery_partner_id=? AND s.status IN ('shipped','out_for_delivery','delivery_failed') ORDER BY s.status DESC, s.id`, req.user.id);
  // route order: group by pincode, nearest-first by pincode distance from the hub (simple heuristic)
  const tasks = rows.map((s) => { const a = J(s.address_json, {}); return { id: s.id, order_id: s.order_id, status: s.status, attempts: s.attempts,
    address: a, collect: s.payment_method === 'cod' && s.payment_status !== 'paid' ? s.total : 0, // never show item prices, only cash to collect
    items: all('SELECT title, qty FROM order_items WHERE shipment_id=?', s.id).map((i) => ({ title: i.title, qty: i.qty })) }; })
    .sort((a, b) => Math.abs(+a.address.pincode - 400001) - Math.abs(+b.address.pincode - 400001));
  const pickups = all(`SELECT r.id, r.status, i.title, i.qty, o.address_json, o.id order_id FROM returns r JOIN order_items i ON i.id=r.order_item_id JOIN orders o ON o.id=i.order_id
     WHERE r.status='pickup_scheduled'`).map((p) => ({ ...p, address: J(p.address_json, {}), address_json: undefined }));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const done = all("SELECT s.id, s.order_id, o.payment_method, o.total FROM shipments s JOIN orders o ON o.id=s.order_id WHERE s.delivery_partner_id=? AND s.status='delivered' AND s.delivered_at>=?", req.user.id, today.getTime());
  res.json({ tasks, pickups, delivered: done.length, cashCollected: money(done.filter((d) => d.payment_method === 'cod').reduce((a, d) => a + d.total, 0)) });
});
delivery.post('/shipments/:id/status', (req, res) => {
  const s = get('SELECT * FROM shipments WHERE id=? AND delivery_partner_id=?', +req.params.id, req.user.id);
  if (!s) fail(404, 'This delivery is not assigned to you');
  const to = req.body.status;
  if (!['out_for_delivery', 'delivered', 'delivery_failed'].includes(to)) fail(403, 'Not allowed');
  if (to === 'delivered') {
    if (String(req.body.otp || '') !== String(s.delivery_otp)) fail(400, 'Wrong delivery OTP. Ask the customer for the 4-digit code from WhatsApp.');
    if (!req.body.photo) fail(400, 'Take a proof-of-delivery photo');
    run('UPDATE shipments SET proof_photo=? WHERE id=?', String(req.body.photo).slice(0, 200000), s.id);
  }
  if (to === 'delivery_failed' && !req.body.note) fail(400, 'Choose why the delivery failed');
  res.json(L.setShipmentStatus(s.id, to, req.user, req.body.note || ''));
});
delivery.post('/returns/:id/picked', (req, res) => {
  const r = get("SELECT * FROM returns WHERE id=? AND status='pickup_scheduled'", +req.params.id);
  if (!r) fail(404, 'Pickup not found');
  run("UPDATE returns SET status='picked', updated_at=? WHERE id=?", now(), r.id);
  const it = get('SELECT * FROM order_items WHERE id=?', r.order_item_id);
  notify.orderStatus(get('SELECT * FROM orders WHERE id=?', it.order_id), 'return_picked');
  res.json({ ok: true });
});

// ======================= SUPPORT (admin may use too) =======================
const support = express.Router();
support.use(need('support', 'admin'));
support.get('/tickets', (req, res) => {
  const st = req.query.status || 'open';
  res.json(all(`SELECT t.*, u.name, u.phone FROM tickets t JOIN users u ON u.id=t.user_id WHERE (?='all' OR t.status=?) ORDER BY t.priority='high' DESC, t.sla_due`, st, st)
    .map((t) => ({ ...t, phone: maskPhone(t.phone), breached: t.status === 'open' && t.sla_due < now(),
      messages: all('SELECT m.*, u.name, u.role FROM ticket_messages m JOIN users u ON u.id=m.from_user WHERE ticket_id=? ORDER BY at', t.id) })));
});
support.post('/tickets/:id/reply', (req, res) => {
  const t = get('SELECT * FROM tickets WHERE id=?', +req.params.id);
  if (!t) fail(404, 'Not found');
  run('INSERT INTO ticket_messages (ticket_id,from_user,body,internal,at) VALUES (?,?,?,?,?)', t.id, req.user.id, String(req.body.body || ''), req.body.internal ? 1 : 0, now());
  run('UPDATE tickets SET status=?, assigned_to=?, updated_at=? WHERE id=?', req.body.close ? 'closed' : 'pending_customer', req.user.id, now(), t.id);
  if (!req.body.internal) notify.send('ticket.reply', t.user_id, notify.msg('ticket.reply', { ticket: t.id, body: req.body.body }));
  log(req.user, 'ticket.reply', 'ticket', t.id);
  res.json({ ok: true });
});
support.get('/orders/:id', (req, res) => {
  const o = get('SELECT * FROM orders WHERE id=?', +req.params.id);
  if (!o) fail(404, 'Order not found');
  const v = shop.orderView(o, req.user);
  v.customer = get('SELECT id, name, phone, email FROM users WHERE id=?', o.user_id);
  if (req.user.role !== 'admin') v.customer.phone = maskPhone(v.customer.phone);
  res.json(v);
});
support.get('/customers', (req, res) => {
  const q = `%${req.query.q || ''}%`;
  res.json(all("SELECT id, name, email, phone, created_at FROM users WHERE role='customer' AND (name LIKE ? OR email LIKE ? OR phone LIKE ?) LIMIT 30", q, q, q)
    .map((u) => ({ ...u, phone: req.user.role === 'admin' ? u.phone : maskPhone(u.phone), orders: all('SELECT id, total, status, created_at FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 10', u.id) })));
});
support.get('/returns', (req, res) => res.json(all(`SELECT r.*, i.title, i.order_id, i.image, u.name FROM returns r JOIN order_items i ON i.id=r.order_item_id JOIN users u ON u.id=r.user_id ORDER BY r.status='requested' DESC, r.id DESC LIMIT 200`)));
// return flow: requested → pickup_scheduled → picked → (quality check) refunded | exchanged | rejected
support.post('/returns/:id/:action', (req, res) => {
  const r = get('SELECT * FROM returns WHERE id=?', +req.params.id);
  if (!r) fail(404, 'Not found');
  const it = get('SELECT * FROM order_items WHERE id=?', r.order_item_id);
  const order = get('SELECT * FROM orders WHERE id=?', it.order_id);
  const a = req.params.action;
  if (a === 'approve' && r.status === 'requested') run("UPDATE returns SET status='pickup_scheduled', updated_at=? WHERE id=?", now(), r.id);
  else if (a === 'reject' && ['requested', 'picked'].includes(r.status)) {
    run("UPDATE returns SET status='rejected', updated_at=? WHERE id=?", now(), r.id);
    run("UPDATE order_items SET return_status='rejected' WHERE id=?", it.id);
    notify.send('return.rejected', r.user_id, notify.msg('return.rejected', { order: it.order_id, note: req.body.note }));
  } else if (a === 'complete' && r.status === 'picked') {
    if (req.user.role === 'support' && r.amount > SUPPORT_REFUND_LIMIT) fail(403, `Refunds above ₹${SUPPORT_REFUND_LIMIT} need admin approval`);
    L.moveStock(it.variant_id, it.qty, 'return', `return:${r.id}`);
    if (r.type === 'exchange') {
      L.moveStock(r.exchange_variant_id, -it.qty, 'exchange', `return:${r.id}`);
      run("UPDATE returns SET status='exchanged', updated_at=? WHERE id=?", now(), r.id);
      notify.send('return.exchanged', r.user_id, notify.msg('return.exchanged', { order: it.order_id }));
    } else {
      run("UPDATE returns SET status='refunded', updated_at=? WHERE id=?", now(), r.id);
      L.issueRefund(order, r.amount, r.refund_method === 'wallet' ? 'wallet' : 'original', r.id, 'Return');
    }
    run("UPDATE order_items SET return_status=? WHERE id=?", r.type === 'exchange' ? 'exchanged' : 'refunded', it.id);
    run("UPDATE payouts SET status='reversed' WHERE shipment_id=? AND status='scheduled'", it.shipment_id);
  } else fail(400, `Cannot ${a} a return that is ${r.status}`);
  log(req.user, 'return.' + a, 'return', r.id);
  res.json(get('SELECT * FROM returns WHERE id=?', r.id));
});
support.post('/orders/:id/refund', (req, res) => {
  const o = get('SELECT * FROM orders WHERE id=?', +req.params.id);
  if (!o) fail(404, 'Not found');
  const amount = money(+req.body.amount);
  const refunded = get('SELECT COALESCE(SUM(amount),0) s FROM refunds WHERE order_id=?', o.id).s;
  if (!(amount > 0) || amount + refunded > o.total) fail(400, 'Invalid refund amount');
  if (req.user.role === 'support' && amount > SUPPORT_REFUND_LIMIT) fail(403, `Refunds above ₹${SUPPORT_REFUND_LIMIT} need admin approval`);
  L.issueRefund(o, amount, req.body.method === 'wallet' ? 'wallet' : 'original', null, req.body.note || 'Goodwill refund');
  log(req.user, 'refund', 'order', o.id, { amount });
  res.json({ ok: true });
});

// ======================= ADMIN =======================
const admin = express.Router();
admin.use(need('admin'));
admin.get('/stats', (req, res) => {
  const since = now() - 30 * DAY;
  const orders = all("SELECT * FROM orders WHERE created_at>? AND status NOT IN ('pending_payment','payment_failed')", since);
  const gmv = orders.reduce((a, o) => a + o.total, 0);
  const visitors = get('SELECT COUNT(DISTINCT user_id) n FROM product_views WHERE viewed_at>?', since).n;
  const carts = get('SELECT COUNT(DISTINCT user_id) n FROM cart_items').n;
  const delivered = all('SELECT id FROM order_items').length;
  const returns = get('SELECT COUNT(*) n FROM returns').n;
  const byDay = {};
  for (const o of orders) { const d = new Date(o.created_at).toISOString().slice(0, 10); byDay[d] = (byDay[d] || 0) + o.total; }
  res.json({
    gmv: money(gmv), orders: orders.length, aov: orders.length ? money(gmv / orders.length) : 0,
    conversion: visitors ? Math.round((new Set(orders.map((o) => o.user_id)).size / visitors) * 1000) / 10 : 0,
    cartAbandonment: carts + orders.length ? Math.round((carts / (carts + new Set(orders.map((o) => o.user_id)).size)) * 1000) / 10 : 0,
    returnRate: delivered ? Math.round((returns / delivered) * 1000) / 10 : 0,
    byStatus: all('SELECT status, COUNT(*) n FROM orders GROUP BY status'),
    byDay: Object.entries(byDay).sort().map(([d, v]) => ({ d, v: money(v) })),
    topProducts: all('SELECT p.id, p.title, p.sold_count FROM products p ORDER BY p.sold_count DESC LIMIT 8'),
    nps: get("SELECT ROUND(100.0*(SUM(nps>=9)-SUM(nps<=6))/COUNT(*)) score, COUNT(*) n FROM order_feedback WHERE nps IS NOT NULL"),
    pending: {
      sellers: get("SELECT COUNT(*) n FROM sellers WHERE kyc_status='pending'").n,
      products: get("SELECT COUNT(*) n FROM products WHERE status='pending'").n,
      reviews: get("SELECT COUNT(*) n FROM reviews WHERE status='flagged'").n,
      fraud: get("SELECT COUNT(*) n FROM orders WHERE fraud_hold=1 AND status='placed'").n,
      tickets: get("SELECT COUNT(*) n FROM tickets WHERE status='open'").n,
    },
  });
});
admin.get('/sellers', (req, res) => res.json(all('SELECT s.*, u.name, u.email, u.phone FROM sellers s JOIN users u ON u.id=s.user_id ORDER BY s.kyc_status=\'pending\' DESC')));
admin.post('/sellers/:id/:decision', (req, res) => {
  const d = req.params.decision === 'approve' ? 'approved' : 'rejected';
  run('UPDATE sellers SET kyc_status=? WHERE user_id=?', d, +req.params.id);
  notify.send('seller.kyc', +req.params.id, d === 'approved' ? notify.msg('seller.kyc.approved') : notify.msg('seller.kyc.rejected', { note: req.body.note }));
  log(req.user, 'seller.' + d, 'seller', req.params.id);
  res.json({ ok: true });
});
admin.get('/products', (req, res) => res.json(all(`SELECT p.*, c.name cat, s.store_name FROM products p JOIN categories c ON c.id=p.category_id LEFT JOIN sellers s ON s.user_id=p.seller_id
  WHERE (?='' OR p.status=?) ORDER BY p.status='pending' DESC, p.id DESC`, req.query.status || '', req.query.status || '')
  .map((p) => ({ ...p, images: J(p.images_json, []), variants: all('SELECT * FROM variants WHERE product_id=?', p.id).map((v) => ({ ...v, options: J(v.options_json, {}) })) }))));
admin.post('/products/:id/:decision', (req, res) => {
  const map = { approve: 'active', reject: 'rejected', hide: 'hidden' };
  const st = map[req.params.decision];
  if (!st) fail(400, 'Unknown action');
  const p = get('SELECT * FROM products WHERE id=?', +req.params.id);
  run('UPDATE products SET status=?, boost=COALESCE(?, boost) WHERE id=?', st, req.body.boost ?? null, p.id);
  notify.send('product.review', p.seller_id, st === 'active' ? notify.msg('product.approved', { title: p.title, link: `${require('./util').cfg.appUrl}/#/p/${p.slug}` }) : notify.msg('product.rejected', { title: p.title, status: st, note: req.body.note }));
  log(req.user, 'product.' + req.params.decision, 'product', p.id);
  res.json({ ok: true });
});
admin.get('/users', (req, res) => res.json(all('SELECT id, name, email, phone, role, status, created_at FROM users ORDER BY role, id')));
admin.patch('/users/:id', (req, res) => {
  const { role, status } = req.body || {};
  if (+req.params.id === req.user.id) fail(400, 'You cannot change your own role or status');
  if (role && !['customer', 'seller', 'delivery', 'support', 'admin'].includes(role)) fail(400, 'Unknown role');
  run('UPDATE users SET role=COALESCE(?,role), status=COALESCE(?,status) WHERE id=?', role || null, status || null, +req.params.id);
  log(req.user, 'user.update', 'user', req.params.id, { role, status });
  res.json({ ok: true });
});
admin.get('/orders', (req, res) => res.json(all(`SELECT o.*, u.name FROM orders o JOIN users u ON u.id=o.user_id WHERE (?='' OR o.status=?) AND (?=0 OR o.fraud_hold=1) ORDER BY o.id DESC LIMIT 300`,
  req.query.status || '', req.query.status || '', req.query.fraud ? 1 : 0)));
admin.post('/orders/:id/release', (req, res) => {
  run('UPDATE orders SET fraud_hold=0 WHERE id=?', +req.params.id);
  for (const s of all("SELECT id FROM shipments WHERE order_id=? AND status='placed'", +req.params.id)) L.setShipmentStatus(s.id, 'confirmed', req.user, 'Released after review');
  res.json({ ok: true });
});
admin.post('/shipments/:id/status', (req, res) => res.json(L.setShipmentStatus(+req.params.id, req.body.status, req.user, req.body.note || 'Admin override')));
admin.get('/categories', (req, res) => res.json(all('SELECT * FROM categories ORDER BY parent_id, name').map((c) => ({ ...c, attributes: J(c.attributes_json, []), axes: J(c.variant_axes_json, []) }))));
// add any new category (with its own fields) without code changes
admin.post('/categories', (req, res) => {
  const b = req.body || {};
  if (!b.name) fail(400, 'Name required');
  const vals = [b.parent_id || null, b.name, slugify(b.name), b.icon || '🏷️', JSON.stringify(b.attributes || []), JSON.stringify(b.axes || []), +b.return_days || 0, +b.gst_rate || 18, +b.commission_pct || 10, b.product_type || 'physical'];
  if (b.id) run('UPDATE categories SET parent_id=?, name=?, slug=?, icon=?, attributes_json=?, variant_axes_json=?, return_days=?, gst_rate=?, commission_pct=?, product_type=? WHERE id=?', ...vals, +b.id);
  else run('INSERT INTO categories (parent_id,name,slug,icon,attributes_json,variant_axes_json,return_days,gst_rate,commission_pct,product_type) VALUES (?,?,?,?,?,?,?,?,?,?)', ...vals);
  res.json({ ok: true });
});
admin.get('/coupons', (req, res) => res.json(all('SELECT * FROM coupons ORDER BY active DESC, ends_at DESC')));
admin.post('/coupons', (req, res) => {
  const b = req.body || {};
  if (!b.code || !['percent', 'flat', 'freeship', 'bxgy'].includes(b.type)) fail(400, 'Code and type are required');
  run(`INSERT OR REPLACE INTO coupons (code,description,type,value,max_discount,min_cart,starts_at,ends_at,usage_limit,per_user_limit,category_id,first_order_only,active)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, b.code.toUpperCase(), b.description || '', b.type, +b.value || 0, b.max_discount ? +b.max_discount : null, +b.min_cart || 0,
    b.starts_at ? +new Date(b.starts_at) : now(), b.ends_at ? +new Date(b.ends_at) : now() + 30 * DAY, +b.usage_limit || 1000, +b.per_user_limit || 1, b.category_id || null, b.first_order_only ? 1 : 0, b.active === false ? 0 : 1);
  res.json({ ok: true });
});
admin.get('/flash-sales', (req, res) => res.json(all('SELECT f.*, p.title, v.price FROM flash_sales f JOIN variants v ON v.id=f.variant_id JOIN products p ON p.id=v.product_id ORDER BY f.ends_at DESC')));
admin.post('/flash-sales', (req, res) => {
  const b = req.body || {};
  run('INSERT INTO flash_sales (variant_id,sale_price,qty_limit,starts_at,ends_at) VALUES (?,?,?,?,?)', +b.variant_id, +b.sale_price, +b.qty_limit || 50, b.starts_at ? +new Date(b.starts_at) : now(), b.ends_at ? +new Date(b.ends_at) : now() + DAY);
  res.json({ ok: true });
});
admin.get('/banners', (req, res) => res.json(all('SELECT * FROM banners')));
admin.post('/banners', (req, res) => {
  const b = req.body || {};
  if (b.id) run('UPDATE banners SET title=?, subtitle=?, link=?, color=?, active=? WHERE id=?', b.title, b.subtitle, b.link, b.color, b.active ? 1 : 0, +b.id);
  else run('INSERT INTO banners (title,subtitle,link,color) VALUES (?,?,?,?)', b.title, b.subtitle, b.link, b.color || '#2563eb');
  res.json({ ok: true });
});
admin.get('/reviews', (req, res) => res.json(all("SELECT r.*, p.title product, u.name FROM reviews r JOIN products p ON p.id=r.product_id JOIN users u ON u.id=r.user_id WHERE r.status IN ('flagged','hidden') ORDER BY r.id DESC")));
admin.post('/reviews/:id/:decision', (req, res) => {
  const st = req.params.decision === 'publish' ? 'published' : 'hidden';
  run('UPDATE reviews SET status=? WHERE id=?', st, +req.params.id);
  shop.recomputeRating(get('SELECT product_id FROM reviews WHERE id=?', +req.params.id).product_id);
  res.json({ ok: true });
});
admin.get('/notifications', (req, res) => res.json(all('SELECT n.*, u.name FROM notifications n LEFT JOIN users u ON u.id=n.user_id ORDER BY n.id DESC LIMIT 300')));
// store records and logs (see tracking.js)
admin.get('/logs/summary', (req, res) => res.json(require('./tracking').summary(Math.min(90, Math.max(1, +req.query.days || 7)))));
admin.get('/logs/:kind.csv', (req, res) => {
  const t = require('./tracking'); const rows = t.query(req.params.kind, req.query, 50000);
  if (!rows) return res.status(404).json({ error: 'Unknown log' });
  res.set({ 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="unistore-${req.params.kind}-${new Date().toISOString().slice(0, 10)}.csv"` }).send(t.csv(rows));
});
admin.get('/logs/:kind', (req, res) => { const rows = require('./tracking').query(req.params.kind, req.query); rows ? res.json(rows) : res.status(404).json({ error: 'Unknown log' }); });
admin.get('/activity', (req, res) => res.json(all('SELECT a.*, u.name FROM activity_log a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 300')));
admin.get('/feedback', (req, res) => res.json(all('SELECT f.*, u.name FROM order_feedback f JOIN users u ON u.id=f.user_id ORDER BY at DESC LIMIT 200')));
admin.post('/payouts/run', (req, res) => {
  const n = run("UPDATE payouts SET status='paid' WHERE status='scheduled' AND due_at<=?", now()).changes;
  res.json({ paid: n });
});
admin.post('/jobs/run', async (req, res) => res.json(await require('./jobs').runAll()));

module.exports = { seller, delivery, support, admin };
