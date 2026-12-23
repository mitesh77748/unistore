// Customer pages: home, listing, product, cart, checkout, payment, orders, wishlist, account.

// ---------------- HOME ----------------
on(/^\/$/, async () => {
  const h = await GET('/home');
  const free = S.config.freeDeliveryAbove || 499;
  const row = (title, list, link = '') => (list.length ? `<div class="section"><div class="shead"><h2>${title}</h2><span class="sp"></span>${link ? `<a class="all" href="${link}">View all ${ic('chevR', 16)}</a>` : ''}</div><div class="hscroll">${list.map(pcard).join('')}</div></div>` : '');
  const allCats = S.cats.flatMap((c) => [c, ...c.children]);
  app().innerHTML = `
    <div class="hero" id="hero">${h.banners.map((b, i) => {
      const light = /^#(e|f|d)/i.test(b.color || '');
      return `<a class="slide ${light ? 'light' : 'dark'} ${i ? '' : 'on'}" href="${esc(b.link)}" style="background:${esc(b.color || '#222')}">
        ${b.image ? `<img class="bg" src="${esc(b.image)}" alt="" ${i ? 'loading="lazy"' : ''}>` : ''}
        <div class="txt">${b.kicker ? `<small>${esc(b.kicker)}</small>` : ''}<h2>${esc(b.title)}</h2><p>${esc(b.subtitle)}</p><span class="btn">Shop now</span></div></a>`; }).join('')}
      <button class="nav l" aria-label="Previous" data-step="-1">${ic('chevL', 22)}</button><button class="nav r" aria-label="Next" data-step="1">${ic('chevR', 22)}</button>
      <div class="dots">${h.banners.map((_, i) => `<i data-d="${i}" class="${i ? '' : 'on'}"></i>`).join('')}</div></div>
    <div class="catrail mt">${allCats.filter((c) => !c.children.length).map((c) => `<a href="#/c/${c.slug}"><img src="${esc(c.image)}" alt="" loading="lazy">${esc(c.name)}</a>`).join('')}</div>
    <div class="trust">
      <div>${ic('truck', 26)}<span><b>Free delivery</b>On orders above ₹${free}</span></div>
      <div>${ic('return', 26)}<span><b>Easy returns</b>Up to 30 days, free pickup</span></div>
      <div>${ic('shield', 26)}<span><b>Secure payments</b>UPI &amp; cards via Cashfree</span></div>
      <div>${ic('cash', 26)}<span><b>Cash on delivery</b>On eligible pincodes</span></div>
      <div>${ic('whatsapp', 26)}<span><b>WhatsApp updates</b>At every step of delivery</span></div></div>
    ${h.flash.length ? `<div class="section"><div class="shead"><h2>Deals of the day</h2><span class="pill warn" id="flashT"></span><span class="sp"></span></div><div class="hscroll">${h.flash.map(pcard).join('')}</div></div>` : ''}
    ${row('Recently viewed', h.recent)}${row('Recommended for you', h.forYou)}
    ${row('Best deals', h.deals, '#/search?q=&sort=discount')}
    <div class="promo2">
      <a href="#/c/home-kitchen"><img src="/img/banner/home.webp" alt="" loading="lazy"><div><small>Home &amp; living</small><b>Make it feel like home</b><span>Sofas, chairs and kitchen essentials</span></div></a>
      <a href="#/c/sports-fitness"><img src="/img/banner/fitness.webp" alt="" loading="lazy"><div><small>Sports &amp; fitness</small><b>Train at home</b><span>Yoga mats, dumbbells and more</span></div></a></div>
    ${row('Trending now', h.trending, '#/search?q=&sort=popular')}
    ${h.coupons.length ? `<div class="section"><div class="shead"><h2>Offers for you</h2></div><div class="coupons">${h.coupons.map((c) => `<div class="coupon"><span class="xs mu">Use code</span><br><b>${esc(c.code)}</b><div class="sm">${esc(c.description)}</div></div>`).join('')}</div></div>` : ''}
    ${row('New arrivals', h.newArrivals, '#/search?q=&sort=newest')}`;
  let slide = 0;
  const show = (n) => { slide = (n + h.banners.length) % h.banners.length; $$('#hero .slide').forEach((s, i) => s.classList.toggle('on', i === slide)); $$('#hero .dots i').forEach((d, i) => d.classList.toggle('on', i === slide)); };
  $$('#hero .dots i').forEach((d) => (d.onclick = () => show(+d.dataset.d)));
  $$('#hero .nav').forEach((b) => (b.onclick = (e) => { e.preventDefault(); show(slide + +b.dataset.step); }));
  const rot = setInterval(() => { if (!$('#hero')) return clearInterval(rot); if (!$('#hero:hover')) show(slide + 1); }, 6000);
  if (h.flash.length) {
    const end = Math.min(...h.flash.map((f) => f.flashEnds));
    const tick = () => { const el = $('#flashT'); if (!el) return; const s = Math.max(0, (end - Date.now()) / 1000); el.textContent = `Ends in ${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m ${Math.floor(s % 60)}s`; setTimeout(tick, 1000); };
    tick();
  }
});

// ---------------- LISTING (search & category) ----------------
async function listing(params, cat) {
  const qs = new URLSearchParams(params); if (cat) qs.set('cat', cat);
  const r = await GET('/products?' + qs);
  S.page = { ...(cat ? { type: 'category', slug: cat } : { type: 'search', q: params.q }), visible: r.items.map((x) => x.slug), filters: params };
  const sel = (k) => (params[k] ? params[k].split(',') : []);
  const facet = (title, key, values) => {
    const ent = Object.entries(values || {}); if (!ent.length) return '';
    return `<h4>${esc(title)}</h4>` + ent.sort((a, b) => b[1] - a[1]).map(([v, n]) => `<label class="opt"><input type="checkbox" data-k="${key}" value="${esc(v)}" ${sel(key).includes(v) ? 'checked' : ''}>${esc(v)}<span class="n">${n}</span></label>`).join('');
  };
  const sub = cat && S.cats.flatMap((c) => [c, ...c.children]).find((c) => c.slug === cat);
  app().innerHTML = `
    <div class="crumbs"><a href="#/">Home</a> › ${cat ? esc(r.category ? r.category.name : cat) : `Search: "${esc(params.q)}"`}</div>
    ${r.corrected ? `<div class="note mb">Showing results for <b>${esc(r.corrected)}</b> instead of "${esc(params.q)}"</div>` : ''}
    <div class="listing">
      <aside class="card filters">
        <div class="row"><b>Filters</b><span class="sp"></span><a href="#" id="clr" class="sm">Clear all</a></div>
        ${sub && sub.children && sub.children.length ? `<h4>Category</h4>${sub.children.map((c) => `<a class="opt" href="#/c/${c.slug}">${esc(c.name)}</a>`).join('')}` : ''}
        <h4>Price</h4><div class="row"><input id="pmin" placeholder="Min" value="${esc(params.min || '')}" style="width:80px"> – <input id="pmax" placeholder="Max" value="${esc(params.max || '')}" style="width:80px"><button class="btn-s" id="pgo">Go</button></div>
        ${facet('Brand', 'brand', r.facets.brand)}
        ${Object.entries(r.facets.attrs || {}).map(([k, f]) => facet(f.label, 'a.' + k, f.values)).join('')}
        <h4>Customer rating</h4>${[4, 3].map((n) => `<label class="opt"><input type="radio" name="rt" data-one="rating" value="${n}" ${params.rating == n ? 'checked' : ''}>${n}★ & above</label>`).join('')}
        <h4>Discount</h4>${[10, 30, 50].map((n) => `<label class="opt"><input type="radio" name="dc" data-one="discount" value="${n}" ${params.discount == n ? 'checked' : ''}>${n}% or more</label>`).join('')}
        <h4>Availability</h4><label class="opt"><input type="checkbox" id="instock" ${params.instock ? 'checked' : ''}>In stock only</label>
      </aside>
      <section>
        <div class="row mb"><b>${r.total} results</b><span class="sp"></span><span class="sm mu">Sort by</span>
          <select id="sort" style="width:auto">${[['relevance', 'Relevance'], ['popular', 'Popularity'], ['price_asc', 'Price: low to high'], ['price_desc', 'Price: high to low'], ['newest', 'Newest first'], ['rating', 'Customer rating'], ['discount', 'Discount']]
            .map(([v, l]) => `<option value="${v}" ${params.sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        ${r.items.length ? `<div class="pgrid">${r.items.map(pcard).join('')}</div>` : '<div class="card c"><h3>No products match</h3><p class="mu">Try removing some filters or a different word.</p></div>'}
        ${r.pages > 1 ? `<div class="row mt">${Array.from({ length: r.pages }, (_, i) => `<button class="btn-s ${r.page === i + 1 ? 'btn-p' : ''}" data-pg="${i + 1}">${i + 1}</button>`).join('')}</div>` : ''}
      </section></div>`;
  const go = (p) => { const base = cat ? `#/c/${cat}` : '#/search'; const q = new URLSearchParams(p); if (cat) q.delete('cat'); location.hash = base + '?' + q; };
  $$('input[data-k]').forEach((cb) => (cb.onchange = () => {
    const k = cb.dataset.k; const vals = $$(`input[data-k="${k}"]:checked`).map((x) => x.value);
    const p = { ...params }; if (vals.length) p[k] = vals.join(','); else delete p[k]; delete p.page; go(p);
  }));
  $$('input[data-one]').forEach((rb) => (rb.onchange = () => go({ ...params, [rb.dataset.one]: rb.value, page: 1 })));
  $('#instock').onchange = (e) => { const p = { ...params }; if (e.target.checked) p.instock = 1; else delete p.instock; go(p); };
  $('#sort').onchange = (e) => go({ ...params, sort: e.target.value });
  $('#pgo').onclick = () => go({ ...params, min: $('#pmin').value, max: $('#pmax').value });
  $('#clr').onclick = (e) => { e.preventDefault(); go(params.q ? { q: params.q } : {}); };
  $$('[data-pg]').forEach((b) => (b.onclick = () => go({ ...params, page: b.dataset.pg })));
}
on(/^\/search$/, (m, p) => listing(p));
on(/^\/c\/([\w-]+)$/, (m, p) => listing(p, m[1]));

// ---------------- PRODUCT PAGE ----------------
const opts0 = (o) => Object.values(o || {}).join(' / ');
window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#/p/')) { const b = $('#buybar'); if (b) b.remove(); } });
on(/^\/p\/([\w-]+)$/, async (m) => {
  const p = await GET(`/products/${m[1]}?pincode=${S.pincode}`);
  S.page = { type: 'product', slug: p.slug, title: p.title };
  // pick first in-stock variant
  let cur = p.variants.find((v) => v.available > 0) || p.variants[0];
  const sel = { ...cur.options };
  let img = 0, qty = 1, revFilter = 0;
  const total = p.breakdown.reduce((s, b) => s + b.n, 0) || 1;
  const render = () => {
    cur = p.variants.find((v) => p.axes.every((a) => v.options[a] === sel[a])) || p.variants.find((v) => Object.entries(sel).every(([k, x]) => v.options[k] === x)) || cur;
    const notified = p.notified.includes(cur.id);
    S.page.variant = cur.options; S.page.variantId = cur.id;
    app().innerHTML = `
    <div class="crumbs"><a href="#/">Home</a> › ${p.breadcrumbs.map((b) => `<a href="#/c/${b.slug}">${esc(b.name)}</a>`).join(' › ')}</div>
    ${p.status !== 'active' ? `<div class="note warn mb">This product is ${esc(p.status)} (preview).</div>` : ''}
    <div class="pdp">
      <div class="gallery"><div class="thumbs">${p.images.map((s, i) => `<img src="${esc(s)}" data-i="${i}" class="${i === img ? 'on' : ''}">`).join('')}</div>
        <div class="main"><img src="${esc(p.images[img])}" alt="${esc(p.title)}"></div></div>
      <div class="col">
        <span class="mu sm">${esc(p.brand)}</span>
        <h1>${esc(p.title)}</h1>
        <div class="row">${stars(p.rating)} <a href="#rev" class="sm">${p.ratings} ratings & reviews</a> <span class="sm mu">· ${p.sold}+ bought</span></div>
        <div class="card">
          ${cur.flash ? `<span class="pill warn">Deal of the day · ${cur.flash.left} left at this price</span>` : ''}
          <div class="row"><span class="price" style="font-size:28px">${inr(cur.price)}</span>${cur.off ? `<span class="mrp">MRP ${inr(cur.mrp)}</span><span class="off">${cur.off}% off</span>` : ''}</div><div class="xs mu">Inclusive of all taxes</div>
          <div class="xs mu">Inclusive of all taxes (GST ${p.category.gst_rate}%)</div>
          ${p.type === 'physical' ? `<div class="freeline">${ic('truck', 18)} ${cur.price * qty >= (S.config.freeDeliveryAbove || 499) ? 'FREE delivery on this item' : `FREE delivery when your order is above ₹${S.config.freeDeliveryAbove || 499}`}${p.delivery.ok ? ' · ' + esc(p.delivery.text) : ''}</div>` : ''}
          ${p.sold > 50 ? `<div class="proof mt">${ic('bolt', 16)} ${Math.max(5, Math.round(p.sold / 30))}+ people bought this in the last 24 hours</div>` : ''}
          ${p.axes.map((a) => { const vals = [...new Set(p.variants.map((v) => v.options[a]).filter(Boolean))]; return `<label>${esc(a)}: <b>${esc(sel[a] || '')}</b></label><div class="opts">${vals.map((v) => {
            const any = p.variants.find((x) => x.options[a] === v && p.axes.every((b) => b === a || x.options[b] === sel[b]));
            return `<button data-a="${esc(a)}" data-v="${esc(v)}" class="${sel[a] === v ? 'on' : ''} ${!any || !any.available ? 'na' : ''}">${esc(v)}</button>`; }).join('')}</div>`; }).join('')}
          <div class="mt">${cur.available <= 0 ? '<b class="bad">Out of stock</b>' : cur.fewLeft ? `<b class="bad">Hurry, only ${cur.fewLeft} left!</b>` : '<b class="ok">In stock</b>'}</div>
          ${cur.available > 0 ? `<div class="row mt"><span class="sm mu">Qty</span><div class="qty"><button id="qm">−</button><span id="qv">${qty}</span><button id="qp">+</button></div><span class="xs mu">Max ${Math.min(p.maxPerOrder, cur.available)}</span></div>
            <div class="row mt"><button class="btn-o btn-l sp" id="add">${ic('bag', 18)} Add to bag</button><button class="btn-p btn-l sp" id="buy">Buy now</button></div>`
          : `<button class="btn-p btn-l w100 mt" id="notify" ${notified ? 'disabled' : ''}>${notified ? 'We will WhatsApp you when it is back' : ic('bell', 18) + ' Notify me on WhatsApp'}</button>`}
          <div class="row mt"><button class="btn-s" id="wish">${p.wish ? ic('heartFill', 16) + ' Wishlisted' : ic('heart', 16) + ' Wishlist'}</button><button class="btn-s" id="share">${ic('share', 16)} Share</button></div>
        </div>
        <div class="card">
          <b class="row" style="gap:8px">${ic(p.type === 'digital' ? 'download' : p.type === 'service' ? 'tool' : 'truck', 20)} ${p.type === 'service' ? 'Service visit' : 'Delivery'}</b>
          ${p.type === 'physical' ? `<div class="row mt"><input id="pin" maxlength="6" placeholder="Enter pincode" value="${esc(S.pincode)}" style="width:150px"><button class="btn-s" id="chk">Check</button></div>` : ''}
          <div class="mt ${p.delivery.ok ? 'ok' : 'mu'} b" id="dres">${esc(p.delivery.text)}</div>
          <div class="sm mu">${p.delivery.ok && p.type === 'physical' ? (p.delivery.cod ? 'Cash on delivery available · ' : 'Prepaid only for this pincode · ') : ''}Free delivery above ${inr(S.config.freeDeliveryAbove || 499)} · Order before 2 PM for faster dispatch</div>
          <div class="assure"><div>${ic('return', 24)}${esc(p.returnPolicy)}</div><div>${ic('shield', 24)}${esc(p.warranty || 'Brand warranty')}</div><div>${ic('store', 24)}<span>Sold by <b>${esc(p.seller ? p.seller.store_name : '')}</b>${p.seller && p.seller.rating ? ` (${p.seller.rating}★)` : ''}</span></div></div>
        </div>
        <details class="card legal"><summary><b>Seller &amp; product information</b></summary><table class="sm mt">
          <tr><td class="mu">Sold by</td><td>${esc(p.seller ? p.seller.store_name : '')}${p.seller && p.seller.city ? ', ' + esc(p.seller.city) : ''}${p.seller && p.seller.gstin ? ` · GSTIN ${esc(p.seller.gstin)}` : ''}</td></tr>
          <tr><td class="mu">Country of origin</td><td>${esc(p.origin)}</td></tr><tr><td class="mu">Manufacturer / importer</td><td>${esc(p.manufacturer || '')}</td></tr>
          <tr><td class="mu">Returns</td><td>${esc(p.returnPolicy)} · <a href="#/policy/returns">Policy</a></td></tr><tr><td class="mu">Warranty</td><td>${esc(p.warranty || 'As per brand')}</td></tr>
          <tr><td class="mu">Complaints</td><td><a href="#/policy/grievance">Grievance officer</a></td></tr></table></details>
        ${p.highlights.length ? `<div class="card"><b>Highlights</b><ul>${p.highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul></div>` : ''}
        <div class="card"><b>Description</b><p>${esc(p.description)}</p><b>Specifications</b>
          <table class="specs">${Object.entries(p.attributes).map(([k, v]) => `<tr><td>${esc(p.attributeLabels[k] || nice(k))}</td><td>${esc(v)}</td></tr>`).join('')}<tr><td>SKU</td><td>${esc(cur.sku)}</td></tr></table></div>
      </div>
    </div>
    ${p.together.length ? `<div class="section"><h2>Frequently bought together</h2><div class="hscroll">${p.together.map(pcard).join('')}</div></div>` : ''}
    <div class="section grid g2" id="rev">
      <div class="card"><h2>Ratings & reviews</h2><div class="row"><span style="font-size:40px;font-weight:800">${p.rating}</span><span>★<br><span class="sm mu">${p.ratings} ratings</span></span></div>
        ${p.breakdown.map((b) => `<div class="row sm rbar ${revFilter === b.star ? 'on' : ''}" data-rf="${b.star}" title="Show ${b.star}-star reviews">${b.star}★<div class="bar"><i style="width:${(b.n / total) * 100}%"></i></div>${b.n}</div>`).join('')}
        <p class="xs mu">Only customers who bought and received this item can review it. ${revFilter ? `Showing ${revFilter}★ reviews · <a href="#" data-rf="0">show all</a>` : 'Tap a bar to filter.'}</p>
        ${p.reviews.filter((r) => !revFilter || r.rating === revFilter).map((r) => `<div class="mt" style="border-top:1px solid var(--li);padding-top:10px">${stars(r.rating)} <b>${esc(r.title)}</b><p>${esc(r.body)}</p>
          <div class="xs mu">${esc(r.name)} · ${dd(r.at)} ${r.verified ? '· <span class="ok b">✓ Verified Purchase</span>' : ''}</div>
          <div class="row mt"><button class="btn-s" data-help="${r.id}">${ic('thumb', 15)} Helpful (${r.helpful})</button><button class="btn-s" data-rep="${r.id}">Report</button></div></div>`).join('') || '<p class="mu">No reviews yet.</p>'}
      </div>
      <div class="card"><h2>Questions & answers</h2>
        <div class="row"><input id="qq" placeholder="Have a question? Ask the seller"><button class="btn-s" id="ask">Ask</button></div>
        ${p.questions.map((q) => `<div class="mt"><b>Q: ${esc(q.question)}</b><div>${q.answer ? 'A: ' + esc(q.answer) : '<span class="mu sm">Waiting for seller answer</span>'}</div></div>`).join('') || '<p class="mu">No questions yet.</p>'}
      </div>
    </div>
    ${p.similar.length ? `<div class="section"><h2>Similar products</h2><div class="hscroll">${p.similar.map(pcard).join('')}</div></div>` : ''}`;

    $$('.thumbs img').forEach((t) => (t.onclick = () => { img = +t.dataset.i; render(); }));
    $$('.opts button').forEach((b) => (b.onclick = () => { sel[b.dataset.a] = b.dataset.v; qty = 1; render(); }));
    const max = Math.min(p.maxPerOrder, cur.available);
    if ($('#qm')) { $('#qm').onclick = () => { qty = Math.max(1, qty - 1); $('#qv').textContent = qty; }; $('#qp').onclick = () => { qty = Math.min(max, qty + 1); $('#qv').textContent = qty; if (qty === max) toast(`Max ${max} for this item`); }; }
    if ($('#add')) $('#add').onclick = () => needLogin(() => addToCart(cur.id, qty));
    if ($('#buy')) $('#buy').onclick = () => needLogin(() => addToCart(cur.id, qty, true));
    if ($('#notify')) $('#notify').onclick = () => needLogin(async () => { const r = await POST('/notify-me/' + cur.id); p.notified.push(cur.id); toast(r.message, 'ok'); render(); });
    $('#wish').onclick = () => needLogin(async () => { const r = await POST('/wishlist/' + p.id); p.wish = r.wish; toast(r.wish ? 'Added to wishlist. We will WhatsApp you if the price drops.' : 'Removed from wishlist'); render(); });
    $('#share').onclick = () => { navigator.clipboard && navigator.clipboard.writeText(location.href); toast('Link copied'); track('share', { productId: p.id }); };
    if ($('#chk')) $('#chk').onclick = async () => {
      const pin = $('#pin').value.trim(); const d = await GET('/pincode/' + pin);
      $('#dres').textContent = d.text; $('#dres').className = 'mt b ' + (d.ok ? 'ok' : 'bad');
      if (d.ok) { S.pincode = pin; localStorage.setItem('us_pin', pin); header(); }
    };
    $('#ask').onclick = () => needLogin(async () => { await POST(`/products/${p.id}/questions`, { question: $('#qq').value }); toast('Question sent to the seller', 'ok'); $('#qq').value = ''; });
    $$('[data-rf]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); revFilter = +b.dataset.rf; const y = scrollY; render(); scrollTo(0, y); }));
    // sticky buy bar once the main Add to cart button scrolls out of view
    let bb = $('#buybar'); if (!bb) { bb = document.createElement('div'); bb.id = 'buybar'; bb.className = 'buybar'; document.body.appendChild(bb); }
    bb.innerHTML = `<div class="wrap"><img src="${esc(p.images[0])}"><div class="sp"><b class="sm">${esc(p.title)}</b><div class="sm">${esc(opts0(cur.options))} · <b>${inr(cur.price)}</b></div></div>
      ${cur.available > 0 ? `<button class="btn-o" id="bbAdd">Add to cart</button><button class="btn-p" id="bbBuy">Buy now</button>` : `<span class="bad b">Out of stock</span>`}</div>`;
    if ($('#bbAdd')) { $('#bbAdd').onclick = () => needLogin(() => addToCart(cur.id, qty)); $('#bbBuy').onclick = () => needLogin(() => addToCart(cur.id, qty, true)); }
    const mainBtn = $('#add') || $('#notify');
    window.onscroll = () => { const b = $('#buybar'); if (!b) return; if (!location.hash.startsWith('#/p/')) { b.remove(); window.onscroll = null; return; } b.classList.toggle('on', mainBtn && mainBtn.getBoundingClientRect().bottom < 0); };
    $$('[data-help]').forEach((b) => (b.onclick = () => needLogin(async () => { await POST(`/reviews/${b.dataset.help}/helpful`); b.textContent = 'Thanks for the feedback'; })));
    $$('[data-rep]').forEach((b) => (b.onclick = () => needLogin(async () => { await POST(`/reviews/${b.dataset.rep}/report`); b.textContent = 'Reported'; })));
  };
  render();
});

// ---------------- CART ----------------
on(/^\/cart$/, async () => {
  if (!S.user) { app().innerHTML = `<div class="card c"><h2>Your cart is waiting</h2><p class="mu">Log in to see the items in your cart.</p><button class="btn-p" onclick="openLogin(()=>route())">Log in</button></div>`; return; }
  const c = await GET(`/cart?pincode=${S.pincode}`);
  S.page = { type: 'cart' };
  S.cartCount = c.lines.reduce((s, l) => s + l.qty, 0); header();
  const free = S.config.freeDeliveryAbove || 499;
  const line = (l, saved) => `<div class="cartline">
      <a href="#/p/${l.slug}"><img src="${esc(l.image)}"></a>
      <div><a href="#/p/${l.slug}" class="b" style="color:var(--tx)">${esc(l.title)}</a><div class="sm mu">${Object.entries(l.options).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join(' · ')}</div>
        <div><span class="price">${inr(l.price)}</span>${l.mrp > l.price ? `<span class="mrp">${inr(l.mrp)}</span>` : ''}</div>
        ${l.priceChanged && !saved ? `<div class="note warn sm mt">Price changed from ${inr(l.oldPrice)} to ${inr(l.price)} since you added it. <a href="#" data-acc="${l.vid}">OK</a></div>` : ''}
        ${l.outOfStock ? '<div class="bad b sm">Out of stock — move it to Saved for later</div>' : l.available <= 5 ? `<div class="bad sm b">Only ${l.available} left</div>` : ''}
        <div class="row mt">${!saved ? `<div class="qty"><button data-q="${l.vid}" data-d="-1">−</button><span>${l.qty}</span><button data-q="${l.vid}" data-d="1" ${l.qty >= l.maxQty ? 'disabled' : ''}>+</button></div>` : ''}
          <button class="btn-s" data-save="${l.vid}" data-to="${saved ? 0 : 1}">${saved ? 'Move to cart' : 'Save for later'}</button><button class="btn-s btn-r" data-del="${l.vid}">Remove</button></div></div>
      <div class="r b">${inr(l.price * l.qty)}</div></div>`;
  app().innerHTML = `<div class="grid co2">
    <div class="card"><h1>Shopping cart</h1>
      ${c.lines.length ? (c.toFree > 0 ? `<div class="note warn">Add <b>${inr(c.toFree)}</b> more for FREE delivery<div class="freebar mt"><i style="width:${Math.min(100, ((free - c.toFree) / free) * 100)}%"></i></div></div>` : '<div class="note ok">Yay! This order gets FREE delivery</div>') : ''}
      ${c.lines.map((l) => line(l)).join('') || '<p class="mu">Your cart is empty. <a href="#/">Continue shopping</a></p>'}
      ${c.saved.length ? `<h2 class="mt">Saved for later (${c.saved.length})</h2>${c.saved.map((l) => line(l, true)).join('')}` : ''}</div>
    ${c.lines.length ? `<div class="card" style="position:sticky;top:120px"><h3>Price details</h3><table class="sum">
      <tr><td>Price (${S.cartCount} items)</td><td class="r">${inr(c.mrpTotal)}</td></tr><tr><td>Discount</td><td class="r ok">− ${inr(c.mrpTotal - c.subtotal)}</td></tr>
      <tr><td>Delivery</td><td class="r">${c.deliveryFee ? inr(c.deliveryFee) : '<span class="ok">FREE</span>'}</td></tr>
      <tr class="tot"><td>Total</td><td class="r">${inr(c.total)}</td></tr></table>
      <p class="ok sm b">You save ${inr(c.savings)} on this order</p><a class="btn btn-o btn-l w100" href="#/checkout">Proceed to checkout</a>
      <p class="xs mu c mt">Items are held for you for 15 minutes once you start payment.</p></div>` : ''}</div>`;
  const act = async (fn) => { try { const r = await fn(); if (r && r.note) toast(r.note); route(); } catch (e) { toast(e.message, 'bad'); } };
  $$('[data-q]').forEach((b) => (b.onclick = () => { const l = c.lines.find((x) => x.vid == b.dataset.q); act(() => PATCH('/cart/' + l.vid, { qty: l.qty + +b.dataset.d })); }));
  $$('[data-save]').forEach((b) => (b.onclick = () => act(() => PATCH('/cart/' + b.dataset.save, { saved: +b.dataset.to }))));
  $$('[data-del]').forEach((b) => (b.onclick = () => act(() => DEL('/cart/' + b.dataset.del))));
  $$('[data-acc]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); act(() => PATCH('/cart/' + b.dataset.acc, { acceptPrice: true })); }));
});

// ---------------- CHECKOUT ----------------
function addressForm(onSaved) {
  const m = modal(`<h3>Add delivery address</h3><div class="grid g2"><div><label>Full name</label><input id="an"></div><div><label>Mobile</label><input id="ap" maxlength="10"></div></div>
    <label>House no, building, street</label><input id="al"><div class="grid g3"><div><label>Pincode</label><input id="az" maxlength="6" value="${esc(S.pincode)}"></div><div><label>City</label><input id="ac"></div><div><label>State</label><input id="as"></div></div>
    <label class="opt"><input type="checkbox" id="ad" style="width:auto"> Make this my default address</label><button class="btn-p w100 mt" id="sv">Save address</button>`);
  $('#az', m).onblur = async () => { const v = $('#az', m).value.trim(); if (!v) return; const r = await GET('/pincode/' + v);
    if (r.ok) { if (r.city) $('#ac', m).value ||= r.city; $('#as', m).value ||= r.state; } else toast(r.text, 'bad'); };
  $('#sv', m).onclick = async () => {
    try { const r = await POST('/addresses', { name: $('#an', m).value, phone: $('#ap', m).value, line1: $('#al', m).value, city: $('#ac', m).value, state: $('#as', m).value, pincode: $('#az', m).value, is_default: $('#ad', m).checked });
      if (r.warning) toast(r.warning, 'bad'); m.remove(); onSaved && onSaved(r.id); } catch (e) { toast(e.message, 'bad'); }
  };
}
on(/^\/checkout$/, async () => {
  if (!S.user) return openLogin(() => route());
  const addrs = await GET('/addresses');
  const st = { addressId: (addrs.find((a) => a.is_default) || addrs[0] || {}).id, paymentMethod: 'link', coupon: '', points: 0, key: 'ck' + Date.now() + Math.random().toString(36).slice(2) };
  S.page = { type: 'checkout' };
  const render = async () => {
    const q = await POST('/checkout/quote', st);
    if (!q.lines.length) { app().innerHTML = '<div class="card c"><h2>Your cart is empty</h2><a href="#/" class="btn btn-p">Shop now</a></div>'; return; }
    const addr = addrs.find((a) => a.id === st.addressId);
    const blocked = !q.allDigital && (!addr || !addr.serviceable);
    app().innerHTML = `<div class="grid co2"><div class="col">
      <div class="card"><h3>1. Delivery address</h3>${q.allDigital ? '<p class="mu">Digital items are delivered to your WhatsApp and email. No address needed.</p>' :
        addrs.map((a) => `<label class="opt" style="padding:8px;border:1px solid var(--li);border-radius:10px;margin-bottom:6px;color:var(--tx);font-weight:400"><input type="radio" name="ad" value="${a.id}" ${a.id === st.addressId ? 'checked' : ''} style="width:auto">
          <span><b>${esc(a.name)}</b> ${esc(a.phone)}<br>${esc(a.line1)}, ${esc(a.city)} ${esc(a.state)} – <b>${esc(a.pincode)}</b> ${a.serviceable ? '' : '<span class="pill bad">Not deliverable</span>'}</span></label>`).join('') +
        `<button class="btn-s" id="newAddr">+ Add new address</button>`}</div>
      <div class="card"><h3>2. Review items</h3>${q.lines.map((l, i) => `<div class="row" style="padding:6px 0"><img src="${esc(l.image)}" style="width:54px;border-radius:8px"><div class="sp"><b class="sm">${esc(l.title)}</b> × ${l.qty}<div class="xs mu">${Object.values(l.options).join(' / ')}</div></div>
          <span class="sm ${q.delivery[i].ok ? 'ok' : 'bad'}">${esc(q.delivery[i].text)}</span></div>`).join('')}</div>
      </div>
      <div class="card" style="position:sticky;top:120px"><h3>Order summary</h3>
        <div class="row"><input id="cp" placeholder="Coupon code" value="${esc(st.coupon)}"><button class="btn-s" id="ap">Apply</button></div>
        ${q.coupon ? (q.coupon.error ? `<div class="bad sm mt">${esc(q.coupon.error)}</div>` : `<div class="ok sm mt b">✓ ${esc(q.coupon.coupon.code)} applied</div>`) : ''}
        ${q.pointsAvailable ? `<label class="opt mt"><input type="checkbox" id="pts" ${st.points ? 'checked' : ''} style="width:auto"> Use ${Math.min(q.pointsAvailable, q.maxPoints)} UniPoints (you have ${q.pointsAvailable}; max 20% of order)</label>` : ''}
        <table class="sum mt"><tr><td>Items (MRP)</td><td class="r">${inr(q.mrpTotal)}</td></tr><tr><td>Product discount</td><td class="r ok">− ${inr(q.mrpTotal - q.subtotal)}</td></tr>
          ${q.discount ? `<tr><td>Coupon</td><td class="r ok">− ${inr(q.discount)}</td></tr>` : ''}${q.pointsUsed ? `<tr><td>UniPoints</td><td class="r ok">− ${inr(q.pointsUsed)}</td></tr>` : ''}
          <tr><td>Delivery</td><td class="r">${q.deliveryFee ? inr(q.deliveryFee) : '<span class="ok">FREE</span>'}</td></tr>${q.codFee ? `<tr><td>COD fee</td><td class="r">${inr(q.codFee)}</td></tr>` : ''}
          <tr class="tot"><td>To pay</td><td class="r">${inr(q.total)}</td></tr></table>
        <p class="xs mu">Includes GST of ${inr(q.gst)}. You will earn ${q.pointsToEarn} UniPoints after delivery.</p>
        <div class="paybox"><b class="sm">Choose how to pay</b>
          <button class="btn-o btn-l w100" id="payOnline" ${blocked || !q.onlineReady ? 'disabled' : ''}>${ic('shield', 16)} Pay ${inr(q.total)}</button>
          <p class="xs mu c">${q.onlineReady ? 'UPI, cards, net banking or wallets on the secure Cashfree page' : 'Online payment is not available right now'}</p>
          <div class="paysep"><span>or</span></div>
          <button class="btn-l w100 codbtn" id="payCod" ${blocked || !q.codAllowed ? 'disabled' : ''}>${ic('cash', 16)} Cash on delivery</button>
          <p class="xs mu c">${q.codAllowed ? `Pay ${inr(q.total + q.codExtra)} in cash or by UPI when it arrives${q.codExtra ? ` (includes ${inr(q.codExtra)} COD fee)` : ''}.` : esc(q.codReason)}</p></div>
        ${blocked ? `<p class="bad sm c">${addr ? 'This address cannot be used. Please edit it or add a new one.' : 'Add a delivery address to continue.'}</p>` : ''}
        <p class="xs mu c mt">${ic('shield', 14)} Secure payment by Cashfree. We never store card details.</p></div></div>`;
    $$('input[name=ad]').forEach((r) => (r.onchange = () => { st.addressId = +r.value; render(); }));
    if ($('#newAddr')) $('#newAddr').onclick = () => addressForm(() => route());
    $('#ap').onclick = () => { st.coupon = $('#cp').value.trim(); render(); };
    if ($('#pts')) $('#pts').onchange = (e) => { st.points = e.target.checked ? q.pointsAvailable : 0; render(); };
    // Pay: makes a Cashfree payment link for the final amount and opens it. Cash on delivery: places the order at once.
    const place = async (method, btn) => {
      let w = null; // the Cashfree tab is opened during the tap itself: browsers block pop-ups opened later
      if (method === 'link') {
        w = window.open('', '_blank');
        if (w) { try { w.opener = null; w.document.title = 'Cashfree payment'; w.document.body.innerHTML = '<p style="font:16px system-ui,sans-serif;padding:32px;color:#333">Opening the secure Cashfree payment page…</p>'; } catch {} }
      }
      $$('.paybox button').forEach((b) => (b.disabled = true));
      btn.textContent = method === 'cod' ? 'Placing your order…' : 'Opening Cashfree…';
      try {
        const r = await POST('/checkout/place', { addressId: st.addressId, coupon: st.coupon, paymentMethod: method, points: st.points, idempotencyKey: st.key });
        refreshCart();
        if (!r.link) { if (w) w.close(); location.hash = `#/orders/${r.order.id}?new=1`; return; }
        if (w) { w.location.href = r.link.url; location.hash = `#/orders/${r.order.id}?pay=1`; }
        else { history.replaceState(null, '', `#/orders/${r.order.id}?pay=1`); location.href = r.link.url; } // pop-ups blocked: pay in this tab; Back returns to the order, not checkout
      } catch (e) {
        if (w) w.close();
        st.key = 'ck' + Date.now() + Math.random().toString(36).slice(2); // a new try is a new order
        toast(e.message, 'bad'); render();
      }
    };
    $('#payOnline').onclick = () => place('link', $('#payOnline'));
    $('#payCod').onclick = () => place('cod', $('#payCod'));
  };
  render();
});

// Cashfree checkout in a pop-up over the store: the customer never leaves the page, then we ask Cashfree for the result.
async function payCashfree(sessionId, orderId) {
  const go = (h) => { if (location.hash === h) route(); else location.hash = h; };
  if (typeof Cashfree !== 'function') { toast('Cashfree checkout could not load. Check your internet connection and try again.', 'bad'); go(`#/orders/${orderId}`); return; }
  // Safety exit: if Cashfree's window is still open after 6 s, show our own Close button on top of it
  // (Cashfree's window has its own X, but an error screen inside it may not).
  let done = false, btn = null;
  const closed = new Promise((resolve) => setTimeout(() => {
    if (done || !document.getElementById('cashfree-modal-container')) return;
    btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'cfclose'; btn.textContent = '✕ Close';
    btn.setAttribute('aria-label', 'Close the payment window');
    btn.onclick = () => { const c = document.getElementById('cashfree-modal-container'); if (c) c.remove(); resolve({ error: 'closed' }); };
    document.body.appendChild(btn);
  }, 6000));
  let res = {};
  try { res = (await Promise.race([Cashfree({ mode: S.config.cashfreeMode === 'production' ? 'production' : 'sandbox' }).checkout({ paymentSessionId: sessionId, redirectTarget: '_modal' }), closed])) || {}; }
  catch (e) { res = { error: e }; }
  done = true; if (btn) btn.remove();
  if (res.redirect) return; // rare (in-app browsers): Cashfree opens its own page and comes back to #/payment-return
  let o = await POST('/payments/verify', { orderId });
  if (o.payment_status !== 'paid' && res.paymentDetails) { await new Promise((r) => setTimeout(r, 2500)); o = await POST('/payments/verify', { orderId }); }
  if (o.payment_status === 'paid') { toast('Payment received. Thank you!', 'ok'); go(`#/orders/${orderId}?new=1`); return; }
  if (o.status === 'payment_failed') toast('This payment has expired. Your items were released.', 'bad');
  else toast(res.paymentDetails ? 'Payment not received yet. If money left your account, this page updates by itself.' : 'Payment not finished. You can pay from this page within 15 minutes.', '');
  go(`#/orders/${orderId}`);
}

// Old test payment addresses (from before Cashfree was connected) now open the order itself.
on(/^\/pay(?:link)?\/(\d+)$/, (m) => { location.replace('#/orders/' + m[1]); });
// return from real Cashfree checkout
on(/^\/payment-return$/, async (m, p) => {
  app().innerHTML = '<div class="card c"><h2>Confirming your payment…</h2></div>';
  const o = await POST('/payments/verify', { orderId: parseInt(p.order, 10) });
  if (o.payment_status === 'paid') location.hash = `#/orders/${o.id}?new=1`;
  else if (o.status === 'payment_failed') { toast('Payment failed. Your items were released.', 'bad'); location.hash = '#/cart'; }
  else app().innerHTML = `<div class="card c"><h2>Payment pending</h2><p>We are waiting for confirmation from Cashfree.</p><button class="btn-p" onclick="route()">Check again</button></div>`;
});

// ---------------- ORDERS ----------------
// Live status: while an order page (or the list) is open, check every 15 seconds and refresh on any change.
let orderWatch = null, orderBack = null;
const orderSig = (o) => o.status + '|' + o.payment_status + '|' + (o.shipments || []).map((s) => s.status).join(',');
function watchOrders(path, fetcher, sig, onChange, ms = 15000) {
  clearInterval(orderWatch);
  const stop = () => { clearInterval(orderWatch); document.removeEventListener('visibilitychange', orderBack); window.removeEventListener('focus', orderBack); };
  let busy = false;
  const tick = async () => {
    if (location.hash.split('?')[0] !== path) return stop();
    if (document.hidden || busy) return;
    busy = true;
    try { const now = await fetcher(); const ns = sig(now); if (ns !== sig.last) { sig.last = ns; stop(); onChange(now); route(); } } catch {}
    busy = false;
  };
  if (orderBack) { document.removeEventListener('visibilitychange', orderBack); window.removeEventListener('focus', orderBack); }
  orderBack = () => { if (!document.hidden) tick(); }; // back from the Cashfree tab: check at once
  document.addEventListener('visibilitychange', orderBack); window.addEventListener('focus', orderBack);
  orderWatch = setInterval(tick, ms);
}
// What the customer should see first, from the order's real state (never "Order placed" for an unpaid order).
function orderBanner(o, p) {
  const until = o.holdUntil ? new Date(o.holdUntil).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '';
  const held = until ? ` Your items are held until ${until}.` : '';
  if (o.status === 'pending_payment') {
    if (/^https:\/\//.test(o.cf_link_url || '')) return `<div class="note warn mb row"><span class="sp"><b>Complete your payment of ${inr(o.total)}</b> on the secure Cashfree page${p.pay ? ' that just opened in a new tab' : ''}.${held} This page updates by itself once you pay. The link is on your WhatsApp too.</span>
      <a class="btn btn-o" href="${esc(o.cf_link_url)}" target="_blank" rel="noopener">Pay ${inr(o.total)} now</a><button class="btn-s" id="chkPay">I have paid – check</button></div>`;
    if (o.payment_method === 'online' && o.cf_payment_session) return `<div class="note warn mb row"><span class="sp">Your payment of <b>${inr(o.total)}</b> isn't complete yet.${held}</span>
      <button class="btn btn-o" id="payNow">Pay ${inr(o.total)} now</button><button class="btn-s" id="chkPay">I have paid – check</button></div>`;
    return `<div class="note warn mb"><b>Waiting for your payment of ${inr(o.total)}.</b>${held}</div>`;
  }
  if (o.status === 'payment_failed') {
    if (['refund_pending', 'refunded'].includes(o.payment_status)) return `<div class="note warn mb"><b>Your payment came in after this order had expired</b>, and the items had sold out by then. We are refunding the full ${inr(o.total)} to your original payment method (5–7 working days).</div>`;
    return `<div class="note bad mb row"><span class="sp"><b>Payment not completed, so this order was not placed.</b> You can try again from your bag.</span><a class="btn btn-o" href="#/cart">Go to bag</a>${S.config.cashfreeLive && (o.cf_link_id || o.cf_payment_session) ? '<button class="btn-s" id="chkPay">I paid – check again</button>' : ''}</div>`;
  }
  return p.new ? `<div class="note ok mb"><b>Order placed.</b> We have sent the details on WhatsApp. You will get a WhatsApp message every time the status changes.</div>` : '';
}
const payState = (o) => o.payment_status === 'paid' ? '<b class="ok">Paid</b>' : o.payment_status === 'cod' ? 'Pay on delivery'
  : o.payment_status === 'refunded' ? '<b>Refunded</b>' : o.payment_status === 'refund_pending' ? '<b class="warn">Refund in progress</b>'
  : o.status === 'payment_failed' ? '<b class="bad">Not paid</b>' : '<b class="warn">Awaiting payment</b>';
const STATUS_PILL = { placed: '', confirmed: '', packed: '', shipped: '', out_for_delivery: 'warn', delivered: 'ok', cancelled: 'bad', rto: 'bad', delivery_failed: 'bad', payment_failed: 'bad', pending_payment: 'mu' };
on(/^\/orders$/, async () => {
  if (!S.user) return openLogin(() => route());
  const list = await GET('/orders');
  app().innerHTML = `<h1>My orders</h1>${list.map((o) => `<a class="card row mb" href="#/orders/${o.id}" style="color:var(--tx)">
    <div class="row">${o.items.slice(0, 3).map((i) => `<img src="${esc(i.image)}" style="width:60px;border-radius:8px">`).join('')}</div>
    <div class="sp"><b>Order #${o.id}</b> · ${o.items.map((i) => esc(i.title)).join(', ').slice(0, 90)}<div class="sm mu">${dt(o.created_at)} · ${inr(o.total)} · ${o.payment_method === 'cod' ? 'COD' : 'ONLINE'}</div></div>
    <span class="pill ${STATUS_PILL[o.status] || ''}">${nice(o.status)}</span></a>`).join('') || '<div class="card c"><p class="mu">No orders yet.</p><a class="btn btn-p" href="#/">Start shopping</a></div>'}`;
  if (list.length) {
    const sig = (l) => l.map((o) => o.id + ':' + o.status).join(','); sig.last = sig(list);
    watchOrders('#/orders', () => GET('/orders'), sig, (now) => {
      const changed = now.find((o) => { const old = list.find((x) => x.id === o.id); return !old || old.status !== o.status; });
      if (changed) toast(`Order #${changed.id} is now ${nice(changed.status)}`, 'ok');
    });
  }
});
on(/^\/orders\/(\d+)$/, async (m, p) => {
  const o = await GET('/orders/' + m[1]);
  S.page = { type: 'order', id: o.id };
  if (p.new) refreshCart();
  const steps = ['placed', 'confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered'];
  app().innerHTML = `
    ${orderBanner(o, p)}
    <div class="row"><h1 class="sp">Order #${o.id}</h1><span class="pill ${STATUS_PILL[o.status] || ''}">${nice(o.status)}</span></div>
    <p class="mu sm">${o.status === 'payment_failed' ? 'Started' : 'Placed'} ${dt(o.created_at)} · ${o.payment_method === 'cod' ? 'Cash on delivery' : 'Online payment (Cashfree)'} · ${payState(o)}${o.fraud_hold ? ' · <b class="warn">Under review</b>' : ''}</p>
    ${o.shipments.map((s) => `<div class="card mb"><div class="row"><b>Package from ${esc(s.seller)}</b>${o.status === 'payment_failed' ? '<span class="pill mu">Not placed</span>' : `<span class="pill ${STATUS_PILL[s.status] || ''}">${nice(s.status)}</span>`}<span class="sp"></span>
        ${s.awb ? `<span class="sm mu">${esc(s.courier)} · AWB ${esc(s.awb)}</span>` : ''}${s.expected_at && !['delivered', 'cancelled', 'rto'].includes(s.status) ? `<span class="sm b ok">Arriving by ${dd(s.expected_at)}</span>` : ''}</div>
      ${['cancelled', 'rto', 'pending'].includes(s.status) ? '' : `<div class="tl">${steps.map((x) => `<div class="${steps.indexOf(s.status === 'delivery_failed' ? 'shipped' : s.status) >= steps.indexOf(x) ? 'on' : ''}">${nice(x)}</div>`).join('')}</div>`}
      ${s.status === 'delivery_failed' ? `<div class="note bad">Delivery attempt ${s.attempts} failed. We will try again (max 3 attempts).</div>` : ''}
      ${s.delivery_otp ? `<div class="note warn row"><span>Share this OTP with the delivery partner${s.partner ? ` (${esc(s.partner.name)})` : ''} only when you receive the package:</span><span class="otp">${s.delivery_otp}</span></div>` : ''}
      ${s.items.map((i) => `<div class="row" style="padding:10px 0;border-top:1px solid var(--li)"><img src="${esc(i.image)}" style="width:64px;border-radius:8px">
        <div class="sp"><b>${esc(i.title)}</b><div class="sm mu">${Object.values(i.options).join(' / ')} · Qty ${i.qty} · ${inr(i.price * i.qty)}</div>
          ${i.ret ? `<div class="sm">Return: <span class="pill">${nice(i.ret.status)}</span> ${esc(i.ret.reason)}</div>` : ''}${i.canReturn ? `<div class="xs mu">Return window open till ${dd(i.returnBy)}</div>` : ''}</div>
        <div class="col">${i.canReview ? `<button class="btn-s btn-p" data-rev="${i.id}" data-t="${esc(i.title)}">Rate & review</button>` : i.reviewed ? '<span class="xs ok">✓ Reviewed</span>' : ''}
          ${i.canReturn ? `<button class="btn-s" data-ret="${i.id}">Return / exchange</button>` : ''}</div></div>`).join('')}
      ${s.canCancel ? `<button class="btn-s btn-r mt" data-cancel="${s.id}">Cancel this package</button>` : ''}</div>`).join('')}
    <div class="grid g2">
      <div class="card"><h3>Delivery address</h3><p>${esc(o.address.name)} · ${esc(o.address.phone)}<br>${esc(o.address.line1)}<br>${esc(o.address.city)} ${esc(o.address.pincode)}</p>
        <h3>Status history</h3>${o.history.map((h) => `<div class="sm"><b>${nice(h.status)}</b> · ${dt(h.at)} ${h.note ? '· ' + esc(h.note) : ''}</div>`).join('')}</div>
      <div class="card"><h3>Payment</h3><table class="sum"><tr><td>Items</td><td class="r">${inr(o.subtotal)}</td></tr>${o.discount ? `<tr><td>Coupon ${esc(o.coupon_code)}</td><td class="r ok">− ${inr(o.discount)}</td></tr>` : ''}
        ${o.points_used ? `<tr><td>UniPoints</td><td class="r ok">− ${inr(o.points_used)}</td></tr>` : ''}<tr><td>Delivery</td><td class="r">${o.delivery_fee ? inr(o.delivery_fee) : 'FREE'}</td></tr>${o.cod_fee ? `<tr><td>COD fee</td><td class="r">${inr(o.cod_fee)}</td></tr>` : ''}
        <tr class="tot"><td>Total</td><td class="r">${inr(o.total)}</td></tr></table>
        ${o.refunds.map((r) => `<div class="note ok sm mt">Refund ${inr(r.amount)} → ${r.method === 'wallet' ? 'UniStore wallet' : 'original payment'} (${r.status}) · ${dt(r.created_at)}</div>`).join('')}
        ${o.status === 'delivered' && !o.feedback ? `<button class="btn-p w100 mt" id="fb">Rate seller & delivery</button>` : o.feedback ? '<p class="ok sm mt">✓ Thanks for your feedback</p>' : ''}
        ${['pending_payment', 'payment_failed', 'cancelled'].includes(o.status) ? '' : `<button class="btn-s w100 mt" onclick="openInvoice(${o.id})">${ic('download', 16)} Download invoice</button>`}
        <button class="btn-s w100 mt" id="help">Need help with this order?</button></div></div>`;
  $$('[data-cancel]').forEach((b) => (b.onclick = () => {
    const mm = modal(`<h3>Cancel package?</h3><label>Reason</label><select id="rs"><option>Changed my mind</option><option>Ordered by mistake</option><option>Found a better price</option><option>Delivery is too late</option></select>
      <p class="sm mu">Prepaid amount is refunded automatically.</p><button class="btn-r w100 mt" id="cc">Cancel package</button>`);
    $('#cc', mm).onclick = async () => { try { await POST(`/orders/${o.id}/cancel`, { shipmentId: +b.dataset.cancel, reason: $('#rs', mm).value }); mm.remove(); toast('Cancelled. Update sent on WhatsApp.', 'ok'); route(); } catch (e) { toast(e.message, 'bad'); } };
  }));
  $$('[data-ret]').forEach((b) => (b.onclick = async () => {
    const it = o.shipments.flatMap((s) => s.items).find((i) => i.id == b.dataset.ret);
    const prod = await GET('/products/' + it.product_id);
    const mm = modal(`<h3>Return or exchange</h3><p class="sm">${esc(it.title)}</p>
      <div class="tabs"><button data-t="return" class="on">Return for refund</button><button data-t="exchange">Exchange</button></div>
      <label>Reason</label><select id="rr">${['Size / fit issue', 'Damaged or defective', 'Wrong item received', 'Quality not as expected', 'Missing parts', 'No longer needed'].map((r) => `<option>${r}</option>`).join('')}</select>
      <div id="exch" class="hide"><label>Exchange with</label><select id="ev">${prod.variants.filter((v) => v.id !== it.variant_id).map((v) => `<option value="${v.id}" ${v.available < it.qty ? 'disabled' : ''}>${Object.values(v.options).join(' / ')} ${v.available < it.qty ? '(out of stock)' : ''}</option>`).join('')}</select></div>
      <div id="refm"><label>Refund to</label><select id="rm"><option value="original">Original payment method (5-7 days)</option><option value="wallet">UniStore wallet (instant)</option></select></div>
      <label>Photo (required for damaged / wrong item)</label><input type="file" accept="image/*" id="ph">
      <button class="btn-p w100 mt" id="go">Request pickup</button>`);
    let type = 'return', photo = null;
    $$('.tabs button', mm).forEach((t) => (t.onclick = () => { type = t.dataset.t; $$('.tabs button', mm).forEach((x) => x.classList.toggle('on', x === t)); $('#exch', mm).classList.toggle('hide', type !== 'exchange'); $('#refm', mm).classList.toggle('hide', type === 'exchange'); }));
    $('#ph', mm).onchange = (e) => { const f = e.target.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => (photo = r.result); r.readAsDataURL(f); };
    $('#go', mm).onclick = async () => { try { await POST(`/order-items/${it.id}/return`, { type, reason: $('#rr', mm).value, refundMethod: $('#rm', mm).value, exchangeVariantId: type === 'exchange' ? +$('#ev', mm).value : null, photo: photo && photo.slice(0, 150000) }); mm.remove(); toast('Return requested. Pickup details will come on WhatsApp.', 'ok'); route(); } catch (e) { toast(e.message, 'bad'); } };
  }));
  $$('[data-rev]').forEach((b) => (b.onclick = () => {
    let rating = 0;
    const mm = modal(`<h3>Rate & review</h3><p class="sm">${esc(b.dataset.t)}</p><div class="row" id="st" style="font-size:32px;cursor:pointer">${[1, 2, 3, 4, 5].map((n) => `<span data-s="${n}">☆</span>`).join('')}</div>
      <label>Title</label><input id="rt" placeholder="Sum it up"><label>Your review</label><textarea id="rb" rows="4" placeholder="What did you like or dislike?"></textarea>
      <label>Photos (optional)</label><input type="file" accept="image/*" id="rp"><button class="btn-p w100 mt" id="go">Submit review</button>`);
    $$('[data-s]', mm).forEach((s) => (s.onclick = () => { rating = +s.dataset.s; $$('[data-s]', mm).forEach((x) => (x.textContent = +x.dataset.s <= rating ? '★' : '☆')); }));
    let img = null; $('#rp', mm).onchange = (e) => { const r = new FileReader(); r.onload = () => (img = r.result); r.readAsDataURL(e.target.files[0]); };
    $('#go', mm).onclick = async () => { try { const r = await POST('/reviews', { orderItemId: +b.dataset.rev, rating, title: $('#rt', mm).value, body: $('#rb', mm).value, images: img ? [img.slice(0, 150000)] : [] }); mm.remove(); toast(r.message, 'ok'); route(); } catch (e) { toast(e.message, 'bad'); } };
  }));
  if ($('#fb')) $('#fb').onclick = () => {
    const mm = modal(`<h3>How was your order?</h3><label>Seller (packing, product as described)</label><select id="sr">${[5, 4, 3, 2, 1].map((n) => `<option value="${n}">${'★'.repeat(n)}</option>`).join('')}</select>
      <label>Delivery (on time, polite)</label><select id="dr">${[5, 4, 3, 2, 1].map((n) => `<option value="${n}">${'★'.repeat(n)}</option>`).join('')}</select>
      <label>How likely are you to recommend UniStore to a friend? (0-10)</label><div class="row" id="nps">${Array.from({ length: 11 }, (_, i) => `<button class="btn-s" data-n="${i}">${i}</button>`).join('')}</div>
      <label>Anything else?</label><textarea id="cm" rows="3"></textarea><button class="btn-p w100 mt" id="go">Send feedback</button>`);
    let nps = null; $$('[data-n]', mm).forEach((b) => (b.onclick = () => { nps = +b.dataset.n; $$('[data-n]', mm).forEach((x) => x.classList.toggle('btn-p', x === b)); }));
    $('#go', mm).onclick = async () => { await POST(`/orders/${o.id}/feedback`, { seller_rating: $('#sr', mm).value, delivery_rating: $('#dr', mm).value, nps, comment: $('#cm', mm).value }); mm.remove(); toast('Thank you for your feedback!', 'ok'); route(); };
  };
  $('#help').onclick = () => ticketForm(o.id);
  if ($('#payNow')) $('#payNow').onclick = () => payCashfree(o.cf_payment_session, o.id);
  if ($('#chkPay')) $('#chkPay').onclick = async () => {
    const r = await POST('/payments/verify', { orderId: o.id });
    const paid = r.payment_status === 'paid', refund = ['refund_pending', 'refunded'].includes(r.payment_status);
    toast(paid ? 'Payment received. Thank you!' : refund ? 'Your payment came in late. A full refund has started.' : r.status === 'payment_failed' ? 'No payment has reached us for this order.' : 'Not received yet. If you just paid, it can take a few seconds.',
      paid ? 'ok' : r.status === 'payment_failed' && !refund ? 'bad' : '');
    if (paid) history.replaceState(null, '', `#/orders/${o.id}?new=1`);
    route();
  };
  // live status: refresh this page by itself when the order moves (WhatsApp gets the same update)
  { const sig = orderSig; sig.last = orderSig(o);
    watchOrders('#/orders/' + o.id, () => GET('/orders/' + o.id), sig, (n) => {
      if (o.status === 'pending_payment') {
        refreshCart();
        if (n.payment_status === 'paid') { history.replaceState(null, '', `#/orders/${o.id}?new=1`); toast('Payment received. Thank you! Your order is placed.', 'ok'); return; }
        if (n.status === 'payment_failed') { toast('The payment time ran out, so the order was not placed.', 'bad'); return; }
      }
      toast(`Order #${o.id} is now ${nice(n.status)}. We've sent you a WhatsApp update.`, 'ok');
    }, o.status === 'pending_payment' ? 5000 : 15000); }
  if (!['delivered', 'cancelled', 'payment_failed', 'rto'].includes(o.status)) { const live = document.createElement('p'); live.className = 'xs mu c mt'; live.textContent = '● Live: this page updates by itself when your order moves.'; app().appendChild(live); }
});
function ticketForm(orderId) {
  const mm = modal(`<h3>Contact support</h3>${orderId ? `<p class="sm mu">About order #${orderId}</p>` : ''}<label>Subject</label><select id="sj"><option>Where is my order?</option><option>Payment issue</option><option>Return / refund</option><option>Damaged item</option><option>Other</option></select>
    <label>Message</label><textarea id="ms" rows="4"></textarea><button class="btn-p w100 mt" id="go">Send</button><p class="xs mu">We reply within 24 hours on WhatsApp.</p>`);
  $('#go', mm).onclick = async () => { try { const r = await POST('/tickets', { subject: $('#sj', mm).value, orderId, message: $('#ms', mm).value }); mm.remove(); toast(`Ticket #${r.id} created`, 'ok'); } catch (e) { toast(e.message, 'bad'); } };
}

// ---------------- WISHLIST ----------------
on(/^\/wishlist$/, async () => {
  if (!S.user) return openLogin(() => route());
  const w = await GET('/wishlist');
  app().innerHTML = `<h1>My wishlist (${w.length})</h1><p class="mu sm">We will WhatsApp you when a wishlisted item drops in price or is about to sell out.</p>
    <div class="pgrid">${w.map((c) => `<div>${pcard(c)}${c.dropped ? `<div class="note ok sm">Price dropped by ${inr(c.dropped)}!</div>` : ''}<button class="btn-s w100 mt" data-rm="${c.id}">Remove</button></div>`).join('') || '<p class="mu">Nothing here yet.</p>'}</div>`;
  $$('[data-rm]').forEach((b) => (b.onclick = async () => { await POST('/wishlist/' + b.dataset.rm); route(); }));
});

// ---------------- ACCOUNT ----------------
on(/^\/account$/, async (m, p) => {
  if (!S.user) return openLogin(() => route());
  const me = await GET('/auth/me');
  const tab = p.tab || 'profile';
  const tabs = { profile: 'Profile', addresses: 'Addresses', wallet: 'Wallet & points', support: 'Support tickets', security: 'Password & security', privacy: 'Privacy & data' };
  let body = '';
  if (tab === 'profile') body = `<label>Name</label><input id="nm" value="${esc(me.user.name)}"><label>Email</label><input id="em" value="${esc(me.user.email || '')}"><label>Mobile (WhatsApp)</label><input value="${esc(me.user.phone)}" disabled>
    <label>Birthday (for a birthday coupon)</label><input type="date" id="bd"><label class="opt mt"><input type="checkbox" id="mk" style="width:auto"> Stop offer messages on WhatsApp (order updates still come)</label><button class="btn-p mt" id="sv">Save</button>`;
  if (tab === 'addresses') { const a = await GET('/addresses'); body = a.map((x) => `<div class="row" style="padding:10px 0;border-bottom:1px solid var(--li)"><div class="sp"><b>${esc(x.name)}</b> ${x.is_default ? '<span class="pill">Default</span>' : ''}<br>${esc(x.line1)}, ${esc(x.city)} ${esc(x.pincode)} · ${esc(x.phone)}</div><button class="btn-s btn-r" data-del="${x.id}">Delete</button></div>`).join('') + '<button class="btn-p mt" id="add">+ Add address</button>'; }
  if (tab === 'wallet') body = `<div class="kpis"><div class="kpi"><b>${inr(me.wallet)}</b><span>Wallet balance (refunds)</span></div><div class="kpi"><b>${me.user.loyalty_points}</b><span>UniPoints (1 point = ₹1)</span></div></div>
    <p class="sm mu mt">Earn 1 UniPoint for every ₹100 after delivery. Use points for up to 20% of an order.</p>`;
  if (tab === 'security' || tab === 'privacy') body = await accountTab(tab, me);
  if (tab === 'support') { const t = await GET('/tickets'); body = `<button class="btn-p mb" id="nt">+ New ticket</button>` + t.map((x) => `<div class="card mb"><b>#${x.id} ${esc(x.subject)}</b> <span class="pill">${nice(x.status)}</span>
    ${x.messages.map((mm) => `<div class="sm mt"><b>${esc(mm.role === 'customer' ? 'You' : mm.name + ' (support)')}:</b> ${esc(mm.body)}</div>`).join('')}
    <div class="row mt"><input placeholder="Reply" data-tk="${x.id}"><button class="btn-s" data-send="${x.id}">Send</button></div></div>`).join(''); }
  app().innerHTML = `<h1>My account</h1><div class="panel"><div class="card side">${Object.entries(tabs).map(([k, v]) => `<a href="#/account?tab=${k}" class="${k === tab ? 'on' : ''}">${v}</a>`).join('')}<a href="#/orders">My orders</a><a href="#" onclick="logout();return false">Log out</a></div><div class="card">${body}</div></div>`;
  if ($('#sv')) $('#sv').onclick = async () => { await PATCH('/auth/me', { name: $('#nm').value, email: $('#em').value, birthday: $('#bd').value || null, marketing_opt_out: $('#mk').checked }); toast('Saved', 'ok'); };
  wireAccountTab(tab);
  if ($('#add')) $('#add').onclick = () => addressForm(() => route());
  $$('[data-del]').forEach((b) => (b.onclick = async () => { await DEL('/addresses/' + b.dataset.del); route(); }));
  if ($('#nt')) $('#nt').onclick = () => ticketForm(null);
  $$('[data-send]').forEach((b) => (b.onclick = async () => { await POST(`/tickets/${b.dataset.send}/messages`, { body: $(`[data-tk="${b.dataset.send}"]`).value }); route(); }));
});
on(/^\/help$/, async () => {
  app().innerHTML = `<div class="card"><h1>Help centre</h1>
  <h3>Returns & refunds</h3><p>Fashion & footwear: 30 days. Electronics: 7 days. Furniture & appliances: 10 days. Grocery, digital products and services can't be returned. Damaged or wrong items need a photo. Refunds go to your original payment method (5-7 days) or instantly to your UniStore wallet.</p>
  <h3>Cancellation</h3><p>You can cancel any package until it ships. Prepaid amounts are refunded automatically.</p>
  <h3>Delivery</h3><p>Expected date = seller handling time + courier days for your pincode (+1 day after 2 PM). Free delivery above ₹${S.config.freeDeliveryAbove || 499}. The delivery partner asks for a 4-digit OTP that we send on WhatsApp. We try 3 times before returning the package.</p>
  <h3>Payments</h3><p>UPI, cards, net banking and wallets through Cashfree, or cash on delivery up to ₹10,000 on eligible pincodes.</p>
  <h3>Updates</h3><p>Every order update comes on WhatsApp. No SMS.</p>
  <button class="btn-p" onclick="S.user?ticketForm(null):openLogin()">Contact support</button></div>`;
});
