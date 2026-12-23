// Customer-facing API: catalog, search, product page, cart, wishlist, checkout, orders, returns, reviews.
const express = require('express');
const { all, get, run, tx, now, J, log } = require('./db');
const { cfg, money, fail } = require('./util');
const { need, optional } = require('./auth');
const L = require('./logic');
const notify = require('./notify');
const pay = require('./payments');

const r = express.Router();
const DAY = 864e5;

// ---------------- catalog helpers ----------------
const SYN = { tv: 'television', phone: 'mobile', mobile: 'smartphone', smartphone: 'mobile', tee: 't-shirt', tshirt: 't-shirt', shoes: 'footwear',
  sneakers: 'running shoes', headphone: 'headphones', earphones: 'earbuds', laptop: 'notebook', fridge: 'refrigerator', specs: 'glasses', sofa: 'couch', couch: 'sofa' };
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
let vocab = null;
function vocabulary() {
  if (vocab) return vocab;
  const words = new Set();
  for (const p of all("SELECT p.title, p.brand, c.name FROM products p JOIN categories c ON c.id=p.category_id WHERE p.status='active'"))
    `${p.title} ${p.brand} ${p.name}`.toLowerCase().split(/[^a-z0-9-]+/).forEach((w) => w.length > 2 && words.add(w));
  return (vocab = [...words]);
}
// tokens + synonyms + spelling fix (edit distance ≤ 1 for words ≥ 4 letters, ≤ 2 for ≥ 7)
function expandQuery(q) {
  const toks = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const corrected = [];
  const groups = toks.map((t) => {
    const set = new Set([t]);
    if (SYN[t]) set.add(SYN[t]);
    if (t.endsWith('s')) set.add(t.slice(0, -1));
    const voc = vocabulary();
    if (t.length >= 4 && !voc.some((w) => w.includes(t))) {
      const best = voc.map((w) => [w, lev(t, w)]).sort((a, b) => a[1] - b[1])[0];
      if (best && best[1] <= (t.length >= 7 ? 2 : 1)) { set.add(best[0]); corrected.push(best[0]); }
    }
    return [...set];
  });
  return { groups, corrected: corrected.length ? toks.map((t) => groups.find((g) => g[0] === t).slice(-1)[0]).join(' ') : null };
}

function categoryIds(slug) {
  const c = get('SELECT * FROM categories WHERE slug=?', slug);
  if (!c) return null;
  const ids = [c.id];
  for (let i = 0; i < ids.length; i++) all('SELECT id FROM categories WHERE parent_id=?', ids[i]).forEach((x) => ids.push(x.id));
  return { cat: c, ids };
}

function card(p, vs) {
  vs = vs || all('SELECT * FROM variants WHERE product_id=?', p.id);
  const priced = vs.map((v) => ({ ...v, ...L.effectivePrice(v), avail: L.available(v) }));
  const inStock = priced.filter((v) => v.avail > 0);
  const best = (inStock.length ? inStock : priced).sort((a, b) => a.price - b.price)[0] || {};
  const totalAvail = inStock.reduce((s, v) => s + v.avail, 0);
  return { id: p.id, title: p.title, slug: p.slug, brand: p.brand, image: J(p.images_json, [])[0], rating: p.rating_avg, ratings: p.rating_count,
    price: best.price, mrp: best.mrp, off: L.discountPct(best.mrp, best.price), flash: best.flash, inStock: totalAvail > 0,
    fewLeft: totalAvail > 0 && totalAvail <= 5 ? totalAvail : null, type: p.product_type, sold: p.sold_count, boost: p.boost, created_at: p.created_at,
    category_id: p.category_id };
}

// ---------------- catalog ----------------
r.get('/categories', (_req, res) => {
  const cats = all('SELECT id, parent_id, name, slug, icon, attributes_json, variant_axes_json, return_days, gst_rate, product_type FROM categories');
  // category photo: public/img/cat/<slug>.jpg if present, otherwise the best-selling product photo in that category
  const fs = require('fs'), path = require('path');
  const pub = path.join(__dirname, '..', 'public');
  const prods = all("SELECT category_id, images_json, sold_count FROM products WHERE status='active' ORDER BY sold_count DESC");
  const sub = (id) => [id, ...cats.filter((c) => c.parent_id === id).flatMap((c) => sub(c.id))];
  const photo = (c) => {
    for (const ext of ['jpg', 'webp', 'png']) if (fs.existsSync(path.join(pub, 'img', 'cat', `${c.slug}.${ext}`))) return `/img/cat/${c.slug}.${ext}`;
    const ids = sub(c.id); const p = prods.find((x) => ids.includes(x.category_id));
    return p ? J(p.images_json, [])[0] : '/img/placeholder.svg';
  };
  const byParent = (pid) => cats.filter((c) => c.parent_id === pid).map((c) => ({ ...c, image: photo(c), attributes: J(c.attributes_json, []), axes: J(c.variant_axes_json, []), children: byParent(c.id) }));
  res.json(byParent(null));
});

r.get('/home', optional, (req, res) => {
  const prods = all("SELECT * FROM products WHERE status='active'");
  const cards = prods.map((p) => card(p));
  const flash = all('SELECT f.*, v.product_id FROM flash_sales f JOIN variants v ON v.id=f.variant_id WHERE f.starts_at<=? AND f.ends_at>? AND f.sold<f.qty_limit', now(), now())
    .map((f) => ({ ...cards.find((c) => c.id === f.product_id), flashEnds: f.ends_at, left: f.qty_limit - f.sold }));
  let recent = [], forYou = [];
  if (req.user) {
    const seen = all('SELECT product_id FROM product_views WHERE user_id=? ORDER BY viewed_at DESC LIMIT 10', req.user.id).map((x) => x.product_id);
    recent = seen.map((id) => cards.find((c) => c.id === id)).filter(Boolean);
    const cats = new Set(recent.map((c) => c.category_id));
    forYou = cards.filter((c) => cats.has(c.category_id) && !seen.includes(c.id)).slice(0, 10);
  }
  res.json({
    banners: all('SELECT * FROM banners WHERE active=1'),
    flash,
    deals: [...cards].filter((c) => c.inStock).sort((a, b) => b.off - a.off).slice(0, 10),
    trending: [...cards].sort((a, b) => b.sold - a.sold).slice(0, 10),
    newArrivals: [...cards].sort((a, b) => b.created_at - a.created_at).slice(0, 10),
    recent, forYou,
    coupons: all('SELECT code, description FROM coupons WHERE active=1 AND user_id IS NULL AND ends_at>?', now()),
  });
});

r.get('/suggest', (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q.length < 2) return res.json([]);
  const { groups } = expandQuery(q);
  const prods = all("SELECT p.title, p.slug, p.brand, c.name cat FROM products p JOIN categories c ON c.id=p.category_id WHERE p.status='active'")
    .filter((p) => groups.every((g) => g.some((t) => `${p.title} ${p.brand} ${p.cat}`.toLowerCase().includes(t)))).slice(0, 6);
  const cats = all('SELECT name, slug, icon FROM categories').filter((c) => c.name.toLowerCase().includes(q)).slice(0, 3);
  res.json([...cats.map((c) => ({ type: 'category', label: `${c.icon} ${c.name}`, link: `#/c/${c.slug}` })),
    ...prods.map((p) => ({ type: 'product', label: p.title, sub: p.brand, link: `#/p/${p.slug}` }))]);
});

// GET /products?q=&cat=&brand=a,b&min=&max=&rating=4&discount=20&instock=1&a.fabric=Cotton&sort=relevance|price_asc|price_desc|newest|rating|popular&page=1
r.get('/products', (req, res) => {
  const q = String(req.query.q || '').trim();
  let rows = all("SELECT p.*, c.name AS cat_name, c.slug AS cat_slug FROM products p JOIN categories c ON c.id=p.category_id WHERE p.status='active'");
  let category = null;
  if (req.query.cat) {
    const ci = categoryIds(req.query.cat);
    if (!ci) return res.json({ items: [], total: 0, facets: {} });
    category = { ...ci.cat, attributes: J(ci.cat.attributes_json, []) };
    rows = rows.filter((p) => ci.ids.includes(p.category_id));
  }
  let corrected = null;
  const scoreText = new Map();
  if (q) {
    const ex = expandQuery(q); corrected = ex.corrected;
    rows = rows.filter((p) => {
      const hay = `${p.title} ${p.brand} ${p.cat_name} ${p.description} ${Object.values(J(p.attributes_json, {})).join(' ')}`.toLowerCase();
      const title = `${p.title} ${p.brand}`.toLowerCase();
      if (!ex.groups.every((g) => g.some((t) => hay.includes(t)))) return false;
      scoreText.set(p.id, ex.groups.reduce((s, g) => s + (g.some((t) => title.includes(t)) ? 1 : 0.4), 0) / ex.groups.length);
      return true;
    });
  }
  let cards = rows.map((p) => ({ ...card(p), attrs: J(p.attributes_json, {}), cat_name: p.cat_name }));

  // facets are computed on the result set *before* each facet's own filter
  const attrFilters = Object.entries(req.query).filter(([k]) => k.startsWith('a.')).map(([k, v]) => [k.slice(2), String(v).split(',')]);
  const brands = req.query.brand ? String(req.query.brand).split(',') : null;
  const pass = (c, skip) =>
    (skip === 'brand' || !brands || brands.includes(c.brand)) &&
    (!req.query.min || c.price >= +req.query.min) && (!req.query.max || c.price <= +req.query.max) &&
    (!req.query.rating || c.rating >= +req.query.rating) && (!req.query.discount || c.off >= +req.query.discount) &&
    (!req.query.instock || c.inStock) &&
    attrFilters.every(([k, vals]) => skip === 'a.' + k || vals.includes(String(c.attrs[k])));
  const count = (list, fn) => list.reduce((m, c) => { const k = fn(c); if (k != null) m[k] = (m[k] || 0) + 1; return m; }, {});
  const facets = { brand: count(cards.filter((c) => pass(c, 'brand')), (c) => c.brand), attrs: {} };
  for (const a of (category ? category.attributes : []).filter((a) => a.filter))
    facets.attrs[a.key] = { label: a.label, values: count(cards.filter((c) => pass(c, 'a.' + a.key)), (c) => c.attrs[a.key]) };
  cards = cards.filter((c) => pass(c));
  const prices = cards.map((c) => c.price);
  facets.price = { min: Math.min(...prices, 0), max: Math.max(...prices, 0) };

  // relevance = text 0.5 + sales 0.2 + rating 0.15 + in-stock 0.1 + paid boost 0.05; out of stock always last
  const maxSold = Math.max(1, ...cards.map((c) => c.sold));
  const rel = (c) => (scoreText.get(c.id) ?? 0.5) * 0.5 + (c.sold / maxSold) * 0.2 + (c.rating / 5) * 0.15 + (c.inStock ? 0.1 : 0) + c.boost * 0.05;
  const sorters = { price_asc: (a, b) => a.price - b.price, price_desc: (a, b) => b.price - a.price, newest: (a, b) => b.created_at - a.created_at,
    rating: (a, b) => b.rating - a.rating || b.ratings - a.ratings, popular: (a, b) => b.sold - a.sold, discount: (a, b) => b.off - a.off, relevance: (a, b) => rel(b) - rel(a) };
  const sort = sorters[req.query.sort] || sorters.relevance;
  cards.sort((a, b) => (a.inStock === b.inStock ? sort(a, b) : a.inStock ? -1 : 1));
  const page = Math.max(1, +req.query.page || 1), per = 24;
  res.json({ items: cards.slice((page - 1) * per, page * per), total: cards.length, page, pages: Math.ceil(cards.length / per), facets, category, corrected });
});

function breadcrumbs(catId) {
  const out = [];
  let c = get('SELECT * FROM categories WHERE id=?', catId);
  while (c) { out.unshift({ name: c.name, slug: c.slug }); c = c.parent_id ? get('SELECT * FROM categories WHERE id=?', c.parent_id) : null; }
  return out;
}

function productDetail(slugOrId, user, pincode) {
  const p = get('SELECT * FROM products WHERE slug=? OR id=?', String(slugOrId), +slugOrId || -1);
  if (!p || (p.status !== 'active' && !(user && (user.role === 'admin' || user.id === p.seller_id)))) return null;
  const cat = get('SELECT * FROM categories WHERE id=?', p.category_id);
  const variants = all('SELECT * FROM variants WHERE product_id=?', p.id).map((v) => {
    const { price, flash } = L.effectivePrice(v);
    const avail = L.available(v);
    return { id: v.id, sku: v.sku, options: J(v.options_json, {}), mrp: v.mrp, price, flash, off: L.discountPct(v.mrp, price),
      available: avail, fewLeft: avail > 0 && avail <= 5 ? avail : null, handling_days: v.handling_days };
  });
  const seller = get('SELECT u.id, s.store_name, s.kyc_status, s.gstin, pc.city, s.pickup_pincode FROM users u JOIN sellers s ON s.user_id=u.id LEFT JOIN pincodes pc ON pc.pincode=s.pickup_pincode WHERE u.id=?', p.seller_id);
  const pickup = seller && seller.pickup_pincode;
  if (seller) { seller.city = seller.city || L.placeOf(pickup) || null; delete seller.pickup_pincode; } // show the seller's city/state, never their PIN
  const sellerRating = get('SELECT ROUND(AVG(f.seller_rating),1) r, COUNT(*) n FROM order_feedback f JOIN shipments s ON s.order_id=f.order_id WHERE s.seller_id=?', p.seller_id);
  const reviews = all("SELECT r.*, u.name FROM reviews r JOIN users u ON u.id=r.user_id WHERE r.product_id=? AND r.status='published' ORDER BY r.verified DESC, r.helpful DESC, r.created_at DESC LIMIT 20", p.id);
  const breakdown = [5, 4, 3, 2, 1].map((s) => ({ star: s, n: reviews.filter((x) => x.rating === s).length }));
  const questions = all('SELECT q.*, u.name FROM questions q JOIN users u ON u.id=q.user_id WHERE q.product_id=? ORDER BY q.answer IS NULL, q.at DESC', p.id);
  const similar = all("SELECT * FROM products WHERE category_id=? AND id<>? AND status='active' LIMIT 8", p.category_id, p.id).map((x) => card(x));
  // "frequently bought together" = co-occurrence in orders, falls back to same parent category
  let together = all(`SELECT p.*, COUNT(*) n FROM order_items a JOIN order_items b ON a.order_id=b.order_id AND b.product_id<>a.product_id
     JOIN products p ON p.id=b.product_id WHERE a.product_id=? AND p.status='active' GROUP BY p.id ORDER BY n DESC LIMIT 4`, p.id).map((x) => card(x));
  if (!together.length && cat.parent_id)
    together = all("SELECT p.* FROM products p JOIN categories c ON c.id=p.category_id WHERE c.parent_id=? AND p.category_id<>? AND p.status='active' LIMIT 4", cat.parent_id, cat.id).map((x) => card(x));
  const minHandling = Math.min(...variants.map((v) => v.handling_days), 1);
  const delivery = L.deliveryEstimate(pincode, minHandling, p.product_type, pickup);
  let wish = false, notified = [];
  if (user) {
    run('INSERT OR REPLACE INTO product_views (user_id, product_id, viewed_at) VALUES (?,?,?)', user.id, p.id, now());
    wish = !!get('SELECT 1 FROM wishlist WHERE user_id=? AND product_id=?', user.id, p.id);
    notified = all('SELECT variant_id FROM notify_me WHERE user_id=? AND notified_at IS NULL', user.id).map((x) => x.variant_id);
  }
  return {
    id: p.id, title: p.title, slug: p.slug, brand: p.brand, description: p.description, highlights: J(p.highlights_json, []),
    attributes: J(p.attributes_json, {}), attributeLabels: Object.fromEntries(J(cat.attributes_json, []).map((a) => [a.key, a.label])),
    images: J(p.images_json, []), type: p.product_type, warranty: p.warranty, origin: p.country_of_origin || 'India', manufacturer: p.manufacturer || p.brand, maxPerOrder: p.max_per_order, status: p.status,
    rating: p.rating_avg, ratings: p.rating_count, sold: p.sold_count, category: { id: cat.id, name: cat.name, slug: cat.slug, return_days: cat.return_days, gst_rate: cat.gst_rate },
    axes: J(cat.variant_axes_json, []), variants, breadcrumbs: breadcrumbs(cat.id), seller: seller && { ...seller, rating: sellerRating.r, ratings: sellerRating.n },
    reviews: reviews.map((x) => ({ id: x.id, name: x.name, rating: x.rating, title: x.title, body: x.body, verified: !!x.verified, helpful: x.helpful, images: J(x.images_json, []), at: x.created_at })),
    breakdown, questions, similar, together, delivery, wish, notified,
    returnPolicy: cat.return_days ? `${cat.return_days}-day easy return / exchange` : 'Not returnable (hygiene / perishable / digital)',
    codAvailable: p.product_type === 'physical',
  };
}
r.get('/products/:slug', optional, (req, res) => {
  const d = productDetail(req.params.slug, req.user, req.query.pincode);
  if (!d) fail(404, 'Product not found');
  res.json(d);
});
r.get('/pincode/:pin', (req, res) => res.json(L.deliveryEstimate(req.params.pin, 1, 'physical')));

r.post('/products/:id/questions', need('customer'), (req, res) => {
  const q = String(req.body.question || '').trim();
  if (q.length < 5) fail(400, 'Please type your question');
  run('INSERT INTO questions (product_id,user_id,question,at) VALUES (?,?,?,?)', +req.params.id, req.user.id, q.slice(0, 500), now());
  res.json({ ok: true });
});

// ---------------- cart (login required: guest clicking Add to Cart gets the login popup) ----------------
const C = need('customer');
r.get('/cart', C, (req, res) => {
  const lines = L.cartLines(req.user.id, true);
  run('UPDATE cart_items SET price_at_add=? WHERE user_id=? AND variant_id=? AND saved_for_later=0', null, -1, -1); // noop keeps signature
  const priced = L.priceCart(req.user.id, { coupon: req.query.coupon, pincode: req.query.pincode });
  res.json({ ...priced, lines: lines.filter((l) => !l.saved_for_later), saved: lines.filter((l) => l.saved_for_later) });
});
function addToCart(userId, variantId, qty, mode = 'add') {
  const v = get("SELECT v.*, p.max_per_order, p.status FROM variants v JOIN products p ON p.id=v.product_id WHERE v.id=?", variantId);
  if (!v || v.status !== 'active') fail(404, 'This item is not available');
  const avail = L.available(v);
  if (avail <= 0) fail(409, 'Out of stock. Tap "Notify me" to get a WhatsApp alert when it is back.');
  const cur = get('SELECT qty FROM cart_items WHERE user_id=? AND variant_id=?', userId, variantId);
  let want = mode === 'set' ? qty : (cur ? cur.qty : 0) + qty;
  const max = Math.min(avail, v.max_per_order);
  let note = null;
  if (want > max) { want = max; note = avail < v.max_per_order ? `Only ${avail} in stock` : `Max ${v.max_per_order} per order`; }
  const { price } = L.effectivePrice(v);
  run(`INSERT INTO cart_items (user_id, variant_id, qty, saved_for_later, price_at_add, added_at) VALUES (?,?,?,0,?,?)
       ON CONFLICT(user_id, variant_id) DO UPDATE SET qty=excluded.qty, saved_for_later=0`, userId, variantId, Math.max(1, want), price, now());
  return note;
}
r.post('/cart', C, (req, res) => {
  const note = addToCart(req.user.id, +req.body.variantId, Math.max(1, +req.body.qty || 1));
  res.json({ ok: true, note, count: get('SELECT COALESCE(SUM(qty),0) n FROM cart_items WHERE user_id=? AND saved_for_later=0', req.user.id).n });
});
// guest cart is merged into the account cart right after login
r.post('/cart/merge', C, (req, res) => {
  const notes = [];
  for (const it of (req.body.items || []).slice(0, 50)) { try { const n = addToCart(req.user.id, +it.variantId, Math.max(1, +it.qty || 1)); if (n) notes.push(n); } catch (e) { notes.push(e.message); } }
  res.json({ ok: true, notes });
});
r.patch('/cart/:vid', C, (req, res) => {
  if (req.body.saved != null) run('UPDATE cart_items SET saved_for_later=? WHERE user_id=? AND variant_id=?', req.body.saved ? 1 : 0, req.user.id, +req.params.vid);
  let note = null;
  if (req.body.qty != null) note = addToCart(req.user.id, +req.params.vid, Math.max(1, +req.body.qty), 'set');
  if (req.body.acceptPrice) run('UPDATE cart_items SET price_at_add=NULL WHERE user_id=? AND variant_id=?', req.user.id, +req.params.vid);
  res.json({ ok: true, note });
});
r.delete('/cart/:vid', C, (req, res) => { run('DELETE FROM cart_items WHERE user_id=? AND variant_id=?', req.user.id, +req.params.vid); res.json({ ok: true }); });

// ---------------- wishlist / notify me / addresses ----------------
r.get('/wishlist', C, (req, res) => {
  res.json(all('SELECT p.*, w.price_at_add FROM wishlist w JOIN products p ON p.id=w.product_id WHERE w.user_id=? ORDER BY w.added_at DESC', req.user.id)
    .map((p) => { const c = card(p); return { ...c, dropped: p.price_at_add && c.price < p.price_at_add ? money(p.price_at_add - c.price) : 0 }; }));
});
r.post('/wishlist/:pid', C, (req, res) => {
  const pid = +req.params.pid;
  if (get('SELECT 1 FROM wishlist WHERE user_id=? AND product_id=?', req.user.id, pid)) { run('DELETE FROM wishlist WHERE user_id=? AND product_id=?', req.user.id, pid); return res.json({ wish: false }); }
  const p = get('SELECT * FROM products WHERE id=?', pid);
  if (!p) fail(404, 'Not found');
  run('INSERT INTO wishlist VALUES (?,?,?,?)', req.user.id, pid, card(p).price, now());
  res.json({ wish: true });
});
r.post('/notify-me/:vid', C, (req, res) => {
  run('INSERT OR REPLACE INTO notify_me (user_id, variant_id, created_at, notified_at) VALUES (?,?,?,NULL)', req.user.id, +req.params.vid, now());
  res.json({ ok: true, message: 'We will WhatsApp you as soon as it is back in stock.' });
});
r.get('/addresses', C, (req, res) => res.json(all('SELECT * FROM addresses WHERE user_id=? ORDER BY is_default DESC, id DESC', req.user.id)
  .map((a) => ({ ...a, serviceable: L.serviceable(a.pincode) }))));
r.post('/addresses', C, (req, res) => {
  const { name, phone, line1, city, state, pincode, is_default } = req.body || {};
  if (!name || !line1 || !city || !/^\d{6}$/.test(String(pincode)) || !/^\d{10}$/.test(String(phone))) fail(400, 'Fill name, 10-digit phone, address, city and 6-digit pincode');
  if (!L.serviceable(pincode)) fail(400, `${pincode} is not a valid Indian PIN code. Please check it.`);
  if (is_default || !get('SELECT 1 FROM addresses WHERE user_id=?', req.user.id)) run('UPDATE addresses SET is_default=0 WHERE user_id=?', req.user.id);
  const id = run('INSERT INTO addresses (user_id,name,phone,line1,city,state,pincode,is_default) VALUES (?,?,?,?,?,?,?,?)', req.user.id, name, phone, line1, city, state || L.placeOf(pincode), pincode,
    is_default || !get('SELECT 1 FROM addresses WHERE user_id=? AND is_default=1', req.user.id) ? 1 : 0).lastInsertRowid;
  res.json({ id: Number(id), serviceable: true, warning: null });
});
r.delete('/addresses/:id', C, (req, res) => { run('DELETE FROM addresses WHERE id=? AND user_id=?', +req.params.id, req.user.id); res.json({ ok: true }); });

// ---------------- checkout ----------------
r.post('/checkout/quote', C, (req, res) => {
  const addr = req.body.addressId && get('SELECT * FROM addresses WHERE id=? AND user_id=?', +req.body.addressId, req.user.id);
  const q = L.priceCart(req.user.id, { coupon: req.body.coupon, paymentMethod: req.body.paymentMethod, pointsToUse: req.body.points, pincode: addr && addr.pincode });
  q.delivery = q.lines.map((l) => ({ variant_id: l.vid, ...L.deliveryEstimate(addr && addr.pincode, l.handling_days, l.product_type, L.sellerPin(l.seller_id)) }));
  q.onlineReady = pay.live(); // false without Cashfree keys: checkout then offers cash on delivery only
  q.codExtra = cfg.codFee; // added to the total only when paying cash on delivery
  q.codReason = q.codAllowed ? '' : q.allDigital ? 'Not available for digital items'
    : q.total - q.codFee > cfg.codMax ? `Available on orders up to ₹${cfg.codMax.toLocaleString('en-IN')}` : 'Not available at this PIN code';
  res.json(q);
});

function fraudCheck(user, total, method, addr) {
  const ageDays = (now() - get('SELECT created_at FROM users WHERE id=?', user.id).created_at) / DAY;
  const sameAddr = get("SELECT COUNT(*) n FROM orders WHERE address_json LIKE ? AND created_at>?", `%"line1":${JSON.stringify(addr.line1)}%`, now() - DAY).n;
  return (ageDays < 1 && total > 5000 && method === 'cod') || sameAddr >= 5;
}

r.post('/checkout/place', C, async (req, res) => {
  const { addressId, coupon, paymentMethod, points, idempotencyKey } = req.body || {};
  if (!idempotencyKey) fail(400, 'Missing idempotency key');
  const dup = get('SELECT * FROM orders WHERE idempotency_key=?', String(idempotencyKey));
  if (dup) return res.json({ order: dup, duplicate: true }); // double-click / refresh never charges twice
  if (!['cod', 'online', 'link'].includes(paymentMethod)) fail(400, 'Choose a payment method');
  if (paymentMethod !== 'cod' && !pay.live()) fail(400, pay.OFF); // no keys: no online payment at all, never a dummy page
  const lines0 = L.cartLines(req.user.id);
  const allDigital = lines0.length && lines0.every((l) => l.product_type !== 'physical');
  const addr = get('SELECT * FROM addresses WHERE id=? AND user_id=?', +addressId, req.user.id);
  if (!addr && !allDigital) fail(400, 'Choose a delivery address');
  if (addr && !allDigital && !L.serviceable(addr.pincode)) fail(400, `${addr.pincode} is not a valid Indian PIN code. Please edit the address.`);
  if (paymentMethod !== 'cod' && pay.phoneOf(get('SELECT * FROM users WHERE id=?', req.user.id), { address_json: JSON.stringify(addr || {}) }).length !== 10)
    fail(400, 'Add a 10-digit mobile number in My Account or on the delivery address to pay online.'); // Cashfree needs one

  const order = tx(() => {
    const q = L.priceCart(req.user.id, { coupon, paymentMethod, pointsToUse: points, pincode: addr && addr.pincode });
    if (!q.lines.length) fail(400, 'Your cart is empty');
    if (q.coupon && q.coupon.error) fail(400, q.coupon.error);
    if (paymentMethod === 'cod' && !q.codAllowed) fail(400, `Cash on delivery is not available for this order (max ₹${cfg.codMax}, digital items or pincode)`);
    for (const l of q.lines) {
      // atomic stock hold for 15 minutes: never oversell
      const ok = run('UPDATE variants SET reserved = reserved + ? WHERE id=? AND stock - reserved >= ?', l.qty, l.vid, l.qty).changes;
      if (!ok) fail(409, `Only ${l.available} left of "${l.title}". Please update your cart.`);
    }
    const t = now();
    const oid = Number(run(`INSERT INTO orders (user_id,address_json,subtotal,mrp_total,discount,coupon_code,points_used,delivery_fee,cod_fee,gst,total,payment_method,payment_status,status,idempotency_key,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'pending', 'pending_payment', ?,?,?)`, req.user.id, JSON.stringify(addr || { name: req.user.name, phone: req.user.phone, line1: 'Digital delivery', city: '', pincode: '' }),
      q.subtotal, q.mrpTotal, q.discount, q.coupon && !q.coupon.error ? q.coupon.coupon.code : null, q.pointsUsed, q.deliveryFee, q.codFee, q.gst, q.total, paymentMethod, String(idempotencyKey), t, t).lastInsertRowid);
    // one shipment per seller
    const bySeller = {};
    for (const l of q.lines) (bySeller[l.seller_id] ||= []).push(l);
    for (const [sellerId, ls] of Object.entries(bySeller)) {
      const est = L.deliveryEstimate(addr && addr.pincode, Math.max(...ls.map((l) => l.handling_days)), ls[0].product_type, L.sellerPin(+sellerId));
      const sid = Number(run("INSERT INTO shipments (order_id,seller_id,status,expected_at,updated_at) VALUES (?,?, 'pending', ?, ?)", oid, +sellerId, est.at || t, t).lastInsertRowid);
      for (const l of ls) run(`INSERT INTO order_items (order_id,shipment_id,variant_id,product_id,seller_id,title,options_json,image,qty,price,mrp,gst_rate,return_days)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, oid, sid, l.vid, l.product_id, l.seller_id, l.title, l.options_json, l.image, l.qty, l.price, l.mrp, l.gst_rate, l.return_days);
    }
    for (const l of q.lines) run('INSERT INTO reservations (user_id,variant_id,qty,expires_at,order_id) VALUES (?,?,?,?,?)', req.user.id, l.vid, l.qty, t + (paymentMethod === 'link' ? LINK_MINUTES : 15) * 60e3, oid);
    if (fraudCheck(req.user, q.total, paymentMethod, addr || {})) run('UPDATE orders SET fraud_hold=1 WHERE id=?', oid);
    return get('SELECT * FROM orders WHERE id=?', oid);
  });

  if (paymentMethod === 'cod') {
    run("UPDATE orders SET payment_status='cod' WHERE id=?", order.id);
    finalizeOrder(order.id);
    return res.json({ order: get('SELECT * FROM orders WHERE id=?', order.id) });
  }
  if (paymentMethod === 'link') {
    const user = get('SELECT * FROM users WHERE id=?', req.user.id);
    try {
      const lk = await pay.createLink(order, user, LINK_MINUTES);
      run('UPDATE orders SET cf_link_id=?, cf_link_url=? WHERE id=?', lk.linkId, lk.url, order.id);
      // the Pay button opens this link at once; WhatsApp gets a copy in case the tab is closed
      notify.send('payment.link', user.id, notify.msg('payment.link', { order: order.id, total: order.total, minutes: LINK_MINUTES, url: lk.url }),
        { order_id: order.id, link_id: lk.linkId, link_url: lk.url, amount: order.total });
      return res.json({ order: get('SELECT * FROM orders WHERE id=?', order.id), link: { url: lk.url, minutes: LINK_MINUTES } });
    } catch (e) { paymentFailed(order.id, e.message, { quiet: true }); fail(502, e.message); }
  }
  try {
    const cf = await pay.createOrder(order, get('SELECT * FROM users WHERE id=?', req.user.id));
    run('UPDATE orders SET cf_order_id=?, cf_payment_session=? WHERE id=?', cf.cfOrderId, cf.paymentSessionId, order.id);
    res.json({ order: get('SELECT * FROM orders WHERE id=?', order.id), payment: { paymentSessionId: cf.paymentSessionId, mode: pay.mode() } });
  } catch (e) {
    paymentFailed(order.id, e.message, { quiet: true });
    fail(502, e.message);
  }
});

const LINK_MINUTES = 60;
// Payment-link capture. Called by Cashfree's link webhook, by the Auto Appy "payment captured" workflow and by our own checks.
// The caller's word is never taken: the link's status is always read from Cashfree, so a forged call cannot mark an order paid.
async function captureLink({ linkId, orderId, source }) {
  const o = linkId ? get('SELECT * FROM orders WHERE cf_link_id=?', String(linkId)) : get('SELECT * FROM orders WHERE id=?', +orderId);
  if (!o) return { ok: false, error: 'order not found' };
  if (!pay.live()) return { ok: false, error: 'Cashfree keys are not set, so the payment cannot be checked' };
  if (!o.cf_link_id) return { ok: false, error: 'this order has no payment link' };
  if (o.status !== 'pending_payment' && o.status !== 'payment_failed') return { ok: true, order: o.id, already: o.payment_status };
  const ls = await pay.linkStatus(o.cf_link_id);
  const st = ls && ls.status;
  if (st === 'PAID') await paymentReceived(o, `Cashfree payment link (${source})`);
  else if (o.status === 'pending_payment' && (st === 'EXPIRED' || st === 'CANCELLED')) paymentFailed(o.id, 'Payment link ' + st.toLowerCase());
  return { ok: true, order: o.id, status: get('SELECT payment_status FROM orders WHERE id=?', o.id).payment_status };
}

// Ask Cashfree whether an unpaid order has been paid (works without webhooks, e.g. on http://localhost).
const lastCheck = new Map();
async function checkPending(orderOrId, { force = false } = {}) {
  const o = typeof orderOrId === 'object' ? orderOrId : get('SELECT * FROM orders WHERE id=?', +orderOrId);
  if (!o || !pay.live() || o.payment_method === 'cod') return o;
  // Waiting orders; and, when the customer taps "I have paid", recently released ones (their money may have come in late).
  const late = force && o.status === 'payment_failed' && o.payment_status === 'failed' && now() - o.created_at < 3 * DAY;
  if (o.status !== 'pending_payment' && !late) return o;
  if (!force && now() - (lastCheck.get(o.id) || 0) < 4000) return o; // at most every 4 s per order (the order page asks every 5 s)
  lastCheck.set(o.id, now());
  try {
    if (o.cf_link_id) await captureLink({ linkId: o.cf_link_id, source: 'status check' });
    else if (o.cf_order_id) {
      const st = await pay.fetchStatus(o.cf_order_id);
      if (st === 'PAID') await paymentReceived(o, 'Cashfree checkout');
      else if (o.status === 'pending_payment' && (st === 'EXPIRED' || st === 'TERMINATED')) paymentFailed(o.id, 'Payment ' + st.toLowerCase());
    }
  } catch (e) { console.error('payment check', o.id, e.message); }
  return get('SELECT * FROM orders WHERE id=?', o.id);
}
// The hold ran out. Close the payment at Cashfree first, so nobody can pay for items we give back.
// Returns 'released', 'paid' / 'closed' (settled meanwhile) or 'waiting' (Cashfree still closing it, or unreachable: next run tries again).
async function releaseUnpaid(o, why) {
  if (pay.live() && (o.cf_order_id || o.cf_link_id)) {
    const after = await checkPending(o, { force: true }); // paid, expired or cancelled already?
    if (!after || after.status !== 'pending_payment') return after && after.payment_status === 'paid' ? 'paid' : 'closed';
    const st = o.cf_link_id ? await pay.cancelLink(o.cf_link_id) : await pay.terminateOrder(o.cf_order_id);
    if (st === 'PAID') { await checkPending(o, { force: true }); return 'paid'; }
    const closed = ['TERMINATED', 'EXPIRED', 'CANCELLED'].includes(st);
    if (!closed && now() - o.created_at < 3 * 3600e3) return 'waiting'; // after 3 hours release anyway
  }
  paymentFailed(o.id, why);
  return 'released';
}

// every 30 s: unpaid Cashfree orders from the last 2 hours
async function pollPayments() {
  if (!pay.live()) return 0;
  let n = 0;
  for (const o of all("SELECT * FROM orders WHERE status='pending_payment' AND payment_method IN ('online','link') AND created_at>? ORDER BY id DESC LIMIT 25", now() - 2 * 3600e3)) {
    const after = await checkPending(o, { force: true });
    if (after && after.status !== 'pending_payment') n++;
  }
  return n;
}

// Cashfree confirmed the money. Usual case: the order is waiting, so mark it paid and place it.
// If its hold had already run out, latePayment decides: put the order back, or refund in full.
async function paymentReceived(orderOrId, note) {
  const o = get('SELECT * FROM orders WHERE id=?', typeof orderOrId === 'object' ? orderOrId.id : +orderOrId);
  if (!o) return null;
  if (o.status === 'pending_payment') {
    if (run("UPDATE orders SET payment_status='paid', updated_at=? WHERE id=? AND payment_status<>'paid'", now(), o.id).changes)
      run("INSERT INTO status_history (order_id,status,note,at) VALUES (?, 'payment_received', ?, ?)", o.id, note || '', now());
    finalizeOrder(o.id);
  } else if (o.status === 'payment_failed') await latePayment(o, note);
  return get('SELECT * FROM orders WHERE id=?', o.id);
}

// Money came in for an order we had already released (paid in the last seconds, or Cashfree confirmed late).
// The order goes ahead if every item is still in stock; otherwise the full amount is refunded. Nobody pays for nothing.
async function latePayment(o, note) {
  let restored = false;
  try {
    restored = tx(() => {
      const cur = get('SELECT status, payment_status FROM orders WHERE id=?', o.id);
      if (cur.status !== 'payment_failed' || cur.payment_status !== 'failed') return false;
      for (const it of all('SELECT variant_id, qty FROM order_items WHERE order_id=?', o.id))
        if (!run('UPDATE variants SET reserved = reserved + ? WHERE id=? AND stock - reserved >= ?', it.qty, it.variant_id, it.qty).changes) throw new Error('sold out');
      const t = now();
      run("UPDATE orders SET status='pending_payment', payment_status='paid', updated_at=? WHERE id=?", t, o.id);
      run("UPDATE shipments SET status='pending', expected_at=expected_at+?, updated_at=? WHERE order_id=?", Math.max(0, t - o.created_at), t, o.id); // dates move with the delay
      run("INSERT INTO status_history (order_id,status,note,at) VALUES (?, 'payment_received', ?, ?)", o.id, `${note || 'Payment'}, after the hold ended. The items were still in stock, so the order goes ahead.`, t);
      return true;
    });
  } catch { restored = false; }
  if (restored) { finalizeOrder(o.id); return 'placed'; }
  // Items gone: refund in full. Claimed first, so two checks at the same moment cannot refund twice.
  if (!run("UPDATE orders SET payment_status='refund_pending', updated_at=? WHERE id=? AND status='payment_failed' AND payment_status='failed'", now(), o.id).changes) return 'done';
  const cur = get('SELECT * FROM orders WHERE id=?', o.id);
  const ref = `LATE${o.id}_${Date.now()}`;
  const r = await pay.refund(cur, cur.total, ref).catch((e) => ({ ok: false, message: e.message }));
  run('INSERT INTO refunds (order_id,return_id,amount,method,status,ref,created_at) VALUES (?,?,?,?,?,?,?)', o.id, null, cur.total, 'original', r.ok ? 'processed' : 'pending', ref, now());
  if (r.ok) run("UPDATE orders SET payment_status='refunded', updated_at=? WHERE id=?", now(), o.id);
  else console.error(`Order #${o.id}: the late payment could not be refunded automatically. Refund ${cur.total} from the Cashfree dashboard.`, r.message || '');
  run("INSERT INTO status_history (order_id,status,note,at) VALUES (?, 'refunded', ?, ?)", o.id, `${note || 'Payment'} came in after the hold ended and the items had sold out. Full refund ${r.ok ? 'started' : 'pending'}.`, now());
  if (r.ok) notify.orderStatus(cur, 'refunded', { amount: cur.total, method: 'original payment method (5-7 days)', note: 'Payment arrived after the order expired' });
  else notify.orderStatus(cur, 'cancelled', { prepaid: true, note: 'Payment arrived after the order expired' });
  return 'refunded';
}

// Called once payment is confirmed (paymentReceived) or for COD at placement.
function finalizeOrder(orderId) {
  const done = tx(() => {
    const o = get('SELECT * FROM orders WHERE id=?', orderId);
    if (!o || o.status !== 'pending_payment') return null;
    const items = all('SELECT * FROM order_items WHERE order_id=?', orderId);
    for (const it of items) {
      run('UPDATE variants SET reserved = MAX(0, reserved - ?) WHERE id=?', it.qty, it.variant_id);
      L.moveStock(it.variant_id, -it.qty, 'sale', `order:${orderId}`);
      run('UPDATE products SET sold_count = sold_count + ? WHERE id=?', it.qty, it.product_id);
      const f = L.effectivePrice({ id: it.variant_id, price: 0 }).flash;
      if (f) run('UPDATE flash_sales SET sold = sold + ? WHERE variant_id=? AND ends_at>?', it.qty, it.variant_id, now());
      run('DELETE FROM cart_items WHERE user_id=? AND variant_id=? AND saved_for_later=0', o.user_id, it.variant_id);
    }
    run('DELETE FROM reservations WHERE order_id=?', orderId);
    if (o.coupon_code) { run('UPDATE coupons SET used_count = used_count + 1 WHERE code=?', o.coupon_code); run('INSERT INTO coupon_uses VALUES (?,?,?,?)', o.coupon_code, o.user_id, orderId, now()); }
    if (o.points_used) run('UPDATE users SET loyalty_points = loyalty_points - ? WHERE id=?', o.points_used, o.user_id);
    run("UPDATE shipments SET status='placed', updated_at=? WHERE order_id=?", now(), orderId);
    run("UPDATE orders SET status='placed', updated_at=? WHERE id=?", now(), orderId);
    run("INSERT INTO status_history (order_id,status,note,at) VALUES (?, 'placed', ?, ?)", orderId, o.fraud_hold ? 'Held for manual review' : '', now());
    return get('SELECT * FROM orders WHERE id=?', orderId);
  });
  if (!done) return;
  notify.orderStatus(done, 'placed');
  for (const s of all('SELECT * FROM shipments WHERE order_id=?', orderId))
    notify.send('seller.new_order', s.seller_id, notify.msg('seller.new_order', { order: orderId, items: (() => { const it = all('SELECT title, qty FROM order_items WHERE order_id=? AND seller_id=?', orderId, s.seller_id); return it.length ? it.map((x) => `${x.title} × ${x.qty}`).join(', ') : ''; })(), total: (get('SELECT SUM(price*qty) t FROM order_items WHERE order_id=? AND seller_id=?', orderId, s.seller_id) || {}).t }), { order_id: orderId });
  // digital products are delivered instantly
  for (const s of all("SELECT s.* FROM shipments s WHERE s.order_id=? AND NOT EXISTS (SELECT 1 FROM order_items i JOIN products p ON p.id=i.product_id WHERE i.shipment_id=s.id AND p.product_type<>'digital')", orderId)) {
    run("UPDATE shipments SET status='delivered', delivered_at=?, updated_at=? WHERE id=?", now(), now(), s.id);
    run("INSERT INTO status_history (order_id,shipment_id,status,note,at) VALUES (?,?, 'delivered', 'Download link sent on WhatsApp & email', ?)", orderId, s.id, now());
    notify.send('digital.delivered', done.user_id, notify.msg('digital.delivered', { order: orderId, link: `${cfg.appUrl}/#/orders/${orderId}` }), { order_id: orderId });
  }
  L.recomputeOrder(orderId);
  if (!done.fraud_hold) setTimeout(() => autoConfirm(orderId), 2000);
}
// orders not held for fraud review are confirmed automatically
function autoConfirm(orderId) {
  for (const s of all("SELECT id FROM shipments WHERE order_id=? AND status='placed'", orderId)) { try { L.setShipmentStatus(s.id, 'confirmed', null, 'Auto-confirmed'); } catch {} }
}
function paymentFailed(orderId, why, { quiet = false } = {}) {
  const o = get('SELECT * FROM orders WHERE id=?', orderId);
  if (!o || o.status !== 'pending_payment') return;
  L.releaseReservations(orderId);
  run("UPDATE orders SET status='payment_failed', payment_status='failed', updated_at=? WHERE id=?", now(), orderId);
  run("UPDATE shipments SET status='cancelled' WHERE order_id=?", orderId);
  run("INSERT INTO status_history (order_id,status,note,at) VALUES (?, 'payment_failed', ?, ?)", orderId, why || '', now());
  if (!quiet) notify.orderStatus(o, 'payment_failed', { link: `${cfg.appUrl}/#/cart` }); // quiet: the payment never started, the customer sees the error on screen
}

r.post('/payments/verify', C, async (req, res) => {
  const o = get('SELECT * FROM orders WHERE id=? AND user_id=?', +req.body.orderId, req.user.id);
  if (!o) fail(404, 'Order not found');
  await checkPending(o, { force: true });
  res.json(get('SELECT * FROM orders WHERE id=?', o.id));
});

// ---------------- customer orders ----------------
function orderView(o, viewer) {
  const ships = all('SELECT * FROM shipments WHERE order_id=?', o.id).map((s) => {
    const items = all('SELECT * FROM order_items WHERE shipment_id=?', s.id).map((i) => {
      const ret = get('SELECT * FROM returns WHERE order_item_id=? ORDER BY id DESC', i.id);
      const deadline = s.delivered_at ? s.delivered_at + i.return_days * DAY : null;
      const reviewed = !!get('SELECT 1 FROM reviews WHERE order_item_id=?', i.id);
      return { ...i, options: J(i.options_json, {}), ret, returnBy: deadline, canReturn: s.status === 'delivered' && i.return_days > 0 && !ret && now() < deadline, canReview: s.status === 'delivered' && !reviewed, reviewed };
    });
    const dp = s.delivery_partner_id && get('SELECT name, phone FROM users WHERE id=?', s.delivery_partner_id);
    return { ...s, items, seller: (get('SELECT store_name FROM sellers WHERE user_id=?', s.seller_id) || {}).store_name,
      delivery_otp: viewer.role === 'customer' && s.status === 'out_for_delivery' ? s.delivery_otp : undefined,
      partner: dp ? { name: dp.name, phone: viewer.role === 'customer' ? dp.phone : undefined } : null,
      canCancel: ['placed', 'confirmed', 'packed'].includes(s.status) }; // the same states the cancel route accepts
  });
  const holdUntil = o.status === 'pending_payment' ? (get('SELECT MIN(expires_at) t FROM reservations WHERE order_id=?', o.id) || {}).t || null : null;
  return { ...o, holdUntil, address: J(o.address_json, {}), shipments: ships,
    history: all('SELECT h.*, u.name by_name FROM status_history h LEFT JOIN users u ON u.id=h.by_user WHERE order_id=? ORDER BY at', o.id),
    refunds: all('SELECT * FROM refunds WHERE order_id=?', o.id), feedback: get('SELECT * FROM order_feedback WHERE order_id=?', o.id) };
}
r.get('/orders', C, (req, res) => {
  res.json(all("SELECT * FROM orders WHERE user_id=? AND status<>'pending_payment' OR (user_id=? AND created_at>?) ORDER BY id DESC", req.user.id, req.user.id, now() - 30 * 60e3)
    .filter((o) => o.user_id === req.user.id).map((o) => ({ ...o, items: all('SELECT title, image, qty FROM order_items WHERE order_id=?', o.id) })));
});
r.get('/orders/:id', C, async (req, res) => {
  let o = get('SELECT * FROM orders WHERE id=? AND user_id=?', +req.params.id, req.user.id);
  if (!o) fail(404, 'Order not found');
  if (o.status === 'pending_payment') o = await checkPending(o);
  res.json(orderView(o, req.user));
});
r.post('/orders/:id/cancel', C, (req, res) => {
  const o = get('SELECT * FROM orders WHERE id=? AND user_id=?', +req.params.id, req.user.id);
  if (!o) fail(404, 'Order not found');
  const ships = all("SELECT * FROM shipments WHERE order_id=? AND status IN ('placed','confirmed','packed')", o.id)
    .filter((s) => !req.body.shipmentId || s.id === +req.body.shipmentId);
  if (!ships.length) fail(400, 'This order has already shipped and can no longer be cancelled. You can return it after delivery.');
  for (const s of ships) L.setShipmentStatus(s.id, 'cancelled', req.user, req.body.reason || 'Cancelled by customer');
  res.json(orderView(get('SELECT * FROM orders WHERE id=?', o.id), req.user));
});

// returns & exchanges
r.post('/order-items/:id/return', C, (req, res) => {
  const it = get('SELECT i.*, s.delivered_at, s.status sstatus, o.user_id FROM order_items i JOIN shipments s ON s.id=i.shipment_id JOIN orders o ON o.id=i.order_id WHERE i.id=?', +req.params.id);
  if (!it || it.user_id !== req.user.id) fail(404, 'Item not found');
  if (it.sstatus !== 'delivered') fail(400, 'You can return an item only after it is delivered');
  if (!it.return_days) fail(400, 'This item is not returnable');
  if (now() > it.delivered_at + it.return_days * DAY) fail(400, `The ${it.return_days}-day return window has closed`);
  if (get('SELECT 1 FROM returns WHERE order_item_id=?', it.id)) fail(400, 'A return is already open for this item');
  const { reason, type = 'return', photo, exchangeVariantId, refundMethod = 'original' } = req.body || {};
  const REASONS = ['Damaged or defective', 'Wrong item received', 'Size / fit issue', 'Quality not as expected', 'No longer needed', 'Missing parts'];
  if (!REASONS.includes(reason)) fail(400, 'Choose a reason');
  if (['Damaged or defective', 'Wrong item received'].includes(reason) && !photo) fail(400, 'Please add a photo for damaged / wrong items');
  if (type === 'exchange') {
    const ev = get('SELECT * FROM variants WHERE id=? AND product_id=?', +exchangeVariantId, it.product_id);
    if (!ev || L.available(ev) < it.qty) fail(400, 'That size / colour is out of stock for exchange');
  }
  const amount = money(it.price * it.qty);
  const id = run('INSERT INTO returns (order_item_id,user_id,type,reason,photo,exchange_variant_id,refund_method,amount,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    it.id, req.user.id, type, reason, photo || null, exchangeVariantId || null, refundMethod, amount, now(), now()).lastInsertRowid;
  run("UPDATE order_items SET return_status='requested' WHERE id=?", it.id);
  notify.orderStatus(get('SELECT * FROM orders WHERE id=?', it.order_id), 'return_requested');
  res.json({ id: Number(id), amount });
});

// feedback & reviews (only after delivery)
r.post('/orders/:id/feedback', C, (req, res) => {
  const o = get("SELECT * FROM orders WHERE id=? AND user_id=? AND status='delivered'", +req.params.id, req.user.id);
  if (!o) fail(400, 'You can give feedback once the order is delivered');
  const { seller_rating, delivery_rating, nps, comment } = req.body || {};
  run('INSERT OR REPLACE INTO order_feedback VALUES (?,?,?,?,?,?,?)', o.id, req.user.id, +seller_rating || null, +delivery_rating || null, nps == null ? null : +nps, comment || null, now());
  if (nps != null && +nps <= 6) {
    run("INSERT INTO tickets (user_id,order_id,subject,priority,sla_due,created_at,updated_at) VALUES (?,?,?, 'high', ?,?,?)", req.user.id, o.id, `Low NPS (${nps}) on order #${o.id}: ${comment || ''}`.slice(0, 200), now() + 864e5, now(), now());
  }
  res.json({ ok: true });
});
const BAD = /\b(fuck|shit|bitch|bastard|chutiya|madarchod|bhenchod)\b/i;
r.post('/reviews', C, (req, res) => {
  const it = get('SELECT i.*, s.status sstatus, o.user_id FROM order_items i JOIN shipments s ON s.id=i.shipment_id JOIN orders o ON o.id=i.order_id WHERE i.id=?', +req.body.orderItemId);
  if (!it || it.user_id !== req.user.id) fail(400, 'You can review only products you bought');
  if (it.sstatus !== 'delivered') fail(400, 'You can review after delivery');
  if (get('SELECT 1 FROM reviews WHERE order_item_id=?', it.id)) fail(400, 'You already reviewed this item');
  const rating = Math.round(+req.body.rating);
  if (!(rating >= 1 && rating <= 5)) fail(400, 'Choose 1 to 5 stars');
  const body = String(req.body.body || '').trim(), title = String(req.body.title || '').trim();
  // moderation: profanity → hidden; very short 5★ or many reviews from one IP today → flagged for review
  const ip = req.ip;
  const sameIp = get('SELECT COUNT(*) n FROM reviews WHERE ip=? AND created_at>?', ip, now() - DAY).n;
  let status = 'published';
  if (BAD.test(body + ' ' + title)) status = 'hidden';
  else if ((rating === 5 && body.length < 10) || sameIp >= 5) status = 'flagged';
  run('INSERT INTO reviews (product_id,user_id,order_item_id,rating,title,body,images_json,status,verified,ip,created_at) VALUES (?,?,?,?,?,?,?,?,1,?,?)',
    it.product_id, req.user.id, it.id, rating, title.slice(0, 120), body.slice(0, 3000), JSON.stringify((req.body.images || []).slice(0, 5)), status, ip, now());
  recomputeRating(it.product_id);
  res.json({ ok: true, status, message: status === 'published' ? 'Thanks! Your review is live.' : 'Thanks! Your review will appear after a quick check.' });
});
// weighted rating: verified ×1.5, reviews from last 180 days ×1.2
function recomputeRating(pid) {
  const rows = all("SELECT rating, verified, created_at FROM reviews WHERE product_id=? AND status='published'", pid);
  let s = 0, w = 0;
  for (const x of rows) { const k = (x.verified ? 1.5 : 1) * (now() - x.created_at < 180 * DAY ? 1.2 : 1); s += x.rating * k; w += k; }
  run('UPDATE products SET rating_avg=?, rating_count=? WHERE id=?', w ? Math.round((s / w) * 10) / 10 : 0, rows.length, pid);
}
r.post('/reviews/:id/helpful', C, (req, res) => {
  try { run('INSERT INTO review_votes VALUES (?,?)', +req.params.id, req.user.id); run('UPDATE reviews SET helpful=helpful+1 WHERE id=?', +req.params.id); } catch {}
  res.json({ ok: true });
});
r.post('/reviews/:id/report', C, (req, res) => {
  run("UPDATE reviews SET reports=reports+1, status=CASE WHEN reports+1>=3 THEN 'flagged' ELSE status END WHERE id=?", +req.params.id);
  res.json({ ok: true });
});

// support tickets (customer side)
r.get('/tickets', C, (req, res) => res.json(all('SELECT * FROM tickets WHERE user_id=? ORDER BY id DESC', req.user.id)
  .map((t) => ({ ...t, messages: all('SELECT m.*, u.name, u.role FROM ticket_messages m JOIN users u ON u.id=m.from_user WHERE ticket_id=? AND internal=0 ORDER BY at', t.id) }))));
r.post('/tickets', C, (req, res) => {
  const { subject, orderId, message } = req.body || {};
  if (!subject || !message) fail(400, 'Subject and message are required');
  const o = orderId && get('SELECT id FROM orders WHERE id=? AND user_id=?', +orderId, req.user.id);
  const id = Number(run("INSERT INTO tickets (user_id,order_id,subject,sla_due,created_at,updated_at) VALUES (?,?,?,?,?,?)", req.user.id, o ? o.id : null, subject.slice(0, 200), now() + 864e5, now(), now()).lastInsertRowid);
  run('INSERT INTO ticket_messages (ticket_id,from_user,body,at) VALUES (?,?,?,?)', id, req.user.id, message, now());
  res.json({ id });
});
r.post('/tickets/:id/messages', C, (req, res) => {
  const t = get('SELECT * FROM tickets WHERE id=? AND user_id=?', +req.params.id, req.user.id);
  if (!t) fail(404, 'Ticket not found');
  run('INSERT INTO ticket_messages (ticket_id,from_user,body,at) VALUES (?,?,?,?)', t.id, req.user.id, String(req.body.body || ''), now());
  run("UPDATE tickets SET status='open', updated_at=? WHERE id=?", now(), t.id);
  res.json({ ok: true });
});

module.exports = { router: r, captureLink, finalizeOrder, paymentFailed, paymentReceived, latePayment, productDetail, orderView, card, recomputeRating, checkPending, pollPayments, releaseUnpaid };
