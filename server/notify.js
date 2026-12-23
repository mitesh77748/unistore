// Every customer/seller/delivery message goes out on WhatsApp only (no SMS).
// With WHATSAPP_PHONE_NUMBER_ID + WHATSAPP_TOKEN in .env the store calls the WhatsApp Cloud API itself;
// otherwise it posts each event to the Auto Appy webhook, whose workflow sends it. Every message is also stored in `notifications`.
const { run, get, all, now, J } = require('./db');
const { cfg } = require('./util');

const { msg } = require('./messages');

function fill(tpl, vars) {
  return tpl.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
}

const waDirect = () => !!(cfg.whatsapp.phoneId && cfg.whatsapp.token);
const channelOn = () => waDirect() || !!cfg.autoappyEvents;

// Meta error codes → a sentence a customer or admin understands
function waReason(err) {
  const c = err && err.code, m = (err && (err.error_data && err.error_data.details)) || (err && err.message) || 'WhatsApp error';
  if (c === 131030) return 'This number is not in the allowed test list. Add it under "To" in Meta → WhatsApp → API Setup.';
  if (c === 131047 || c === 131051) return 'WhatsApp only allows a plain message within 24 hours of the customer messaging you. Send "hi" to the business number first, or set an approved template.';
  if (c === 131026) return 'This number is not on WhatsApp.';
  if (c === 190 || c === 10 || c === 200) return 'The WhatsApp token is invalid or expired. Update WHATSAPP_TOKEN in .env and restart.';
  if (c === 100 && /phone/i.test(m)) return 'WHATSAPP_PHONE_NUMBER_ID looks wrong. Check it in Meta → WhatsApp → API Setup.';
  if (c === 132001) return 'The OTP template name or language does not match an approved template.';
  return `${m}${c ? ' (code ' + c + ')' : ''}`;
}

async function sendDirect(payload) {
  const w = cfg.whatsapp;
  const code = payload.data && payload.data.code;
  const body = payload.event === 'auth.otp' && w.otpTemplate && code
    ? { messaging_product: 'whatsapp', to: payload.to, type: 'template', template: { name: w.otpTemplate, language: { code: w.otpTemplateLang },
        components: [{ type: 'body', parameters: [{ type: 'text', text: String(code) }] }, { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: String(code) }] }] } }
    : { messaging_product: 'whatsapp', recipient_type: 'individual', to: payload.to, type: 'text', text: { preview_url: payload.event !== 'auth.otp', body: payload.message } };
  const r = await fetch(`https://graph.facebook.com/${w.version}/${encodeURIComponent(w.phoneId)}/messages`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${w.token}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) return { ok: false, error: waReason(j.error || { message: `HTTP ${r.status}` }) };
  return { ok: true, ref: j.messages && j.messages[0] && j.messages[0].id };
}

// returns { ok, error } so callers that need the message (login codes) can tell the user if it failed
async function deliver(id, payload) {
  if (!channelOn()) { run("UPDATE notifications SET status='logged' WHERE id=?", id); return { ok: true, logged: true }; }
  try {
    let res;
    if (waDirect()) res = await sendDirect(payload);
    else {
      const r = await fetch(cfg.autoappyEvents, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(15000) });
      res = r.ok ? { ok: true } : { ok: false, error: `Auto Appy webhook HTTP ${r.status}` };
    }
    run('UPDATE notifications SET status=?, error=? WHERE id=?', res.ok ? 'sent' : 'failed', res.ok ? (res.ref ? 'id ' + res.ref : null) : res.error, id);
    return res;
  } catch (e) {
    const msg = e.name === 'TimeoutError' ? 'WhatsApp did not answer in 15 seconds' : String(e.message);
    run("UPDATE notifications SET status='failed', error=? WHERE id=?", msg, id);
    return { ok: false, error: msg };
  }
}

// send(event, userId, message, data) – fire-and-forget
function send(event, userId, message, data = {}) {
  const u = userId ? get('SELECT id, name, phone, marketing_opt_out FROM users WHERE id=?', userId) : null;
  const phone = data.phone || (u && u.phone);
  if (!phone) return Promise.resolve({ ok: false, error: 'No phone number' });
  if (data.marketing && u && u.marketing_opt_out) return Promise.resolve({ ok: false, error: 'Opted out' }); // user replied STOP
  const to = phone.replace(/\D/g, '').replace(/^(\d{10})$/, '91$1');
  const payload = { event, channel: 'whatsapp', to, name: u ? u.name : data.name, message, data, at: new Date().toISOString() };
  // login codes go to WhatsApp only; the stored copy is masked, like any store's message log
  const mask = (x) => (data.code ? String(x).split(String(data.code)).join('••••••') : x);
  const stored = data.code ? { ...payload, message: mask(message), data: { ...data, code: '••••••' } } : payload;
  const { lastInsertRowid } = run('INSERT INTO notifications (user_id, phone, event, message, payload_json, status, at) VALUES (?,?,?,?,?,?,?)',
    u ? u.id : null, to, event, mask(message), JSON.stringify(stored), 'queued', now());
  return deliver(lastInsertRowid, payload);
}

// order journey messages: adds the item summary, total, payment and order link for every status
function orderStatus(order, status, extra = {}) {
  const kind = `order.${status}`;
  let items = '';
  try {
    const its = all('SELECT title, options_json, qty FROM order_items WHERE order_id=?' + (extra.shipment_id ? ' AND shipment_id=?' : ''), ...[order.id].concat(extra.shipment_id ? [extra.shipment_id] : []));
    if (its.length) {
      const o = Object.values(J(its[0].options_json, {})).filter((x) => !new RegExp(`(^|[^a-z0-9])${String(x).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(its[0].title.toLowerCase())).join(', ');
      items = `${its[0].title}${o ? ' (' + o + ')' : ''}${its[0].qty > 1 ? ' × ' + its[0].qty : ''}${its.length > 1 ? ` +${its.length - 1} more` : ''}`;
    }
  } catch {}
  const pm = String(order.payment_method || '');
  if (status === 'placed') {
    try {
      const u = get('SELECT name FROM users WHERE id=?', order.user_id);
      if (u && u.name && !extra.name) extra.name = String(u.name).split(' ')[0];
      const s = get("SELECT MAX(expected_at) eta FROM shipments WHERE order_id=? AND status<>'cancelled'", order.id);
      if (s && s.eta && !extra.eta) extra.eta = new Date(s.eta).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
    } catch {}
  }
  const vars = { order: order.id, total: order.total, items, link: `${cfg.appUrl}/#/orders/${order.id}`,
    payment: pm === 'cod' ? 'Cash on delivery' : pm ? 'Paid online' : '', cod: pm === 'cod', prepaid: pm !== 'cod' && order.payment_status === 'paid', ...extra };
  let text;
  try { text = msg(kind, vars); } catch { return; } // a status with no customer message
  send(kind, order.user_id, text, { order_id: order.id, status, ...extra });
}

module.exports = { send, orderStatus, fill, channelOn, waDirect, msg };
