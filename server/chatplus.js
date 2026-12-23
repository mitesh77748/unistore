// Shopping assistant, layer 2: what the big stores' assistants do on top of product questions.
//  • understands Hinglish ("mera order kaha hai", "kitne ka hai") and small typos
//  • remembers the conversation (last products shown, "the second one", "add it", pincode)
//  • acts: adds to bag / buy now / wishlist / back-in-stock alert straight from chat
//  • after the order: where is my order, cancel, return / exchange window, refund status, invoice
//  • account: wallet, points, best coupon for your bag, tickets; policies and help topics
//  • hands over to a person (support ticket) when asked, when upset, or when it can't help
// Every answer comes from store data only. Replies: { text, actions, cards, chips }.
const { all, get, now, J } = require('./db');
const { cfg } = require('./util');
const L = require('./logic');
const shop = require('./shop');

const DAY = 864e5;
const inr = (n) => '₹' + Math.round(Number(n)).toLocaleString('en-IN');
const nice = (s) => String(s || '').replace(/_/g, ' ');

// ---------- language: Hinglish + common short forms → simple English the rules understand ----------
const HINGLISH = [
  [/\b(mera|meri|mere|apna|apni)\b/g, 'my'], [/\b(kaha|kahan|kidhar)\s*(hai|he|h)?\b/g, 'where is'],
  [/\bkab\s*(tak)?\s*(aayega|aaega|ayega|aayegi|milega|milegi|pahunchega|aaye ga)\b/g, 'when will deliver'],
  [/\b(kitne|kitna|kitni)\s*(ka|ki|ke)?\b/g, 'price'], [/\b(daam|keemat|kimat|rate kya)\b/g, 'price'],
  [/\b(sasta|sasti|saste)\b/g, 'cheapest'], [/\b(mehenga|mehnga)\b/g, 'expensive'], [/\b(accha|achha|acha|badhiya|best wala)\b/g, 'best'],
  [/\b(chahiye|chaiye|chahie|lena hai|leni hai)\b/g, 'want'], [/\b(dikhao|dikha do|batao|bata do|bataiye)\b/g, 'show'],
  [/\b(se kam|ke andar|ke niche|tak ka)\b/g, 'under'], [/\b(wapas|vapas|lautana|return karna)\b/g, 'return'],
  [/\b(badalna|badal do|exchange karna)\b/g, 'exchange'], [/\b(cancel karna|cancel kar do|cancel karo|band karo order)\b/g, 'cancel order'],
  [/\b(paisa|paise)\s*(wapas|vapas)?\b/g, 'refund'], [/\b(nahi aaya|nahi mila|nhi aaya|nhi mila)\b/g, 'not received'],
  [/\b(toota|tuta|tuta hua|kharab|phata|fata)\b/g, 'damaged'], [/\b(galat|dusra)\b/g, 'wrong'],
  [/\b(madad|help karo|sahayata)\b/g, 'help'], [/\b(baat karni hai|baat karao|insaan|aadmi se)\b/g, 'talk to human'],
  [/\b(hai kya|milega kya|available hai)\b/g, 'available'], [/\b(dhanyavad|dhanyawad|shukriya|thnx|thx|ty)\b/g, 'thanks'],
  [/\b(namaste|namaskar|hii+|hlo|helo|hey+)\b/g, 'hello'], [/\b(daal do|dal do|add karo|add kar do|bag me daalo|cart me daalo)\b/g, 'add to cart'],
  [/\b(khareedna|kharidna|kharid lo|le lo)\b/g, 'buy it'], [/\b(pls|plz|plss)\b/g, 'please'], [/\bu\b/g, 'you'], [/\br\b/g, 'are'],
  [/\b(wht|wat)\b/g, 'what'], [/\b(odr|ordr|oder)\b/g, 'order'], [/\b(delievery|delivary|dilivery|deliverd)\b/g, 'delivery'],
  [/\b(retrun|retun|reutrn)\b/g, 'return'], [/\b(refnd|refudn)\b/g, 'refund'], [/\b(cancle|cancell|cancl)\b/g, 'cancel'],
];
function normalize(q) {
  let t = ' ' + q.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ') + ' ';
  for (const [re, to] of HINGLISH) t = t.replace(re, to);
  return t.replace(/\s+/g, ' ').trim();
}

// ---------- conversation memory (per chat session, 2 hours) ----------
const MEM = new Map();
function memory(id) {
  const k = String(id || 'anon').slice(0, 60);
  let m = MEM.get(k);
  if (!m || now() - m.at > 2 * 3600e3) { m = { list: [], product: null, order: null, pin: null, misses: 0 }; MEM.set(k, m); }
  m.at = now();
  if (MEM.size > 5000) for (const [kk, v] of MEM) if (now() - v.at > 2 * 3600e3) MEM.delete(kk);
  return m;
}

// ---------- product cards shown in chat ----------
function cardFor(slugOrId) {
  const p = typeof slugOrId === 'number' ? get("SELECT * FROM products WHERE id=? AND status='active'", slugOrId) : get("SELECT * FROM products WHERE slug=? AND status='active'", slugOrId);
  if (!p) return null;
  const c = shop.card(p);
  const vs = all('SELECT * FROM variants WHERE product_id=?', p.id).filter((v) => L.available(v) > 0);
  return { slug: c.slug, title: c.title, brand: c.brand, image: c.image, price: c.price, mrp: c.mrp, off: c.off, rating: c.rating, ratings: c.ratings,
    inStock: c.inStock, fewLeft: c.fewLeft, variantId: vs.length === 1 ? vs[0].id : null, options: vs.length };
}

// ---------- orders ----------
function myOrders(user, n = 5) {
  return all("SELECT * FROM orders WHERE user_id=? AND status NOT IN ('pending_payment') ORDER BY id DESC LIMIT ?", user.id, n);
}
function orderLine(o) {
  const items = all('SELECT title, qty FROM order_items WHERE order_id=?', o.id);
  const first = items[0] ? items[0].title + (items.length > 1 ? ` +${items.length - 1} more` : '') : '';
  const ships = all('SELECT status, expected_at, delivered_at, awb, courier FROM shipments WHERE order_id=?', o.id);
  const eta = ships.find((s) => s.expected_at && !['delivered', 'cancelled'].includes(s.status));
  const when = eta ? ` · expected ${new Date(eta.expected_at).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}` : '';
  return `#${o.id} · ${first} · ${inr(o.total)} · *${nice(o.status)}*${when}`;
}
function pickOrder(t, ctx, user, mem) {
  const num = (t.match(/(?:order|#)\s*(?:no\.?|number|id)?\s*#?\s*(\d{1,7})\b/) || [])[1];
  if (num) return get('SELECT * FROM orders WHERE id=? AND user_id=?', +num, user.id) || { missing: +num };
  if (ctx.order) return get('SELECT * FROM orders WHERE id=? AND user_id=?', ctx.order.id, user.id);
  if (mem.order) { const o = get('SELECT * FROM orders WHERE id=? AND user_id=?', mem.order, user.id); if (o) return o; }
  return null;
}

// ---------- best coupon for the bag ----------
function bestCoupon(user) {
  const cart = L.priceCart(user.id, {});
  if (!cart.lines.length) return { cart, best: null, tried: [] };
  const codes = all('SELECT code, description FROM coupons WHERE active=1 AND (user_id IS NULL OR user_id=?) AND ends_at>? AND starts_at<=?', user.id, now(), now());
  const tried = codes.map((c) => { const r = L.priceCart(user.id, { coupon: c.code }); return { code: c.code, description: c.description, save: cart.total - r.total, error: r.coupon && r.coupon.error }; });
  const ok = tried.filter((x) => !x.error && x.save > 0).sort((a, b) => b.save - a.save);
  return { cart, best: ok[0] || null, tried };
}

// ---------- help topics (policies) ----------
const TOPICS = [
  { k: ['shipping charge', 'delivery charge', 'delivery fee', 'shipping fee', 'free delivery', 'free shipping'], a: () => `Delivery is FREE on orders above ${inr(cfg.freeDeliveryAbove)}. Below that, a ${inr(cfg.deliveryFee)} delivery fee applies. Digital products are delivered free by email.` },
  { k: ['cod', 'cash on delivery', 'cash'], a: () => `Cash on delivery is available on most pincodes for orders up to ${inr(cfg.codMax)} (${inr(cfg.codFee)} COD fee). Pay by cash or UPI at your door.` },
  { k: ['payment method', 'how to pay', 'upi', 'credit card', 'debit card', 'net banking', 'emi', 'payment option'], a: () => (require('./payments').live() ? "Tap Pay at checkout to pay by UPI, debit/credit card, net banking or wallet on Cashfree's secure page (PCI-DSS compliant), or tap Cash on delivery." : 'Online payment is not available right now, so please choose Cash on delivery at checkout.') },
  { k: ['money deducted', 'payment failed', 'amount deducted', 'paid but', 'double payment', 'charged twice'], a: () => 'If money was deducted but the order failed, your bank usually reverses it within 5–7 working days. If an order shows "payment failed", the held stock is released after 15 minutes. Tell me "talk to human" with your order number and our team will check it.', human: true },
  { k: ['damaged', 'broken', 'defective', 'not working', 'wrong item', 'wrong product', 'missing', 'not received', 'empty box', 'used product', 'fake'], a: () => 'Sorry about that! Open the order in My Orders → "Return / exchange" → choose "Damaged or defective" / "Wrong item received" / "Missing parts" and add a photo. Pickup is free and the refund starts as soon as it is picked up. If the order says delivered but you did not get it, tell me "talk to human" and we will investigate.', orders: true },
  { k: ['invoice', 'bill', 'gst bill', 'tax invoice'], a: () => 'Open the order in My Orders and tap "Download invoice". It is a GST tax invoice with your address and the seller\'s GSTIN.', orders: true },
  { k: ['change address', 'wrong address', 'edit address', 'update address', 'new address'], a: () => 'You can add or change saved addresses in Account → Addresses. For an order already placed, the address can\'t be changed after packing; cancel it before it ships and order again, or tell me "talk to human".' },
  { k: ['change number', 'change phone', 'whatsapp number', 'update number', 'mobile number change'], a: () => 'Add or change your WhatsApp number from Account. We verify it with a code on WhatsApp.' },
  { k: ['forgot password', 'reset password', 'change password', 'password'], a: () => 'Log in with "Mobile OTP" (a code on WhatsApp), then go to Account → Password & security to set a new password. No old password is needed for 15 minutes after an OTP login.' },
  { k: ['delete account', 'delete my account', 'close account', 'remove my data', 'my data', 'download my data', 'privacy'], a: () => 'Go to Account → Privacy & data. You can download all your data, or delete your account (once there are no open orders or returns). Read our privacy policy any time.', link: ['#/policy/privacy', 'Privacy policy'] },
  { k: ['stop messages', 'stop whatsapp', 'unsubscribe', 'stop offers', 'too many messages'], a: () => 'You can turn offer messages off in Account → Privacy & data. Order updates (shipped, delivered, delivery code) will still come on WhatsApp.' },
  { k: ['cancellation policy', 'can i cancel', 'how to cancel'], a: () => 'You can cancel any order until it ships, from My Orders (or ask me "cancel my order"). Prepaid amounts are refunded automatically to the original payment method in 5–7 days, or instantly to your UniStore wallet.', link: ['#/policy/cancellation', 'Cancellation policy'] },
  { k: ['return policy', 'how to return', 'return window', 'returnable'], a: () => 'Most items can be returned within 7–30 days of delivery (the exact window is shown on each product). Grocery, innerwear, digital products and services are not returnable. Pickup is free.', link: ['#/policy/returns', 'Return policy'] },
  { k: ['refund time', 'how long refund', 'refund policy', 'when refund', 'refund kab'], a: () => 'Refunds start once the return is picked up: instantly to your UniStore wallet, or 5–7 working days to your card/UPI/bank. Cash-on-delivery orders are refunded to your wallet or bank account.' },
  { k: ['warranty claim', 'warranty'], a: () => 'Warranty is given by the brand. Keep your invoice (My Orders → Download invoice) and contact the brand service centre. If the item failed within the return window, start a return instead.' },
  { k: ['contact', 'phone number', 'email', 'customer care number', 'helpline', 'call you'], a: (s) => `Support: ${s.support_email || 'see the Contact page'}${s.support_phone ? ' · ' + s.support_phone : ''}. Or tell me "talk to human" and I will open a ticket; we reply on WhatsApp within 24 hours.`, link: ['#/contact', 'Contact us'] },
  { k: ['grievance', 'complaint officer', 'nodal officer'], a: (s) => `Grievance Officer: ${s.grievance_name || '—'}, ${s.grievance_email || ''}. We acknowledge within 48 hours and resolve within 30 days.`, link: ['#/policy/grievance', 'Grievance redressal'] },
  { k: ['sell on', 'become seller', 'seller account', 'register as seller', 'how to sell'], a: () => 'To sell on UniStore, use "Sell on UniStore" in the login box. You need your GSTIN, PAN and bank details; approval usually takes 1–2 days.' },
  { k: ['delivery partner', 'delivery job', 'become delivery'], a: () => 'Delivery partner accounts are created by our admin team. Write to us from the Contact page with your city and vehicle details.' },
  { k: ['safe', 'secure', 'genuine', 'original', 'trust', 'fraud', 'scam'], a: () => 'All sellers are KYC-verified and products are checked before going live. Payments go through Cashfree (PCI-DSS). We never ask for your OTP, card PIN or password on a call. Ignore anyone who does.' },
  { k: ['loyalty', 'points', 'reward', 'supercoins', 'coins'], a: null, points: true },
  { k: ['wallet', 'balance', 'store credit'], a: null, wallet: true },
  { k: ['gift card', 'gift wrap', 'gift message'], a: () => 'Gift cards and gift wrap aren\'t available yet. You can send an item to any address by adding it at checkout.' },
  { k: ['international', 'outside india', 'abroad', 'ship to usa'], a: () => 'Right now we deliver only within India.' },
  { k: ['open box', 'check before', 'inspect'], a: () => 'Share the delivery code only after you have received your package. If the outer box looks damaged, you can refuse the delivery.' },
];

// ---------- size help ----------
const SIZE_TEXT = `Size guide (body measurements):
• Shirts/T-shirts: S 36–38" chest · M 38–40" · L 40–42" · XL 42–44" · XXL 44–46"
• Jeans/trousers (waist): 28, 30, 32, 34, 36 = your waist in inches
• Footwear (UK/India): foot 24.1 cm = 7 · 24.8 = 8 · 25.4 = 9 · 26.2 = 10 · 27.1 = 11
Between two sizes? Pick the bigger one for a relaxed fit. Size exchange is free within the return window.`;

function sizeFor(t) {
  const chest = +(t.match(/chest\s*(?:is|of|size)?\s*(\d{2})/) || [])[1];
  if (chest) { const s = chest < 38 ? 'S' : chest < 40 ? 'M' : chest < 42 ? 'L' : chest < 44 ? 'XL' : 'XXL'; return `For a ${chest}" chest, take size *${s}*.`; }
  const cm = +(t.match(/foot\s*(?:is|length)?\s*(\d{2}(?:\.\d)?)\s*cm/) || [])[1];
  if (cm) { const uk = cm < 24.5 ? 7 : cm < 25.1 ? 8 : cm < 25.8 ? 9 : cm < 26.6 ? 10 : 11; return `For a ${cm} cm foot, take UK/India size *${uk}*.`; }
  return null;
}

// ---------- the layer ----------
// Returns an answer, or null to let the product engine (chat.js) answer.
function handle(raw, ctx, user, mem, settings) {
  const t = normalize(raw);
  const has = (...w) => w.some((x) => t.includes(x));
  const word = (re) => re.test(t);
  const isCustomer = user && user.role === 'customer';
  const login = (why) => ({ text: `Please log in so I can ${why}.`, actions: [{ type: 'login', label: 'Log in' }] });
  const first = user ? ' ' + user.name.split(' ')[0] : '';

  // --- greetings and small talk
  if (word(/^(hello|hi|good (morning|afternoon|evening)|hey)\b[\s!.]*$/))
    return { text: `Hello${first}! 👋 I'm the UniStore assistant. I can find products, compare them, check delivery to your pincode, add to your bag, track or cancel orders, start returns and check refunds.`, chips: ['Track my order', 'Show offers', 'Headphones under 4000', 'Return an item'] };
  if (word(/^(thanks|thank you|ok thanks|great|awesome|nice|cool|ok|okay)\b[\s!.]*$/)) return { text: 'Happy to help! Anything else?', chips: ['Track my order', 'Show offers'] };
  if (word(/^(bye|goodbye|see you)\b/)) return { text: 'Bye! Happy shopping. 🛍️' };
  if (has('what can you do', 'how can you help', 'help me', 'menu', 'options') && !ctx.product) return {
    text: 'Here is what I can do:\n• 🔎 Find products: "black shoes under 2000", "best rated headphones"\n• ⚖️ Compare products and read reviews\n• 🚚 Delivery date & COD for your pincode\n• 🛒 Add to bag, buy now, wishlist, back-in-stock alert\n• 📦 Track, cancel or return orders · refund status · invoice\n• 🏷️ Best coupon for your bag · wallet & points\n• 🙋 Connect you to our support team',
    chips: ['Track my order', 'Best coupon for my bag', 'Return an item', 'Talk to a person'] };

  // --- a person: asked for, or the customer is upset
  const upset = word(/\b(worst|useless|pathetic|fraud|cheat|angry|disgusting|bakwas|bekar|ghatiya|not happy|very bad|legal action|consumer court)\b/);
  if (has('human', 'agent', 'real person', 'talk to', 'customer care', 'executive', 'call me', 'speak to') || upset) {
    if (!isCustomer) return login('connect you with our support team');
    return { text: (upset ? "I'm really sorry for the trouble. " : '') + "I've passed this to our support team with your details. They reply on WhatsApp within 24 hours.", actions: [{ type: 'ticket' }], chips: ['My tickets'] };
  }
  if (has('my ticket', 'ticket status', 'complaint status')) {
    if (!isCustomer) return login('show your support tickets');
    const ts = all('SELECT id, subject, status, updated_at FROM tickets WHERE user_id=? ORDER BY id DESC LIMIT 3', user.id);
    return { text: ts.length ? 'Your support tickets:\n' + ts.map((x) => `• #${x.id} ${x.subject.slice(0, 50)} — *${nice(x.status)}*`).join('\n') : 'You have no support tickets.' };
  }

  // --- cancel an order
  if (has('cancel')) {
    if (!isCustomer) return login('cancel your order');
    let o = pickOrder(t, ctx, user, mem);
    if (o && o.missing) return { text: `I couldn't find order #${o.missing} in your account.` };
    const open = (x) => all("SELECT id FROM shipments WHERE order_id=? AND status IN ('placed','confirmed','packed')", x.id).length > 0;
    if (!o) {
      const can = myOrders(user, 10).filter(open);
      if (!can.length) return { text: 'None of your orders can be cancelled right now: they have all shipped or are already closed. You can return items after delivery.', chips: ['Return an item'] };
      if (can.length > 1) return { text: 'Which order do you want to cancel?\n' + can.slice(0, 4).map(orderLine).join('\n'), chips: can.slice(0, 4).map((x) => `Cancel order #${x.id}`) };
      o = can[0];
    }
    mem.order = o.id;
    if (!open(o)) return { text: `Order #${o.id} has already ${o.status === 'cancelled' ? 'been cancelled' : 'shipped'}, so it can't be cancelled. You can return it after delivery.`, actions: [{ type: 'open', link: `#/orders/${o.id}`, label: `Open order #${o.id}` }] };
    return { text: `Cancel order ${orderLine(o)}?\n${o.payment_status === 'paid' ? `The ${inr(o.total)} you paid is refunded automatically.` : 'Nothing was charged for this order.'}`, actions: [{ type: 'cancel_order', orderId: o.id, label: `Yes, cancel order #${o.id}` }, { type: 'open', link: `#/orders/${o.id}`, label: 'Open order' }] };
  }

  // --- returns, exchanges, refunds
  if (has('refund') && !has('policy', 'how long', 'time')) {
    if (!isCustomer) return login('check your refunds');
    const rs = all(`SELECT r.*, i.title FROM returns r JOIN order_items i ON i.id=r.order_item_id WHERE r.user_id=? ORDER BY r.id DESC LIMIT 4`, user.id);
    const rf = all('SELECT f.* FROM refunds f JOIN orders o ON o.id=f.order_id WHERE o.user_id=? ORDER BY f.id DESC LIMIT 4', user.id);
    if (!rs.length && !rf.length) return { text: 'You have no returns or refunds yet. Refunds start once a return is picked up: instantly to your wallet, or 5–7 working days to your card/UPI.', chips: ['Return an item'] };
    return { text: 'Your returns & refunds:\n' + [
      ...rs.map((r) => `• ${r.title.slice(0, 40)} — ${r.type} *${nice(r.status)}*${r.amount ? ' · ' + inr(r.amount) : ''}`),
      ...rf.map((f) => `• Refund ${inr(f.amount)} for order #${f.order_id} — *${nice(f.status)}* (${nice(f.method)})`)].join('\n') };
  }
  if (has('return', 'exchange', 'replace', 'replacement') && !has('policy', 'how to return', 'return window', 'returnable')) {
    if (!isCustomer) return login('check which items you can return');
    const items = all(`SELECT i.*, s.delivered_at, s.status sstatus FROM order_items i JOIN shipments s ON s.id=i.shipment_id JOIN orders o ON o.id=i.order_id
      WHERE o.user_id=? AND s.status='delivered' ORDER BY s.delivered_at DESC LIMIT 20`, user.id);
    const ok = items.filter((i) => i.return_days && !i.return_status && now() < i.delivered_at + i.return_days * DAY);
    if (!ok.length) return { text: items.length ? 'None of your delivered items can be returned now: the return window has closed or a return is already open.' : 'You have no delivered items yet. Returns open after delivery.', chips: ['Refund status', 'Talk to a person'] };
    return { text: 'You can return or exchange these items (pickup is free):\n' + ok.slice(0, 5).map((i) => `• ${i.title.slice(0, 45)} (order #${i.order_id}) — ${Math.ceil((i.delivered_at + i.return_days * DAY - now()) / DAY)} day(s) left`).join('\n') + '\n\nOpen the order and tap "Return / exchange".',
      actions: [...new Set(ok.slice(0, 3).map((i) => i.order_id))].map((id) => ({ type: 'open', link: `#/orders/${id}`, label: `Open order #${id}` })) };
  }

  // --- where is my order
  if (has('my order', 'track', 'order status', 'where is order', 'my parcel', 'my package') || (has('where is', 'when will deliver', 'not delivered', 'delayed', 'late') && !ctx.product) || word(/\border\s*#?\s*\d+/)) {
    if (!isCustomer) return { text: 'Log in to see your orders. Or use "Track order" at the bottom of the page with your order number and phone.', actions: [{ type: 'login', label: 'Log in' }, { type: 'open', link: '#/track', label: 'Track without login' }] };
    const o = pickOrder(t, ctx, user, mem);
    if (o && o.missing) return { text: `I couldn't find order #${o.missing} in your account.` };
    if (o) {
      mem.order = o.id;
      const v = shop.orderView(o, user);
      const ship = v.shipments.map((s) => `• ${s.seller}: *${nice(s.status)}*${s.courier ? ` via ${s.courier}` : ''}${s.awb ? ` (AWB ${s.awb})` : ''}${s.expected_at && s.status !== 'delivered' ? ` · expected ${new Date(s.expected_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}${s.delivery_otp ? ` · delivery code *${s.delivery_otp}*` : ''}`).join('\n');
      return { text: `Order #${o.id} is *${nice(o.status)}*.\n${ship}\nYou get a WhatsApp message at every step.`, actions: [{ type: 'open', link: `#/orders/${o.id}`, label: `Open order #${o.id}` }], chips: ['Cancel this order', 'Return an item'] };
    }
    const os = myOrders(user);
    if (!os.length) return { text: "You haven't placed any orders yet.", chips: ['Show offers', 'Best sellers'] };
    mem.order = os[0].id;
    return { text: 'Your recent orders:\n' + os.map(orderLine).join('\n'), actions: [{ type: 'open', link: `#/orders/${os[0].id}`, label: `Open order #${os[0].id}` }, { type: 'open', link: '#/orders', label: 'All orders' }] };
  }

  // --- wallet, points, best coupon
  if (has('wallet', 'balance', 'store credit') || has('loyalty', 'points', 'coins', 'reward')) {
    if (!isCustomer) return login('show your wallet and points');
    const w = get('SELECT balance FROM wallet WHERE user_id=?', user.id), u = get('SELECT loyalty_points FROM users WHERE id=?', user.id);
    return { text: `Wallet balance: *${inr(w ? w.balance : 0)}*\nLoyalty points: *${u.loyalty_points}* (1 point = ₹1, use up to 20% of an order at checkout). You earn 1 point for every ₹100 you spend.` };
  }
  if (has('best coupon', 'which coupon', 'coupon for my', 'apply coupon', 'best offer for my', 'max discount') || (ctx.page === 'cart' && has('coupon', 'offer', 'discount'))) {
    if (!isCustomer) return login('find the best coupon for your bag');
    const { cart, best, tried } = bestCoupon(user);
    if (!cart.lines.length) return { text: 'Your bag is empty. Add something and I will find the best coupon.', chips: ['Show offers'] };
    const free = cart.toFree > 0 ? `\nAdd ${inr(cart.toFree)} more for FREE delivery.` : '\nYou already get free delivery.';
    if (!best) return { text: `None of the current coupons apply to your bag (total ${inr(cart.total)}).${free}\n` + tried.filter((x) => x.error).slice(0, 3).map((x) => `• ${x.code}: ${x.error}`).join('\n') };
    return { text: `Best coupon for your bag: *${best.code}*. It saves you ${inr(best.save)} (${best.description}).\nBag total ${inr(cart.total)} → ${inr(cart.total - best.save)}. Enter *${best.code}* in the coupon box at checkout.${free}`, actions: [{ type: 'open', link: '#/checkout', label: 'Go to checkout' }] };
  }

  // --- size help
  if (has('size chart', 'size guide', 'which size', 'what size', 'my size', 'size should', 'fit me', 'chest', 'waist size', 'foot size')) {
    const s = sizeFor(t);
    return { text: (s ? s + '\n\n' : '') + SIZE_TEXT };
  }

  // --- help topics
  for (const tp of TOPICS) {
    if (!tp.k.some((k) => t.includes(k))) continue;
    if (tp.wallet || tp.points) continue; // handled above
    if (ctx.product && ['cod', 'cash', 'warranty', 'emi', 'upi'].some((k) => tp.k.includes(k)) && !has('policy')) continue; // product engine knows this item
    const out = { text: tp.a(settings || {}) };
    if (tp.link) out.actions = [{ type: 'open', link: tp.link[0], label: tp.link[1] }];
    if (tp.orders) out.actions = [...(out.actions || []), { type: 'open', link: '#/orders', label: 'My Orders' }];
    if (tp.human) out.chips = ['Talk to a person'];
    return out;
  }

  // --- re-sort the list just shown
  if (mem.list.length > 1 && has('cheapest first', 'low to high', 'sort by price', 'high to low', 'costliest first', 'expensive first', 'best rated first', 'highest rated', 'sort by rating', 'top rated first')) {
    const cards = mem.list.map(cardFor).filter(Boolean);
    cards.sort(has('rated', 'rating') ? (a, b) => b.rating - a.rating : has('high to low', 'costliest', 'expensive') ? (a, b) => b.price - a.price : (a, b) => a.price - b.price);
    mem.list = cards.map((c) => c.slug);
    return { text: has('rated', 'rating') ? 'Sorted by rating:' : has('high to low', 'costliest', 'expensive') ? 'Sorted by price, highest first:' : 'Sorted by price, lowest first:', cards, chips: ['Compare the first two', 'Add the first one to bag'] };
  }

  // --- "the second one", "add it", "buy it", wishlist, notify — about a product in memory or on the page
  const ord = (t.match(/\b(first|1st|second|2nd|third|3rd|fourth|4th|last)\s*(one)?\b/) || [])[1];
  const nth = ord ? { first: 0, '1st': 0, second: 1, '2nd': 1, third: 2, '3rd': 2, fourth: 3, '4th': 3, last: mem.list.length - 1 }[ord] : null;
  const target = nth != null && mem.list[nth] ? mem.list[nth] : null;
  if (ord && !target && !ctx.product && /\b(one|item|product|add|buy|open|show)\b/.test(t) && !has('order'))
    return { text: 'Which product do you mean? Search first (for example "shoes under 2000"), then say "add the second one".', chips: ['Best sellers', 'Headphones under 4000'] };
  if (target) mem.product = target;
  const wantsAdd = has('add to cart', 'add to bag', 'add it', 'add this', 'add that', 'put it', 'buy it', 'buy this', 'buy that', 'order it', 'order this', 'i want this', 'i will take', 'take it', 'buy now')
    || /\b(add|put)\b.*\b(cart|bag|basket)\b/.test(t) || (!!target && /\b(add|buy|order|take)\b/.test(t));
  const wantsWish = has('wishlist', 'save it', 'save this', 'save for later');
  const wantsNotify = has('notify me', 'alert me', 'back in stock', 'tell me when');
  if (wantsAdd || wantsWish || wantsNotify || (target && !has('compare'))) {
    const slug = target || (ctx.product ? ctx.product.slug : null) || mem.product;
    if (!slug) return null;
    const p = shop.productDetail(slug, null, ctx.pageInfo.pincode);
    if (!p) return null;
    mem.product = p.slug;
    const pickV = () => {
      const opts = (s) => Object.values(s.options).map((o) => String(o).toLowerCase());
      const said = p.variants.find((v) => opts(v).length && opts(v).every((o) => t.includes(o)));
      if (said) return said;
      if (ctx.product && ctx.product.slug === p.slug && ctx.product.selected) return ctx.product.selected;
      const inS = p.variants.filter((v) => v.available > 0);
      return inS.length === 1 ? inS[0] : null;
    };
    const v = pickV();
    const card = cardFor(p.slug);
    if (wantsWish) return { text: `Saving ${p.title} to your wishlist. I'll WhatsApp you if the price drops.`, actions: [{ type: 'wishlist', productId: p.id, auto: true }] };
    if (wantsNotify) {
      const oos = v && !v.available ? v : p.variants.find((x) => !x.available);
      if (!oos) return { text: `${p.title} is in stock right now${v ? ` (${Object.values(v.options).join(' / ')})` : ''}. Want me to add it to your bag?`, chips: ['Add it to bag'] };
      return { text: `I'll WhatsApp you as soon as ${p.title} (${Object.values(oos.options).join(' / ')}) is back in stock.`, actions: [{ type: 'notify_me', variantId: oos.id, auto: true }] };
    }
    if (!wantsAdd) return { text: `${p.title}: ${inr(Math.min(...p.variants.map((x) => x.price)))}, ${p.rating}★. What would you like to know about it?`, cards: card ? [card] : [], chips: ['Add it to bag', 'Delivery date?', 'Reviews?', 'Compare with similar'] };
    if (!v) {
      const inS = p.variants.filter((x) => x.available > 0);
      if (!inS.length) return { text: `Sorry, ${p.title} is out of stock in every option.`, actions: [{ type: 'notify_me', variantId: p.variants[0].id, label: 'Notify me when back' }] };
      return { text: `Which option of ${p.title} do you want?`, actions: inS.slice(0, 6).map((x) => ({ type: 'add_to_cart', variantId: x.id, label: `${Object.values(x.options).join(' / ')} · ${inr(x.price)}` })) };
    }
    if (!v.available) return { text: `${Object.values(v.options).join(' / ')} is out of stock.`, actions: [{ type: 'notify_me', variantId: v.id, label: 'Notify me when back' }], chips: ['Other sizes / colours'] };
    const buyNow = has('buy now', 'buy it now', 'checkout');
    return { text: `${buyNow ? 'Buying' : 'Added'} ${p.title} (${Object.values(v.options).join(' / ') || 'standard'}) at ${inr(v.price)}${buyNow ? '. Taking you to checkout.' : ' to your bag. ✅'}`,
      actions: [{ type: 'add_to_cart', variantId: v.id, auto: true, buyNow }, ...(buyNow ? [] : [{ type: 'open', link: '#/cart', label: 'View bag' }, { type: 'open', link: '#/checkout', label: 'Checkout' }])] };
  }
  return null;
}

module.exports = { handle, normalize, memory, cardFor };
