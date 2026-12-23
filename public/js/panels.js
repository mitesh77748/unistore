// Role panels: Seller, Delivery Partner, Support, Admin. Each opens only for its own role (see route()).
function panel(role, tabs, cur, body) {
  app().innerHTML = `<div class="panel"><div class="card side"><div class="b mb">${nice(role)} panel</div>${Object.entries(tabs).map(([k, v]) => `<a href="#/${role}/${k}" class="${k === cur ? 'on' : ''}">${v}</a>`).join('')}
    <a href="#" onclick="logout();return false">Log out</a></div><div id="pbody">${body}</div></div>`;
}
const act = async (fn, okMsg) => { try { await fn(); if (okMsg) toast(okMsg, 'ok'); route(); } catch (e) { toast(e.message, 'bad'); } };
const opts = (o) => Object.values(o || {}).join(' / ');

// ======================= SELLER =======================
const SELLER_TABS = { dashboard: 'Dashboard', orders: 'Orders', products: 'Products & stock', add: 'Add product', returns: 'Returns', questions: 'Questions', reviews: 'Reviews', payouts: 'Payouts' };
on(/^\/seller(?:\/(\w+))?$/, async (m, p) => {
  const tab = m[1] || 'dashboard';
  let body = '';
  if (tab === 'dashboard') {
    const d = await GET('/seller/dashboard');
    body = `${d.seller.kyc_status !== 'approved' ? `<div class="note warn mb">Your account is <b>${d.seller.kyc_status}</b>. You can list products once our team approves your KYC.</div>` : ''}
      <h1>${esc(d.seller.store_name)}</h1><div class="kpis">
      <a class="kpi" href="#/seller/orders?status=confirmed"><b>${d.counts.toConfirm}</b><span>Orders to pack</span></a><a class="kpi" href="#/seller/orders?status=packed"><b>${d.counts.toShip}</b><span>Ready to ship</span></a>
      <a class="kpi" href="#/seller/products"><b class="${d.counts.lowStock ? 'bad' : ''}">${d.counts.lowStock}</b><span>Low stock variants</span></a><a class="kpi" href="#/seller/returns"><b>${d.counts.openReturns}</b><span>Open returns</span></a>
      <a class="kpi" href="#/seller/questions"><b>${d.counts.unanswered}</b><span>Unanswered questions</span></a><div class="kpi"><b>${d.counts.products}</b><span>Products (${d.counts.pendingApproval} pending approval)</span></div>
      <div class="kpi"><b>${inr(d.sales30.gross)}</b><span>Sales, last 30 days (${d.sales30.orders} orders)</span></div><div class="kpi"><b>${inr(d.payouts.due)}</b><span>Upcoming payouts</span></div></div>
      <p class="sm mu mt">Payout = sale price − category commission − ₹40 shipping − 2% payment fee, paid 7 days after the return window closes.</p>`;
  }
  if (tab === 'orders') {
    const list = await GET('/seller/orders' + (p.status ? '?status=' + p.status : ''));
    const next = { placed: ['confirmed', 'Confirm'], confirmed: ['packed', 'Mark packed'], packed: ['shipped', 'Ship & print label'] };
    body = `<h1>Orders</h1><div class="row mb">${['', 'placed', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled'].map((s) => `<a class="btn btn-s ${p.status === s || (!p.status && !s) ? 'btn-p' : ''}" href="#/seller/orders${s ? '?status=' + s : ''}">${s ? nice(s) : 'All'}</a>`).join('')}</div>` +
      list.map((s) => `<div class="card mb"><div class="row"><b>Order #${s.order_id}</b><span class="pill ${STATUS_PILL[s.status] || ''}">${nice(s.status)}</span>${s.fraud_hold ? '<span class="pill bad">On hold</span>' : ''}<span class="sp"></span><span class="sm mu">${dt(s.placed_at)} · ${s.payment_method.toUpperCase()}</span></div>
        ${s.items.map((i) => `<div class="row sm mt"><img src="${esc(i.image)}" style="width:40px;border-radius:6px"> ${esc(i.title)} (${esc(opts(i.options))}) × ${i.qty} · ${inr(i.price * i.qty)}</div>`).join('')}
        <div class="sm mu mt">Ship to: ${esc(s.ship_to)} · ${esc(s.phone)} ${s.awb ? `· AWB ${esc(s.awb)}` : ''}</div>
        <div class="row mt">${next[s.status] ? `<button class="btn-s btn-p" data-st="${s.id}" data-to="${next[s.status][0]}">${next[s.status][1]}</button>` : ''}
          ${['placed', 'confirmed', 'packed'].includes(s.status) ? `<button class="btn-s btn-r" data-st="${s.id}" data-to="cancelled">Cancel (out of stock)</button>` : ''}
          ${s.awb ? `<button class="btn-s" data-label="${s.id}">Label</button>` : ''}</div></div>`).join('') || '<p class="mu">No orders here.</p>';
  }
  if (tab === 'products') {
    const list = await GET('/seller/products');
    body = `<div class="row"><h1 class="sp">Products & stock</h1><a class="btn btn-p" href="#/seller/add">+ Add product</a></div><p class="sm mu">Stock here syncs with Auto Appy Inventory. Variants at or below the reorder level are red.</p>` +
      list.map((pr) => `<div class="card mb"><div class="row"><img src="${esc(pr.images[0])}" style="width:56px;border-radius:8px"><div class="sp"><b>${esc(pr.title)}</b><div class="sm mu">${esc(pr.cat)} · ${esc(pr.brand)}</div></div>
        <span class="pill ${pr.status === 'active' ? 'ok' : pr.status === 'pending' ? 'warn' : 'bad'}">${nice(pr.status)}</span><a class="btn btn-s" href="#/seller/add?id=${pr.id}">Edit</a></div>
        <table class="mt"><tr><th>SKU</th><th>Variant</th><th>MRP</th><th>Price</th><th>Stock</th><th>Reserved</th><th></th></tr>${pr.variants.map((v) => `<tr><td class="sm">${esc(v.sku)}</td><td>${esc(opts(v.options))}</td><td>${inr(v.mrp)}</td><td>${inr(v.price)}</td>
          <td><input type="number" min="0" value="${v.stock}" style="width:80px" data-stock="${v.id}" class="${v.available <= v.reorder_level && pr.product_type === 'physical' ? 'bad' : ''}"></td><td>${v.reserved}</td><td><button class="btn-s" data-save="${v.id}">Save</button></td></tr>`).join('')}</table></div>`).join('');
  }
  if (tab === 'add') return sellerProductForm(p.id);
  if (tab === 'returns') body = '<h1>Returns</h1>' + ((await GET('/seller/returns')).map((r) => `<div class="card mb row"><div class="sp"><b>${esc(r.title)}</b> × ${r.qty} · Order #${r.order_id}<div class="sm mu">${nice(r.type)} · ${esc(r.reason)} · ${inr(r.amount)}</div></div><span class="pill">${nice(r.status)}</span></div>`).join('') || '<p class="mu">No returns.</p>');
  if (tab === 'questions') body = '<h1>Customer questions</h1>' + ((await GET('/seller/questions')).map((q) => `<div class="card mb"><div class="sm mu">${esc(q.title)}</div><b>Q: ${esc(q.question)}</b>
    ${q.answer ? `<div>A: ${esc(q.answer)}</div>` : `<div class="row mt"><input data-ans="${q.id}" placeholder="Type your answer"><button class="btn-s btn-p" data-qa="${q.id}">Answer</button></div>`}</div>`).join('') || '<p class="mu">No questions.</p>');
  if (tab === 'reviews') body = '<h1>Reviews</h1>' + (await GET('/seller/reviews')).map((r) => `<div class="card mb">${stars(r.rating)} <b>${esc(r.title)}</b> <span class="sm mu">on ${esc(r.title)}</span><p>${esc(r.body)}</p></div>`).join('');
  if (tab === 'payouts') {
    const ps = await GET('/seller/payouts');
    body = `<h1>Payouts</h1><table><tr><th>Shipment</th><th>Gross</th><th>Commission</th><th>Shipping</th><th>Gateway</th><th>Net</th><th>Due</th><th>Status</th></tr>${ps.map((x) => `<tr><td>#${x.shipment_id}</td><td>${inr(x.gross)}</td><td>−${inr(x.commission)}</td><td>−${inr(x.shipping)}</td><td>−${inr(x.gateway_fee)}</td><td class="b">${inr(x.net)}</td><td>${dd(x.due_at)}</td><td><span class="pill">${x.status}</span></td></tr>`).join('')}</table>`;
  }
  panel('seller', SELLER_TABS, tab, body);
  $$('[data-st]').forEach((b) => (b.onclick = () => act(() => POST(`/seller/shipments/${b.dataset.st}/status`, { status: b.dataset.to }), 'Updated. Customer notified on WhatsApp.')));
  $$('[data-save]').forEach((b) => (b.onclick = () => act(() => PATCH(`/seller/variants/${b.dataset.save}/stock`, { stock: $(`[data-stock="${b.dataset.save}"]`).value }), 'Stock updated')));
  $$('[data-qa]').forEach((b) => (b.onclick = () => act(() => POST(`/seller/questions/${b.dataset.qa}/answer`, { answer: $(`[data-ans="${b.dataset.qa}"]`).value }), 'Answer published')));
  $$('[data-label]').forEach((b) => (b.onclick = async () => {
    const l = await GET(`/seller/shipments/${b.dataset.label}/label`);
    const w = window.open('', '_blank');
    w.document.write(`<pre style="font:16px monospace;border:2px solid #000;padding:20px;width:420px">UniStore Express\nAWB: ${l.awb}\nOrder #${l.order}\n\nTO:\n${l.to.name}\n${l.to.line1}\n${l.to.city} - ${l.to.pincode}\nPh: ${l.to.phone}\n\n${l.cod ? 'COD: collect Rs ' + l.cod : 'PREPAID'}\n\n${l.items.map((i) => i.title + ' x' + i.qty).join('\n')}</pre><script>print()<\/script>`);
  }));
});

async function sellerProductForm(id) {
  const cats = await GET('/categories');
  const leaves = []; const walk = (c, path) => { if (c.children.length) c.children.forEach((x) => walk(x, path + c.name + ' › ')); else leaves.push({ ...c, path: path + c.name }); }; cats.forEach((c) => walk(c, ''));
  let pr = null;
  if (id) pr = (await GET('/seller/products')).find((x) => x.id == id);
  const st = { categoryId: pr ? pr.category_id : leaves[0].id, variants: pr ? pr.variants.map((v) => ({ id: v.id, options: v.options, mrp: v.mrp, price: v.price, stock: v.stock, reorder_level: v.reorder_level })) : [{ options: {}, mrp: '', price: '', stock: '' }], images: pr ? pr.images : [] };
  const render = () => {
    const cat = leaves.find((c) => c.id == st.categoryId);
    panel('seller', SELLER_TABS, 'add', `<h1>${pr ? 'Edit' : 'Add'} product</h1><div class="card">
      <label>Category (decides which details you fill)</label><select id="cat">${leaves.map((c) => `<option value="${c.id}" ${c.id == st.categoryId ? 'selected' : ''}>${esc(c.path)}</option>`).join('')}</select>
      <div class="grid g2"><div><label>Title</label><input id="tt" value="${esc(pr ? pr.title : '')}"></div><div><label>Brand</label><input id="br" value="${esc(pr ? pr.brand : '')}"></div></div>
      <label>Description</label><textarea id="ds" rows="3">${esc(pr ? pr.description : '')}</textarea>
      <h3 class="mt">${esc(cat.name)} details</h3><div class="grid g3">${cat.attributes.map((a) => `<div><label>${esc(a.label)}</label><input data-attr="${a.key}" value="${esc(pr ? pr.attributes[a.key] || '' : '')}"></div>`).join('')}</div>
      <div class="grid g2"><div><label>Country of origin</label><input id="org" value="${esc(pr ? pr.country_of_origin || pr.origin || 'India' : 'India')}"></div><div><label>Manufacturer / importer (name &amp; address)</label><input id="mfr" value="${esc(pr ? pr.manufacturer || '' : '')}"></div></div>
      <div class="grid g2"><div><label>Warranty</label><input id="wr" value="${esc(pr ? pr.warranty || '' : '')}"></div><div><label>Max quantity per order</label><input id="mx" type="number" value="${pr ? pr.max_per_order : 5}"></div></div>
      <h3 class="mt">Photos</h3><div class="row">${st.images.map((s) => `<img src="${esc(s)}" style="width:70px;border-radius:8px">`).join('')}<input type="file" accept="image/*" multiple id="img" style="width:auto"></div>
      <p class="xs mu">Tip: generate product photos with your AI image tool (e.g. Muse in Auto Appy) and upload them here.</p>
      <h3 class="mt">Variants (${cat.axes.join(', ') || 'single'})</h3><table><tr>${cat.axes.map((a) => `<th>${esc(a)}</th>`).join('')}<th>MRP</th><th>Price</th><th>Stock</th><th>Reorder at</th><th></th></tr>
      ${st.variants.map((v, i) => `<tr>${cat.axes.map((a) => `<td><input data-vo="${i}" data-ax="${esc(a)}" value="${esc(v.options[a] || '')}"></td>`).join('')}<td><input data-vf="${i}" data-k="mrp" type="number" value="${v.mrp}"></td>
        <td><input data-vf="${i}" data-k="price" type="number" value="${v.price}"></td><td><input data-vf="${i}" data-k="stock" type="number" value="${v.stock}"></td><td><input data-vf="${i}" data-k="reorder_level" type="number" value="${v.reorder_level || 5}"></td>
        <td>${v.id ? '' : `<button class="btn-s btn-r" data-rmv="${i}">×</button>`}</td></tr>`).join('')}</table>
      <button class="btn-s mt" id="addv">+ Add variant</button><div class="row mt"><button class="btn-p btn-l" id="save">Submit for approval</button></div></div>`);
    const sync = () => {
      $$('[data-vo]').forEach((x) => (st.variants[x.dataset.vo].options[x.dataset.ax] = x.value));
      $$('[data-vf]').forEach((x) => (st.variants[x.dataset.vf][x.dataset.k] = x.value));
    };
    $('#cat').onchange = (e) => { sync(); st.categoryId = +e.target.value; render(); };
    $('#addv').onclick = () => { sync(); st.variants.push({ options: {}, mrp: '', price: '', stock: '' }); render(); };
    $$('[data-rmv]').forEach((b) => (b.onclick = () => { sync(); st.variants.splice(+b.dataset.rmv, 1); render(); }));
    $('#img').onchange = (e) => { [...e.target.files].slice(0, 6).forEach((f) => { const r = new FileReader(); r.onload = () => { st.images.push(r.result); render(); }; r.readAsDataURL(f); }); };
    $('#save').onclick = () => { sync(); act(async () => {
      const attrs = Object.fromEntries($$('[data-attr]').map((x) => [x.dataset.attr, x.value]));
      const r = await POST('/seller/products', { id: pr && pr.id, categoryId: st.categoryId, title: $('#tt').value, brand: $('#br').value, description: $('#ds').value, attributes: attrs, warranty: $('#wr').value, origin: $('#org').value, manufacturer: $('#mfr').value, maxPerOrder: $('#mx').value, images: st.images, variants: st.variants });
      toast(r.message, 'ok'); location.hash = '#/seller/products';
    }); };
  };
  render();
}

// ======================= DELIVERY PARTNER =======================
on(/^\/delivery(?:\/(\w+))?$/, async () => {
  const d = await GET('/delivery/tasks');
  const FAILS = ['Customer not available', 'Wrong / incomplete address', 'Customer refused', 'Customer asked to reschedule', 'Cash not ready (COD)'];
  panel('delivery', { today: 'Today' }, 'today', `<h1>Today's deliveries</h1>
    <div class="kpis mb"><div class="kpi"><b>${d.tasks.length}</b><span>Pending</span></div><div class="kpi"><b>${d.delivered}</b><span>Delivered today</span></div><div class="kpi"><b>${inr(d.cashCollected)}</b><span>Cash collected</span></div></div>
    <p class="sm mu">Stops are sorted in route order. Open the map for directions.</p>
    ${d.tasks.map((t, i) => `<div class="card task mb"><div class="row"><b>Stop ${i + 1} · Order #${t.order_id}</b><span class="pill ${STATUS_PILL[t.status] || ''}">${nice(t.status)}</span>${t.attempts ? `<span class="pill bad">Attempt ${t.attempts + 1}/3</span>` : ''}</div>
      <p>${esc(t.address.name)} · <a href="tel:${esc(t.address.phone)}">${esc(t.address.phone)}</a><br>${esc(t.address.line1)}, ${esc(t.address.city)} ${esc(t.address.pincode)}
      <br><a target="_blank" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(t.address.line1 + ' ' + t.address.city + ' ' + t.address.pincode)}">Open in Maps</a></p>
      <div class="sm">${t.items.map((x) => `${esc(x.title)} × ${x.qty}`).join(', ')}</div>
      ${t.collect ? `<div class="note warn mt">Collect cash: <b>${inr(t.collect)}</b></div>` : '<div class="note ok mt">Prepaid: no cash to collect</div>'}
      <div class="row mt">${t.status !== 'out_for_delivery' ? `<button class="btn-p" data-ofd="${t.id}">Start: out for delivery</button>` :
        `<input placeholder="Customer OTP" maxlength="4" data-otp="${t.id}" style="width:130px"><label class="btn btn-s" style="margin:0">Photo<input type="file" accept="image/*" capture="environment" data-photo="${t.id}" class="hide"></label>
         <button class="btn-g" data-done="${t.id}">✓ Delivered</button><select data-why="${t.id}" style="width:auto"><option value="">Failed? reason…</option>${FAILS.map((f) => `<option>${f}</option>`).join('')}</select>`}</div></div>`).join('') || '<div class="card c"><p class="mu">No deliveries assigned right now.</p></div>'}
    ${d.pickups.length ? `<h2 class="mt">Return pickups</h2>${d.pickups.map((pk) => `<div class="card mb row"><div class="sp"><b>${esc(pk.title)}</b> × ${pk.qty} (order #${pk.order_id})<div class="sm">${esc(pk.address.name)}, ${esc(pk.address.line1)}, ${esc(pk.address.city)} ${esc(pk.address.pincode)}</div></div><button class="btn-p" data-pick="${pk.id}">Picked up</button></div>`).join('')}` : ''}`);
  const photos = {};
  $$('[data-photo]').forEach((f) => (f.onchange = (e) => { const r = new FileReader(); r.onload = () => { photos[f.dataset.photo] = r.result.slice(0, 150000); toast('Photo added', 'ok'); }; r.readAsDataURL(e.target.files[0]); }));
  $$('[data-ofd]').forEach((b) => (b.onclick = () => act(() => POST(`/delivery/shipments/${b.dataset.ofd}/status`, { status: 'out_for_delivery' }), 'Customer got the OTP on WhatsApp')));
  $$('[data-done]').forEach((b) => (b.onclick = () => act(() => POST(`/delivery/shipments/${b.dataset.done}/status`, { status: 'delivered', otp: $(`[data-otp="${b.dataset.done}"]`).value, photo: photos[b.dataset.done] }), 'Marked as delivered')));
  $$('[data-why]').forEach((s) => (s.onchange = () => s.value && act(() => POST(`/delivery/shipments/${s.dataset.why}/status`, { status: 'delivery_failed', note: s.value }), 'Marked as failed. Customer informed on WhatsApp.')));
  $$('[data-pick]').forEach((b) => (b.onclick = () => act(() => POST(`/delivery/returns/${b.dataset.pick}/picked`), 'Pickup recorded')));
});

// ======================= SUPPORT =======================
const SUPPORT_TABS = { tickets: 'Tickets', returns: 'Returns', lookup: 'Order / customer lookup' };
on(/^\/support(?:\/(\w+))?$/, async (m, p) => {
  const tab = m[1] || 'tickets';
  const root = S.user.role === 'admin' ? 'support' : 'support';
  let body = '';
  if (tab === 'tickets') {
    const list = await GET('/support/tickets?status=' + (p.status || 'open'));
    body = `<h1>Tickets</h1><div class="row mb">${['open', 'pending_customer', 'closed', 'all'].map((s) => `<a class="btn btn-s ${(p.status || 'open') === s ? 'btn-p' : ''}" href="#/support/tickets?status=${s}">${nice(s)}</a>`).join('')}</div>` +
      list.map((t) => `<div class="card mb"><div class="row"><b>#${t.id} ${esc(t.subject)}</b>${t.priority === 'high' ? '<span class="pill bad">High</span>' : ''}${t.breached ? '<span class="pill bad">SLA breached</span>' : `<span class="pill mu">Due ${dt(t.sla_due)}</span>`}<span class="sp"></span>
        <span class="sm mu">${esc(t.name)} · ${esc(t.phone)}</span>${t.order_id ? `<a class="btn btn-s" href="#/support/lookup?order=${t.order_id}">Order #${t.order_id}</a>` : ''}</div>
        ${t.messages.map((x) => `<div class="sm mt" style="white-space:pre-wrap;${x.internal ? 'background:#fffbeb;padding:4px' : ''}"><b>${esc(x.name)}${x.internal ? ' (internal note)' : ''}:</b> ${esc(x.body)}</div>`).join('')}
        <textarea class="mt" rows="2" data-rep="${t.id}" placeholder="Reply (sent on WhatsApp)"></textarea>
        <div class="row mt"><button class="btn-s btn-p" data-send="${t.id}">Reply</button><button class="btn-s" data-send="${t.id}" data-close="1">Reply & close</button><button class="btn-s" data-send="${t.id}" data-int="1">Internal note</button></div></div>`).join('') || '<p class="mu">No tickets.</p>';
  }
  if (tab === 'returns') {
    const list = await GET('/support/returns');
    const nxt = { requested: [['approve', 'Approve & schedule pickup'], ['reject', 'Reject']], picked: [['complete', 'Passed QC: refund / exchange'], ['reject', 'Failed QC']] };
    body = '<h1>Returns</h1>' + list.map((r) => `<div class="card mb row"><img src="${esc(r.image)}" style="width:56px;border-radius:8px"><div class="sp"><b>${esc(r.title)}</b> · order #${r.order_id} · ${esc(r.name)}
      <div class="sm mu">${nice(r.type)} · ${esc(r.reason)} · ${inr(r.amount)} → ${r.refund_method}</div>${r.photo ? `<a href="#" data-ph="${r.id}" class="sm">View photo</a>` : ''}</div>
      <span class="pill">${nice(r.status)}</span>${(nxt[r.status] || []).map(([a, l]) => `<button class="btn-s ${a === 'reject' ? 'btn-r' : 'btn-p'}" data-ra="${r.id}" data-a="${a}">${l}</button>`).join('')}</div>`).join('');
    window._returns = list;
  }
  if (tab === 'lookup') {
    body = `<h1>Lookup</h1><div class="card mb row"><input id="oid" placeholder="Order number" value="${esc(p.order || '')}" style="width:160px"><button class="btn-p" id="og">Find order</button><span class="sp"></span><input id="cq" placeholder="Customer name / email / phone" style="width:260px"><button id="cg">Find customer</button></div><div id="res"></div>`;
  }
  panel(root, SUPPORT_TABS, tab, body);
  $$('[data-send]').forEach((b) => (b.onclick = () => act(() => POST(`/support/tickets/${b.dataset.send}/reply`, { body: $(`[data-rep="${b.dataset.send}"]`).value, close: !!b.dataset.close, internal: !!b.dataset.int }), 'Sent')));
  $$('[data-ra]').forEach((b) => (b.onclick = () => act(() => POST(`/support/returns/${b.dataset.ra}/${b.dataset.a}`, {}), 'Updated')));
  $$('[data-ph]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); modal(`<img src="${window._returns.find((r) => r.id == a.dataset.ph).photo}">`); }));
  if (tab === 'lookup') {
    const showOrder = async () => {
      const o = await GET('/support/orders/' + $('#oid').value);
      $('#res').innerHTML = `<div class="card"><div class="row"><h2 class="sp">Order #${o.id}</h2><span class="pill">${nice(o.status)}</span></div><p>${esc(o.customer.name)} · ${esc(o.customer.phone)} · ${inr(o.total)} · ${o.payment_method} (${o.payment_status})</p>
        ${o.shipments.map((s) => `<div class="mt"><b>${esc(s.seller)}</b> <span class="pill">${nice(s.status)}</span> ${s.awb || ''}<div class="sm">${s.items.map((i) => esc(i.title) + ' × ' + i.qty).join(', ')}</div></div>`).join('')}
        <h3 class="mt">History</h3>${o.history.map((h) => `<div class="sm">${nice(h.status)} · ${dt(h.at)} ${esc(h.note || '')} ${h.by_name ? '· by ' + esc(h.by_name) : ''}</div>`).join('')}
        ${o.refunds.map((r) => `<div class="sm ok">Refunded ${inr(r.amount)} (${r.method})</div>`).join('')}
        <div class="row mt"><input id="ra" type="number" placeholder="Refund amount" style="width:160px"><select id="rm" style="width:auto"><option value="original">Original payment</option><option value="wallet">Wallet</option></select><button class="btn-r" id="rf">Issue refund</button></div>
        <p class="xs mu">Support can refund up to ₹5,000; above that needs an admin.</p></div>`;
      $('#rf').onclick = () => act(() => POST(`/support/orders/${o.id}/refund`, { amount: $('#ra').value, method: $('#rm').value }), 'Refund issued, customer notified');
    };
    $('#og').onclick = () => showOrder().catch((e) => toast(e.message, 'bad'));
    if (p.order) showOrder();
    $('#cg').onclick = async () => { const list = await GET('/support/customers?q=' + encodeURIComponent($('#cq').value));
      $('#res').innerHTML = list.map((c) => `<div class="card mb"><b>${esc(c.name)}</b> · ${esc(c.email || '')} · ${esc(c.phone)}<div class="sm">${c.orders.map((o) => `<a href="#/support/lookup?order=${o.id}">#${o.id}</a> ${inr(o.total)} ${nice(o.status)}`).join(' · ') || 'No orders'}</div></div>`).join('') || '<p class="mu">No customers found</p>'; };
  }
});

// ======================= ADMIN =======================
const ADMIN_TABS = { dashboard: 'Dashboard', sellers: 'Sellers (KYC)', products: 'Product approvals', orders: 'Orders', users: 'Users & roles', categories: 'Categories', offers: 'Coupons & sales', reviews: 'Review moderation', inventory: 'Inventory sync', whatsapp: 'WhatsApp log', logs: 'Records & logs', settings: 'Store settings', activity: 'Activity log', jobs: 'Jobs & integrations' };
on(/^\/admin(?:\/(\w+))?$/, async (m, p) => {
  const tab = m[1] || 'dashboard';
  let body = '';
  if (tab === 'dashboard') {
    const s = await GET('/admin/stats');
    const max = Math.max(1, ...s.byDay.map((d) => d.v));
    body = `<h1>Dashboard (last 30 days)</h1><div class="kpis"><div class="kpi"><b>${inr(s.gmv)}</b><span>GMV</span></div><div class="kpi"><b>${s.orders}</b><span>Orders</span></div><div class="kpi"><b>${inr(s.aov)}</b><span>Avg order value</span></div>
      <div class="kpi"><b>${s.conversion}%</b><span>Conversion</span></div><div class="kpi"><b>${s.cartAbandonment}%</b><span>Cart abandonment</span></div><div class="kpi"><b>${s.returnRate}%</b><span>Return rate</span></div>
      <div class="kpi"><b>${s.nps.score ?? '–'}</b><span>NPS (${s.nps.n} answers)</span></div></div>
      <h3 class="mt">Needs attention</h3><div class="kpis"><a class="kpi" href="#/admin/sellers"><b>${s.pending.sellers}</b><span>Sellers to approve</span></a><a class="kpi" href="#/admin/products"><b>${s.pending.products}</b><span>Products to approve</span></a>
      <a class="kpi" href="#/admin/orders?fraud=1"><b>${s.pending.fraud}</b><span>Orders on fraud hold</span></a><a class="kpi" href="#/admin/reviews"><b>${s.pending.reviews}</b><span>Flagged reviews</span></a><a class="kpi" href="#/support/tickets"><b>${s.pending.tickets}</b><span>Open tickets</span></a></div>
      <div class="grid g2 mt"><div class="card"><h3>Sales by day</h3><div class="chart">${s.byDay.map((d) => `<i style="height:${(d.v / max) * 100}%" title="${d.d}: ${inr(d.v)}"></i>`).join('') || '<span class="mu">No sales yet</span>'}</div></div>
      <div class="card"><h3>Top products</h3>${s.topProducts.map((x) => `<div class="row sm"><span class="sp">${esc(x.title)}</span><b>${x.sold_count}</b></div>`).join('')}</div></div>`;
  }
  if (tab === 'sellers') body = '<h1>Sellers</h1><table><tr><th>Store</th><th>Owner</th><th>GSTIN</th><th>KYC</th><th></th></tr>' + (await GET('/admin/sellers')).map((x) => `<tr><td>${esc(x.store_name)}</td><td>${esc(x.name)}<br><span class="xs mu">${esc(x.email || '')} ${esc(x.phone)}</span></td><td>${esc(x.gstin)}</td>
    <td><span class="pill ${x.kyc_status === 'approved' ? 'ok' : x.kyc_status === 'pending' ? 'warn' : 'bad'}">${x.kyc_status}</span></td><td>${x.kyc_status !== 'approved' ? `<button class="btn-s btn-g" data-sel="${x.user_id}" data-d="approve">Approve</button>` : ''}${x.kyc_status !== 'rejected' ? `<button class="btn-s btn-r" data-sel="${x.user_id}" data-d="reject">Reject</button>` : ''}</td></tr>`).join('') + '</table>';
  if (tab === 'products') {
    const list = await GET('/admin/products?status=' + (p.status ?? 'pending'));
    body = `<h1>Products</h1><div class="row mb">${['pending', 'active', 'rejected', 'hidden', ''].map((s) => `<a class="btn btn-s ${(p.status ?? 'pending') === s ? 'btn-p' : ''}" href="#/admin/products?status=${s}">${s ? nice(s) : 'All'}</a>`).join('')}</div>` +
      list.map((x) => `<div class="card mb row"><img src="${esc(x.images[0])}" style="width:64px;border-radius:8px"><div class="sp"><b>${esc(x.title)}</b> <span class="pill">${x.status}</span><div class="sm mu">${esc(x.cat)} · ${esc(x.brand)} · ${esc(x.store_name)} · ${x.variants.map((v) => `${opts(v.options)} ${inr(v.price)}`).join(', ')}</div></div>
        ${x.status !== 'active' ? `<button class="btn-s btn-g" data-pr="${x.id}" data-d="approve">Approve</button>` : `<button class="btn-s" data-pr="${x.id}" data-d="hide">Hide</button>`}${x.status === 'pending' ? `<button class="btn-s btn-r" data-pr="${x.id}" data-d="reject">Reject</button>` : ''}</div>`).join('') || '<p class="mu">Nothing here.</p>';
  }
  if (tab === 'orders') {
    const list = await GET('/admin/orders' + (p.fraud ? '?fraud=1' : ''));
    body = `<h1>Orders</h1><div class="row mb"><a class="btn btn-s ${p.fraud ? '' : 'btn-p'}" href="#/admin/orders">All</a><a class="btn btn-s ${p.fraud ? 'btn-p' : ''}" href="#/admin/orders?fraud=1">Fraud hold</a></div>
      <table><tr><th>#</th><th>Customer</th><th>Total</th><th>Payment</th><th>Status</th><th>Placed</th><th></th></tr>${list.map((o) => `<tr><td><a href="#/support/lookup?order=${o.id}">${o.id}</a></td><td>${esc(o.name)}</td><td>${inr(o.total)}</td><td>${o.payment_method} · ${o.payment_status}</td>
      <td><span class="pill ${STATUS_PILL[o.status] || ''}">${nice(o.status)}</span>${o.fraud_hold ? ' <span class="pill bad">hold</span>' : ''}</td><td class="sm">${dt(o.created_at)}</td><td>${o.fraud_hold ? `<button class="btn-s btn-g" data-rel="${o.id}">Release</button>` : ''}</td></tr>`).join('')}</table>`;
  }
  if (tab === 'users') body = '<h1>Users & roles</h1><p class="sm mu">Each user has exactly one role. A role can open only its own pages.</p><table><tr><th>Name</th><th>Contact</th><th>Role</th><th>Status</th></tr>' + (await GET('/admin/users')).map((u) => `<tr><td>${esc(u.name)}</td><td class="sm">${esc(u.email || '')}<br>${esc(u.phone)}</td>
    <td><select data-role="${u.id}" ${u.id === S.user.id ? 'disabled' : ''}>${['customer', 'seller', 'delivery', 'support', 'admin'].map((r) => `<option ${u.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select></td>
    <td><select data-status="${u.id}" ${u.id === S.user.id ? 'disabled' : ''}>${['active', 'blocked'].map((r) => `<option ${u.status === r ? 'selected' : ''}>${r}</option>`).join('')}</select></td></tr>`).join('') + '</table>';
  if (tab === 'categories') {
    const cats = await GET('/admin/categories');
    body = `<h1>Categories</h1><p class="sm mu">Add any kind of product by creating a category with its own fields. No code changes needed.</p>
      <table><tr><th>Category</th><th>Fields</th><th>Variant axes</th><th>Return days</th><th>GST</th><th>Commission</th><th>Type</th></tr>${cats.map((c) => `<tr><td>${c.icon} ${c.parent_id ? '&nbsp;&nbsp;↳ ' : '<b>'}${esc(c.name)}${c.parent_id ? '' : '</b>'}</td><td class="sm">${c.attributes.map((a) => esc(a.label)).join(', ')}</td><td class="sm">${c.axes.join(', ')}</td><td>${c.return_days}</td><td>${c.gst_rate}%</td><td>${c.commission_pct}%</td><td>${c.product_type}</td></tr>`).join('')}</table>
      <div class="card mt"><h3>Add category</h3><div class="grid g3"><div><label>Name</label><input id="cn"></div><div><label>Parent</label><select id="cp"><option value="">(top level)</option>${cats.filter((c) => !c.parent_id).map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div><div><label>Icon (emoji)</label><input id="ci" value="🏷️"></div>
        <div><label>Fields (comma separated)</label><input id="cf" placeholder="Material, Size, Warranty"></div><div><label>Variant axes</label><input id="ca" placeholder="Size, Color"></div><div><label>Type</label><select id="ct"><option>physical</option><option>digital</option><option>service</option></select></div>
        <div><label>Return days</label><input id="cr" type="number" value="7"></div><div><label>GST %</label><input id="cg" type="number" value="18"></div><div><label>Commission %</label><input id="cc" type="number" value="10"></div></div><button class="btn-p mt" id="cadd">Add category</button></div>`;
  }
  if (tab === 'offers') {
    const [cps, fs] = await Promise.all([GET('/admin/coupons'), GET('/admin/flash-sales')]);
    body = `<h1>Coupons & flash sales</h1><table><tr><th>Code</th><th>Offer</th><th>Min cart</th><th>Used</th><th>Valid till</th><th>Active</th></tr>${cps.map((c) => `<tr><td><b>${esc(c.code)}</b></td><td class="sm">${esc(c.description)} (${c.type} ${c.value})${c.user_id ? ' · personal' : ''}</td><td>${inr(c.min_cart)}</td><td>${c.used_count}/${c.usage_limit}</td><td class="sm">${dd(c.ends_at)}</td><td>${c.active ? '✓' : ''}</td></tr>`).join('')}</table>
      <div class="card mt"><h3>New coupon</h3><div class="grid g4"><div><label>Code</label><input id="k1"></div><div><label>Type</label><select id="k2"><option>percent</option><option>flat</option><option>freeship</option><option>bxgy</option></select></div><div><label>Value</label><input id="k3" type="number"></div><div><label>Max discount</label><input id="k4" type="number"></div>
        <div><label>Min cart</label><input id="k5" type="number" value="0"></div><div><label>Uses per customer</label><input id="k6" type="number" value="1"></div><div><label>Ends</label><input id="k7" type="date"></div><div><label>Description</label><input id="k8"></div></div>
        <label class="opt"><input type="checkbox" id="k9" style="width:auto"> First order only</label><button class="btn-p mt" id="kadd">Create coupon</button></div>
      <h2 class="mt">Flash sales</h2><table><tr><th>Product</th><th>Sale price</th><th>Sold</th><th>Ends</th></tr>${fs.map((f) => `<tr><td>${esc(f.title)}</td><td>${inr(f.sale_price)} <span class="mrp">${inr(f.price)}</span></td><td>${f.sold}/${f.qty_limit}</td><td>${dt(f.ends_at)}</td></tr>`).join('')}</table>
      <div class="card mt row"><input id="f1" placeholder="Variant ID" style="width:110px"><input id="f2" placeholder="Sale price" style="width:120px"><input id="f3" placeholder="Qty limit" style="width:110px"><input id="f4" type="datetime-local" style="width:220px"><button class="btn-p" id="fadd">Start flash sale</button></div>`;
  }
  if (tab === 'reviews') body = '<h1>Review moderation</h1><p class="sm mu">Reviews are auto-flagged for profanity, very short 5reviews, many reviews from one IP, or 3+ reports.</p>' + (await GET('/admin/reviews')).map((r) => `<div class="card mb">${stars(r.rating)} <b>${esc(r.title)}</b> <span class="pill ${r.status === 'hidden' ? 'bad' : 'warn'}">${r.status}</span><div class="sm mu">${esc(r.name)} on ${esc(r.product)} · ${r.reports} reports</div><p>${esc(r.body)}</p>
    <button class="btn-s btn-g" data-rv="${r.id}" data-d="publish">Publish</button> <button class="btn-s btn-r" data-rv="${r.id}" data-d="hide">Hide</button></div>`).join('') || '<p class="mu">Nothing to review.</p>';
  if (tab === 'whatsapp') body = `<h1>WhatsApp messages</h1><p class="sm mu">Every customer, seller and delivery message. Sent through Auto Appy → WhatsApp Cloud API. Status "logged" = WhatsApp not connected yet; "failed" shows the reason from WhatsApp.</p>
    <table><tr><th>When</th><th>To</th><th>Event</th><th>Message</th><th>Status</th></tr>${(await GET('/admin/notifications')).map((n) => `<tr><td class="xs">${dt(n.at)}</td><td class="sm">${esc(n.name || '')}<br>${esc(n.phone)}</td><td class="sm">${esc(n.event)}</td><td class="sm" style="white-space:pre-wrap">${esc(n.message)}</td><td><span class="pill ${n.status === 'sent' ? 'ok' : n.status === 'failed' ? 'bad' : 'mu'}">${n.status}</span>${n.error ? `<div class="xs bad">${esc(n.error)}</div>` : ''}</td></tr>`).join('')}</table>`;
  if (tab === 'inventory') {
    const d = await GET('/inventory/sync');
    body = `<h1>Auto Appy Inventory sync</h1>
      <div class="card mb"><h3>Inventory → website (automatic)</h3><p class="sm mu">Counter bills and cancelled bills in Auto Appy Inventory change the website stock through the Auto Appy workflow "UniStore – Inventory stock sync". "Stock is low" alerts also correct the website count. Inventory does not send the items of a stock-in, so after a stock-in please update the website stock too.</p>
      <table><tr><th>When</th><th>Event</th><th>What changed</th></tr>${d.events.map((e) => `<tr><td class="xs">${dt(e.at)}</td><td class="sm">${esc(e.event)}</td><td class="sm">${esc(e.summary)}</td></tr>`).join('') || '<tr><td colspan="3" class="mu sm">No events received yet.</td></tr>'}</table></div>
      <div class="card"><div class="row"><h3 class="sp">Website → Inventory (to enter)</h3>${d.pending.length ? `<a class="btn btn-s" href="#" id="csv">Download CSV</a><button class="btn-s btn-g" id="alldone">Mark all as entered</button>` : ''}</div>
      <p class="sm mu">Auto Appy Inventory has no way for other apps to change its stock, so website sales, cancellations and returns are listed here. Enter each change in Inventory → Adjust stock (or one bill named "Website sales"), then mark it entered.</p>
      <table><tr><th>Item (name in Inventory)</th><th>SKU</th><th>Change to enter</th><th>Website stock now</th><th>Why</th><th></th></tr>${d.pending.map((x) => `<tr><td class="sm">${esc(x.name)}</td><td class="sm">${esc(x.sku)}</td>
        <td><b class="${x.net < 0 ? 'bad' : 'ok'}">${x.net > 0 ? '+' : ''}${x.net}</b></td><td>${x.website_stock}</td><td class="xs">${esc(x.reasons)} (${x.changes})</td><td><button class="btn-s" data-invd="${x.variant_id}">Entered</button></td></tr>`).join('') || '<tr><td colspan="6" class="mu sm">Nothing to enter — Inventory matches the website.</td></tr>'}</table></div>`;
  }
  if (tab === 'activity') body = '<h1>Activity log</h1><table><tr><th>When</th><th>Who</th><th>Action</th><th>Item</th></tr>' + (await GET('/admin/activity')).map((a) => `<tr><td class="xs">${dt(a.at)}</td><td class="sm">${esc(a.name || 'system')} (${a.role})</td><td class="sm">${esc(a.action)}</td><td class="sm">${esc(a.entity)} ${esc(a.entity_id)}</td></tr>`).join('') + '</table>';
  if (tab === 'jobs') body = `<h1>Jobs & integrations</h1><div class="card mb"><h3>Integrations</h3>
      <p>Cashfree: <b>${S.config.cashfreeLive ? 'Live keys (' + S.config.cashfreeMode + ')' : 'Off: checkout offers cash on delivery only. Add CASHFREE_APP_ID and CASHFREE_SECRET_KEY in .env, then restart the store.'}</b></p>
      <p>WhatsApp: <b>${S.config.whatsappDirect ? 'Connected (WhatsApp Cloud API, from .env)' : S.config.whatsappLive ? 'Connected (via Auto Appy)' : 'Not connected — set WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_TOKEN in .env'}</b></p>
      <p>Auto Appy Inventory: shop "UniStore", 65 items. Inventory events arrive at <code>/api/inventory/event</code> — see <a href="#/admin/inventory">Inventory sync</a>.</p></div>
      <div class="card"><h3>Background jobs</h3><p class="sm mu">Run every 10 minutes: release unpaid stock holds (15 min), sell-out forecast (≤2 days left), bag reminders on WhatsApp (1 hour, 24 hours, 72 hours with a 5% code; stops when they order; 9 am–9 pm only), wishlist price drops, win-back (30 days), birthdays, review requests (3 days after delivery). Other offers: max 2 per customer per week.</p>
      <button class="btn-p" id="run">Run all jobs now</button> <button id="pay">Mark due payouts as paid</button><pre id="out" class="sm" style="white-space:pre-wrap"></pre></div>`;
  if (tab === 'logs') body = await logsPage(p);
  if (tab === 'settings') body = await adminStoreSettings();
  panel('admin', ADMIN_TABS, tab, body);
  if (tab === 'logs') wireLogs(p);
  if (tab === 'settings') wireAdminStoreSettings();
  $$('[data-sel]').forEach((b) => (b.onclick = () => act(() => POST(`/admin/sellers/${b.dataset.sel}/${b.dataset.d}`), 'Done')));
  $$('[data-pr]').forEach((b) => (b.onclick = () => act(() => POST(`/admin/products/${b.dataset.pr}/${b.dataset.d}`), 'Done')));
  $$('[data-rel]').forEach((b) => (b.onclick = () => act(() => POST(`/admin/orders/${b.dataset.rel}/release`), 'Released')));
  $$('[data-rv]').forEach((b) => (b.onclick = () => act(() => POST(`/admin/reviews/${b.dataset.rv}/${b.dataset.d}`), 'Done')));
  $$('[data-role]').forEach((s) => (s.onchange = () => act(() => PATCH('/admin/users/' + s.dataset.role, { role: s.value }), 'Role changed')));
  $$('[data-status]').forEach((s) => (s.onchange = () => act(() => PATCH('/admin/users/' + s.dataset.status, { status: s.value }), 'Status changed')));
  if ($('#cadd')) $('#cadd').onclick = () => act(() => POST('/admin/categories', { name: $('#cn').value, parent_id: +$('#cp').value || null, icon: $('#ci').value,
    attributes: $('#cf').value.split(',').map((x) => x.trim()).filter(Boolean).map((l) => ({ key: l.toLowerCase().replace(/\W+/g, '_'), label: l, filter: true })),
    axes: $('#ca').value.split(',').map((x) => x.trim()).filter(Boolean), product_type: $('#ct').value, return_days: $('#cr').value, gst_rate: $('#cg').value, commission_pct: $('#cc').value }), 'Category added');
  if ($('#kadd')) $('#kadd').onclick = () => act(() => POST('/admin/coupons', { code: $('#k1').value, type: $('#k2').value, value: $('#k3').value, max_discount: $('#k4').value, min_cart: $('#k5').value, per_user_limit: $('#k6').value, ends_at: $('#k7').value, description: $('#k8').value, first_order_only: $('#k9').checked }), 'Coupon created');
  if ($('#fadd')) $('#fadd').onclick = () => act(() => POST('/admin/flash-sales', { variant_id: $('#f1').value, sale_price: $('#f2').value, qty_limit: $('#f3').value, ends_at: $('#f4').value }), 'Flash sale started');
  $$('[data-invd]').forEach((b) => (b.onclick = () => act(() => POST('/inventory/sync/done', { variantIds: [+b.dataset.invd] }), 'Marked as entered')));
  if ($('#alldone')) $('#alldone').onclick = () => act(() => POST('/inventory/sync/done', { variantIds: $$('[data-invd]').map((b) => +b.dataset.invd) }), 'All marked as entered');
  if ($('#csv')) $('#csv').onclick = async (e) => { e.preventDefault(); const r = await fetch('/api/inventory/sync.csv', { headers: { authorization: 'Bearer ' + S.token } }); const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = 'inventory-changes.csv'; a.click(); };
  if ($('#run')) $('#run').onclick = async () => { $('#out').textContent = 'Running…'; $('#out').textContent = JSON.stringify(await POST('/admin/jobs/run'), null, 2); };
  if ($('#pay')) $('#pay').onclick = async () => toast(`Paid ${(await POST('/admin/payouts/run')).paid} payouts`, 'ok');
});

// ---------------- Admin: records & logs ----------------
const LOG_VIEWS = {
  overview: 'Overview', events: 'Visitor activity', logins: 'Sign-ins', audit: 'Admin & seller changes', whatsapp: 'WhatsApp messages', requests: 'API requests', errors: 'Errors',
};
const LOG_FILTERS = {
  events: [['type', 'Event', ['', 'page_view', 'search', 'category_view', 'product_view', 'add_to_cart', 'update_cart', 'remove_from_cart', 'add_to_wishlist', 'remove_from_wishlist', 'notify_me', 'begin_checkout', 'purchase', 'payment_success', 'payment_update', 'order_cancel', 'return_request', 'review', 'login_open', 'chat_open', 'chat_message', 'share']]],
  logins: [['ok', 'Result', [['', 'All'], ['1', 'Success'], ['0', 'Failed']]], ['method', 'Method', ['', 'password', 'whatsapp_otp', 'google', 'register', 'link_phone']]],
  requests: [['status', 'Status', [['', 'All'], ['400', 'Errors (4xx/5xx)'], ['500', 'Server errors (5xx)']]], ['method', 'Method', ['', 'GET', 'POST', 'PATCH', 'DELETE']]],
  whatsapp: [['status', 'Status', ['', 'queued', 'sent', 'failed', 'logged']]],
  audit: [['role', 'Role', ['', 'admin', 'seller', 'support', 'delivery', 'customer', 'system']]],
  errors: [],
};
const short = (s, n = 60) => { s = String(s ?? ''); return s.length > n ? esc(s.slice(0, n)) + '…' : esc(s); };
const browser = (ua) => { ua = ua || ''; const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : ua ? 'Other' : ''; const o = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : ''; return [b, o].filter(Boolean).join(' · ') || (ua ? short(ua, 24) : '—'); };
async function logsPage(p) {
  const view = LOG_VIEWS[p.v] ? p.v : 'overview';
  const nav = `<div class="tabs">${Object.entries(LOG_VIEWS).map(([k, l]) => `<button data-lv="${k}" class="${k === view ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const head = `<h1>Records &amp; logs</h1><p class="sm mu">Everything the store records, like any online shop keeps: what visitors do, sign-ins, admin and seller changes, WhatsApp messages, every API call and server errors. Passwords, login codes and card details are never stored. API requests are kept 90 days, errors 180 days, activity and sign-ins about 13 months.</p>${nav}`;
  if (view === 'overview') {
    const days = +p.days || 7, d = await GET('/admin/logs/summary?days=' + days);
    const f0 = d.funnel[0].n || 1;
    return head + `<div class="row mb"><span class="sm mu">Period</span>${[1, 7, 30, 90].map((n) => `<button class="btn-s ${n === days ? 'btn-p' : ''}" data-days="${n}">${n === 1 ? 'Today' : 'Last ' + n + ' days'}</button>`).join('')}</div>
      <div class="kpis mb"><div class="kpi"><b>${d.visitors}</b><span>Visitors</span></div><div class="kpi"><b>${d.sessions}</b><span>Visits</span></div><div class="kpi"><b>${inr(d.revenue)}</b><span>Orders placed (value)</span></div>
        <div class="kpi"><b>${d.logins.ok || 0} <small class="bad sm">/ ${d.logins.failed || 0} failed</small></b><span>Sign-ins</span></div><div class="kpi"><b>${d.requests.n || 0}</b><span>API calls · avg ${d.requests.avg_ms || 0} ms</span></div>
        <div class="kpi"><b class="${d.errors ? 'bad' : ''}">${d.errors}</b><span>Server errors</span></div></div>
      <div class="grid g2"><div class="card"><h3>Shopping funnel</h3>${d.funnel.map((x) => `<div class="row sm" style="margin:6px 0"><span style="width:120px">${nice(x.step)}</span><div class="bar"><i style="width:${Math.min(100, (x.n / f0) * 100)}%"></i></div><b style="width:50px" class="r">${x.n}</b></div>`).join('')}</div>
        <div class="card"><h3>Most viewed products</h3><table><tr><th>Product</th><th>Views</th><th>Added to cart</th></tr>${d.topProducts.map((x) => `<tr><td class="sm">${esc(x.title)}</td><td>${x.views}</td><td>${x.carts}</td></tr>`).join('') || '<tr><td colspan="3" class="mu">No views yet</td></tr>'}</table></div>
        <div class="card"><h3>Top searches</h3><table><tr><th>Search</th><th>Times</th><th>Avg results</th></tr>${d.topSearches.map((x) => `<tr><td class="sm">${esc(x.q)}</td><td>${x.n}</td><td>${x.avg_results ?? ''}</td></tr>`).join('') || '<tr><td colspan="3" class="mu">No searches yet</td></tr>'}</table></div>
        <div class="card"><h3>Searches with no results</h3><p class="xs mu">Products people want that the store doesn't show.</p><table><tr><th>Search</th><th>Times</th></tr>${d.zeroResults.map((x) => `<tr><td class="sm">${esc(x.q)}</td><td>${x.n}</td></tr>`).join('') || '<tr><td colspan="2" class="mu">None</td></tr>'}</table></div></div>`;
  }
  const qs = new URLSearchParams(); for (const k of ['q', 'from', 'to', 'type', 'ok', 'method', 'status', 'role', 'user', 'session']) if (p[k]) qs.set(k, p[k]);
  const rows = await GET(`/admin/logs/${view}?${qs}&limit=300`);
  const sel = (k, label, opts) => `<label class="sm">${label}<select data-f="${k}" style="width:auto;margin-left:6px">${opts.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o ? nice(o) : 'All']; return `<option value="${esc(v)}" ${String(p[k] || '') === v ? 'selected' : ''}>${esc(l)}</option>`; }).join('')}</select></label>`;
  const filters = `<div class="row mb" style="gap:10px">${(LOG_FILTERS[view] || []).map(([k, l, o]) => sel(k, l, o)).join('')}
    <input data-f="q" placeholder="Search" value="${esc(p.q || '')}" style="width:180px"><label class="sm">From <input type="date" data-f="from" value="${esc(p.from || '')}" style="width:auto"></label><label class="sm">To <input type="date" data-f="to" value="${esc(p.to || '')}" style="width:auto"></label>
    <span class="sp"></span>${p.user || p.session ? '<a href="#" id="lclear" class="sm">Clear person/visit filter</a>' : ''}<button class="btn-s" id="lcsv">Download CSV</button></div>`;
  const who = (r) => (r.user_id ? `<a href="#" data-lu="${r.user_id}">${esc(r.user_name || '#' + r.user_id)}</a>` : '<span class="mu">Guest</span>');
  const T = {
    events: ['When', 'Event', 'Who', 'Details', 'Visit', 'Device'],
    logins: ['When', 'Result', 'Method', 'Account', 'Entered as', 'IP', 'Device'],
    audit: ['When', 'Who', 'Action', 'Item', 'Details'],
    whatsapp: ['When', 'To', 'Event', 'Message', 'Status'],
    requests: ['When', 'Call', 'Status', 'Time', 'Who', 'IP', 'Device'],
    errors: ['When', 'Call', 'Error'],
  }[view];
  const cell = {
    events: (r) => [dt(r.at), `<span class="pill">${esc(nice(r.type))}</span>`, who(r),
      [r.product ? esc(r.product) : '', r.query ? `"${esc(r.query)}"` : '', r.results != null ? `${r.results} results` : '', r.order_id ? `order #${r.order_id}` : '', r.value ? (r.type === 'purchase' || r.type.startsWith('payment') || r.type === 'begin_checkout' ? inr(r.value) : 'qty ' + r.value) : '', r.path && !r.product ? `<span class="mu">${short(r.path, 40)}</span>` : ''].filter(Boolean).join(' · '),
      r.session_id ? `<a href="#" data-ls="${esc(r.session_id)}" class="xs">${esc(r.session_id.slice(0, 8))}</a>` : '', `<span class="xs">${browser(r.ua)}<br>${esc(r.ip || '')}</span>`],
    logins: (r) => [dt(r.at), r.ok ? '<span class="pill ok">Success</span>' : `<span class="pill bad">Failed</span><div class="xs bad">${esc(r.reason || '')}</div>`, nice(r.method), who(r) + (r.role ? `<div class="xs mu">${esc(r.role)}</div>` : ''), esc(r.identifier || ''), `<span class="xs">${esc(r.ip || '')}</span>`, `<span class="xs">${browser(r.ua)}</span>`],
    audit: (r) => [dt(r.at), who(r) + `<div class="xs mu">${esc(r.role || '')}</div>`, esc(r.action), `${esc(r.entity || '')} ${esc(r.entity_id || '')}`, `<span class="xs">${short(r.details, 80)}</span>`],
    whatsapp: (r) => [dt(r.at), (r.user_name ? esc(r.user_name) + '<br>' : '') + `<span class="xs">${esc(r.phone || '')}</span>`, esc(r.event), `<span class="sm">${short(r.message, 90)}</span>`, `<span class="pill ${r.status === 'sent' ? 'ok' : r.status === 'failed' ? 'bad' : 'mu'}">${esc(r.status)}</span>${r.error ? `<div class="xs bad">${esc(r.error)}</div>` : ''}`],
    requests: (r) => [dt(r.at), `<code class="xs">${esc(r.method)} ${short(r.path, 60)}</code>`, `<span class="pill ${r.status >= 500 ? 'bad' : r.status >= 400 ? 'warn' : 'ok'}">${r.status}</span>`, `${r.ms} ms`, who(r), `<span class="xs">${esc(r.ip || '')}</span>`, `<span class="xs">${browser(r.ua)}</span>`],
    errors: (r) => [dt(r.at), `<code class="xs">${esc(r.method)} ${short(r.path, 60)}</code>`, `<b class="sm bad">${esc(r.message || '')}</b><details class="xs"><summary>Stack</summary><pre style="white-space:pre-wrap">${esc(r.stack || '')}</pre></details>`],
  }[view];
  return head + filters + `<div class="card" style="overflow:auto"><table><tr>${T.map((h) => `<th>${h}</th>`).join('')}</tr>${rows.map((r) => `<tr>${cell(r).map((c) => `<td class="sm">${c}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${T.length}" class="mu">Nothing recorded yet for these filters.</td></tr>`}</table>
    <p class="xs mu">${rows.length >= 300 ? 'Showing the latest 300. Narrow the filters or download the CSV for everything.' : rows.length + ' rows'}</p></div>`;
}
function wireLogs(p) {
  const go = (np) => { const q = new URLSearchParams(Object.entries(np).filter(([, v]) => v !== '' && v != null)); location.hash = '#/admin/logs?' + q; };
  $$('[data-lv]').forEach((b) => (b.onclick = () => go({ v: b.dataset.lv })));
  $$('[data-days]').forEach((b) => (b.onclick = () => go({ v: 'overview', days: b.dataset.days })));
  $$('[data-f]').forEach((el) => { const apply = () => go({ ...p, [el.dataset.f]: el.value }); if (el.tagName === 'INPUT' && el.type !== 'date') el.onkeydown = (e) => { if (e.key === 'Enter') apply(); }; else el.onchange = apply; });
  $$('[data-lu]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); go({ v: 'events', user: a.dataset.lu }); }));
  $$('[data-ls]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); go({ v: 'events', session: a.dataset.ls }); }));
  if ($('#lclear')) $('#lclear').onclick = (e) => { e.preventDefault(); const np = { ...p }; delete np.user; delete np.session; go(np); };
  if ($('#lcsv')) $('#lcsv').onclick = async () => {
    const q = new URLSearchParams(Object.entries(p).filter(([k, v]) => k !== 'v' && v));
    const r = await fetch(`/api/admin/logs/${p.v}.csv?${q}`, { headers: { authorization: 'Bearer ' + S.token } });
    if (!r.ok) return toast('Download failed', 'bad');
    const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = `unistore-${p.v}-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
  };
}
