// Core business rules: pricing, delivery estimate, coupons, stock, order status machine.
const { all, get, run, now, J, log } = require('./db');
const { cfg, money, fail, otp } = require('./util');
const notify = require('./notify');
const india = require('./india');

const DAY = 864e5;
const CUTOFF_HOUR = 14; // orders after 2 PM ship a day later

// ---------- delivery estimate ----------
// Every valid Indian PIN code is served (see india.js). Days = seller handling + courier days by distance from the
// seller's pickup PIN + 1 after 2 PM. A row in the pincodes table overrides one PIN's city, courier days and COD.
const override = (pin) => get('SELECT * FROM pincodes WHERE pincode=?', String(pin || ''));
const sellerPin = (sellerId) => (get('SELECT pickup_pincode FROM sellers WHERE user_id=?', sellerId) || {}).pickup_pincode || india.HUB_PIN;
const serviceable = (pin) => !!india.info(pin);
const codOk = (pin) => { const o = override(pin); return o ? !!o.cod_ok : !!(india.info(pin) || {}).cod; };
const zoneOf = (pin) => (override(pin) || {}).zone || (india.info(pin) || {}).zone;
const placeOf = (pin) => (override(pin) || {}).city || (india.info(pin) || {}).state || '';

function deliveryEstimate(pincode, handlingDays = 1, productType = 'physical', fromPin) {
  if (productType === 'digital') return { ok: true, instant: true, text: 'Instant delivery by email', days: 0 };
  pincode = String(pincode || '').trim();
  if (!pincode) return { ok: false, text: 'Enter pincode to check delivery' };
  const where = india.info(pincode);
  if (!where) return { ok: false, text: `${pincode} is not a valid Indian PIN code. Please check it.` };
  const o = override(pincode);
  const transit = o && o.courier_days > 0 ? o.courier_days : india.transitDays(fromPin || india.HUB_PIN, pincode);
  let days = handlingDays + transit + (new Date().getHours() >= CUTOFF_HOUR ? 1 : 0);
  if (productType === 'service') days = 1;
  const at = new Date(Date.now() + days * DAY);
  return { ok: true, days, at: at.getTime(), city: (o && o.city) || null, state: where.state, place: (o && o.city) || where.state,
    zone: (o && o.zone) || where.zone, cod: o ? !!o.cod_ok : where.cod, remote: where.remote,
    text: (productType === 'service' ? 'Visit by ' : 'Delivery by ') + at.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) };
}

// ---------- prices ----------
function activeFlash(variantId) {
  return get('SELECT * FROM flash_sales WHERE variant_id=? AND starts_at<=? AND ends_at>? AND sold<qty_limit', variantId, now(), now());
}
function effectivePrice(v) {
  const f = activeFlash(v.id);
  return f ? { price: f.sale_price, flash: { ends_at: f.ends_at, left: f.qty_limit - f.sold } } : { price: v.price, flash: null };
}
const available = (v) => Math.max(0, v.stock - v.reserved);
const discountPct = (mrp, price) => (mrp > price ? Math.round(((mrp - price) / mrp) * 100) : 0);

// ---------- cart ----------
function cartLines(userId, includeSaved = false) {
  return all(`SELECT c.*, v.sku, v.options_json, v.mrp, v.price AS list_price, v.stock, v.reserved, v.handling_days, v.id AS vid,
      p.id AS product_id, p.title, p.slug, p.images_json, p.max_per_order, p.product_type, p.seller_id, p.status AS pstatus,
      cat.id AS category_id, cat.parent_id AS category_parent, cat.gst_rate, cat.return_days
    FROM cart_items c JOIN variants v ON v.id=c.variant_id JOIN products p ON p.id=v.product_id JOIN categories cat ON cat.id=p.category_id
    WHERE c.user_id=? ${includeSaved ? '' : 'AND c.saved_for_later=0'} ORDER BY c.added_at DESC`, userId).map((l) => {
    const { price, flash } = effectivePrice({ id: l.vid, price: l.list_price });
    const avail = available(l);
    return { ...l, options: J(l.options_json, {}), image: J(l.images_json, [])[0], price, flash, available: avail,
      maxQty: Math.min(avail, l.max_per_order), priceChanged: l.price_at_add != null && l.price_at_add !== price,
      oldPrice: l.price_at_add, outOfStock: avail <= 0 || l.pstatus !== 'active' };
  });
}

function validateCoupon(code, userId, lines, subtotal) {
  const c = get('SELECT * FROM coupons WHERE code=? AND active=1', String(code).toUpperCase());
  if (!c) return { error: 'Invalid coupon code' };
  if (now() < c.starts_at || now() > c.ends_at) return { error: 'This coupon has expired' };
  if (c.used_count >= c.usage_limit) return { error: 'This coupon has reached its limit' };
  if (c.user_id && c.user_id !== userId) return { error: 'This coupon is not for your account' };
  const mine = get('SELECT COUNT(*) n FROM coupon_uses WHERE code=? AND user_id=?', c.code, userId).n;
  if (mine >= c.per_user_limit) return { error: 'You have already used this coupon' };
  if (c.first_order_only && get("SELECT COUNT(*) n FROM orders WHERE user_id=? AND payment_status IN ('paid','cod')", userId).n > 0)
    return { error: 'Valid on your first order only' };
  const eligible = c.category_id ? lines.filter((l) => l.category_id === c.category_id || l.category_parent === c.category_id) : lines;
  const base = eligible.reduce((s, l) => s + l.price * l.qty, 0);
  if (!eligible.length) return { error: 'No items in your cart are eligible for this coupon' };
  if (subtotal < c.min_cart) return { error: `Add ₹${money(c.min_cart - subtotal)} more to use this coupon` };
  let discount = 0, freeShip = false;
  if (c.type === 'percent') discount = Math.min(base * c.value / 100, c.max_discount || Infinity);
  if (c.type === 'flat') discount = Math.min(c.value, base);
  if (c.type === 'freeship') freeShip = true;
  if (c.type === 'bxgy') {
    const units = eligible.flatMap((l) => Array(l.qty).fill(l.price)).sort((a, b) => a - b);
    const free = Math.floor(units.length / 3);
    if (!free) return { error: 'Add 3 eligible items to get 1 free' };
    discount = units.slice(0, free).reduce((a, b) => a + b, 0);
  }
  return { coupon: c, discount: money(discount), freeShip };
}

// Total = items − discounts + delivery + COD fee; GST is included in item prices and shown separately.
function priceCart(userId, { coupon, paymentMethod, pointsToUse = 0, pincode } = {}) {
  const lines = cartLines(userId).filter((l) => !l.outOfStock);
  const subtotal = money(lines.reduce((s, l) => s + l.price * l.qty, 0));
  const mrpTotal = money(lines.reduce((s, l) => s + l.mrp * l.qty, 0));
  let couponRes = null, discount = 0, freeShip = false;
  if (coupon) {
    couponRes = validateCoupon(coupon, userId, lines, subtotal);
    if (!couponRes.error) { discount = couponRes.discount; freeShip = couponRes.freeShip; }
  }
  const allDigital = lines.length && lines.every((l) => l.product_type !== 'physical');
  const deliveryFee = (!lines.length || allDigital || freeShip || subtotal - discount >= cfg.freeDeliveryAbove) ? 0 : cfg.deliveryFee;
  const user = get('SELECT loyalty_points FROM users WHERE id=?', userId);
  const maxPoints = Math.floor((subtotal - discount) * 0.2); // points cover max 20% of order (1 point = ₹1)
  const pointsUsed = Math.max(0, Math.min(+pointsToUse || 0, user.loyalty_points, maxPoints));
  const beforeCod = subtotal - discount - pointsUsed + deliveryFee;
  const codAllowed = !allDigital && beforeCod <= cfg.codMax && (!pincode || codOk(pincode));
  const codFee = paymentMethod === 'cod' ? cfg.codFee : 0;
  const total = money(beforeCod + codFee);
  const gst = money(lines.reduce((s, l) => s + (l.price * l.qty) - (l.price * l.qty) / (1 + l.gst_rate / 100), 0));
  const toFree = deliveryFee ? money(cfg.freeDeliveryAbove - (subtotal - discount)) : 0;
  return { lines, subtotal, mrpTotal, savings: money(mrpTotal - subtotal + discount), discount, coupon: couponRes, deliveryFee, toFree,
    pointsUsed, pointsAvailable: user.loyalty_points, maxPoints, codAllowed, codFee, gst, total,
    pointsToEarn: Math.floor(total / 100), allDigital };
}

// ---------- stock ----------
function moveStock(variantId, delta, reason, ref) {
  run('UPDATE variants SET stock = stock + ? WHERE id=?', delta, variantId);
  run('INSERT INTO stock_moves (variant_id,delta,reason,ref,at) VALUES (?,?,?,?,?)', variantId, delta, reason, String(ref), now());
  require('./inventory').queue(variantId, delta, reason, ref); // queue for Auto Appy Inventory
  if (delta > 0) backInStock(variantId);
}
function backInStock(variantId) {
  const v = get('SELECT v.*, p.title, p.slug FROM variants v JOIN products p ON p.id=v.product_id WHERE v.id=?', variantId);
  if (!v || available(v) <= 0) return;
  for (const n of all('SELECT * FROM notify_me WHERE variant_id=? AND notified_at IS NULL', variantId)) {
    notify.send('stock.back', n.user_id, notify.msg('stock.back', { title: v.title, price: v.price, link: `${cfg.appUrl}/#/p/${v.slug}` }), { variant_id: variantId });
    run('UPDATE notify_me SET notified_at=? WHERE user_id=? AND variant_id=?', now(), n.user_id, variantId);
  }
}
function releaseReservations(orderId) {
  for (const r of all('SELECT * FROM reservations WHERE order_id=?', orderId)) run('UPDATE variants SET reserved = MAX(0, reserved - ?) WHERE id=?', r.qty, r.variant_id);
  run('DELETE FROM reservations WHERE order_id=?', orderId);
}

// ---------- order status machine ----------
// Shipment statuses move forward only. Order status = least-advanced active shipment.
const FLOW = ['placed', 'confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered'];
const ALLOWED = {
  placed: ['confirmed', 'cancelled'],
  confirmed: ['packed', 'cancelled'],
  packed: ['shipped', 'cancelled'],
  shipped: ['out_for_delivery', 'delivery_failed'],
  out_for_delivery: ['delivered', 'delivery_failed'],
  delivery_failed: ['out_for_delivery', 'rto'],
  delivered: [], cancelled: [], rto: [],
};

function recomputeOrder(orderId) {
  const ships = all('SELECT status FROM shipments WHERE order_id=?', orderId).map((s) => s.status);
  if (!ships.length) return;
  let status;
  if (ships.every((s) => s === 'cancelled')) status = 'cancelled';
  else {
    const act = ships.filter((s) => s !== 'cancelled');
    if (act.every((s) => s === 'rto')) status = 'rto';
    else if (act.includes('delivery_failed')) status = 'delivery_failed';
    else status = FLOW[Math.min(...act.map((s) => (FLOW.indexOf(s) < 0 ? 99 : FLOW.indexOf(s))))] || act[0];
  }
  run('UPDATE orders SET status=?, updated_at=? WHERE id=?', status, now(), orderId);
  return status;
}

function setShipmentStatus(shipmentId, to, user, note = '') {
  const s = get('SELECT * FROM shipments WHERE id=?', shipmentId);
  if (!s) fail(404, 'Shipment not found');
  if (!(ALLOWED[s.status] || []).includes(to)) fail(400, `Cannot change status from ${s.status} to ${to}`);
  const order = get('SELECT * FROM orders WHERE id=?', s.order_id);
  const extra = {};
  if (s.expected_at) extra.eta = new Date(s.expected_at).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  if (to === 'shipped') {
    const awb = 'AWB' + String(Date.now()).slice(-9) + s.id;
    run('UPDATE shipments SET awb=?, courier=? WHERE id=?', awb, 'UniStore Express', s.id);
    Object.assign(extra, { courier: 'UniStore Express', awb });
    // auto-assign delivery partner by zone
    const pin = J(order.address_json, {}).pincode;
    const zone = zoneOf(pin);
    const dp = all("SELECT id, zone FROM users WHERE role='delivery' AND status='active'").find((u) => (u.zone || '').split(',').includes(zone))
      || get("SELECT id FROM users WHERE role='delivery' AND status='active' LIMIT 1");
    if (dp) {
      run('UPDATE shipments SET delivery_partner_id=? WHERE id=?', dp.id, s.id);
      notify.send('delivery.assigned', dp.id, notify.msg('delivery.assigned', { order: order.id, city: J(order.address_json, {}).city, pin }), { order_id: order.id });
    }
  }
  if (to === 'out_for_delivery') {
    const code = otp(4);
    run('UPDATE shipments SET delivery_otp=? WHERE id=?', code, s.id);
    extra.otp = code;
  }
  if (to === 'delivery_failed') run('UPDATE shipments SET attempts = attempts + 1 WHERE id=?', s.id);
  if (to === 'delivered') {
    run('UPDATE shipments SET delivered_at=?, delivery_otp=NULL WHERE id=?', now(), s.id);
    if (order.payment_method === 'cod') run("UPDATE orders SET payment_status='paid' WHERE id=?", order.id);
    schedulePayout(s);
  }
  run('UPDATE shipments SET status=?, updated_at=? WHERE id=?', to, now(), s.id);
  run('INSERT INTO status_history (order_id,shipment_id,status,note,by_user,at) VALUES (?,?,?,?,?,?)', s.order_id, s.id, to, note, user ? user.id : null, now());
  log(user, 'shipment.' + to, 'shipment', s.id, { note });
  const before = order.status;
  const orderNow = recomputeOrder(s.order_id);
  // WhatsApp on every change of the order's status (and every delivery attempt problem)
  if (orderNow !== before || to === 'delivery_failed' || to === 'out_for_delivery') {
    const o2 = get('SELECT * FROM orders WHERE id=?', s.order_id);
    notify.orderStatus(o2, to === 'delivery_failed' || to === 'out_for_delivery' ? to : orderNow, { ...extra, note });
  }
  if (to === 'delivered' && orderNow === 'delivered') onDelivered(s.order_id);
  // auto RTO after 3 failed attempts
  if (to === 'delivery_failed' && s.attempts + 1 >= 3) setShipmentStatus(s.id, 'rto', null, 'Undelivered after 3 attempts');
  if (to === 'rto' || to === 'cancelled') restockShipment(s.id, to);
  if ((to === 'rto' || to === 'cancelled') && order.payment_status === 'paid') refundShipment(s.id, to);
  return get('SELECT * FROM shipments WHERE id=?', s.id);
}

function restockShipment(shipmentId, reason) {
  for (const it of all('SELECT * FROM order_items WHERE shipment_id=?', shipmentId)) moveStock(it.variant_id, it.qty, reason, `shipment:${shipmentId}`);
}

function refundShipment(shipmentId, reason) {
  const s = get('SELECT * FROM shipments WHERE id=?', shipmentId);
  const order = get('SELECT * FROM orders WHERE id=?', s.order_id);
  const items = all('SELECT * FROM order_items WHERE shipment_id=?', shipmentId);
  const itemsTotal = items.reduce((a, i) => a + i.price * i.qty, 0);
  const share = order.subtotal ? itemsTotal / order.subtotal : 1;
  const amount = money(Math.max(0, order.total - order.cod_fee) * share);
  issueRefund(order, amount, 'original', null, reason);
}

function issueRefund(order, amount, method, returnId, reason) {
  const m = order.payment_method === 'cod' && method === 'original' ? 'wallet' : method;
  if (m === 'wallet') run('UPDATE wallet SET balance = balance + ? WHERE user_id=?', amount, order.user_id);
  const ref = (m === 'wallet' ? 'WAL' : 'CFR') + Date.now();
  run("INSERT INTO refunds (order_id,return_id,amount,method,status,ref,created_at) VALUES (?,?,?,?, 'processed', ?, ?)", order.id, returnId, amount, m, ref, now());
  // NOTE: with live Cashfree keys, payments.js#refund calls the Cashfree refund API for method 'original'.
  if (m === 'original') require('./payments').refund(order, amount, ref).catch(() => {});
  notify.orderStatus(order, 'refunded', { amount, method: m === 'wallet' ? 'UniStore wallet (instant)' : 'original payment method (5-7 days)', note: reason });
}

function schedulePayout(s) {
  const items = all('SELECT oi.*, c.commission_pct FROM order_items oi JOIN products p ON p.id=oi.product_id JOIN categories c ON c.id=p.category_id WHERE oi.shipment_id=?', s.id);
  const gross = items.reduce((a, i) => a + i.price * i.qty, 0);
  const commission = items.reduce((a, i) => a + i.price * i.qty * i.commission_pct / 100, 0);
  const shipping = 40, gatewayFee = gross * 0.02;
  const returnDays = Math.max(0, ...items.map((i) => i.return_days));
  run('INSERT INTO payouts (seller_id,shipment_id,gross,commission,shipping,gateway_fee,net,due_at) VALUES (?,?,?,?,?,?,?,?)',
    s.seller_id, s.id, money(gross), money(commission), shipping, money(gatewayFee), money(gross - commission - shipping - gatewayFee), now() + (returnDays + 7) * DAY);
}

function onDelivered(orderId) {
  const o = get('SELECT * FROM orders WHERE id=?', orderId);
  if (o.points_earned) return;
  const pts = Math.floor(o.total / 100);
  run('UPDATE users SET loyalty_points = loyalty_points + ? WHERE id=?', pts, o.user_id);
  run('UPDATE orders SET points_earned=? WHERE id=?', pts, orderId);
}

module.exports = { deliveryEstimate, sellerPin, serviceable, codOk, zoneOf, placeOf, effectivePrice, available, discountPct, cartLines, priceCart, validateCoupon,
  moveStock, backInStock, releaseReservations, setShipmentStatus, recomputeOrder, issueRefund, ALLOWED, FLOW, DAY };
