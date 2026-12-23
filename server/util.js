const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// --- load .env (no dependency) ---
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*([^#]*)/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
  }
}
const cfg = {
  port: +(process.env.PORT || 4000),
  appUrl: process.env.APP_URL || `http://localhost:${process.env.PORT || 4000}`,
  secret: process.env.AUTH_SECRET || 'dev-only-secret-change-me',
  codMax: +(process.env.COD_MAX_AMOUNT || 10000),
  freeDeliveryAbove: +(process.env.FREE_DELIVERY_ABOVE || 499),
  deliveryFee: +(process.env.DELIVERY_FEE || 40),
  codFee: +(process.env.COD_FEE || 25),
  lowStock: +(process.env.LOW_STOCK_SHOW || 10), // "Only X left" shows from this many pieces down
  cashfree: {
    env: process.env.CASHFREE_ENV || 'sandbox',
    appId: process.env.CASHFREE_APP_ID || '',
    secret: process.env.CASHFREE_SECRET_KEY || '',
  },
  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  autoappyEvents: process.env.AUTOAPPY_EVENTS_WEBHOOK || '',
  // WhatsApp Cloud API used directly by the store (takes priority over the Auto Appy webhook when both are set)
  whatsapp: {
    phoneId: (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim(),
    token: (process.env.WHATSAPP_TOKEN || '').trim().replace(/^bearer\s+/i, ''),
    version: process.env.WHATSAPP_API_VERSION || 'v21.0',
    otpTemplate: (process.env.WHATSAPP_OTP_TEMPLATE || '').trim(), // approved authentication template; empty = plain text (test mode)
    otpTemplateLang: process.env.WHATSAPP_OTP_TEMPLATE_LANG || 'en',
  },
  autoappyChat: process.env.AUTOAPPY_CHAT_WEBHOOK || '',
  autoappyInventory: (process.env.AUTOAPPY_INVENTORY_WEBHOOK || '').trim(), // workflow "UniStore – Inventory stock sync": used by Test connection
};

// --- passwords ---
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
}
function checkPassword(pw, stored) {
  if (!stored) return false;
  const [salt, h] = stored.split(':');
  const got = crypto.scryptSync(pw, salt, 32);
  return crypto.timingSafeEqual(got, Buffer.from(h, 'hex'));
}

// --- signed tokens (HMAC, 7 days) ---
const b64 = (s) => Buffer.from(s).toString('base64url');
function signToken(payload, ttlMs = 7 * 864e5) {
  const body = b64(JSON.stringify({ ...payload, exp: Date.now() + ttlMs }));
  const sig = crypto.createHmac('sha256', cfg.secret).update(body).digest('base64url');
  return body + '.' + sig;
}
function verifyToken(t) {
  if (!t || !t.includes('.')) return null;
  const [body, sig] = t.split('.');
  const want = crypto.createHmac('sha256', cfg.secret).update(body).digest('base64url');
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  const p = JSON.parse(Buffer.from(body, 'base64url').toString());
  return p.exp > Date.now() ? p : null;
}

const otp = (n = 4) => String(crypto.randomInt(10 ** (n - 1), 10 ** n));
const money = (n) => Math.round(n * 100) / 100;
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
const maskPhone = (p) => (p ? p.slice(0, 2) + '******' + p.slice(-2) : '');

class HttpError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }
const fail = (status, msg, extra) => { throw new HttpError(status, msg, extra); };

module.exports = { cfg, hashPassword, checkPassword, signToken, verifyToken, otp, money, slugify, maskPhone, HttpError, fail };
