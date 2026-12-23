// Store records and logs, as online stores keep them:
//  • events        – visitor activity: page views, searches (+ result count), product views, cart, wishlist,
//                    checkout, purchases, payments. Linked by a visit (session) id and the visitor id.
//  • login_events  – every sign-in / sign-up attempt: method, success or the reason it failed, IP, browser.
//  • request_log   – every API call: method, path, status, time taken, user, IP.
//  • error_log     – server errors with the stack trace.
// Passwords, OTP codes, tokens and card data are never written. Old rows are pruned by prune() (run by jobs).
// Admin and seller changes are already kept in activity_log (db.log); WhatsApp messages in notifications;
// order steps in status_history; stock in stock_moves; prices in price_history.
const express = require('express');
const { db, all, get, run, now } = require('./db');
const { userFromReq } = require('./auth');

db.exec(`
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, at INTEGER, session_id TEXT, visitor_id TEXT, user_id INTEGER, type TEXT,
  path TEXT, product_id INTEGER, variant_id INTEGER, order_id INTEGER, query TEXT, results INTEGER, value REAL, data TEXT, ip TEXT, ua TEXT, referrer TEXT);
CREATE INDEX IF NOT EXISTS ix_events_at ON events(at);
CREATE INDEX IF NOT EXISTS ix_events_type ON events(type, at);
CREATE INDEX IF NOT EXISTS ix_events_session ON events(session_id);
CREATE TABLE IF NOT EXISTS login_events (id INTEGER PRIMARY KEY, at INTEGER, user_id INTEGER, identifier TEXT, method TEXT, ok INTEGER, reason TEXT, ip TEXT, ua TEXT, session_id TEXT);
CREATE INDEX IF NOT EXISTS ix_login_at ON login_events(at);
CREATE TABLE IF NOT EXISTS request_log (id INTEGER PRIMARY KEY, at INTEGER, method TEXT, path TEXT, status INTEGER, ms INTEGER, user_id INTEGER, role TEXT, ip TEXT, ua TEXT, session_id TEXT);
CREATE INDEX IF NOT EXISTS ix_req_at ON request_log(at);
CREATE TABLE IF NOT EXISTS error_log (id INTEGER PRIMARY KEY, at INTEGER, method TEXT, path TEXT, user_id INTEGER, message TEXT, stack TEXT);
`);

const KEEP_DAYS = { request_log: 90, error_log: 180, events: 400, login_events: 400 };
const clip = (s, n = 300) => (s == null ? null : String(s).slice(0, n));
const ipOf = (req) => clip(String(req.ip || req.socket.remoteAddress || '').replace(/^::ffff:/, ''), 64);
const sid = (req) => clip(req.headers['x-session-id'], 64);
const vid = (req) => clip(req.headers['x-visitor-id'], 64);

function event(req, type, f = {}) {
  run(`INSERT INTO events (at, session_id, visitor_id, user_id, type, path, product_id, variant_id, order_id, query, results, value, data, ip, ua, referrer)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  now(), f.session || sid(req), f.visitor || vid(req), f.userId ?? (req.user ? req.user.id : null), clip(type, 40), clip(f.path, 300),
  f.productId || null, f.variantId || null, f.orderId || null, clip(f.query, 200), f.results ?? null, f.value ?? null,
  f.data ? clip(JSON.stringify(f.data), 2000) : null, ipOf(req), clip(req.headers['user-agent']), clip(f.referrer, 300));
}

// sign-in endpoints → login_events (identifier only; never the password or code)
const LOGIN_PATHS = { '/api/auth/login': 'password', '/api/auth/otp/verify': 'whatsapp_otp', '/api/auth/google': 'google',
  '/api/auth/register': 'register', '/api/auth/phone/verify': 'link_phone' };
// successful shop calls → commerce events
function commerceEvent(req, p, status, body) {
  if (status >= 400) return;
  const m = req.method, b = req.body || {};
  if (m === 'GET' && p === '/api/products') {
    if (req.query.q) event(req, 'search', { query: req.query.q, results: body && body.total, data: body && body.corrected ? { corrected: body.corrected } : null });
    else if (req.query.cat) event(req, 'category_view', { query: req.query.cat, results: body && body.total });
  } else if (m === 'GET' && /^\/api\/products\/[\w-]+$/.test(p) && body && body.id) event(req, 'product_view', { productId: body.id, path: '/p/' + body.slug });
  else if (m === 'POST' && p === '/api/cart') event(req, 'add_to_cart', { variantId: +b.variantId || null, value: +b.qty || 1 });
  else if (m === 'PATCH' && /^\/api\/cart\/\d+$/.test(p)) event(req, 'update_cart', { variantId: +p.split('/').pop(), data: b });
  else if (m === 'DELETE' && /^\/api\/cart\/\d+$/.test(p)) event(req, 'remove_from_cart', { variantId: +p.split('/').pop() });
  else if (m === 'POST' && /^\/api\/wishlist\/\d+$/.test(p)) event(req, body && body.wish ? 'add_to_wishlist' : 'remove_from_wishlist', { productId: +p.split('/').pop() });
  else if (m === 'POST' && /^\/api\/notify-me\/\d+$/.test(p)) event(req, 'notify_me', { variantId: +p.split('/').pop() });
  else if (m === 'POST' && p === '/api/checkout/quote') event(req, 'begin_checkout', { value: body && body.total, data: { coupon: b.coupon || null, payment: b.paymentMethod } });
  else if (m === 'POST' && p === '/api/checkout/place' && body && body.order && !body.duplicate)
    event(req, 'purchase', { orderId: body.order.id, value: body.order.total, data: { payment: body.order.payment_method, status: body.order.status } });
  else if (m === 'POST' && p === '/api/payments/verify' && body && body.id)
    event(req, body.payment_status === 'paid' || body.status === 'paid' ? 'payment_success' : 'payment_update', { orderId: body.id, value: body.total, data: { status: body.status } });
  else if (m === 'POST' && /^\/api\/orders\/\d+\/cancel$/.test(p)) event(req, 'order_cancel', { orderId: +p.split('/')[3] });
  else if (m === 'POST' && /^\/api\/order-items\/\d+\/return$/.test(p)) event(req, 'return_request', { data: { item: +p.split('/')[3] } });
  else if (m === 'POST' && p === '/api/reviews') event(req, 'review', { productId: +b.productId || null, value: +b.rating || null });
}

// middleware: times every /api call, keeps the JSON it answered with (for the error reason / ids), and logs on finish
function requestLogger(req, res, next) {
  if (!req.path.startsWith('/api/') || req.path === '/api/track') return next();
  const t0 = process.hrtime.bigint();
  const path = req.path; // sub-routers rewrite req.path/req.url, so keep the full one now
  let body;
  const json = res.json.bind(res);
  res.json = (x) => { body = x; return json(x); };
  res.on('finish', () => {
    try {
      const u = req.user || userFromReq(req);
      if (u && !req.user) req.user = u;
      const ms = Number((process.hrtime.bigint() - t0) / 1000000n);
      run('INSERT INTO request_log (at, method, path, status, ms, user_id, role, ip, ua, session_id) VALUES (?,?,?,?,?,?,?,?,?,?)',
        now(), req.method, clip(req.originalUrl.replace(/([?&](token|t|key|secret|code|password)=)[^&]*/gi, '$1***'), 300), res.statusCode, ms,
        u ? u.id : null, u ? u.role : null, ipOf(req), clip(req.headers['user-agent']), sid(req));
      const method = LOGIN_PATHS[path];
      if (method && req.method === 'POST') {
        const b = req.body || {}, ok = res.statusCode < 400;
        const who = body && body.user;
        run('INSERT INTO login_events (at, user_id, identifier, method, ok, reason, ip, ua, session_id) VALUES (?,?,?,?,?,?,?,?,?)',
          now(), who ? who.id : (u ? u.id : null), clip(b.id || b.phone || b.email || (who && (who.email || who.phone)) || null, 120), method, ok ? 1 : 0,
          ok ? null : clip(body && body.error, 200), ipOf(req), clip(req.headers['user-agent']), sid(req));
      }
      commerceEvent(req, path, res.statusCode, body);
    } catch (e) { console.error('log failed', e.message); }
  });
  next();
}

function logError(err, req) {
  try {
    const u = req.user || userFromReq(req);
    run('INSERT INTO error_log (at, method, path, user_id, message, stack) VALUES (?,?,?,?,?,?)', now(), req.method, clip(req.originalUrl, 300), u ? u.id : null, clip(err && err.message, 500), clip(err && err.stack, 4000));
  } catch {}
}

function prune() {
  for (const [t, d] of Object.entries(KEEP_DAYS)) run(`DELETE FROM ${t} WHERE at < ?`, now() - d * 864e5);
}

// browser → page views and other things only the page knows (batched)
const PAGE_TYPES = new Set(['page_view', 'search_submit', 'filter', 'sort', 'banner_click', 'chat_open', 'chat_message', 'share', 'login_open', 'zero_results']);
const router = express.Router();
router.post('/', express.json({ limit: '64kb' }), (req, res) => {
  req.user = userFromReq(req);
  const list = Array.isArray(req.body && req.body.events) ? req.body.events.slice(0, 30) : [];
  for (const e of list) {
    if (!e || !PAGE_TYPES.has(e.type)) continue;
    event(req, e.type, { path: e.path, query: e.query, results: Number.isFinite(+e.results) ? +e.results : null, productId: +e.productId || null,
      referrer: e.referrer, data: e.data && typeof e.data === 'object' ? e.data : null });
  }
  res.json({ ok: true });
});

// ----- admin read side -----
const SOURCES = {
  events: { sql: 'SELECT e.id, e.at, e.type, e.user_id, u.name user_name, e.session_id, e.path, e.product_id, p.title product, e.variant_id, e.order_id, e.query, e.results, e.value, e.data, e.ip, e.ua FROM events e LEFT JOIN users u ON u.id=e.user_id LEFT JOIN products p ON p.id=e.product_id', filter: { type: 'e.type=?', user: 'e.user_id=?', session: 'e.session_id=?' }, search: ['e.query', 'e.path', 'u.name', 'e.ip'], at: 'e.at' },
  logins: { sql: 'SELECT l.id, l.at, l.method, l.ok, l.reason, l.identifier, l.user_id, u.name user_name, u.role, l.ip, l.ua FROM login_events l LEFT JOIN users u ON u.id=l.user_id', filter: { ok: 'l.ok=?', method: 'l.method=?', user: 'l.user_id=?' }, search: ['l.identifier', 'u.name', 'l.ip', 'l.reason'], at: 'l.at' },
  requests: { sql: 'SELECT r.id, r.at, r.method, r.path, r.status, r.ms, r.user_id, u.name user_name, r.role, r.ip, r.ua FROM request_log r LEFT JOIN users u ON u.id=r.user_id', filter: { status: 'r.status>=?', method: 'r.method=?', user: 'r.user_id=?' }, search: ['r.path', 'r.ip', 'u.name'], at: 'r.at' },
  errors: { sql: 'SELECT x.id, x.at, x.method, x.path, x.user_id, x.message, x.stack FROM error_log x', filter: {}, search: ['x.path', 'x.message'], at: 'x.at' },
  audit: { sql: 'SELECT a.id, a.at, a.action, a.entity, a.entity_id, a.details, a.user_id, u.name user_name, a.role FROM activity_log a LEFT JOIN users u ON u.id=a.user_id', filter: { user: 'a.user_id=?', role: 'a.role=?' }, search: ['a.action', 'a.entity', 'a.details', 'u.name'], at: 'a.at' },
  whatsapp: { sql: 'SELECT n.id, n.at, n.event, n.phone, n.status, n.error, n.message, n.user_id, u.name user_name FROM notifications n LEFT JOIN users u ON u.id=n.user_id', filter: { status: 'n.status=?', user: 'n.user_id=?' }, search: ['n.event', 'n.phone', 'n.message'], at: 'n.at' },
};
function query(kind, q = {}, cap = 500) {
  const s = SOURCES[kind]; if (!s) return null;
  const where = [], args = [];
  for (const [k, cond] of Object.entries(s.filter)) if (q[k] !== undefined && q[k] !== '') { where.push(cond); args.push(q[k]); }
  if (q.q) { where.push('(' + s.search.map((c) => `${c} LIKE ?`).join(' OR ') + ')'); s.search.forEach(() => args.push(`%${q.q}%`)); }
  if (q.from) { where.push(`${s.at}>=?`); args.push(+new Date(q.from)); }
  if (q.to) { where.push(`${s.at}<?`); args.push(+new Date(q.to) + 864e5); }
  const limit = Math.min(cap, Math.max(1, +q.limit || 200));
  return all(`${s.sql}${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY ${s.at} DESC LIMIT ${limit}`, ...args);
}
function summary(days = 7) {
  const since = now() - days * 864e5;
  const n = (type) => get('SELECT COUNT(*) n FROM events WHERE type=? AND at>?', type, since).n;
  return {
    days,
    visitors: get('SELECT COUNT(DISTINCT COALESCE(visitor_id, session_id)) n FROM events WHERE at>?', since).n,
    sessions: get('SELECT COUNT(DISTINCT session_id) n FROM events WHERE at>? AND session_id IS NOT NULL', since).n,
    funnel: ['page_view', 'product_view', 'add_to_cart', 'begin_checkout', 'purchase'].map((t) => ({ step: t, n: n(t) })),
    revenue: get("SELECT COALESCE(SUM(value),0) v FROM events WHERE type='purchase' AND at>?", since).v,
    topSearches: all('SELECT lower(query) q, COUNT(*) n, ROUND(AVG(results),1) avg_results FROM events WHERE type=\'search\' AND at>? GROUP BY lower(query) ORDER BY n DESC LIMIT 10', since),
    zeroResults: all("SELECT lower(query) q, COUNT(*) n FROM events WHERE type='search' AND results=0 AND at>? GROUP BY lower(query) ORDER BY n DESC LIMIT 10", since),
    topProducts: all("SELECT p.title, COUNT(*) views, SUM(CASE WHEN e.type='add_to_cart' THEN 1 ELSE 0 END) carts FROM events e JOIN products p ON p.id=e.product_id WHERE e.type='product_view' AND e.at>? GROUP BY p.id ORDER BY views DESC LIMIT 10", since),
    logins: get('SELECT SUM(ok) ok, SUM(1-ok) failed FROM login_events WHERE at>?', since),
    requests: get('SELECT COUNT(*) n, SUM(CASE WHEN status>=500 THEN 1 ELSE 0 END) e5, SUM(CASE WHEN status>=400 AND status<500 THEN 1 ELSE 0 END) e4, ROUND(AVG(ms)) avg_ms FROM request_log WHERE at>?', since),
    errors: get('SELECT COUNT(*) n FROM error_log WHERE at>?', since).n,
  };
}
const csv = (rows) => {
  if (!rows.length) return 'no rows\n';
  const cols = Object.keys(rows[0]);
  const cell = (v) => { if (v == null) return ''; const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return cols.join(',') + '\n' + rows.map((r) => cols.map((c) => cell(c === 'at' ? new Date(r[c]).toISOString() : r[c])).join(',')).join('\n') + '\n';
};

module.exports = { router, requestLogger, logError, event, prune, query, summary, csv, SOURCES };
