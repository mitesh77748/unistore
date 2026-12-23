// Background jobs (run every 10 minutes, or on demand from Admin → Jobs).
const { all, get, run, now } = require('./db');
const { cfg } = require('./util');
const L = require('./logic');
const notify = require('./notify');

const DAY = 864e5, HOUR = 36e5;
const sentRecently = (uid, kind, ref, within) => !!get('SELECT 1 FROM offers_sent WHERE user_id=? AND kind=? AND ref=? AND at>?', uid, kind, String(ref), now() - within);
const mark = (uid, kind, ref) => run('INSERT INTO offers_sent VALUES (?,?,?,?)', uid, kind, String(ref), now());
// marketing cap: max 2 offer messages per customer per 7 days
const underCap = (uid) => get("SELECT COUNT(*) n FROM offers_sent WHERE user_id=? AND kind IN ('pricedrop','winback','birthday','sellout') AND at>?", uid, now() - 7 * DAY).n < 2;
function offer(uid, kind, ref, msg, data = {}) {
  if (!underCap(uid)) return false;
  notify.send('offer.' + kind, uid, msg, { ...data, marketing: true });
  mark(uid, kind, ref);
  return true;
}

// 1) unpaid online orders: release held stock after 15 minutes
async function expireReservations() {
  const shop = require('./shop');
  let n = 0;
  for (const o of all("SELECT o.* FROM orders o WHERE o.status='pending_payment' AND NOT EXISTS (SELECT 1 FROM reservations r WHERE r.order_id=o.id AND r.expires_at>?)", now())) {
    const r = await shop.releaseUnpaid(o, o.payment_method === 'link' ? 'Payment link expired' : 'Payment not completed in 15 minutes');
    if (r === 'released') n++;
  }
  return n;
}

// 2) "may sell out in 1-2 days": days left = available stock ÷ average daily sales (last 7 days)
function selloutForecast() {
  const out = [];
  const vs = all("SELECT v.*, p.title, p.slug, p.id pid, p.seller_id FROM variants v JOIN products p ON p.id=v.product_id WHERE p.status='active' AND p.product_type='physical'");
  for (const v of vs) {
    const avail = L.available(v);
    if (avail <= 0) continue;
    const sold7 = -get("SELECT COALESCE(SUM(delta),0) s FROM stock_moves WHERE variant_id=? AND reason='sale' AND at>?", v.id, now() - 7 * DAY).s;
    const perDay = sold7 / 7;
    if (perDay <= 0) continue;
    const daysLeft = avail / perDay;
    if (daysLeft > 2) continue;
    const opts = Object.values(JSON.parse(v.options_json || '{}')).join(' / ');
    out.push({ sku: v.sku, title: v.title, opts, avail, perDay: +perDay.toFixed(1), daysLeft: +daysLeft.toFixed(1) });
    // interested customers: wishlist, cart, or viewed in the last 7 days — one reminder per product each
    const users = new Set([
      ...all('SELECT user_id FROM wishlist WHERE product_id=?', v.pid),
      ...all('SELECT user_id FROM cart_items WHERE variant_id=?', v.id),
      ...all('SELECT user_id FROM product_views WHERE product_id=? AND viewed_at>?', v.pid, now() - 7 * DAY),
    ].map((x) => x.user_id));
    for (const uid of users) {
      if (sentRecently(uid, 'sellout', v.pid, 30 * DAY)) continue;
      offer(uid, 'sellout', v.pid, notify.msg('offer.sellout', { title: v.title + (opts ? ' (' + opts + ')' : ''), days: Math.max(1, Math.round(daysLeft)), left: avail, link: `${cfg.appUrl}/#/p/${v.slug}` }), { variant_id: v.id });
    }
    // seller restock alert + reorder event for Auto Appy Inventory (once a day)
    if (!sentRecently(v.seller_id, 'restock', v.id, DAY)) {
      notify.send('inventory.reorder', v.seller_id, notify.msg('inventory.reorder', { title: v.title, opts, sku: v.sku, left: avail, perDay: perDay.toFixed(1), days: daysLeft.toFixed(1) }),
        { sku: v.sku, available: avail, per_day: perDay, days_left: daysLeft, suggested_qty: Math.ceil(perDay * 14) });
      mark(v.seller_id, 'restock', v.id);
    }
  }
  return out;
}

// 3) offers
// Bag reminders on WhatsApp: the usual 3-step sequence big stores use.
//   step 1  ~1 hour after the last item was added   friendly reminder, names the items, no discount
//   step 2  ~24 hours                                stock / price nudge, no discount
//   step 3  ~72 hours                                last reminder with a 5% code valid 48 hours
// Stops at once when the customer orders, empties the bag, or turns offers off.
// Adding something new to the bag starts a fresh sequence (at most one sequence a week).
// Sent only 9 am - 9 pm India time; a reminder due at night goes out at 9 am.
const CART_STEPS = [
  { kind: 'cart1', after: 1 * HOUR, until: 20 * HOUR },
  { kind: 'cart2', after: 24 * HOUR, until: 60 * HOUR },
  { kind: 'cart3', after: 72 * HOUR, until: 7 * DAY },
];
const CART_KINDS = CART_STEPS.map((x) => x.kind);
const istHour = (t = now()) => new Date(t + 5.5 * HOUR).getUTCHours();
const quietNow = () => { const h = istHour(); return h < 9 || h >= 21; };
const rupees = (n) => '₹' + Math.round(n).toLocaleString('en-IN');

function cartSnapshot(uid) {
  const rows = all(`SELECT c.qty, c.price_at_add, v.price, v.stock - v.reserved AS free, v.options_json, p.title, p.status
    FROM cart_items c JOIN variants v ON v.id=c.variant_id JOIN products p ON p.id=v.product_id
    WHERE c.user_id=? AND c.saved_for_later=0 ORDER BY c.added_at DESC`, uid);
  const live = rows.filter((r) => r.status === 'active' && r.free > 0);
  if (!live.length) return null;
  const label = (r) => { const o = Object.values(JSON.parse(r.options_json || '{}')).filter((x) => !new RegExp(`(^|[^a-z0-9])${String(x).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(r.title.toLowerCase())).join(', '); return r.title + (o ? ` (${o})` : '') + (r.qty > 1 ? ` × ${r.qty}` : ''); };
  return {
    items: label(live[0]) + (live.length > 1 ? ` +${live.length - 1} more` : ''),
    total: rupees(live.reduce((t, r) => t + r.price * r.qty, 0)),
    low: live.some((r) => r.free <= 5),
    cheaper: live.some((r) => r.price_at_add && r.price < r.price_at_add),
    count: live.length,
  };
}

function abandonedCarts() {
  if (quietNow()) return 'waiting for 9 am';
  let n = 0;
  const bags = all('SELECT user_id, MAX(added_at) last FROM cart_items WHERE saved_for_later=0 GROUP BY user_id');
  for (const bag of bags) {
    const uid = bag.user_id, ref = bag.last, age = now() - bag.last;
    const who = get('SELECT phone, marketing_opt_out, status FROM users WHERE id=?', uid);
    if (!who || !who.phone || who.marketing_opt_out || who.status === 'deleted') continue; // no WhatsApp number, or offers turned off
    // bought after adding? then no reminders for this bag
    if (get("SELECT 1 FROM orders WHERE user_id=? AND created_at>? AND status NOT IN ('pending_payment','payment_failed')", uid, ref)) continue;
    const done = CART_KINDS.filter((k) => sentRecently(uid, k, ref, 30 * DAY));
    const i = done.length; // next step to send
    if (i >= CART_STEPS.length) continue;
    const step = CART_STEPS[i];
    if (age < step.after || age > step.until) continue;
    // a new sequence starts only if no other bag sequence began in the last 7 days
    if (i === 0 && get('SELECT 1 FROM offers_sent WHERE user_id=? AND kind=? AND at>?', uid, 'cart1', now() - 7 * DAY)) continue;
    const snap = cartSnapshot(uid);
    if (!snap) continue; // everything in the bag is out of stock or removed
    const link = `${cfg.appUrl}/#/cart`;
    let msg, data = {};
    if (step.kind === 'cart3') {
      const code = 'BAG5' + uid + String(ref).slice(-4);
      run("INSERT OR IGNORE INTO coupons (code,description,type,value,max_discount,min_cart,starts_at,ends_at,usage_limit,per_user_limit,user_id) VALUES (?, '5% off your bag (48h)', 'percent', 5, 500, 0, ?, ?, 1, 1, ?)",
        code, now(), now() + 2 * DAY, uid);
      msg = notify.msg('offer.cart3', { ...snap, code, link }); data.coupon = code;
    } else msg = notify.msg('offer.' + step.kind, { ...snap, link });
    notify.send('offer.' + step.kind, uid, msg, { ...data, marketing: true });
    mark(uid, step.kind, ref);
    n++;
  }
  return n;
}
function wishlistPriceDrops() {
  let n = 0;
  for (const w of all("SELECT w.*, p.title, p.slug FROM wishlist w JOIN products p ON p.id=w.product_id WHERE p.status='active'")) {
    const v = get('SELECT * FROM variants WHERE product_id=? ORDER BY price LIMIT 1', w.product_id);
    const { price } = L.effectivePrice(v);
    if (price < w.price_at_add && !sentRecently(w.user_id, 'pricedrop', `${w.product_id}:${price}`, 30 * DAY)) {
      if (offer(w.user_id, 'pricedrop', `${w.product_id}:${price}`, notify.msg('offer.pricedrop', { title: w.title, price, was: w.price_at_add, link: `${cfg.appUrl}/#/p/${w.slug}` }))) n++;
    }
  }
  return n;
}
function winback() {
  let n = 0;
  for (const u of all("SELECT u.id, MAX(o.created_at) last FROM users u JOIN orders o ON o.user_id=u.id WHERE u.role='customer' AND o.status NOT IN ('pending_payment','payment_failed') GROUP BY u.id HAVING last < ?", now() - 30 * DAY)) {
    if (sentRecently(u.id, 'winback', 'w', 30 * DAY)) continue;
    const code = 'MISSYOU' + u.id;
    run("INSERT OR IGNORE INTO coupons (code,description,type,value,max_discount,min_cart,starts_at,ends_at,usage_limit,per_user_limit,user_id) VALUES (?, 'We miss you: 10% off', 'percent', 10, 400, 499, ?, ?, 1, 1, ?)", code, now(), now() + 7 * DAY, u.id);
    if (offer(u.id, 'winback', 'w', notify.msg('offer.winback', { code, link: cfg.appUrl }))) n++;
  }
  return n;
}
function birthdays() {
  const md = new Date().toISOString().slice(5, 10);
  let n = 0;
  for (const u of all("SELECT id, name FROM users WHERE role='customer' AND substr(birthday,6,5)=?", md)) {
    const year = new Date().getFullYear();
    if (sentRecently(u.id, 'birthday', year, 300 * DAY)) continue;
    const code = 'BDAY' + u.id + year;
    run("INSERT OR IGNORE INTO coupons (code,description,type,value,max_discount,min_cart,starts_at,ends_at,usage_limit,per_user_limit,user_id) VALUES (?, 'Birthday ₹250 off', 'flat', 250, NULL, 999, ?, ?, 1, 1, ?)", code, now(), now() + 7 * DAY, u.id);
    if (offer(u.id, 'birthday', year, notify.msg('offer.birthday', { name: u.name, code, link: cfg.appUrl }))) n++;
  }
  return n;
}

// 4) feedback: review request 3 days after delivery, NPS after the first order
function reviewRequests() {
  let n = 0;
  for (const s of all("SELECT s.*, o.user_id FROM shipments s JOIN orders o ON o.id=s.order_id WHERE s.status='delivered' AND s.delivered_at < ? AND s.delivered_at > ?", now() - 3 * DAY, now() - 10 * DAY)) {
    if (sentRecently(s.user_id, 'review', s.id, 365 * DAY)) continue;
    const first = get("SELECT COUNT(*) n FROM orders WHERE user_id=? AND status='delivered'", s.user_id).n === 1;
    notify.send('feedback.review', s.user_id, notify.msg('feedback.review', { order: s.order_id, first, link: `${cfg.appUrl}/#/orders/${s.order_id}` }), { order_id: s.order_id });
    mark(s.user_id, 'review', s.id); n++;
  }
  return n;
}

function payoutsDue() { return run("UPDATE payouts SET status='due' WHERE status='scheduled' AND due_at<=?", now()).changes; }

async function runAll() {
  try { const b = require('./store').backup(); if (b) console.log('Daily backup saved:', b.file); } catch (e) { console.error('backup', e.message); }
  try { require('./tracking').prune(); } catch (e) { console.error('prune', e.message); } // drop logs past their keep period
  const r = {};
  for (const [k, fn] of Object.entries({ expireReservations, selloutForecast, abandonedCarts, wishlistPriceDrops, winback, birthdays, reviewRequests, payoutsDue })) {
    try { r[k] = await fn(); } catch (e) { r[k] = 'error: ' + e.message; }
  }
  return r;
}
function start() {
  setTimeout(runAll, 5000);
  setInterval(runAll, 10 * 60e3);
  // Cashfree payments: confirm paid orders within ~30 s even when Cashfree can't reach this server (localhost)
  setInterval(() => { require('./shop').pollPayments().catch((e) => console.error('payments poll', e.message)); }, 30e3);
}
module.exports = { start, runAll, selloutForecast, abandonedCarts, CART_STEPS };
