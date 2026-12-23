// Cashfree Payment Gateway (PG API version 2023-08-01).
// Without CASHFREE_APP_ID / CASHFREE_SECRET_KEY online payment is switched off: checkout offers cash on delivery only.
// There is no dummy or demo payment page.
const crypto = require('crypto');
const { cfg } = require('./util');

const base = () => (cfg.cashfree.env === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg');
const live = () => !!(cfg.cashfree.appId && cfg.cashfree.secret);
const OFF = 'Online payment is not available right now. Please choose Cash on delivery.';
// Cashfree only calls https addresses. On http://localhost the store confirms the payment itself
// when the customer comes back from Cashfree (POST /api/payments/verify), so no notify URL is sent.
const notifyUrl = (path) => (/^https:\/\//i.test(cfg.appUrl) ? `${cfg.appUrl}${path}` : undefined);
const phoneOf = (user, order) => {
  let p = String((user && user.phone) || '');
  if (!p && order) { try { p = String(JSON.parse(order.address_json || '{}').phone || ''); } catch {} }
  return p.replace(/\D/g, '').slice(-10);
};
const amt = (n) => Math.round(Number(n) * 100) / 100; // Cashfree: rupees with at most 2 decimals
// Cashfree's own example format: 2021-10-14T15:04:05+05:30 (IST, no milliseconds)
const istIso = (ms) => new Date(ms + 330 * 60e3).toISOString().slice(0, 19) + '+05:30';
// A payment link is opened on the customer's phone, where "localhost" means nothing: only send a return address the phone can reach.
const isPublic = () => /^https?:\/\//i.test(cfg.appUrl) && !/\/\/(localhost|127\.0\.0\.1|\[::1\]|[^/]*\.localhost)(:|\/|$)/i.test(cfg.appUrl);
const needPhone = (p) => { if (p.length !== 10) throw new Error('Add a 10-digit mobile number in My Account (or on the delivery address) to pay online.'); return p; };
const headers = () => ({
  'content-type': 'application/json', 'x-api-version': '2023-08-01',
  'x-client-id': cfg.cashfree.appId, 'x-client-secret': cfg.cashfree.secret,
});

// Cashfree can refuse a non-https return address; then we send none (the store still confirms the payment itself).
const refusedUrl = (j) => /return_url|https/i.test(String((j && j.message) || ''));
async function createOrder(order, user) {
  const cfOrderId = `US_${order.id}_${Date.now()}`;
  if (!live()) throw new Error(OFF);
  const phone = needPhone(phoneOf(user, order));
  const send = (withReturn) => fetch(`${base()}/orders`, {
    method: 'POST', headers: headers(), body: JSON.stringify({
      order_id: cfOrderId, order_amount: amt(order.total), order_currency: 'INR',
      // customer_id: 3-50 letters/digits only
      customer_details: { customer_id: `UNISTORE${user.id}`, customer_phone: phone, customer_name: String(user.name || '').slice(0, 100) || undefined, customer_email: user.email || undefined },
      order_meta: { return_url: withReturn ? `${cfg.appUrl}/#/payment-return?order=${order.id}` : undefined, notify_url: notifyUrl('/api/payments/cashfree/webhook') },
      order_note: `UniStore order #${order.id}`,
    }),
  });
  let r = await send(true);
  let j = await r.json().catch(() => ({}));
  if (!r.ok && refusedUrl(j)) { r = await send(false); j = await r.json().catch(() => ({})); }
  if (!r.ok) throw new Error(r.status === 401 ? 'Cashfree keys are wrong. Check CASHFREE_APP_ID / CASHFREE_SECRET_KEY and that CASHFREE_ENV matches them (sandbox for test keys).' : 'Cashfree: ' + (j.message || 'could not start the payment'));
  return { cfOrderId, paymentSessionId: j.payment_session_id };
}

// Cashfree Payment Link (POST /pg/links) for the order's final amount. The checkout's Pay button opens it
// (a copy goes to WhatsApp); Cashfree notifies the store (notify_url) and Auto Appy ("Payment via Link") when it is paid.
async function createLink(order, user, minutes = 60) {
  const linkId = `USL_${order.id}_${Date.now()}`;
  if (!live()) throw new Error(OFF);
  const phone = needPhone(phoneOf(user, order));
  const send = (withReturn, id) => fetch(`${base()}/links`, {
    method: 'POST', headers: { ...headers(), 'x-idempotency-key': id }, body: JSON.stringify({
      link_id: id, link_amount: amt(order.total), link_currency: 'INR', link_purpose: `UniStore order #${order.id}`,
      customer_details: { customer_phone: phone, customer_name: String(user.name || '').slice(0, 100) || undefined, customer_email: user.email || undefined },
      link_notify: { send_sms: false, send_email: !!user.email }, // WhatsApp only, no SMS
      link_meta: { return_url: withReturn && isPublic() ? `${cfg.appUrl}/#/payment-return?order=${order.id}` : undefined, notify_url: notifyUrl('/api/payments/cashfree/link-webhook') },
      link_expiry_time: istIso(Date.now() + minutes * 60e3),
      link_notes: { store_order_id: String(order.id) },
    }),
  });
  let id = linkId;
  let r = await send(true, id);
  let j = await r.json().catch(() => ({}));
  if (!r.ok && refusedUrl(j)) { id = linkId + 'b'; r = await send(false, id); j = await r.json().catch(() => ({})); }
  if (!r.ok) throw new Error(r.status === 401 ? 'Cashfree keys are wrong. Check CASHFREE_APP_ID / CASHFREE_SECRET_KEY and that CASHFREE_ENV matches them (sandbox for test keys).' : 'Cashfree: ' + (j.message || 'could not create the payment link'));
  return { linkId: id, url: j.link_url };
}
async function linkStatus(linkId) {
  if (!live()) return null;
  const r = await fetch(`${base()}/links/${encodeURIComponent(linkId)}`, { headers: headers() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return null;
  return { status: j.link_status, paid: j.link_amount_paid }; // ACTIVE | PAID | PARTIALLY_PAID | EXPIRED | CANCELLED
}
// Cancel an unpaid link (only ACTIVE links can be cancelled). Returns the link's status afterwards, or null if Cashfree can't be reached.
async function cancelLink(linkId) {
  if (!live() || !linkId) return null;
  try {
    const r = await fetch(`${base()}/links/${encodeURIComponent(linkId)}/cancel`, { method: 'POST', headers: headers() });
    const j = await r.json().catch(() => ({}));
    if (r.ok) return j.link_status || 'CANCELLED';
    const s = await linkStatus(linkId);
    return (s && s.status) || null;
  } catch { return null; }
}

// The Cashfree order behind a paid link: refunds are made against it.
// Cashfree answers with a list of orders (or { orders: [...] } in some versions); the default filter is PAID.
async function linkOrderId(linkId) {
  if (!live() || !linkId) return null;
  try {
    const r = await fetch(`${base()}/links/${encodeURIComponent(linkId)}/orders`, { headers: headers() });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) return null;
    const list = Array.isArray(j) ? j : j.orders || j.data || [];
    const paid = list.find((x) => x && x.order_status === 'PAID') || list[0];
    return (paid && paid.order_id) || null;
  } catch { return null; }
}

async function fetchStatus(cfOrderId) {
  if (!live()) return null;
  const r = await fetch(`${base()}/orders/${encodeURIComponent(cfOrderId)}`, { headers: headers() });
  const j = await r.json().catch(() => ({}));
  return r.ok ? j.order_status : null; // ACTIVE | PAID | EXPIRED | TERMINATED | TERMINATION_REQUESTED
}
// Stop an unpaid order so it can't be paid after the store gives the items back.
// Cashfree may refuse when a payment already went through: the status returned then says PAID.
async function terminateOrder(cfOrderId) {
  if (!live() || !cfOrderId) return null;
  try {
    const r = await fetch(`${base()}/orders/${encodeURIComponent(cfOrderId)}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ order_status: 'TERMINATED' }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.order_status) return j.order_status;
    return (await fetchStatus(cfOrderId)) || null;
  } catch { return null; }
}

// x-webhook-signature = base64( HMAC_SHA256( timestamp + rawBody, secretKey ) )
function verifyWebhook(rawBody, timestamp, signature) {
  if (!live() || !signature || !timestamp) return false;
  const want = crypto.createHmac('sha256', cfg.cashfree.secret).update(timestamp + rawBody).digest('base64');
  return want.length === signature.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(signature));
}

// Refund to the customer's original payment. A link payment is refunded against the order Cashfree made for the link.
async function refund(order, amount, refundId) {
  if (!live()) return { ok: false, message: 'Cashfree keys are not set' };
  const cfId = order.cf_link_id ? await linkOrderId(order.cf_link_id) : order.cf_order_id;
  if (!cfId) return { ok: false, message: 'Cashfree has no paid order for this purchase' };
  const r = await fetch(`${base()}/orders/${encodeURIComponent(cfId)}/refunds`, {
    method: 'POST', headers: headers(), body: JSON.stringify({ refund_amount: amt(amount), refund_id: refundId, refund_note: `UniStore order #${order.id}` }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) console.error(`Cashfree refund for order #${order.id} failed:`, r.status, j.message || '');
  return { ok: r.ok, status: j.refund_status, message: j.message };
}

module.exports = { live, OFF, phoneOf, createLink, linkStatus, linkOrderId, cancelLink, createOrder, fetchStatus, terminateOrder, verifyWebhook, refund, mode: () => cfg.cashfree.env, _test: { amt, istIso, isPublic } };
