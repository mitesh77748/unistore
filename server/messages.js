// Every WhatsApp message the store sends, in one place and one layout (sent as normal text messages, no templates).
//
//   <emoji> *Headline in bold*            ← what happened, in a few words
//
//   One or two plain sentences.            ← what it means for the reader
//
//   Order: #1042                           ← key facts, one per line ("Label: value")
//   Items: Cotton Kurta (Teal, M) +1 more
//   Total: ₹1,299
//
//   👉 Track your order: https://…          ← one clear next step with its link
//
//   _UniStore_ · Help: https://…/#/help    ← footer (offers also say how to stop them)
//
// WhatsApp formatting: *bold*, _italic_. Keep messages short; one link per message where possible.
const { cfg } = require('./util');

const STORE = () => {
  try { return require('./store').settings().store_name || 'UniStore'; } catch { return 'UniStore'; }
};
const url = (p = '') => `${(cfg.appUrl || '').replace(/\/$/, '')}/${p.replace(/^\//, '')}`;
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const clean = (s) => String(s ?? '').replace(/[*_~`]/g, '').trim(); // user text must not break WhatsApp formatting

function build({ icon, title, text, facts = [], cta, footer, kind = 'service' }) {
  const out = [`${icon} *${title}*`];
  if (text) out.push('', ...[].concat(text).filter(Boolean));
  const f = facts.filter(([, v]) => v !== undefined && v !== null && v !== '');
  if (f.length) out.push('', ...f.map(([l, v]) => `${l}: ${v}`));
  if (cta) out.push('', `👉 ${cta[0]}: ${cta[1]}`);
  // links stay outside _italics_: a closing underscore right after a link can become part of it on some phones
  const foot = footer || (kind === 'offer'
    ? `_${STORE()}_ · Stop offers: ${url('#/account?tab=privacy')}`
    : kind === 'partner' ? `_${STORE()} partner team_` : `_${STORE()}_ · Help: ${url('#/help')}`);
  out.push('', foot);
  return out.join('\n');
}

const orderFacts = (v, extra = []) => [['Order', `#${v.order}`], ['Items', v.items], ...extra];

const M = {
  // ---------- sign-in & account ----------
  'auth.otp': (v) => [
    `*${v.code}* is your ${STORE()} login code.`, '',
    'It expires in 10 minutes. Never share this code with anyone, not even our staff.', '',
    "_Didn't ask for it? You can ignore this message._",
  ].join('\n'),
  'user.welcome': (v) => build({ icon: '👋', title: `Welcome to ${STORE()}, ${clean(v.name)}!`,
    text: [v.linked ? 'Your WhatsApp number is now linked. Order updates will come here.' : 'Your account is ready. Order updates will come here on WhatsApp.'],
    facts: [['Your welcome offer', '10% off your first order with code *WELCOME10*']], cta: ['Start shopping', url()] }),
  'user.security': () => build({ icon: '🔒', title: 'Your password was changed',
    text: ["If this was you, no action is needed.", "If it wasn't you, sign in with a WhatsApp code right away, set a new password and contact support."],
    cta: ['Secure your account', url('#/account?tab=security')] }),

  // ---------- customer: order journey ----------
  'order.placed': (v) => build({ icon: '🎉', title: `Thank you for your order${v.name ? ', ' + clean(v.name) : ''}!`,
    text: `We've received your order and will confirm it shortly. You'll get a WhatsApp update at every step.`,
    facts: orderFacts(v, [['Total', inr(v.total)], ['Payment', v.prepaid ? 'Paid online ✅' : v.payment], ['Expected delivery', v.eta]]), cta: ['Track your order', v.link] }),
  'order.confirmed': (v) => build({ icon: '✅', title: 'Order confirmed', text: 'The seller has accepted your order and is getting it ready.',
    facts: orderFacts(v, [['Expected delivery', v.eta]]), cta: ['View order', v.link] }),
  'order.packed': (v) => build({ icon: '📦', title: 'Order packed', text: 'Your order is packed and will be handed to the courier soon.',
    facts: orderFacts(v, [['Expected delivery', v.eta]]), cta: ['View order', v.link] }),
  'order.shipped': (v) => build({ icon: '🚚', title: 'Order shipped', text: 'Your order is on its way.',
    facts: orderFacts(v, [['Courier', v.courier], ['Tracking no.', v.awb], ['Expected delivery', v.eta]]), cta: ['Track your order', v.link] }),
  'order.out_for_delivery': (v) => build({ icon: '🛵', title: 'Out for delivery today', text: 'Our delivery partner is on the way. Please keep your phone reachable.',
    facts: orderFacts(v, [['Delivery code', v.otp ? `*${v.otp}*` : ''], ['Amount to pay', v.cod ? inr(v.total) + ' (cash or UPI)' : '']]),
    cta: ['Track your order', v.link], footer: `_Share the delivery code only after you receive your package · ${STORE()}_` }),
  'order.delivered': (v) => build({ icon: '🎉', title: 'Delivered', text: 'Your order has been delivered. We hope you love it!',
    facts: orderFacts(v, [['Return window', v.returnBy ? 'until ' + v.returnBy : '']]), cta: ['Rate your order', v.link] }),
  'order.delivery_failed': (v) => build({ icon: '⚠️', title: "We couldn't deliver today", text: "We'll try again on the next working day. Reply to support if you want to change the address or time.",
    facts: orderFacts(v, [['Reason', clean(v.note) || 'Customer not reachable']]), cta: ['View order', v.link] }),
  'order.cancelled': (v) => build({ icon: '❌', title: 'Order cancelled', text: v.prepaid ? 'Your refund has started. You will get a separate message when it is sent.' : 'No payment was taken for this order.',
    facts: orderFacts(v, [['Reason', clean(v.note)]]), cta: ['View order', v.link] }),
  'order.rto': (v) => build({ icon: '↩️', title: 'Order returning to seller', text: "We couldn't deliver after 3 attempts, so the package is going back to the seller. Any amount paid will be refunded.",
    facts: orderFacts(v, [['Note', clean(v.note)]]), cta: ['View order', v.link] }),
  'order.payment_failed': (v) => build({ icon: '⚠️', title: 'Payment failed', text: "Your payment didn't go through and no money was taken. The items are back in stock, so you can try again.",
    facts: orderFacts(v, [['Amount', inr(v.total)]]), cta: ['Try again', v.link] }),
  'payment.link': (v) => build({ icon: '💳', title: 'Complete your payment', text: 'Use this secure Cashfree link to pay for your order.',
    facts: [['Order', `#${v.order}`], ['Amount', inr(v.total)], ['Link valid for', `${v.minutes} minutes`]], cta: ['Pay now', v.url] }),
  'digital.delivered': (v) => build({ icon: '💾', title: 'Your download is ready', text: 'Your digital item has been delivered to your account.',
    facts: [['Order', `#${v.order}`]], cta: ['Download', v.link] }),

  // ---------- customer: returns, refunds, support ----------
  'order.return_requested': (v) => build({ icon: '↩️', title: 'Return request received', text: "We'll schedule a free pickup and message you the date.",
    facts: orderFacts(v), cta: ['View return', v.link] }),
  'order.return_picked': (v) => build({ icon: '📦', title: 'Return picked up', text: 'Your refund starts after a quick quality check, usually within 2 days.',
    facts: orderFacts(v), cta: ['View return', v.link] }),
  'return.rejected': (v) => build({ icon: '❗', title: 'Return not approved', text: 'If you think this is a mistake, reply to support from your order page.',
    facts: [['Order', `#${v.order}`], ['Reason', clean(v.note) || 'Did not pass the quality check']], cta: ['Get help', url(`#/orders/${v.order}`)] }),
  'return.exchanged': (v) => build({ icon: '🔁', title: 'Exchange approved', text: 'Your replacement will ship within 2 days.',
    facts: [['Order', `#${v.order}`]], cta: ['View order', url(`#/orders/${v.order}`)] }),
  'order.refunded': (v) => build({ icon: '💰', title: 'Refund sent', text: 'Your refund is on its way.',
    facts: orderFacts(v, [['Amount', inr(v.amount)], ['Refunded to', v.method]]), cta: ['View order', v.link] }),
  'ticket.reply': (v) => build({ icon: '💬', title: `Support replied to ticket #${v.ticket}`, text: `"${clean(v.body).slice(0, 300)}"`,
    cta: ['Reply', url('#/account?tab=support')] }),
  'feedback.review': (v) => build({ icon: '⭐', title: 'How was your order?', text: ['Rate the product, seller and delivery. It takes 30 seconds and helps other shoppers.', v.first ? 'Also: how likely are you to recommend us to a friend (0–10)?' : ''],
    facts: [['Order', `#${v.order}`]], cta: ['Rate now', v.link] }),
  'stock.back': (v) => build({ icon: '🔔', title: 'Back in stock', text: `Good news! An item you asked about is available again.`,
    facts: [['Item', clean(v.title)], ['Price', v.price ? inr(v.price) : '']], cta: ['Buy now', v.link], footer: `_${STORE()} · You asked us to tell you when it's back_` }),

  // ---------- customer: offers (max 2 a week, never to people who opted out) ----------
  'offer.sellout': (v) => build({ kind: 'offer', icon: '⏳', title: 'Selling out fast', text: 'An item you looked at may be gone soon.',
    facts: [['Item', clean(v.title)], ['Left in stock', v.left], ['Expected to sell out in', `${v.days} day(s)`]], cta: ['Buy now', v.link] }),
  // bag reminders: 1 hour, 24 hours, 72 hours after the last item was added
  'offer.cart1': (v) => build({ kind: 'offer', icon: '🛒', title: 'You left something in your bag', text: 'Your items are saved. Finish your order in a few taps.',
    facts: [['In your bag', v.items], ['Total', v.total]], cta: ['Complete your order', v.link] }),
  'offer.cart2': (v) => build({ kind: 'offer', icon: '⏳', title: v.low ? 'Selling fast: only a few left' : v.cheaper ? 'Good news: price dropped in your bag' : 'Still thinking it over?',
    text: v.low ? "Items in your bag are running low. We can't hold them for long." : v.cheaper ? 'Something in your bag now costs less than when you added it.' : 'Your bag is waiting. Free delivery above ₹499 and easy returns.',
    facts: [['In your bag', v.items], ['Total', v.total]], cta: ['Go to your bag', v.link] }),
  'offer.cart3': (v) => build({ kind: 'offer', icon: '🎁', title: 'Here is 5% off your bag', text: 'Last reminder: this code is just for you.',
    facts: [['In your bag', v.items], ['Code', `*${v.code}*`], ['Valid for', '48 hours']], cta: ['Use it now', v.link] }),
  'offer.pricedrop': (v) => build({ kind: 'offer', icon: '💸', title: 'Price drop on your wishlist',
    facts: [['Item', clean(v.title)], ['Now', inr(v.price)], ['Was', inr(v.was)]], cta: ['View item', v.link] }),
  'offer.winback': (v) => build({ kind: 'offer', icon: '👋', title: 'We miss you!', text: 'Come back for new arrivals and enjoy 10% off this week.',
    facts: [['Code', `*${v.code}*`], ['Valid for', '7 days']], cta: ['Shop now', v.link] }),
  'offer.birthday': (v) => build({ kind: 'offer', icon: '🎂', title: `Happy birthday, ${clean(v.name)}!`, text: 'A little gift from us to you.',
    facts: [['Your gift', '₹250 off'], ['Code', `*${v.code}*`]], cta: ['Treat yourself', v.link] }),

  // ---------- sellers ----------
  'seller.new_order': (v) => build({ kind: 'partner', icon: '🛍️', title: `New order #${v.order}`, text: 'Please confirm and pack it within 24 hours.',
    facts: [['Items', v.items], ['Value', v.total ? inr(v.total) : '']], cta: ['Open seller panel', url('#/seller/orders')] }),
  'seller.kyc.approved': () => build({ kind: 'partner', icon: '✅', title: 'Seller account approved', text: 'You can now list products and start selling.', cta: ['Add your first product', url('#/seller/products')] }),
  'seller.kyc.rejected': (v) => build({ kind: 'partner', icon: '❗', title: 'Seller application not approved', text: 'Please fix the details below and apply again.',
    facts: [['Reason', clean(v.note) || 'Documents could not be verified']], cta: ['Update details', url('#/seller')] }),
  'product.approved': (v) => build({ kind: 'partner', icon: '✅', title: 'Product is live', facts: [['Product', clean(v.title)]], cta: ['View listing', v.link] }),
  'product.rejected': (v) => build({ kind: 'partner', icon: '❗', title: `Product ${v.status}`, text: 'Please update the listing and submit it again.',
    facts: [['Product', clean(v.title)], ['Reason', clean(v.note)]], cta: ['Edit product', url('#/seller/products')] }),
  'inventory.reorder': (v) => build({ kind: 'partner', icon: '📉', title: 'Time to restock', text: 'This item will run out soon at the current sales rate.',
    facts: [['Item', `${clean(v.title)}${v.opts ? ' (' + clean(v.opts) + ')' : ''}`], ['SKU', v.sku], ['In stock', v.left], ['Selling', `${v.perDay} a day`], ['Runs out in', `about ${v.days} day(s)`]],
    cta: ['Update stock', url('#/seller/products')] }),
  'inventory.stock_in': (v) => build({ kind: 'partner', icon: '📦', title: 'Stock-in saved in Auto Appy Inventory', text: 'Update the website stock to match.',
    facts: [['Purchase', v.number], ['Supplier', clean(v.supplier) || 'Not given']], cta: ['Open inventory sync', url('#/admin/inventory')] }),

  // ---------- delivery partners ----------
  'delivery.assigned': (v) => build({ kind: 'partner', icon: '🛵', title: 'New delivery assigned', facts: [['Order', `#${v.order}`], ['Area', `${clean(v.city)} ${v.pin || ''}`.trim()]],
    cta: ['Open delivery app', url('#/delivery')] }),
};

function msg(kind, v = {}) {
  const f = M[kind];
  if (!f) throw new Error('Unknown WhatsApp message: ' + kind);
  return f(v);
}
module.exports = { msg, KINDS: Object.keys(M), inr, url };
