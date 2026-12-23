// Shopping assistant that always knows (1) which page the customer has open — product (with the
// selected size/colour), category, search results, cart, checkout, order, account — and (2) every
// product in the store (all variants, prices, stock, specs, reviews, Q&A, delivery, returns).
// It answers only from store data. If AUTOAPPY_CHAT_WEBHOOK is set, the question, the open page
// and the full catalog are sent to Auto Appy AI; otherwise the built-in engine below answers.
const express = require('express');
const { all, get, run, now, J } = require('./db');
const { cfg, fail } = require('./util');
const { optional } = require('./auth');
const L = require('./logic');
const shop = require('./shop');
const plus = require('./chatplus');

const r = express.Router();
const inr = (n) => '₹' + Number(n).toLocaleString('en-IN');
const STOP = new Set(['the', 'and', 'for', 'show', 'want', 'need', 'find', 'with', 'under', 'below', 'any', 'have', 'you', 'buy', 'some', 'this', 'that', 'what', 'which', 'is', 'are', 'it', 'me', 'do', 'does', 'of', 'in', 'on', 'a', 'an', 'to', 'price', 'cost', 'how', 'much', 'best', 'cheap', 'cheapest', 'compare', 'between', 'vs', 'versus', 'or', 'than', 'better', 'good', 'about', 'tell', 'available', 'stock', 'there', 'can', 'i', 'get', 'my', 'please', 'one', 'item', 'product', 'products', 'other', 'all', 'your', 'store', 'from',
  'hai', 'kya', 'kar', 'karo', 'koi', 'aur', 'bhi', 'toh', 'mein', 'mujhe', 'muje', 'yeh', 'woh', 'isko', 'iska', 'iske', 'uska', 'wala', 'wali', 'wale', 'bhai', 'sir', 'mam', 'madam', 'please', 'want', 'like', 'looking', 'show', 'need', 'something', 'thing', 'things']);
// everyday words → the words used in product titles
const SYN = { tshirt: 'shirt', tshirts: 'shirt', tee: 'shirt', tees: 'shirt', phone: 'smartphone', phones: 'smartphone', cellphone: 'smartphone', earphone: 'earbuds', earphones: 'earbuds', headset: 'headphones', sneakers: 'shoes', sneaker: 'shoes', footwear: 'shoes', couch: 'sofa', notebook: 'laptop', specs: 'glasses', telly: 'tv', television: 'tv' };
const syn = (w) => SYN[w] || w;

// ---------- full catalog (cached 60s) ----------
let cache = { at: 0, items: [] };
function catalog() {
  if (Date.now() - cache.at < 60e3) return cache.items;
  const items = all(`SELECT p.*, c.name cat, c.return_days, pc.name parent_cat FROM products p JOIN categories c ON c.id=p.category_id
    LEFT JOIN categories pc ON pc.id=c.parent_id WHERE p.status='active'`).map((p) => {
    const variants = all('SELECT * FROM variants WHERE product_id=?', p.id).map((v) => {
      const { price, flash } = L.effectivePrice(v);
      return { id: v.id, options: J(v.options_json, {}), mrp: v.mrp, price, flash: !!flash, available: L.available(v) };
    });
    const inStock = variants.filter((v) => v.available > 0);
    const min = (inStock.length ? inStock : variants).reduce((a, v) => (v.price < a.price ? v : a), variants[0]);
    const words = `${p.title} ${p.brand} ${p.cat} ${p.parent_cat || ''}`.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));
    return { id: p.id, slug: p.slug, title: p.title, brand: p.brand, cat: p.cat, parent: p.parent_cat, type: p.product_type, rating: p.rating_avg, ratings: p.rating_count,
      sold: p.sold_count, attrs: J(p.attributes_json, {}), warranty: p.warranty, returnDays: p.return_days, variants, price: min.price, mrp: min.mrp, inStock: inStock.length > 0, words };
  });
  cache = { at: Date.now(), items };
  return items;
}

// products the message names (by title/brand words), best match first
function mentioned(t, excludeId) {
  const toks = t.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)).map(syn);
  if (!toks.length) return [];
  return catalog().filter((p) => p.id !== excludeId).map((p) => {
    const hits = toks.filter((w) => p.words.some((x) => x === w || (w.length > 4 && x.startsWith(w.slice(0, -1)))));
    const tw = `${p.title} ${p.brand}`.toLowerCase().split(/[^a-z0-9]+/);
    const titleHits = toks.filter((w) => tw.some((x) => x === w || (w.length > 3 && x.startsWith(w.replace(/s$/, ''))))).length;
    return { p, score: hits.length + titleHits };
  }).filter((x) => x.score >= 2 || (x.score >= 1 && toks.length === 1)).sort((a, b) => b.score - a.score || b.p.rating - a.p.rating).map((x) => x.p);
}

function buildContext(page, user) {
  const ctx = { page: page.type || 'other', pageInfo: page };
  if (page.type === 'product' && page.slug) {
    ctx.product = shop.productDetail(page.slug, null, page.pincode);
    if (ctx.product) ctx.product.selected = ctx.product.variants.find((v) => v.id === +page.variantId) || null;
  }
  if (page.type === 'order' && page.id && user) {
    const o = get('SELECT * FROM orders WHERE id=? AND user_id=?', +page.id, user.id);
    if (o) ctx.order = shop.orderView(o, user);
  }
  if ((page.type === 'cart' || page.type === 'checkout') && user && user.role === 'customer') ctx.cart = L.priceCart(user.id, {});
  if (page.type === 'search' || page.type === 'category') ctx.visible = (page.visible || []).map((s) => catalog().find((p) => p.slug === s)).filter(Boolean);
  ctx.coupons = all('SELECT code, description FROM coupons WHERE active=1 AND (user_id IS NULL OR user_id=?) AND ends_at>?', user ? user.id : -1, now());
  return ctx;
}

// plain-text context for an AI model: the open page in detail + one line per product in the store
function contextText(ctx) {
  const pi = ctx.pageInfo || {};
  const out = [`OPEN PAGE: ${ctx.page}${pi.slug ? ' /' + pi.slug : ''}${pi.q ? ' search="' + pi.q + '"' : ''}${pi.variant ? ' selected=' + JSON.stringify(pi.variant) : ''}`];
  const p = ctx.product;
  if (p) {
    out.push(`Product: ${p.title} by ${p.brand} (${p.category.name}). Rating ${p.rating}/5 from ${p.ratings}.`, 'Description: ' + p.description,
      'Specs: ' + Object.entries(p.attributes).map(([k, v]) => `${p.attributeLabels[k] || k}: ${v}`).join('; '),
      'Variants: ' + p.variants.map((v) => `${Object.values(v.options).join('/')} ${inr(v.price)} (MRP ${inr(v.mrp)}) ${v.available ? v.available + ' in stock' : 'OUT OF STOCK'}`).join(' | '),
      `Returns: ${p.returnPolicy}. Warranty: ${p.warranty || 'brand'}. Seller: ${p.seller && p.seller.store_name}. ${p.delivery.text}.`,
      'Reviews: ' + p.reviews.slice(0, 5).map((x) => `${x.rating}★ ${x.body}`).join(' | '),
      'Q&A: ' + p.questions.filter((q) => q.answer).map((q) => `Q ${q.question} A ${q.answer}`).join(' | '));
  }
  if (ctx.visible && ctx.visible.length) out.push('Products shown on this page: ' + ctx.visible.map((x) => `${x.title} ${inr(x.price)}`).join('; '));
  if (ctx.cart) out.push('Cart: ' + ctx.cart.lines.map((l) => `${l.title} x${l.qty} ${inr(l.price)}`).join(', ') + `. Total ${inr(ctx.cart.total)}.`);
  if (ctx.order) out.push(`Order #${ctx.order.id}: ${ctx.order.status}, total ${inr(ctx.order.total)}, ${ctx.order.payment_method}.`);
  out.push('Coupons: ' + ctx.coupons.map((c) => `${c.code} (${c.description})`).join(', '));
  out.push('ALL PRODUCTS IN STORE:');
  for (const x of catalog()) out.push(`- ${x.title} | ${x.brand} | ${x.parent ? x.parent + ' > ' : ''}${x.cat} | from ${inr(x.price)} (MRP ${inr(x.mrp)}) | ${x.rating}★ | ${x.inStock ? 'in stock' : 'out of stock'} | ` +
    Object.entries(x.attrs).map(([k, v]) => `${k}: ${v}`).join(', ') + ` | options: ${x.variants.map((v) => Object.values(v.options).join('/') + (v.available ? '' : ' (OOS)')).join(', ')} | link #/p/${x.slug}`);
  return out.join('\n');
}

const variantText = (v) => Object.values(v.options).join(' / ');
function findVariant(p, text) {
  const t = text.toLowerCase();
  let best = null, score = 0;
  for (const v of p.variants) {
    const s = Object.values(v.options).filter((o) => new RegExp(`\\b${String(o).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(t)).length;
    if (s > score) { score = s; best = v; }
  }
  return best;
}
const link = (x) => ({ type: 'open', link: `#/p/${x.slug}`, label: x.title });

function compare(list) {
  const keys = [...new Set(list.flatMap((x) => Object.keys(x.attrs)))].slice(0, 6);
  const lines = list.map((x) => `• ${x.title}: ${inr(x.price)} (${x.mrp > x.price ? Math.round(((x.mrp - x.price) / x.mrp) * 100) + '% off, ' : ''}${x.rating}★, ${x.inStock ? 'in stock' : 'out of stock'})\n  ` +
    keys.filter((k) => x.attrs[k]).map((k) => `${k.replace('_', ' ')}: ${x.attrs[k]}`).join(' · '));
  const cheapest = list.reduce((a, b) => (b.price < a.price ? b : a));
  const top = list.reduce((a, b) => (b.rating > a.rating ? b : a));
  return { text: `Comparison:\n${lines.join('\n')}\n\nCheapest: ${cheapest.title}. Best rated: ${top.title}.`, actions: list.slice(0, 3).map(link), chips: ['Add the first one to bag', 'Add the second one to bag', 'What do reviews say?'] };
}

// answers about one product (the open one, or one the customer named)
function productAnswer(p, t, has, named) {
  const v = findVariant(p, t) || (!named && p.selected && /\b(this|it|selected)\b/.test(t) ? p.selected : null);
  const pin = (t.match(/\b\d{6}\b/) || [])[0];
  const pre = named ? `About ${p.title}: ` : '';
  if (has('add to cart', 'add it', 'add this', 'buy it', 'buy this', 'order it')) {
    const pick = v || p.variants.find((x) => x.available > 0);
    if (!pick || !pick.available) return { text: 'Sorry, that option is out of stock. Tap "Notify me" and I will WhatsApp you when it is back.' };
    return { text: `Adding ${p.title} (${variantText(pick)}) at ${inr(pick.price)} to your cart.`, actions: [{ type: 'add_to_cart', variantId: pick.id }] };
  }
  if (v && pin) {
    const d = L.deliveryEstimate(pin, 1, p.type);
    return { text: `${pre}${v.available ? `Yes! ${variantText(v)} is in stock${v.fewLeft ? ` (only ${v.fewLeft} left)` : ''} at ${inr(v.price)}.` : `${variantText(v)} is out of stock right now.`} ${d.ok ? `${d.text} to ${d.city} (${pin}).` : d.text}`,
      actions: v.available ? [{ type: 'add_to_cart', variantId: v.id, label: 'Add this to cart' }] : [] };
  }
  if (pin || has('deliver', 'delivery', 'reach', 'arrive', 'shipping', 'when will')) {
    const d = L.deliveryEstimate(pin, 1, p.type, p.seller && L.sellerPin(p.seller.id));
    return { text: pre + (pin ? (d.ok ? `${d.text} to ${d.place} (${pin}).${d.remote ? ' This area takes a little longer.' : ''} ${d.cod ? 'Cash on delivery is available.' : 'Cash on delivery is not available there.'} Delivery is free above ${inr(cfg.freeDeliveryAbove)}.` : d.text)
      : `${p.delivery.ok ? p.delivery.text + '.' : ''} Tell me your 6-digit pincode and I will check the exact date.`) };
  }
  if (v && has('available', 'stock', 'have', 'size', 'colour', 'color', ' in ', 'is there', 'get'))
    return { text: pre + (v.available ? `Yes! ${variantText(v)} is in stock${v.fewLeft ? ` (only ${v.fewLeft} left)` : ''} at ${inr(v.price)}.` : `${variantText(v)} is out of stock right now. Tap "Notify me" for a WhatsApp alert.`),
      actions: v.available ? [{ type: 'add_to_cart', variantId: v.id, label: 'Add this to cart' }] : [] };
  if (has('size', 'colour', 'color', 'variant', 'option', 'storage', 'available', 'stock', 'in stock'))
    return { text: `${pre}Here are all the options:\n` + p.variants.map((x) => `• ${variantText(x)}: ${x.available ? inr(x.price) + (x.fewLeft ? ` (only ${x.fewLeft} left)` : '') : 'out of stock'}`).join('\n'), actions: named ? [link(p)] : [] };
  if (has('price', 'cost', 'how much', 'discount', 'offer', 'deal', 'coupon', 'mrp', 'rate')) {
    const min = p.variants.reduce((a, x) => (x.price < a.price ? x : a));
    return { text: `${p.title} starts at ${inr(min.price)} (MRP ${inr(min.mrp)}, ${min.off}% off)${min.flash ? ' — flash deal running now!' : ''}.\nCoupons at checkout: ${p.coupons.map((c) => c.code).join(', ')}.`, actions: named ? [link(p)] : [] };
  }
  if (has('return', 'refund', 'exchange', 'replace')) return { text: `${pre}${p.returnPolicy}. Refunds go to your original payment method (5-7 days) or instantly to your UniStore wallet.` };
  if (has('warranty', 'guarantee')) return { text: p.warranty ? `${p.title} comes with ${p.warranty}.` : `${p.title} has the standard brand warranty.` };
  if (has('cod', 'cash on delivery', 'pay', 'emi', 'upi', 'card', 'payment link')) return { text: `${require('./payments').live() ? "Tap Pay at checkout to pay by UPI, card, net banking or wallet on Cashfree's secure page." : 'Online payment is not available right now.'}${p.codAvailable ? ` Cash on delivery is available up to ${inr(cfg.codMax)} (₹${cfg.codFee} fee).` : ' Cash on delivery is not available for this item.'}` };
  if (has('review', 'rating', 'worth', 'quality', 'people say', 'feedback'))
    return { text: `${pre}Rated ${p.rating}/5 by ${p.ratings} buyers.\n` + p.reviews.slice(0, 3).map((x) => `${'★'.repeat(x.rating)} "${x.title}" – ${x.body}`).join('\n'), actions: named ? [link(p)] : [] };
  if (has('seller', 'sold by', 'who sells')) return { text: `Sold by ${p.seller.store_name}${p.seller.rating ? `, seller rating ${p.seller.rating}/5` : ''}. KYC verified by UniStore.` };
  if (has('similar', 'alternative', 'cheaper', 'other option')) {
    const sims = p.similar.slice(0, 4);
    return { text: sims.length ? 'Similar products:\n' + sims.map((s) => `• ${s.title} – ${inr(s.price)} (${s.rating}★)`).join('\n') : 'This is the only product of its kind right now.', actions: sims.slice(0, 3).map(link) };
  }
  for (const [k, val] of Object.entries(p.attributes)) {
    const label = (p.attributeLabels[k] || k).toLowerCase();
    if (t.includes(k.replace('_', ' ')) || t.includes(label)) return { text: `${pre}${p.attributeLabels[k] || k}: ${val}.` };
  }
  const qa = p.questions.find((x) => x.answer && x.question.toLowerCase().split(/\W+/).filter((w) => w.length > 3).some((w) => t.includes(w)));
  if (qa) return { text: `Another buyer asked "${qa.question}" — seller answered: ${qa.answer}` };
  if (named || has('detail', 'about', 'spec', 'feature', 'tell me', 'what is', 'describe'))
    return { text: `${p.title} by ${p.brand} — from ${inr(Math.min(...p.variants.map((x) => x.price)))}, ${p.rating}★ (${p.ratings}).\n${p.description}\n\nKey specs:\n` +
      Object.entries(p.attributes).map(([k, val]) => `• ${p.attributeLabels[k] || k}: ${val}`).join('\n'), actions: named ? [link(p)] : [] };
  return null;
}

function answer(q, ctx, user) {
  const t = q.toLowerCase();
  const has = (...w) => w.some((x) => t.includes(x));
  const cur = ctx.product;

  if (has('human', 'agent', 'complaint', 'talk to', 'customer care'))
    return { text: user ? 'I have opened a support ticket for you. Our team replies within 24 hours on WhatsApp.' : 'Please log in so I can open a support ticket for you.', actions: [{ type: 'ticket' }] };
  if (has('which page', 'where am i', 'what page'))
    return { text: cur ? `You are on the product page for ${cur.title} (${cur.category.name}).` : ctx.page === 'search' ? `You are on search results for "${ctx.pageInfo.q}" (${(ctx.visible || []).length} products shown).`
      : ctx.page === 'category' ? `You are browsing the ${ctx.pageInfo.slug.replace(/-/g, ' ')} category.` : ctx.order ? `You are on order #${ctx.order.id}.` : `You are on the ${ctx.page} page.` };

  // products the customer names anywhere in the store
  const named = mentioned(t, cur && cur.id);
  const wantsCompare = has('compare', ' vs', 'versus', 'difference', 'better than', 'or the');
  if (wantsCompare && ctx.mem && ctx.mem.list.length >= 2 && !named.length && (has('first', 'these', 'them', 'two', 'all') || !cur)) {
    const n = has('three', '3', 'all') ? 3 : 2;
    return compare(ctx.mem.list.slice(0, n).map((s) => catalog().find((x) => x.slug === s)).filter(Boolean));
  }
  if (wantsCompare && !cur && named.length < 2 && has('first', 'these', 'them', 'two')) return { miss: false, text: 'Which products should I compare? Search first (for example "headphones under 5000"), then say "compare the first two". Or name them: "compare Nova X5 and Pixel".' };
  if (wantsCompare) {
    const base = cur ? [catalog().find((x) => x.id === cur.id)] : [];
    const list = [...base, ...named].filter(Boolean).slice(0, 3);
    if (list.length >= 2) return compare(list);
    if (cur && !named.length) {
      const sims = catalog().filter((x) => x.cat === cur.category.name && x.id !== cur.id).slice(0, 2);
      if (sims.length) return compare([catalog().find((x) => x.id === cur.id), ...sims]);
    }
  }
  // "this"/"it" means the open product; a product name means that product
  const refersToOpen = /\b(this|it|its|here)\b/.test(t);
  const searchy = /\b(under|below|between|above|over|show|find|search|list|options|best rated|top rated|cheapest|popular|trending|recommend|suggest)\b|\d\s*(\+|star|★)|\d+k\b/.test(t)
    || /\b(black|white|blue|red|green|grey|gray|navy|pink|brown|beige|yellow|maroon|olive|teal|purple)\b/.test(t) && !refersToOpen;
  if (named.length && (!cur || !refersToOpen) && !(searchy && !wantsCompare)) {
    const pd = shop.productDetail(named[0].slug, null, ctx.pageInfo.pincode);
    if (pd) { pd.coupons = ctx.coupons; const a = productAnswer(pd, t, has, true); if (a) return a; }
  }
  if (cur) { cur.coupons = ctx.coupons; const a = productAnswer(cur, t, has, false); if (a) return a; }

  // listing page: questions about the products on screen
  if (ctx.visible && ctx.visible.length && has('cheapest', 'lowest', 'best rated', 'top rated', 'best one', 'which one', 'these', 'recommend')) {
    const list = [...ctx.visible];
    const pick = has('cheapest', 'lowest') ? list.sort((a, b) => a.price - b.price)[0] : list.sort((a, b) => b.rating - a.rating || b.sold - a.sold)[0];
    return { text: `On this page, I'd pick ${pick.title} – ${inr(pick.price)}, ${pick.rating}★ from ${pick.ratings} ratings.`, actions: [link(pick)] };
  }
  if (ctx.order) {
    const o = ctx.order;
    if (has('cancel')) return { text: o.shipments.some((s) => s.canCancel) ? 'You can cancel this order with the "Cancel" button on this page. Prepaid amounts are refunded automatically.' : 'This order has already shipped, so it cannot be cancelled. You can return it after delivery.' };
    if (has('otp')) return { text: 'Your delivery OTP comes on WhatsApp and shows on this page when the order is out for delivery. Share it only with the delivery partner at your door.' };
    if (has('pay', 'link')) return { text: o.cf_link_url && o.payment_status !== 'paid' ? `Your Cashfree payment link: ${o.cf_link_url}` : `Payment status: ${o.payment_status}.` };
    return { text: `Order #${o.id} is ${o.status.replace(/_/g, ' ')}. ` + o.shipments.map((s) => `Package from ${s.seller}: ${s.status.replace(/_/g, ' ')}${s.awb ? ` (AWB ${s.awb})` : ''}.`).join(' ') + ' You get a WhatsApp message at every step.' };
  }
  if (ctx.cart && has('total', 'cart', 'free delivery', 'checkout', 'coupon')) {
    const c = ctx.cart;
    return { text: `Your cart has ${c.lines.length} item(s), total ${inr(c.total)}.${c.toFree > 0 ? ` Add ${inr(c.toFree)} more for FREE delivery.` : ' You get free delivery.'} Coupons: ${ctx.coupons.map((x) => x.code).join(', ')}.` };
  }
  if (has('categor', 'what do you sell', 'what can i buy'))
    return { text: 'We sell: ' + [...new Set(catalog().map((x) => x.parent || x.cat))].join(', ') + `. ${catalog().length} products in total.` };
  if (has('coupon', 'offer', 'discount', 'deal', 'sale')) return { text: 'Current offers:\n' + ctx.coupons.map((c) => `• ${c.code}: ${c.description}`).join('\n') };
  if (has('return', 'refund')) return { text: 'Most items can be returned within 7-30 days (shown on each product). Grocery, digital products and services are not returnable. Start a return from My Orders.' };
  if (has('track', 'where is my order', 'order status')) return { text: 'Open My Orders for live tracking. You also get a WhatsApp message every time your order status changes.', actions: [{ type: 'open', link: '#/orders', label: 'My Orders' }] };

  // product finder across the whole catalog: words + budget + cheapest/best
  const num = (s) => +String(s).replace(/[,k]/gi, (m) => (m.toLowerCase() === 'k' ? '000' : ''));
  const range = t.match(/(?:between|from)\s*₹?\s*([\d,]+k?)\s*(?:and|to|-)\s*₹?\s*([\d,]+k?)/);
  const budget = range ? num(range[2]) : num((t.match(/(?:under|below|less than|within|upto|up to|max|budget|<)\s*₹?\s*([\d,]+k?)/) || [])[1] || '') || Infinity;
  const floor = range ? num(range[1]) : num((t.match(/(?:above|over|more than|min|>)\s*₹?\s*([\d,]+k?)/) || [])[1] || '') || 0;
  const minRating = +(t.match(/(\d(?:\.\d)?)\s*(?:\+|star|★)/) || [])[1] || 0;
  const COLOURS = ['black', 'white', 'blue', 'red', 'green', 'grey', 'gray', 'navy', 'pink', 'brown', 'beige', 'yellow', 'maroon', 'olive', 'teal', 'purple', 'silver', 'gold'];
  const colour = COLOURS.find((c) => new RegExp(`\\b${c}\\b`).test(t));
  const near = (a, b) => { if (Math.abs(a.length - b.length) > 1 || a.length < 5) return false; let i = 0, j = 0, e = 0; while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; continue; } if (++e > 1) return false; if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; } } return e + (a.length - i) + (b.length - j) <= 1; };
  const toks = t.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+k?$/.test(w) && w !== colour && !['star', 'stars', 'rated', 'above', 'over', 'between', 'rupees', 'rs', 'top', 'popular', 'trending', 'recommend', 'suggest', 'list', 'search', 'options', 'expensive', 'premium', 'low', 'high', 'seller', 'sellers'].includes(w)).map(syn);
  const matchTok = (x, w) => x.words.some((y) => y.startsWith(w.replace(/s$/, '')) || near(y, w));
  let found = catalog().filter((x) => toks.length && toks.every((w) => matchTok(x, w)));
  if (!found.length) found = catalog().filter((x) => toks.some((w) => matchTok(x, w)));
  if (!toks.length && (budget < Infinity || floor || minRating || colour || has('best seller', 'bestseller', 'popular', 'trending', 'top selling', 'most sold', 'top rated', 'best rated'))) found = catalog();
  found = found.filter((x) => x.price <= budget && x.price >= floor && x.rating >= minRating && (!colour || x.variants.some((v) => Object.values(v.options).some((o) => String(o).toLowerCase().includes(colour))) || x.title.toLowerCase().includes(colour)));
  if (found.length) {
    found.sort(has('cheapest', 'lowest', 'low to high') ? (a, b) => a.price - b.price : has('expensive', 'premium', 'high to low') ? (a, b) => b.price - a.price
      : has('popular', 'best seller', 'bestseller', 'trending', 'most sold') ? (a, b) => b.sold - a.sold : (a, b) => b.inStock - a.inStock || b.rating - a.rating || b.sold - a.sold);
    const top = found.slice(0, 5);
    const filt = [colour, floor ? `above ${inr(floor)}` : '', budget < Infinity ? `under ${inr(budget)}` : '', minRating ? `${minRating}★+` : ''].filter(Boolean).join(', ');
    return { text: found.length === 1 ? `I found 1 product${filt ? ` (${filt})` : ''}:` : `I found ${found.length} products${filt ? ` (${filt})` : ''}. Here are the top ${top.length}:`, list: top.map((c) => c.slug),
      chips: top.length > 1 ? ['Compare the first two', 'Cheapest first', 'Add the first one to bag'] : ['Add it to bag', 'Delivery date?', 'What do reviews say?'] };
  }
  return { miss: true, text: cur ? `Sorry, I didn't get that. I can help with ${cur.title}: price, sizes/colours, stock, delivery to your pincode, returns, warranty, reviews, or a comparison.`
    : `Sorry, I didn't get that. Try "black shoes under 2000", "where is my order", "cancel my order", "best coupon for my bag" or "talk to a person".`, chips: cur ? ['Sizes in stock?', 'Delivery date?', 'Reviews?'] : ['Track my order', 'Show offers', 'Talk to a person'] };
}

r.post('/', optional, async (req, res) => {
  const q = String((req.body && req.body.message) || '').trim().slice(0, 500);
  if (!q) fail(400, 'Type a message');
  const ctx = buildContext(req.body.page || {}, req.user);
  const mem = plus.memory(req.body.session);
  ctx.mem = mem;
  const pin = (q.match(/\b[1-9]\d{5}\b/) || [])[0];
  if (pin) mem.pin = pin; else if (mem.pin && !ctx.pageInfo.pincode) ctx.pageInfo.pincode = mem.pin;
  if (ctx.product) mem.product = ctx.product.slug;
  else if (mem.product && /\b(it|its|this|that|delivery|deliver|reviews?|price|sizes?|colou?rs?|stock|warranty|cod|emi|specs?|details?|seller|similar)\b/.test(plus.normalize(q))
    && !/\b(my order|order\s*#?\d|track|refund|wallet|points|coupon for my|my bag|my cart|ticket)\b/.test(plus.normalize(q))) {
    ctx.product = shop.productDetail(mem.product, null, ctx.pageInfo.pincode);
    if (ctx.product) ctx.product.selected = null;
  }
  let reply = null;
  try { const a = plus.handle(q, ctx, req.user, mem, require('./store').settings()); if (a) reply = { ...a, source: 'store' }; } catch (e) { console.error('chat+', e.message); }
  if (cfg.autoappyChat) {
    try {
      const ctl = new AbortController(); setTimeout(() => ctl.abort(), 15000);
      const resp = await fetch(cfg.autoappyChat, { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: q, session: req.body.session || null, page: req.body.page || {}, user: req.user ? { id: req.user.id, name: req.user.name } : null, context: contextText(ctx) }) });
      const j = await resp.json().catch(() => ({}));
      const text = j.reply || j.answer || j.text || j.message;
      if (resp.ok && text) reply = { text, source: 'autoappy' };
    } catch {}
  }
  if (!reply) reply = { ...answer(plus.normalize(q), ctx, req.user), source: 'store' };
  // product lists become cards the customer can tap, and are remembered ("add the second one")
  const slugs = reply.list || (reply.actions || []).filter((a) => a.type === 'open' && /^#\/p\//.test(a.link)).map((a) => a.link.slice(4));
  if (slugs.length) {
    reply.cards = [...(reply.cards || []), ...slugs.map(plus.cardFor).filter(Boolean)].slice(0, 5);
    reply.actions = (reply.actions || []).filter((a) => !(a.type === 'open' && /^#\/p\//.test(a.link)));
    if (reply.cards.length > 1) { mem.list = reply.cards.map((c) => c.slug); if (!ctx.pageInfo.slug) mem.product = null; }
    else if (reply.cards.length === 1) mem.product = reply.cards[0].slug;
  }
  delete reply.list;
  mem.misses = reply.miss ? mem.misses + 1 : 0;
  if (reply.miss && mem.misses >= 2) { reply.text += '\n\nWould you like me to connect you to our support team?'; reply.chips = ['Talk to a person', ...(reply.chips || [])].slice(0, 4); }
  try { require('./tracking').event(req, 'chat_answer', { query: q.slice(0, 200), data: { page: ctx.page, answered: !reply.miss, cards: (reply.cards || []).length } }); } catch {}
  delete reply.miss;
  if (reply.chips) reply.chips = [...new Set(reply.chips)].slice(0, 5);
  if ((reply.actions || []).some((a) => a.type === 'ticket') && req.user && req.user.role === 'customer') {
    const id = Number(run("INSERT INTO tickets (user_id,order_id,subject,sla_due,created_at,updated_at) VALUES (?,?,?,?,?,?)", req.user.id, ctx.order ? ctx.order.id : null,
      ('Chat: ' + q).slice(0, 200), now() + 864e5, now(), now()).lastInsertRowid);
    run('INSERT INTO ticket_messages (ticket_id,from_user,body,at) VALUES (?,?,?,?)', id, req.user.id, `${q}\n\n[Open page] ${ctx.page} ${JSON.stringify(ctx.pageInfo).slice(0, 300)}`, now());
    reply.text += ` (Ticket #${id})`;
  }
  res.json(reply);
});
// what the assistant knows right now (useful to set up the Auto Appy AI prompt)
r.post('/context', optional, (req, res) => res.json({ text: contextText(buildContext(req.body.page || {}, req.user)) }));

module.exports = { router: r, contextText, buildContext };
