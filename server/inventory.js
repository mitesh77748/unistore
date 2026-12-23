// Stock sync between the website and Auto Appy Inventory.
//
// Inventory -> website (automatic): Inventory sends events to the Auto Appy workflow
// "UniStore – Inventory stock sync", which POSTs them here (header x-autoappy-secret).
//   invoice.created   counter bill: lines {name, quantity} -> website stock goes down
//   invoice.cancelled bill cancelled -> website stock goes back up
//   stock.low         {sku, stock_on_hand} -> website stock is set to Inventory's real count
//   purchase.created  stock-in (Inventory sends no item lines) -> admin is told to recount
// Items are matched by SKU when sent, otherwise by the exact Inventory item name
// ("<product title> – <option> / <option>", the name used in inventory-import.csv).
//
// Website -> Inventory: Inventory has no API to change stock from outside, so every website
// stock change (sale, cancel, return, seller edit) is queued in inv_outbox. Admin → Inventory sync
// shows the net change per item to enter in Inventory, then marks them entered.
const express = require('express');
const { db, all, get, run, now, J } = require('./db');
const { fail } = require('./util');
const { need } = require('./auth');
const notify = require('./notify');

db.exec(`
CREATE TABLE IF NOT EXISTS inv_events (id TEXT PRIMARY KEY, event TEXT, summary TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS inv_outbox (id INTEGER PRIMARY KEY, variant_id INTEGER, delta INTEGER, reason TEXT, ref TEXT, at INTEGER, synced_at INTEGER);
`);

const itemName = (v) => {
  const o = Object.values(J(v.options_json, {})).join(' / ');
  return v.title + (o ? ' – ' + o : '');
};
const norm = (s) => String(s || '').toLowerCase().replace(/[–—-]/g, '-').replace(/\s+/g, ' ').trim();
function findVariant({ sku, name }) {
  if (sku) { const v = get('SELECT v.*, p.title FROM variants v JOIN products p ON p.id=v.product_id WHERE v.sku=?', String(sku)); if (v) return v; }
  if (!name) return null;
  const want = norm(name);
  return all('SELECT v.*, p.title FROM variants v JOIN products p ON p.id=v.product_id').find((v) => norm(itemName(v)) === want) || null;
}

// called by logic.moveStock for every stock change made on the website
function queue(variantId, delta, reason, ref) {
  if (!delta || String(reason).startsWith('inventory')) return; // came from Inventory: nothing to send back
  run('INSERT INTO inv_outbox (variant_id,delta,reason,ref,at) VALUES (?,?,?,?,?)', variantId, delta, reason, String(ref || ''), now());
}

function applyEvent(evt) {
  const L = require('./logic'); // lazy: logic requires this module
  if (typeof evt.data === 'string') evt.data = J(evt.data, {});
  const d = evt.data || {};
  const id = String(evt.id || `${evt.event}:${JSON.stringify(d).length}:${Date.now()}`);
  if (get('SELECT 1 FROM inv_events WHERE id=?', id)) return { ok: true, duplicate: true };
  const done = [], unknown = [];
  const moveLines = (sign, label) => {
    const inv = d.invoice || {};
    let lines = inv.lines || [];
    if (typeof lines === 'string') lines = J(lines, []);
    for (const l of lines) {
      const v = findVariant({ sku: l.sku, name: l.name });
      const qty = Math.round(+l.quantity || 0);
      if (!v || !qty) { unknown.push(l.name); continue; }
      L.moveStock(v.id, sign * qty, label, `inventory:${inv.number || inv.id}`);
      done.push(`${v.sku} ${sign > 0 ? '+' : '-'}${qty}`);
    }
  };
  switch (evt.event) {
    case 'invoice.created': moveLines(-1, 'inventory_bill'); break;
    case 'invoice.cancelled': moveLines(+1, 'inventory_bill_cancel'); break;
    case 'stock.low': {
      const it = d.item || {};
      const v = findVariant({ sku: it.sku, name: it.name });
      if (!v) { unknown.push(it.name || it.sku); break; }
      const to = Math.max(0, Math.round(+it.stock_on_hand));
      if (Number.isFinite(to) && to !== v.stock) L.moveStock(v.id, to - v.stock, 'inventory_count', 'inventory:stock.low');
      done.push(`${v.sku} =${to}`);
      break;
    }
    case 'purchase.created': {
      const p = d.purchase || {};
      for (const a of all("SELECT id FROM users WHERE role='admin'"))
        notify.send('inventory.stock_in', a.id, notify.msg('inventory.stock_in', { number: p.number || '', supplier: p.supplier }), { purchase: p });
      done.push('admin told to update stock');
      break;
    }
    default: done.push('ignored');
  }
  const summary = [done.join(', '), unknown.length ? `not matched: ${unknown.join(', ')}` : ''].filter(Boolean).join(' · ');
  run('INSERT INTO inv_events (id,event,summary,at) VALUES (?,?,?,?)', id, String(evt.event || '?'), summary, now());
  return { ok: true, event: evt.event, applied: done, unmatched: unknown };
}

const r = express.Router();
// from the Auto Appy workflow (or Inventory directly): the raw Inventory event, or { event, id, data }
r.post('/event', (req, res) => {
  if (!process.env.AUTOAPPY_SHARED_SECRET || req.headers['x-autoappy-secret'] !== process.env.AUTOAPPY_SHARED_SECRET) return res.status(401).json({ error: 'Bad secret' });
  const b = req.body && Object.keys(req.body).length ? req.body : {};
  if (b.event || b.payload) return res.json(applyEvent(b.payload ? (typeof b.payload === 'string' ? J(b.payload, {}) : b.payload) : b));
  // the Auto Appy workflow sends flat fields as URL parameters (lines = JSON text of the bill lines)
  const q = req.query;
  const blank = (s) => (s && !/^\{\{.*\}\}$/.test(s) ? s : undefined); // unmapped placeholders arrive empty or as {{…}}
  res.json(applyEvent({ id: blank(q.id), event: blank(q.event), data: {
    invoice: { number: blank(q.invoice_number), lines: J(blank(q.lines) || '[]', []) },
    item: { sku: blank(q.item_sku), name: blank(q.item_name), stock_on_hand: blank(q.stock_on_hand) },
    purchase: { number: blank(q.purchase_number), supplier: blank(q.supplier) },
  } }));
});

// admin: what still has to be entered in Inventory (net change per item) + recent Inventory events
const pending = () => all(`SELECT o.variant_id, SUM(o.delta) net, COUNT(*) n, MIN(o.at) since, GROUP_CONCAT(DISTINCT o.reason) reasons, v.sku, v.stock, v.options_json, p.title
  FROM inv_outbox o JOIN variants v ON v.id=o.variant_id JOIN products p ON p.id=v.product_id WHERE o.synced_at IS NULL GROUP BY o.variant_id ORDER BY p.title`)
  .map((x) => ({ variant_id: x.variant_id, sku: x.sku, name: itemName(x), net: x.net, changes: x.n, since: x.since, reasons: x.reasons, website_stock: x.stock }));
r.get('/sync', need('admin'), (_req, res) => res.json({ pending: pending().filter((x) => x.net !== 0), events: all('SELECT * FROM inv_events ORDER BY at DESC LIMIT 30') }));
r.get('/sync.csv', need('admin'), (_req, res) => {
  const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
  res.type('text/csv').attachment('inventory-changes.csv')
    .send(['sku,name,change,website_stock', ...pending().filter((x) => x.net).map((x) => [x.sku, q(x.name), x.net, x.website_stock].join(','))].join('\n'));
});
r.post('/sync/done', need('admin'), (req, res) => {
  const ids = [].concat(req.body.variantIds || []).map(Number);
  if (!ids.length) fail(400, 'Nothing selected');
  const n = run(`UPDATE inv_outbox SET synced_at=? WHERE synced_at IS NULL AND variant_id IN (${ids.map(() => '?').join(',')})`, now(), ...ids).changes;
  res.json({ ok: true, marked: n });
});

const clearAll = () => db.exec('DELETE FROM inv_outbox; DELETE FROM inv_events;');
module.exports = { router: r, queue, applyEvent, itemName, clearAll };
