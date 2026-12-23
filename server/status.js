// When a status changed, who changed it and how.
//
// Every change of an order, package, payment, return or refund is one row in status_history:
//   at          when it happened
//   status      what it became (prev = what it was before)
//   actor       who:  customer | seller | delivery | support | admin | system (a store rule) | cashfree | inventory
//   via         how:  website, chat, seller_panel, delivery_app, support_desk, admin_panel, auto,
//               payment_check (the store asked Cashfree), payment_webhook (Cashfree told the store), autoappy
//   message_id  the WhatsApp message sent because of it, so its result can be shown next to the update
// The customer, support, sellers and the admin page "Status updates" all read the same rows through this file.
const express = require('express');
const { all, get, run, now, J } = require('./db');
const { need } = require('./auth');
const { maskPhone } = require('./util');

const DAY = 864e5, HOUR = 36e5;
const VIA_OF = { customer: 'website', seller: 'seller_panel', delivery: 'delivery_app', support: 'support_desk', admin: 'admin_panel', system: 'auto', cashfree: 'payment_check', inventory: 'autoappy' };
const WHO = { customer: 'Customer', seller: 'Seller', delivery: 'Delivery partner', support: 'Support', admin: 'Admin', system: 'Automatic', cashfree: 'Cashfree', inventory: 'Auto Appy Inventory' };
const HOW = { website: 'on the website', chat: 'in the chat assistant', seller_panel: 'in the seller panel', delivery_app: 'in the delivery app', support_desk: 'at the support desk', admin_panel: 'in the admin panel',
  auto: 'by a store rule', payment_check: "found by the store's payment check", payment_webhook: 'told the store directly', autoappy: 'through Auto Appy', csv: 'from an uploaded file' };
const TITLE = {
  placed: 'Order placed', payment_received: 'Payment received', payment_failed: 'Payment not completed', confirmed: 'Order confirmed', packed: 'Packed', shipped: 'Shipped',
  out_for_delivery: 'Out for delivery', delivered: 'Delivered', delivery_failed: 'Delivery attempt failed', cancelled: 'Cancelled', rto: 'Going back to the seller',
  return_requested: 'Return requested', return_approved: 'Return approved, pickup booked', return_picked: 'Return picked up', return_rejected: 'Return not approved', return_exchanged: 'Exchange approved',
  refund_started: 'Refund started', refunded: 'Refund sent', refund_failed: 'Refund needs attention', address_changed: 'Delivery address changed', partner_changed: 'Delivery partner changed', released: 'Released after review',
};
const titleOf = (s) => TITLE[s] || String(s || '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
const KIND_OF = (status) => (/^payment/.test(status) ? 'payment' : /^refund/.test(status) ? 'refund' : /^return/.test(status) ? 'return' : 'order');

// one row per change. Returns the row id, so the WhatsApp message can be linked to it with attach().
function record({ orderId, shipmentId = null, returnId = null, refundId = null, kind, status, prev = null, note = '', user = null, actor, via, at }) {
  const who = actor || (user ? user.role : 'system');
  return Number(run('INSERT INTO status_history (order_id,shipment_id,return_id,refund_id,kind,status,prev,note,by_user,actor,via,at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    orderId, shipmentId, returnId, refundId, kind || (shipmentId && !returnId ? 'shipment' : KIND_OF(status)), status, prev, note || '', user ? user.id : null, who, via || VIA_OF[who] || 'auto', at || now()).lastInsertRowid);
}
// sent = what notify.send / notify.orderStatus returned (a promise carrying the message id)
function attach(historyId, sent) { if (historyId && sent && sent.messageId) run('UPDATE status_history SET message_id=? WHERE id=?', sent.messageId, historyId); }

// ---------- rows written before this file existed: fill in who and how from what was stored ----------
function backfill() {
  const rows = all('SELECT h.*, u.role FROM status_history h LEFT JOIN users u ON u.id=h.by_user WHERE h.actor IS NULL');
  for (const h of rows) {
    const n = String(h.note || '');
    let actor = h.role, via = null;
    if (!actor) {
      if (h.status === 'payment_received') { actor = 'cashfree'; via = /webhook/i.test(n) ? 'payment_webhook' : /auto appy/i.test(n) ? 'autoappy' : 'payment_check'; }
      else if (h.status === 'placed') actor = 'customer';
      else actor = 'system';
    }
    if (h.role === 'customer' && /from chat/i.test(n)) via = 'chat';
    // the WhatsApp message with the same status for the same order, sent within a minute
    const msg = all('SELECT id, payload_json FROM notifications WHERE event=? AND at BETWEEN ? AND ?', 'order.' + h.status, h.at - 60e3, h.at + 60e3)
      .find((x) => { const d = (J(x.payload_json, {}) || {}).data || {}; return +d.order_id === h.order_id; });
    run('UPDATE status_history SET actor=?, via=?, kind=COALESCE(kind,?), message_id=COALESCE(message_id,?) WHERE id=?', actor, via || VIA_OF[actor] || 'auto', h.shipment_id ? 'shipment' : KIND_OF(h.status), msg ? msg.id : null, h.id);
  }
  // stock changes: running count per item, worked back from today's stock
  if (get('SELECT 1 x FROM stock_moves WHERE balance IS NULL LIMIT 1')) {
    for (const { variant_id: vid } of all('SELECT DISTINCT variant_id FROM stock_moves WHERE balance IS NULL')) {
      let bal = (get('SELECT stock FROM variants WHERE id=?', vid) || { stock: 0 }).stock;
      for (const m of all('SELECT * FROM stock_moves WHERE variant_id=? ORDER BY at DESC, id DESC', vid)) {
        const r = String(m.reason || '');
        const actor = /^inventory/.test(r) ? 'inventory' : r === 'sale' ? 'customer' : r === 'adjustment' || r === 'initial' ? 'seller' : r === 'return' || r === 'exchange' ? 'support' : 'system';
        run('UPDATE stock_moves SET balance=COALESCE(balance,?), actor=COALESCE(actor,?), via=COALESCE(via,?) WHERE id=?', bal, actor, VIA_OF[actor], m.id);
        bal -= m.delta;
      }
    }
  }
  return rows.length;
}

// ---------- reading ----------
const COLS = `h.*, u.name by_name, u.role by_role, n.status msg_status, n.error msg_error, n.at msg_at, n.phone msg_phone`;
const FROM = 'FROM status_history h LEFT JOIN users u ON u.id=h.by_user LEFT JOIN notifications n ON n.id=h.message_id';
const first = (name) => String(name || '').split(' ')[0];

// "Seller (TrendWear), in the seller panel": the same change in words the reader understands
function byLine(h, viewer, storeName) {
  const staff = ['support', 'admin'].includes(viewer.role), me = viewer.role === 'customer' && h.actor === 'customer';
  const how = HOW[h.via] || '';
  if (h.actor === 'system') return 'Automatic';
  if (h.actor === 'cashfree') return `Cashfree, ${how}`;
  if (h.actor === 'inventory') return `Auto Appy Inventory, ${how}`;
  let who = me ? 'You' : WHO[h.actor] || 'Store';
  if (h.actor === 'seller') who += storeName ? ` (${storeName})` : '';
  else if (h.actor === 'delivery') who += h.by_name ? ` (${first(h.by_name)})` : '';
  else if ((h.actor === 'support' || h.actor === 'admin') && !staff) return 'UniStore team';
  else if (!me && staff && h.by_name) who += ` (${h.by_name})`;
  return `${who}, ${how}`;
}
const MSG_TEXT = { sent: 'WhatsApp sent', failed: 'WhatsApp not delivered', queued: 'WhatsApp being sent', logged: 'WhatsApp is switched off' };

// an order's history, oldest first. viewer = { role } ('public' for tracking without login).
function timeline(orderId, viewer = { role: 'public' }) {
  const staff = ['support', 'admin'].includes(viewer.role);
  const stores = new Map(all('SELECT s.id, x.store_name FROM shipments s LEFT JOIN sellers x ON x.user_id=s.seller_id WHERE s.order_id=?', orderId).map((s) => [s.id, s.store_name]));
  const last = new Map(); // previous change of the same package (or of the order), to show how long a step took
  const out = [];
  for (const h of all(`SELECT ${COLS} ${FROM} WHERE h.order_id=? ORDER BY h.at, h.id`, orderId)) {
    if (!staff && h.status === 'refund_failed') continue; // our problem to fix, not the customer's
    const key = h.shipment_id && h.kind === 'shipment' ? h.shipment_id : 0;
    const before = last.get(key) || last.get(0);
    if (['shipment', 'order'].includes(h.kind)) { last.set(key, h.at); if (!key) last.set(0, h.at); }
    const store = stores.get(h.shipment_id) || (stores.size === 1 ? [...stores.values()][0] : '');
    out.push({
      id: h.id, at: h.at, status: h.status, title: titleOf(h.status), kind: h.kind, prev: h.prev, shipment_id: h.shipment_id, return_id: h.return_id,
      actor: h.actor, via: h.via, by: byLine(h, viewer, store), took: before ? h.at - before : null,
      note: viewer.role === 'public' ? '' : /^(auto-confirmed|admin override)$/i.test(h.note || '') ? '' : h.note || '',
      msg: h.message_id ? { status: h.msg_status, text: MSG_TEXT[h.msg_status] || '', at: h.msg_at, error: staff ? h.msg_error : undefined } : null,
      by_name: staff ? h.by_name : undefined,
    });
  }
  return out;
}

// ---------- ship-by date and "what happens next" ----------
const CUTOFF_HOUR = 14;
function shipBy(ship, placedAt) {
  const h = get('SELECT MAX(v.handling_days) d FROM order_items i JOIN variants v ON v.id=i.variant_id WHERE i.shipment_id=?', ship.id);
  const d = new Date(placedAt + (((h && h.d) || 1) + (new Date(placedAt).getHours() >= CUTOFF_HOUR ? 1 : 0)) * DAY);
  d.setHours(23, 59, 59, 0);
  return d.getTime();
}
const dayName = (t) => new Date(t).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
function nextStep(order, s) {
  const by = shipBy(s, order.created_at), late = now() > by;
  if (s.status === 'placed') return order.fraud_hold ? { text: 'Our team is checking this order before it goes to the seller.' } : { text: 'Next: the order is confirmed, usually within a few minutes.' };
  if (s.status === 'confirmed') return { text: late ? 'Packing is taking longer than planned.' : `Next: packed by the seller, by ${dayName(by)}.`, late, by };
  if (s.status === 'packed') return { text: late ? 'Handover to the courier is taking longer than planned.' : `Next: handed to the courier, by ${dayName(by)}.`, late, by };
  if (s.status === 'shipped') { const l = s.expected_at && now() > s.expected_at + DAY; return { text: l ? 'This package is taking longer than expected.' : `Next: out for delivery${s.expected_at ? `, expected ${dayName(s.expected_at)}` : ''}.`, late: !!l, by: s.expected_at }; }
  if (s.status === 'out_for_delivery') return { text: 'Next: delivered today. Keep your delivery code ready.' };
  if (s.status === 'delivery_failed') return { text: `Next: another try on the next working day (try ${Math.min(3, (s.attempts || 0) + 1)} of 3).` };
  return null;
}

// ---------- admin: every update in the store ----------
function query(q = {}, cap = 500) {
  const where = [], args = [];
  const eq = (col, v) => { if (v !== undefined && v !== '') { where.push(`${col}=?`); args.push(v); } };
  eq('h.actor', q.actor); eq('h.status', q.status); eq('h.kind', q.kind); eq('h.via', q.via);
  if (q.order) eq('h.order_id', +String(q.order).replace(/\D/g, '') || -1);
  if (q.msg) { if (q.msg === 'none') where.push('h.message_id IS NULL'); else eq('n.status', q.msg); }
  if (q.from) { where.push('h.at>=?'); args.push(+new Date(q.from + 'T00:00:00')); }
  if (q.to) { where.push('h.at<?'); args.push(+new Date(q.to + 'T00:00:00') + DAY); }
  if (q.q) { where.push('(c.name LIKE ? OR h.note LIKE ? OR u.name LIKE ?)'); args.push(...Array(3).fill(`%${q.q}%`)); }
  const limit = Math.min(cap, Math.max(1, +q.limit || 200));
  return all(`SELECT ${COLS}, c.name customer, sl.store_name, o.status order_status,
      (SELECT MAX(p.at) FROM status_history p WHERE p.order_id=h.order_id AND p.id<h.id AND (p.shipment_id IS h.shipment_id OR p.shipment_id IS NULL)) before_at
    ${FROM} LEFT JOIN orders o ON o.id=h.order_id LEFT JOIN users c ON c.id=o.user_id LEFT JOIN shipments s ON s.id=h.shipment_id LEFT JOIN sellers sl ON sl.user_id=s.seller_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY h.at DESC, h.id DESC LIMIT ${limit}`, ...args).map((h) => ({
    id: h.id, at: h.at, order_id: h.order_id, shipment_id: h.shipment_id, customer: h.customer, status: h.status, title: titleOf(h.status), prev: h.prev, kind: h.kind, actor: h.actor, who: WHO[h.actor] || h.actor,
    via: h.via, how: HOW[h.via] || '', by: byLine(h, { role: 'admin' }, h.store_name), note: h.note || '', took: h.before_at ? h.at - h.before_at : null,
    msg: h.message_id ? h.msg_status : null, msg_error: h.msg_error && h.msg_status === 'failed' ? h.msg_error : null, msg_phone: h.msg_phone ? maskPhone(String(h.msg_phone).replace(/^91/, '')) : null,
  }));
}

// average time between two steps, from packages that finished the step in the last 30 days
const STEPS = [['placed', 'confirmed'], ['confirmed', 'packed'], ['packed', 'shipped'], ['shipped', 'out_for_delivery'], ['out_for_delivery', 'delivered']];
function stepTimes(days = 30) {
  return STEPS.map(([a, b]) => {
    const rows = all(`SELECT x.at - (SELECT MAX(y.at) FROM status_history y WHERE y.order_id=x.order_id AND y.status=? AND (y.shipment_id=x.shipment_id OR y.shipment_id IS NULL) AND y.at<=x.at) ms
      FROM status_history x WHERE x.status=? AND x.at>? AND x.kind IN ('shipment','order')`, a, b, now() - days * DAY).map((r) => r.ms).filter((ms) => ms != null && ms >= 0);
    return { from: a, to: b, label: `${titleOf(a)} → ${titleOf(b).toLowerCase()}`, n: rows.length, avg: rows.length ? Math.round(rows.reduce((s, x) => s + x, 0) / rows.length) : null, max: rows.length ? Math.max(...rows) : null };
  });
}
// packages (and unpaid orders) that have not moved when they should have
function stuck() {
  const out = [];
  for (const s of all(`SELECT s.*, o.created_at placed_at, o.fraud_hold, o.user_id, x.store_name, d.name partner,
      (SELECT MAX(h.at) FROM status_history h WHERE h.order_id=s.order_id AND (h.shipment_id=s.id OR h.shipment_id IS NULL)) since
      FROM shipments s JOIN orders o ON o.id=s.order_id LEFT JOIN sellers x ON x.user_id=s.seller_id LEFT JOIN users d ON d.id=s.delivery_partner_id
      WHERE s.status IN ('placed','confirmed','packed','shipped','out_for_delivery','delivery_failed')`)) {
    const by = shipBy(s, s.placed_at), idle = now() - (s.since || s.updated_at || s.placed_at);
    let why = '', who = '';
    if (s.status === 'placed' && s.fraud_hold) { if (idle > 4 * HOUR) { why = 'On hold for review'; who = 'Admin'; } }
    else if (s.status === 'placed' && idle > HOUR) { why = 'Not confirmed yet'; who = s.store_name; }
    else if (['confirmed', 'packed'].includes(s.status) && now() > by) { why = `Should have shipped by ${dayName(by)}`; who = s.store_name; }
    else if (s.status === 'shipped' && s.expected_at && now() > s.expected_at) { why = `Was expected ${dayName(s.expected_at)}`; who = s.partner || 'No delivery partner'; }
    else if (s.status === 'out_for_delivery' && idle > DAY) { why = 'Out for delivery for more than a day'; who = s.partner; }
    else if (s.status === 'delivery_failed' && idle > 1.5 * DAY) { why = 'No new delivery try after a failed one'; who = s.partner; }
    if (why) out.push({ order_id: s.order_id, shipment_id: s.id, status: s.status, title: titleOf(s.status), why, who: who || '', since: s.since || s.updated_at, idle });
  }
  for (const r of all("SELECT r.*, i.order_id FROM returns r JOIN order_items i ON i.id=r.order_item_id WHERE r.status IN ('requested','pickup_scheduled','picked') AND r.updated_at<?", now() - 2 * DAY))
    out.push({ order_id: r.order_id, return_id: r.id, status: 'return_' + r.status, title: 'Return: ' + r.status.replace(/_/g, ' '), why: 'No change for more than 2 days', who: r.status === 'pickup_scheduled' ? 'Delivery partner' : 'Support', since: r.updated_at, idle: now() - r.updated_at });
  for (const f of all("SELECT * FROM refunds WHERE status IN ('failed','pending') AND created_at<?", now() - HOUR))
    out.push({ order_id: f.order_id, refund_id: f.id, status: 'refund_' + f.status, title: 'Refund not sent', why: f.error || 'Cashfree has not accepted it yet', who: 'Admin', since: f.updated_at || f.created_at, idle: now() - (f.updated_at || f.created_at) });
  return out.sort((a, b) => b.idle - a.idle);
}
function summary() {
  const d = new Date(); d.setHours(0, 0, 0, 0);
  const t = d.getTime();
  return {
    today: get('SELECT COUNT(*) n FROM status_history WHERE at>=?', t).n,
    week: get('SELECT COUNT(*) n FROM status_history WHERE at>=?', now() - 7 * DAY).n,
    byActor: all('SELECT actor, COUNT(*) n FROM status_history WHERE at>=? GROUP BY actor ORDER BY n DESC', now() - 30 * DAY).map((x) => ({ actor: x.actor, who: WHO[x.actor] || x.actor, n: x.n })),
    whatsapp: all('SELECT n.status, COUNT(*) n FROM status_history h JOIN notifications n ON n.id=h.message_id WHERE h.at>=? GROUP BY n.status', now() - 30 * DAY),
    lastAt: (get('SELECT MAX(at) t FROM status_history') || {}).t || null,
    steps: stepTimes(), stuck: stuck(),
    statuses: Object.keys(TITLE).map((k) => [k, TITLE[k]]), actors: Object.entries(WHO),
  };
}

const admin = express.Router();
admin.use(need('admin'));
admin.get('/summary', (_req, res) => res.json(summary()));
admin.get('/updates.csv', (req, res) => {
  const rows = query(req.query, 50000).map((r) => ({ at: r.at, order: r.order_id, customer: r.customer, update: r.title, before: r.prev ? titleOf(r.prev) : '', who_and_how: r.by, note: r.note, minutes_since_last: r.took == null ? '' : Math.round(r.took / 6e4), whatsapp: r.msg || 'no message', whatsapp_problem: r.msg_error || '' }));
  res.set({ 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="unistore-status-updates-${new Date().toISOString().slice(0, 10)}.csv"` }).send('﻿' + require('./tracking').csv(rows));
});
admin.get('/updates', (req, res) => res.json(query(req.query)));

module.exports = { record, attach, backfill, timeline, nextStep, shipBy, query, summary, stuck, stepTimes, titleOf, byLine, admin, WHO, HOW, TITLE, VIA_OF };
