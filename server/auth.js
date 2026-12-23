const express = require('express');
const { get, all, run, now, log, J } = require('./db');
const { cfg, hashPassword, checkPassword, signToken, verifyToken, otp, fail } = require('./util');
const notify = require('./notify');

// role → which panel it lands on. Each role may open only its own pages/APIs.
const HOME = { customer: '/', seller: '/seller', delivery: '/delivery', support: '/support', admin: '/admin' };

function userFromReq(req) {
  const h = req.headers.authorization || '';
  const p = verifyToken(h.startsWith('Bearer ') ? h.slice(7) : null);
  if (!p) return null;
  const u = get('SELECT id, name, email, phone, role, status, loyalty_points FROM users WHERE id=?', p.uid);
  return u && u.status === 'active' ? u : null;
}
// attaches req.user if present
const optional = (req, _res, next) => { req.user = userFromReq(req); next(); };
// requires login, and (optionally) one of the given roles
const need = (...roles) => (req, res, next) => {
  const u = userFromReq(req);
  if (!u) return res.status(401).json({ error: 'Please log in to continue', login: true });
  if (roles.length && !roles.includes(u.role))
    return res.status(403).json({ error: 'Access denied: this page is not for your role', home: HOME[u.role] });
  req.user = u; next();
};

const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role, home: HOME[u.role], loyalty_points: u.loyalty_points });
const session = (u) => ({ token: signToken({ uid: u.id, role: u.role }), user: publicUser(get('SELECT * FROM users WHERE id=?', u.id)) });
const OTP_MINUTES = 10;
// one check for every WhatsApp code: tells the user exactly what went wrong
function checkCode(phone, code) {
  const row = get('SELECT * FROM otp_codes WHERE phone=?', phone);
  if (!row) fail(400, 'No active code for this number. Tap "Resend code" to get a new one.', { expired: true });
  if (row.expires_at < now()) fail(400, 'This code has expired. Tap "Resend code" to get a new one.', { expired: true });
  if (row.tries >= 5) fail(429, 'Too many wrong attempts. Tap "Resend code" to get a new one.', { expired: true });
  if (row.code !== String(code || '').trim()) {
    run('UPDATE otp_codes SET tries=tries+1 WHERE phone=?', phone);
    const left = 4 - row.tries;
    fail(400, left > 0 ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'Too many wrong attempts. Tap "Resend code" to get a new one.');
  }
}
const normPhone = (p) => String(p || '').replace(/\D/g, '').replace(/^91(\d{10})$/, '$1');

const r = express.Router();

// Password login (email or phone). 5 wrong tries → locked for 15 minutes.
r.post('/login', (req, res) => {
  const { id, password } = req.body || {};
  const key = String(id || '').trim().toLowerCase();
  const u = get('SELECT * FROM users WHERE lower(email)=? OR phone=?', key, normPhone(key));
  if (!u) fail(401, 'No account found with that email or phone');
  if (u.status !== 'active') fail(403, 'This account is not active');
  if (u.locked_until > now()) fail(423, `Too many wrong tries. Try again in ${Math.ceil((u.locked_until - now()) / 60000)} min, or log in with WhatsApp OTP.`);
  if (!checkPassword(String(password || ''), u.password_hash)) {
    const n = u.failed_logins + 1;
    run('UPDATE users SET failed_logins=?, locked_until=? WHERE id=?', n >= 5 ? 0 : n, n >= 5 ? now() + 15 * 60e3 : 0, u.id);
    fail(401, n >= 5 ? 'Account locked for 15 minutes after 5 wrong tries' : `Wrong password (${5 - n} tries left)`);
  }
  run('UPDATE users SET failed_logins=0, locked_until=0 WHERE id=?', u.id);
  log(u, 'login', 'user', u.id);
  res.json(session(u));
});

// OTP login over WhatsApp (no SMS). New phone numbers become customer accounts.
r.post('/otp/request', async (req, res) => {
  const phone = normPhone(req.body.phone);
  if (!/^[6-9]\d{9}$/.test(phone)) fail(400, 'Enter a valid 10-digit mobile number');
  const code = otp(6);
  run('INSERT OR REPLACE INTO otp_codes (phone, code, expires_at, tries) VALUES (?,?,?,0)', phone, code, now() + OTP_MINUTES * 60e3);
  const u = get('SELECT id FROM users WHERE phone=?', phone);
  const sent = await notify.send('auth.otp', u ? u.id : null, notify.msg('auth.otp', { code }), { phone, code });
  if (notify.channelOn() && !sent.ok) { run('DELETE FROM otp_codes WHERE phone=?', phone); fail(502, `We couldn't send the code on WhatsApp. ${sent.error || ''}`.trim()); }
  // Without WhatsApp configured (local dev), return the code so you can test.
  res.json({ sent: true, existing: !!u, expiresIn: OTP_MINUTES * 60, devCode: notify.channelOn() ? undefined : code });
});

r.post('/otp/verify', (req, res) => {
  const phone = normPhone(req.body.phone);
  checkCode(phone, req.body.code);
  run('DELETE FROM otp_codes WHERE phone=?', phone);
  let u = get('SELECT * FROM users WHERE phone=?', phone);
  if (!u) {
    const name = String(req.body.name || '').trim() || 'Customer';
    const id = Number(run("INSERT INTO users (name, phone, role, created_at) VALUES (?,?, 'customer', ?)", name, phone, now()).lastInsertRowid);
    run('INSERT INTO wallet (user_id, balance) VALUES (?,0)', id);
    u = get('SELECT * FROM users WHERE id=?', id);
    notify.send('user.welcome', id, notify.msg('user.welcome', { name }));
  }
  if (u.status !== 'active') fail(403, 'This account is not active');
  run('UPDATE users SET failed_logins=0, locked_until=0 WHERE id=?', u.id);
  res.json(session(u));
});

// ---------- Sign in with Google (Google Identity Services ID token, verified with Google's public keys) ----------
let jwks = { keys: [], exp: 0 };
async function googleKeys() {
  if (jwks.exp > Date.now()) return jwks.keys;
  const r = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  const maxAge = +((r.headers.get('cache-control') || '').match(/max-age=(\d+)/) || [0, 3600])[1];
  jwks = { keys: (await r.json()).keys, exp: Date.now() + maxAge * 1000 };
  return jwks.keys;
}
async function verifyGoogleIdToken(token) {
  const crypto = require('crypto');
  const [h, p, s] = String(token || '').split('.');
  if (!s) fail(400, 'Invalid Google token');
  let header, payload;
  try { header = JSON.parse(Buffer.from(h, 'base64url').toString()); payload = JSON.parse(Buffer.from(p, 'base64url').toString()); }
  catch { fail(400, 'Invalid Google token'); }
  const jwk = (await googleKeys()).find((k) => k.kid === header.kid);
  if (!jwk || header.alg !== 'RS256') fail(401, 'Unknown Google signing key');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(h + '.' + p), crypto.createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(s, 'base64url'));
  if (!ok) fail(401, 'Google token signature is invalid');
  if (payload.aud !== cfg.googleClientId) fail(401, 'Google token is for a different app');
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss)) fail(401, 'Bad Google token issuer');
  if (payload.exp * 1000 < Date.now()) fail(401, 'Google token expired');
  if (!payload.email_verified) fail(401, 'Google email is not verified');
  return payload;
}
r.post('/google', async (req, res) => {
  if (!cfg.googleClientId) fail(400, 'Google sign-in is not configured (GOOGLE_CLIENT_ID)');
  const g = await verifyGoogleIdToken(req.body.credential);
  let u = get('SELECT * FROM users WHERE google_sub=?', g.sub) || get('SELECT * FROM users WHERE lower(email)=lower(?)', g.email);
  if (!u) {
    const id = Number(run("INSERT INTO users (name, email, google_sub, role, created_at) VALUES (?,?,?, 'customer', ?)", g.name || g.email.split('@')[0], g.email, g.sub, now()).lastInsertRowid);
    run('INSERT INTO wallet (user_id, balance) VALUES (?,0)', id);
    u = get('SELECT * FROM users WHERE id=?', id);
  } else if (!u.google_sub) run('UPDATE users SET google_sub=? WHERE id=?', g.sub, u.id);
  if (u.status !== 'active') fail(403, 'This account is not active');
  log(u, 'login.google', 'user', u.id);
  res.json({ ...session(u), needPhone: !u.phone });
});
// add / change WhatsApp number on a logged-in account (OTP sent on WhatsApp)
r.post('/phone/verify', need(), (req, res) => {
  const phone = normPhone(req.body.phone);
  checkCode(phone, req.body.code);
  if (get('SELECT 1 FROM users WHERE phone=? AND id<>?', phone, req.user.id)) fail(409, 'This number is already used by another account');
  run('DELETE FROM otp_codes WHERE phone=?', phone);
  run('UPDATE users SET phone=? WHERE id=?', phone, req.user.id);
  const u = get('SELECT * FROM users WHERE id=?', req.user.id);
  notify.send('user.welcome', u.id, notify.msg('user.welcome', { name: u.name, linked: true }));
  res.json(session(u));
});

r.post('/register', (req, res) => {
  const { name, email, phone, password, asSeller, storeName, gstin } = req.body || {};
  const ph = normPhone(phone);
  if (!name || !/^[6-9]\d{9}$/.test(ph)) fail(400, 'Name and a valid 10-digit mobile number are required');
  if (!password || password.length < 8) fail(400, 'Password must be at least 8 characters');
  if (get('SELECT id FROM users WHERE phone=? OR (email IS NOT NULL AND lower(email)=lower(?))', ph, email || '')) fail(409, 'An account with this phone or email already exists');
  const role = asSeller ? 'seller' : 'customer';
  const id = Number(run('INSERT INTO users (name,email,phone,password_hash,role,created_at) VALUES (?,?,?,?,?,?)', name, email || null, ph, hashPassword(password), role, now()).lastInsertRowid);
  run('INSERT INTO wallet (user_id, balance) VALUES (?,0)', id);
  if (asSeller) {
    if (!storeName || !gstin) fail(400, 'Store name and GSTIN are required for sellers');
    run("INSERT INTO sellers (user_id, store_name, gstin, kyc_status, created_at) VALUES (?,?,?, 'pending', ?)", id, storeName, gstin, now());
  }
  const u = get('SELECT * FROM users WHERE id=?', id);
  log(u, 'register', 'user', id, { role });
  res.json(session(u));
});

r.get('/me', need(), (req, res) => {
  const u = get('SELECT * FROM users WHERE id=?', req.user.id);
  const extra = {};
  if (u.role === 'seller') extra.seller = get('SELECT * FROM sellers WHERE user_id=?', u.id);
  extra.wallet = (get('SELECT balance FROM wallet WHERE user_id=?', u.id) || {}).balance || 0;
  res.json({ user: publicUser(u), ...extra });
});

r.patch('/me', need(), (req, res) => {
  const { name, email, birthday, marketing_opt_out } = req.body || {};
  run('UPDATE users SET name=COALESCE(?,name), email=COALESCE(?,email), birthday=COALESCE(?,birthday), marketing_opt_out=COALESCE(?,marketing_opt_out) WHERE id=?',
    name ?? null, email ?? null, birthday ?? null, marketing_opt_out == null ? null : (marketing_opt_out ? 1 : 0), req.user.id);
  res.json({ ok: true });
});

// change or set a password. The current password is needed, unless the user has none yet (OTP/Google accounts)
// or signed in with a WhatsApp code in the last 15 minutes ("forgot password" → log in with OTP → set a new one).
r.post('/password', need(), (req, res) => {
  const { current, next: pw } = req.body || {};
  const u = get('SELECT * FROM users WHERE id=?', req.user.id);
  if (typeof pw !== 'string' || pw.length < 8 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) fail(400, 'Use at least 8 characters with letters and numbers');
  const viaOtp = get("SELECT 1 x FROM login_events WHERE user_id=? AND method='whatsapp_otp' AND ok=1 AND at>?", u.id, now() - 15 * 60e3);
  if (u.password_hash && !viaOtp && !checkPassword(String(current || ''), u.password_hash)) fail(400, 'Current password is wrong');
  run('UPDATE users SET password_hash=?, failed_logins=0, locked_until=0 WHERE id=?', hashPassword(pw), u.id);
  log(u, 'password.change', 'user', u.id);
  notify.send('user.security', u.id, notify.msg('user.security'));
  res.json({ ok: true });
});
r.get('/me/security', need(), (req, res) => res.json({
  hasPassword: !!get('SELECT password_hash FROM users WHERE id=?', req.user.id).password_hash,
  otpRecently: !!get("SELECT 1 x FROM login_events WHERE user_id=? AND method='whatsapp_otp' AND ok=1 AND at>?", req.user.id, now() - 15 * 60e3),
  google: !!get('SELECT google_sub FROM users WHERE id=?', req.user.id).google_sub,
  recent: all('SELECT at, method, ok, reason, ip, ua FROM login_events WHERE user_id=? ORDER BY at DESC LIMIT 10', req.user.id),
}));

// download my data (data protection: right to access)
r.get('/me/export', need(), (req, res) => {
  const id = req.user.id;
  const strip = (o) => { if (!o) return o; const { password_hash, google_sub, failed_logins, locked_until, ...rest } = o; return rest; };
  const data = {
    exported_at: new Date().toISOString(), account: strip(get('SELECT * FROM users WHERE id=?', id)),
    addresses: all('SELECT * FROM addresses WHERE user_id=?', id),
    orders: all('SELECT * FROM orders WHERE user_id=?', id).map((o) => ({ ...o, address_json: undefined, address: J(o.address_json, {}), items: all('SELECT title, options_json, qty, price, mrp, return_status FROM order_items WHERE order_id=?', o.id) })),
    returns: all('SELECT * FROM returns WHERE user_id=?', id), wallet: get('SELECT balance FROM wallet WHERE user_id=?', id) || { balance: 0 },
    reviews: all('SELECT product_id, rating, title, body, created_at FROM reviews WHERE user_id=?', id),
    wishlist: all('SELECT w.product_id, p.title, w.added_at FROM wishlist w LEFT JOIN products p ON p.id=w.product_id WHERE w.user_id=?', id),
    cart: all('SELECT * FROM cart_items WHERE user_id=?', id),
    support_tickets: all('SELECT * FROM tickets WHERE user_id=?', id).map((t) => ({ ...t, messages: all('SELECT body, at FROM ticket_messages WHERE ticket_id=? AND internal=0', t.id) })),
    whatsapp_messages: all('SELECT event, message, status, at FROM notifications WHERE user_id=?', id),
    sign_ins: all('SELECT at, method, ok, ip, ua FROM login_events WHERE user_id=?', id),
    activity: all('SELECT at, type, path, product_id, query FROM events WHERE user_id=? ORDER BY at DESC LIMIT 5000', id),
  };
  log(req.user, 'data.export', 'user', id);
  res.set('content-disposition', `attachment; filename="my-unistore-data-${new Date().toISOString().slice(0, 10)}.json"`).json(data);
});

// delete my account (data protection: right to erasure). Orders and invoices stay for tax law (8 years), without contact details.
r.post('/me/delete', need('customer'), (req, res) => {
  const u = req.user;
  if ((req.body || {}).confirm !== 'DELETE') fail(400, 'Type DELETE to confirm');
  const open = get("SELECT COUNT(*) n FROM orders WHERE user_id=? AND status NOT IN ('delivered','cancelled','payment_failed','pending_payment','returned','rto')", u.id).n;
  if (open) fail(400, `You have ${open} order(s) on the way. You can delete your account once they are delivered or cancelled.`);
  const openRet = get("SELECT COUNT(*) n FROM returns WHERE user_id=? AND status NOT IN ('refunded','rejected','exchanged')", u.id).n;
  if (openRet) fail(400, 'You have a return or refund in progress. Please wait until it is complete.');
  const wallet = (get('SELECT balance FROM wallet WHERE user_id=?', u.id) || {}).balance || 0;
  if (wallet > 0 && !(req.body || {}).forfeitWallet) fail(400, `Your wallet has ₹${wallet}. Use it first, or confirm that you give it up.`, { wallet });
  require('./db').tx(() => {
    for (const t of ['addresses', 'cart_items', 'wishlist', 'notify_me', 'product_views', 'reservations', 'wallet']) run(`DELETE FROM ${t} WHERE user_id=?`, u.id);
    run('DELETE FROM newsletter WHERE user_id=?', u.id);
    run('UPDATE notifications SET phone=NULL, message=\'[deleted]\', payload_json=NULL WHERE user_id=?', u.id);
    run("UPDATE events SET ip=NULL, ua=NULL WHERE user_id=?", u.id);
    run("UPDATE login_events SET identifier=NULL, ip=NULL, ua=NULL WHERE user_id=?", u.id);
    run("UPDATE users SET name='Deleted user', email=NULL, phone=NULL, password_hash=NULL, google_sub=NULL, birthday=NULL, status='deleted', marketing_opt_out=1, loyalty_points=0 WHERE id=?", u.id);
  });
  log(u, 'account.delete', 'user', u.id);
  res.json({ ok: true });
});

module.exports = { router: r, need, optional, HOME, userFromReq };
