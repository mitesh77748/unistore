// Store-wide pages and tools every online shop has: About / Contact / policies / grievance officer, order tracking
// without login, newsletter, cookie & data notice, GST invoices, account security & privacy, admin store settings, page titles.
S.store = {};
const storeName = () => S.store.store_name || 'UniStore';
const val = (k, fallback = '') => esc(S.store[k] || fallback);
const contactLine = () => [S.store.support_email && `<a href="mailto:${val('support_email')}">${val('support_email')}</a>`, S.store.support_phone && `<a href="https://wa.me/${esc(String(S.store.support_phone).replace(/\D/g, ''))}">${val('support_phone')}</a> (WhatsApp)`].filter(Boolean).join(' · ') || '<a href="#/account?tab=support">Raise a support ticket</a>';
const legalName = () => val('legal_name', storeName());
const updated = '1 December 2026';

async function loadStore() {
  try { S.store = await GET('/store/info'); } catch { S.store = {}; }
  renderFooter();
  consentBanner();
}

// ---------- footer ----------
function renderFooter() {
  const f = $('footer .wrap');
  if (!f) return;
  const soc = [['social_instagram', 'Instagram'], ['social_facebook', 'Facebook'], ['social_youtube', 'YouTube'], ['social_x', 'X']].filter(([k]) => S.store[k]);
  f.innerHTML = `<div class="foot-news"><div><b>Get offers and new arrivals first</b><span class="sm">Join our email list. One or two emails a month, unsubscribe any time.</span></div>
      <form id="newsF" class="row"><input type="email" id="newsE" placeholder="Your email address" required autocomplete="email"><button class="btn-p">Subscribe</button></form></div>
    <div class="grid g5">
    <div><div class="logo"><span class="mk">U</span>Uni<span>Store</span></div><p>One store for everything: fashion, electronics, home, grocery, books, digital products and services, delivered across India.</p>
      ${soc.length ? `<div class="row sm">${soc.map(([k, l]) => `<a href="${val(k)}" target="_blank" rel="noopener">${l}</a>`).join('')}</div>` : ''}</div>
    <div class="col sm"><b>Help</b><a href="#/track">Track your order</a><a href="#/policy/returns">Returns &amp; refunds</a><a href="#/policy/cancellation">Cancellation</a><a href="#/policy/shipping">Shipping &amp; delivery</a><a href="#/help">FAQ</a><a href="#/contact">Contact us</a></div>
    <div class="col sm"><b>Company</b><a href="#/about">About us</a><a href="#/policy/terms">Terms of use</a><a href="#/policy/privacy">Privacy policy</a><a href="#/policy/grievance">Grievance redressal</a><a href="#" id="cookieSet">Cookie settings</a></div>
    <div class="col sm"><b>Shop</b>${(S.cats || []).slice(0, 6).map((c) => `<a href="#/c/${c.slug}">${esc(c.name)}</a>`).join('')}</div>
    <div class="col sm"><b>Sell with us</b><a href="#" onclick="openLogin(null,'seller');return false">Become a seller</a><a href="#/seller">Seller dashboard</a><b class="mt">Order updates</b><span class="mu">Every step on WhatsApp</span></div>
    </div>
    <div class="foot-legal xs">${legalName()}${S.store.address ? ' · ' + val('address') : ''}${S.store.gstin ? ' · GSTIN ' + val('gstin') : ''}${S.store.cin ? ' · ' + val('cin') : ''}${S.store.support_email || S.store.support_phone ? ' · ' + contactLine() : ''}</div>
    <div class="foot2"><span>100% secure payments by Cashfree</span><span class="paylogos"><span>UPI</span> <span>VISA</span> <span>MASTERCARD</span> <span>RUPAY</span> <span>NET BANKING</span> <span>COD</span></span><span class="sp"></span><span>© ${new Date().getFullYear()} ${legalName()}</span></div>`;
  $('#newsF').onsubmit = async (e) => {
    e.preventDefault();
    try { await POST('/store/newsletter', { email: $('#newsE').value }); $('#newsF').innerHTML = `<span class="ok b">${ic('check', 16)} Subscribed. Thank you!</span>`; } catch (er) { toast(er.message, 'bad'); }
  };
  $('#cookieSet').onclick = (e) => { e.preventDefault(); consentBanner(true); };
}

// ---------- cookie / data notice (India DPDP Act 2023) ----------
function consentBanner(force) {
  if (!force && localStorage.getItem('us_consent')) return;
  $$('.consent').forEach((x) => x.remove());
  const d = document.createElement('div');
  d.className = 'consent';
  d.innerHTML = `<div><b>Your privacy</b><p class="sm">We use essential storage to keep you signed in and remember your bag. With your permission we also record how you use the store (pages and searches) to improve it. We never sell your data. <a href="#/policy/privacy">Privacy policy</a></p></div>
    <div class="row"><button class="btn-s" data-c="essential">Essential only</button><button class="btn-p" data-c="all">Accept all</button></div>`;
  document.body.appendChild(d);
  $$('[data-c]', d).forEach((b) => (b.onclick = () => { localStorage.setItem('us_consent', b.dataset.c); d.remove(); toast(b.dataset.c === 'all' ? 'Thanks! Preferences saved.' : 'Only essential storage will be used.', 'ok'); }));
}

// ---------- policy pages ----------
function returnTable() {
  const leaf = [];
  const walk = (cs, top) => cs.forEach((c) => { if (c.children && c.children.length) walk(c.children, top || c.name); else leaf.push({ top: top || c.name, name: c.name, days: c.return_days, type: c.product_type }); });
  walk(S.cats || []);
  const byTop = {};
  leaf.forEach((l) => { const k = l.top; (byTop[k] = byTop[k] || []).push(l); });
  return `<table><tr><th>Category</th><th>Return window</th></tr>${Object.entries(byTop).map(([top, ls]) => {
    const days = [...new Set(ls.map((l) => (l.type !== 'physical' || !l.days ? 0 : l.days)))];
    return `<tr><td>${esc(top)}</td><td>${days.length === 1 ? (days[0] ? days[0] + ' days from delivery' : 'Not returnable (replacement if damaged or wrong)') : ls.map((l) => `${esc(l.name)}: ${l.type !== 'physical' || !l.days ? 'not returnable' : l.days + ' days'}`).join('<br>')}</td></tr>`;
  }).join('')}</table>`;
}
const POLICIES = {
  returns: () => ['Returns & refunds', `
    <p>We want you to love what you buy. If something isn't right, you can return or exchange it within the window for its category, counted from the day it is delivered.</p>
    ${returnTable()}
    <h3>Conditions</h3><ul><li>Items must be unused, with original tags, packaging, accessories, manuals and free gifts.</li><li>Innerwear, cosmetics once opened, grocery, perishable items, digital products and services cannot be returned, but you get a replacement or refund if they arrive damaged, defective, expired or wrong.</li><li>Report damaged, defective or wrong items within 48 hours of delivery, with a photo.</li><li>Electronics are checked at pickup (serial number, condition). Brand warranty claims go to the brand's service centre.</li></ul>
    <h3>How to return</h3><ol><li>Go to <a href="#/orders">My orders</a>, open the order and choose <b>Return / exchange</b> on the item.</li><li>Pick a reason and refund method. We schedule a free pickup from your address, usually within 1–2 days.</li><li>The pickup partner checks the item. Updates come on WhatsApp at every step.</li></ol>
    <h3>Refunds</h3><ul><li><b>Prepaid orders:</b> refunded to the original payment method within 5–7 working days after pickup (UPI is often faster), or instantly to your UniStore wallet if you choose.</li><li><b>Cash on delivery:</b> refunded to your UniStore wallet instantly, or to your bank account / UPI within 5–7 working days.</li><li>Delivery and COD fees are refunded when the return is because of our or the seller's mistake.</li><li>Coupon discounts are adjusted in the refund amount.</li></ul>
    <p>Questions? ${contactLine()}</p>`],
  cancellation: () => ['Cancellation policy', `
    <ul><li>You can cancel any package from <a href="#/orders">My orders</a> until it is shipped, at no cost.</li><li>Once shipped, you can refuse the delivery or return it after delivery (see <a href="#/policy/returns">Returns</a>).</li>
    <li>Prepaid amounts for cancelled items are refunded automatically to the original payment method within 5–7 working days, or instantly to your wallet.</li>
    <li>Unpaid online orders are cancelled automatically after 15 minutes and the items released.</li>
    <li>We or the seller may cancel an order if an item is out of stock, priced wrongly because of a clear error, the address can't be served, or the order looks fraudulent. You get a full refund and a WhatsApp message with the reason.</li>
    <li>Services can be cancelled free up to 24 hours before the booked slot.</li></ul>`],
  shipping: () => ['Shipping & delivery', `
    <ul><li><b>Delivery charges:</b> free on orders above ₹${S.config.freeDeliveryAbove || 499}; a small fee below that, shown in your bag before you pay.</li>
    <li><b>Where we deliver:</b> every PIN code in India.</li>
    <li><b>Delivery time:</b> the seller's handling time plus courier days, by distance from the seller to your pincode: about 1 day in the same city, 2 in the same state, 3–5 across India, and 2 days more for the North-East, Jammu &amp; Kashmir, Ladakh and the islands. You see the exact date on every product page when you enter your pincode. Orders placed after 2 PM ship the next working day.</li>
    <li><b>Cash on delivery</b> is available on most pincodes for orders up to ₹10,000 (not for Army Post Office addresses or the Andaman &amp; Nicobar and Lakshadweep islands). Digital products and services are prepaid.</li>
    <li><b>Tracking:</b> every update (packed, shipped, out for delivery, delivered) comes on WhatsApp. You can also <a href="#/track">track your order</a> without logging in.</li>
    <li><b>Delivery OTP:</b> share the delivery code shown in your order only when you receive the package.</li>
    <li><b>Failed delivery:</b> we try up to 3 times. If we can't deliver, the order returns to the seller and prepaid amounts are refunded.</li>
    <li><b>Digital products</b> are delivered instantly as a download link on WhatsApp and in your order.</li>
    <li>We deliver across India only.</li></ul>`],
  privacy: () => ['Privacy policy', `
    <p>${legalName()} ("we") runs ${storeName()}. This policy explains what personal data we collect, why, and your rights under India's Digital Personal Data Protection Act, 2023.</p>
    <h3>What we collect</h3><ul><li><b>Account:</b> name, mobile number, email, password (stored only as a secure hash), Google account id if you sign in with Google.</li><li><b>Orders:</b> delivery addresses, items, payments (payments are processed by Cashfree; we never see or store your card or UPI PIN), returns and refunds.</li><li><b>Messages:</b> WhatsApp order updates we send, support tickets and chat with our assistant.</li><li><b>Usage:</b> pages and products viewed, searches, cart activity, device and browser type, IP address and sign-in history, to keep your account safe and improve the store. Page analytics are recorded only if you choose "Accept all".</li></ul>
    <h3>Why we use it</h3><ul><li>To deliver orders, process payments, returns and refunds, and send order updates on WhatsApp.</li><li>To keep accounts secure and prevent fraud.</li><li>To show recommendations and, if you allow it, offers. You can stop offer messages any time in <a href="#/account?tab=privacy">My account</a> or by replying STOP.</li><li>To meet legal duties such as GST invoices and tax records.</li></ul>
    <h3>Who we share it with</h3><p>Only with those who help us serve you: the seller of your item, delivery partners (name, phone, address), Cashfree for payments, Meta WhatsApp and Auto Appy to send messages, Google for sign-in, and authorities when the law requires. We do not sell your data.</p>
    <h3>How long we keep it</h3><p>Account data while your account is active. Orders and invoices for 8 years as tax law requires. API logs 90 days, activity and sign-in history about 13 months.</p>
    <h3>Your rights</h3><ul><li>See and download your data: <a href="#/account?tab=privacy">My account → Privacy</a>.</li><li>Correct your details in <a href="#/account">My account</a>.</li><li>Delete your account from the same page. Order records stay for tax law, without your contact details.</li><li>Withdraw consent for analytics: <a href="#" onclick="consentBanner(true);return false">Cookie settings</a>.</li><li>Complain to our grievance officer (below), and if not resolved, to the Data Protection Board of India.</li></ul>
    <h3>Contact</h3><p>${S.store.dpo_email ? `Privacy questions: <a href="mailto:${val('dpo_email')}">${val('dpo_email')}</a>. ` : ''}Grievance officer: ${val('grievance_name', 'see Grievance redressal')}${S.store.grievance_email ? `, <a href="mailto:${val('grievance_email')}">${val('grievance_email')}</a>` : ''}.</p>`],
  terms: () => ['Terms of use', `
    <p>These terms apply when you use ${storeName()}, run by ${legalName()}${S.store.address ? ', ' + val('address') : ''}. By using the store you agree to them.</p>
    <h3>Marketplace</h3><p>${storeName()} is a marketplace. Products are sold by independent sellers named on each product page; the seller is responsible for the product, its description, warranty and invoice details. We host the listings, take payments and arrange delivery, returns and support.</p>
    <h3>Your account</h3><ul><li>You must be 18 or older, or use the store under a parent's supervision.</li><li>Keep your password and login codes private. You are responsible for activity on your account.</li><li>One account per person. We may suspend accounts used for fraud, abuse of offers, or reselling.</li></ul>
    <h3>Prices and orders</h3><ul><li>Prices are in Indian Rupees and include GST. Delivery and COD fees are shown before you pay.</li><li>An order is confirmed when we send the confirmation. We may cancel orders affected by stock problems or obvious pricing errors, with a full refund.</li><li>Coupons and UniPoints follow the terms shown with them and can't be exchanged for cash.</li></ul>
    <h3>Reviews and content</h3><p>Reviews must be honest and about the product. We remove fake, abusive or paid reviews.</p>
    <h3>Liability</h3><p>We are not liable for indirect losses. Our liability for any order is limited to the amount you paid for it. Nothing here limits your rights under the Consumer Protection Act, 2019.</p>
    <h3>Disputes</h3><p>Contact support or our <a href="#/policy/grievance">grievance officer</a> first. These terms are governed by Indian law${S.store.state ? `; courts in ${val('state')} have jurisdiction` : ''}.</p>`],
  grievance: () => ['Grievance redressal', `
    <p>As required by the Consumer Protection (E-Commerce) Rules, 2020 and the IT Rules, 2021, you can contact our grievance officer about any complaint.</p>
    <div class="card"><b>${val('grievance_name', 'Grievance officer')}</b>${S.store.grievance_designation ? `<div class="sm mu">${val('grievance_designation')}</div>` : ''}
      <div class="mt">${S.store.grievance_email ? `Email: <a href="mailto:${val('grievance_email')}">${val('grievance_email')}</a><br>` : ''}${S.store.grievance_phone ? `Phone: ${val('grievance_phone')}<br>` : ''}${S.store.address ? `Address: ${val('address')}` : ''}</div>
      <div class="sm mu mt">Hours: ${val('support_hours', 'Mon–Sat, 9 AM – 8 PM')}</div></div>
    <ul><li>We acknowledge every complaint within 48 hours and resolve it within one month.</li><li>Please include your order number and a short description.</li><li>For faster help with an order, <a href="#/account?tab=support">raise a ticket</a>.</li><li>If you're not satisfied, you can approach the National Consumer Helpline (1915 or consumerhelpline.gov.in).</li></ul>`],
};
on(/^\/policy\/(\w+)$/, async (m) => {
  const p = POLICIES[m[1]];
  if (!p) { app().innerHTML = '<div class="card c"><h2>Page not found</h2><a href="#/">Go home</a></div>'; return; }
  const [title, html] = p();
  app().innerHTML = `<div class="doc card"><div class="crumbs xs"><a href="#/">Home</a> › ${esc(title)}</div><h1>${esc(title)}</h1><p class="xs mu">Last updated ${updated}</p>${html}
    <div class="docnav sm">${Object.keys(POLICIES).filter((k) => k !== m[1]).map((k) => `<a href="#/policy/${k}">${esc(POLICIES[k]()[0])}</a>`).join('')}</div></div>`;
});
on(/^\/about$/, async () => {
  app().innerHTML = `<div class="doc card"><h1>About ${storeName()}</h1>
    <p>${storeName()} is one store for everything you need: fashion, electronics, home and kitchen, grocery, beauty, books, sports, toys, digital products and home services, from trusted sellers across India.</p>
    <div class="grid g3 mt">${[['shield', 'Genuine products', 'Every seller is verified (KYC and GSTIN) and every listing is checked before it goes live.'], ['return', 'Easy returns', 'Free pickup from your door and quick refunds, to your bank or instantly to your wallet.'], ['whatsapp', 'Updates on WhatsApp', 'Know exactly where your order is, from confirmation to delivery.']]
      .map(([i, t, d]) => `<div class="card">${ic(i, 26)}<h3>${t}</h3><p class="sm">${d}</p></div>`).join('')}</div>
    <h3>Sell on ${storeName()}</h3><p>Reach customers across India with free listing, fast payouts and delivery handled for you. <a href="#" onclick="openLogin(null,'seller');return false">Become a seller</a>.</p>
    ${S.store.legal_name ? `<p class="sm mu">${legalName()}${S.store.address ? ', ' + val('address') : ''}${S.store.gstin ? ' · GSTIN ' + val('gstin') : ''}</p>` : ''}</div>`;
});
on(/^\/contact$/, async () => {
  app().innerHTML = `<div class="doc card"><h1>Contact us</h1><p>We're here ${val('support_hours', 'Mon–Sat, 9 AM – 8 PM')}.</p>
    <div class="grid g3 mt">
      <div class="card">${ic('box', 24)}<h3>Order help</h3><p class="sm">Track, cancel, return or get help with an order.</p><a class="btn-s" href="#/orders">My orders</a></div>
      <div class="card">${ic('chat', 24)}<h3>Support ticket</h3><p class="sm">Write to us and get a reply here and on WhatsApp.</p><button class="btn-s" onclick="S.user?ticketForm(null):openLogin()">Raise a ticket</button></div>
      <div class="card">${ic('whatsapp', 24)}<h3>Email / WhatsApp</h3><p class="sm">${contactLine()}</p></div></div>
    <p class="mt">Complaints: <a href="#/policy/grievance">Grievance officer</a>${S.store.address ? `<br>Registered office: ${legalName()}, ${val('address')}` : ''}</p></div>`;
});

// ---------- order tracking without login ----------
on(/^\/track$/, async (m, p) => {
  app().innerHTML = `<div class="doc card" style="max-width:640px"><h1>Track your order</h1><p class="sm mu">No login needed. Use the order number from your WhatsApp message.</p>
    <form id="trF" class="grid g2"><div><label>Order number</label><input id="trO" inputmode="numeric" placeholder="e.g. 1042" value="${esc(p.order || '')}" required></div>
      <div><label>Mobile number used for the order</label><input id="trP" inputmode="numeric" maxlength="10" placeholder="10-digit mobile" required></div>
      <button class="btn-p">Track</button></form><div id="trR" class="mt"></div>
    ${S.user ? '<p class="sm mt">You are logged in: see everything in <a href="#/orders">My orders</a>.</p>' : ''}</div>`;
  $('#trF').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const o = await POST('/store/track-order', { orderId: $('#trO').value, phone: $('#trP').value });
      $('#trR').innerHTML = `<div class="card"><div class="row"><b class="sp">Order #${o.id}</b><span class="pill">${nice(o.status)}</span></div>
        <div class="sm mu">Placed ${dt(o.placed)} · ${inr(o.total)} · ${esc(String(o.payment || '').toUpperCase())} · to ${esc(o.city || '')} ${esc(o.pincode || '')}</div>
        ${o.shipments.map((s) => `<div class="mt"><b>${nice(s.status)}</b> ${s.delivered_at ? '· delivered ' + dt(s.delivered_at) : s.expected_at ? '· expected by ' + dd(s.expected_at) : ''}${s.courier ? ` · ${esc(s.courier)} ${esc(s.awb || '')}` : ''}
          <div class="sm">${s.items.map((i) => `${esc(i.title)} × ${i.qty}`).join(', ')}</div></div>`).join('')}
        <h3 class="mt">History</h3>${o.history.map((h) => `<div class="sm">${nice(h.status)} · ${dt(h.at)}</div>`).join('')}</div>`;
    } catch (er) { $('#trR').innerHTML = `<div class="note bad">${esc(er.message)}</div>`; }
  };
});

// ---------- GST invoice ----------
async function openInvoice(orderId) {
  const w = window.open('', '_blank');
  let d;
  try { d = await GET('/store/invoice/' + orderId); } catch (e) { if (w) w.close(); return toast(e.message, 'bad'); }
  const f = (n) => Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const taxCols = d.intra ? '<th>CGST</th><th>SGST</th>' : '<th>IGST</th>';
  const taxCells = (i) => (d.intra ? `<td>${i.rate / 2}%<br>${f(i.tax / 2)}</td><td>${i.rate / 2}%<br>${f(i.tax / 2)}</td>` : `<td>${i.rate}%<br>${f(i.tax)}</td>`);
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Invoice ${esc(d.no)}</title><style>
    body{font:13px/1.45 Arial,sans-serif;color:#111;margin:28px;max-width:900px}h1{font-size:20px;margin:0}table{width:100%;border-collapse:collapse;margin-top:14px}
    th,td{border:1px solid #ccc;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f4f4f4;font-size:12px}.r{text-align:right}.g{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:14px}
    .box{border:1px solid #ccc;padding:10px}.mu{color:#666}.warn{background:#fff4e5;border:1px solid #f0b46c;padding:8px;margin-bottom:12px}@media print{.np{display:none}body{margin:10mm}}</style></head><body>
    ${d.missing.length ? `<div class="warn np">Some business details are missing in Admin → Store settings: ${esc(d.missing.join(', '))}.</div>` : ''}
    <div class="np" style="text-align:right"><button onclick="print()">Print / Save as PDF</button></div>
    <div style="display:flex;justify-content:space-between;align-items:flex-start"><div><h1>Tax Invoice</h1><div class="mu">Original for recipient</div></div>
      <div class="r"><b>${esc(d.store.legal || d.store.name)}</b><br>${esc(d.store.address || '')}<br>${d.store.gstin ? 'GSTIN: ' + esc(d.store.gstin) + '<br>' : ''}${d.store.pan ? 'PAN: ' + esc(d.store.pan) + '<br>' : ''}${esc([d.store.email, d.store.phone].filter(Boolean).join(' · '))}</div></div>
    <div class="g"><div class="box"><b>Invoice no.</b> ${esc(d.no)}<br><b>Invoice date</b> ${new Date(d.date).toLocaleDateString('en-IN')}<br><b>Order no.</b> #${d.order.id} · ${new Date(d.order.at).toLocaleDateString('en-IN')}<br><b>Payment</b> ${esc(String(d.order.payment || '').toUpperCase())} (${esc(d.order.paid)})</div>
      <div class="box"><b>Bill / ship to</b><br>${esc(d.buyer.name || '')}<br>${esc(d.buyer.line1 || '')}<br>${esc([d.buyer.city, d.buyer.state, d.buyer.pincode].filter(Boolean).join(', '))}<br>${esc(d.buyer.phone || '')}<br><b>Place of supply</b> ${esc(d.placeOfSupply || '—')}</div></div>
    <table><tr><th>#</th><th>Item</th><th>HSN</th><th class="r">Qty</th><th class="r">Unit price</th><th class="r">Taxable value</th>${taxCols}<th class="r">Total</th></tr>
      ${d.items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.title)}${i.options ? `<div class="mu">${esc(i.options)}</div>` : ''}<div class="mu">Sold by ${esc(i.seller || '')}${i.seller_gstin ? ' · GSTIN ' + esc(i.seller_gstin) : ''}</div>${i.ret ? `<div class="mu">Return: ${esc(i.ret)}</div>` : ''}</td><td>${esc(i.hsn || '—')}</td><td class="r">${i.qty}</td><td class="r">${f(i.price)}</td><td class="r">${f(i.taxable)}</td>${taxCells(i)}<td class="r">${f(i.gross)}</td></tr>`).join('')}
      <tr><td colspan="5" class="r"><b>Items total</b></td><td class="r"><b>${f(d.taxable)}</b></td>${d.intra ? `<td>${f(d.tax / 2)}</td><td>${f(d.tax / 2)}</td>` : `<td>${f(d.tax)}</td>`}<td class="r"><b>${f(d.gross)}</b></td></tr></table>
    <table style="width:360px;margin-left:auto">${d.charges.map(([l, a]) => `<tr><td>${esc(l)}</td><td class="r">${f(a)}</td></tr>`).join('')}${d.less.map(([l, a]) => `<tr><td>Less: ${esc(l)}</td><td class="r">− ${f(a)}</td></tr>`).join('')}
      <tr><th>Amount payable (₹)</th><th class="r">${f(d.total)}</th></tr></table>
    <p class="mu">Prices include GST. Tax is not payable on reverse charge. This is a computer-generated invoice and needs no signature.</p></body></html>`;
  if (w) { w.document.write(html); w.document.close(); }
  else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' })); a.download = `invoice-${orderId}.html`; a.click(); }
}

// ---------- account: security & privacy tabs ----------
async function accountTab(tab, me) {
  if (tab === 'security') {
    const s = await GET('/auth/me/security');
    const needCur = s.hasPassword && !s.otpRecently;
    return `<h3>${s.hasPassword ? 'Change password' : 'Set a password'}</h3>
      ${!s.hasPassword ? '<p class="sm mu">You sign in with a WhatsApp code' + (s.google ? ' or Google' : '') + '. Add a password to also sign in with your email or mobile and password.</p>' : s.otpRecently ? '<p class="sm ok">You signed in with a WhatsApp code just now, so you can set a new password without the old one.</p>' : '<p class="sm mu">Forgot it? Log out, sign in with a WhatsApp code, then come back here within 15 minutes.</p>'}
      <div style="max-width:380px">${needCur ? '<label>Current password</label><input type="password" id="pw0" autocomplete="current-password">' : ''}
        <label>New password</label><input type="password" id="pw1" autocomplete="new-password"><div class="xs mu">At least 8 characters, with letters and numbers</div>
        <label>Confirm new password</label><input type="password" id="pw2" autocomplete="new-password"><div class="ferr" id="pwE"></div>
        <button class="btn-p mt" id="pwS">${s.hasPassword ? 'Change password' : 'Set password'}</button></div>
      <h3 class="mt">Recent sign-ins</h3><p class="xs mu">If you don't recognise one, change your password and contact support.</p>
      <table><tr><th>When</th><th>How</th><th>Result</th><th>Device</th></tr>${s.recent.map((x) => `<tr><td class="sm">${dt(x.at)}</td><td class="sm">${nice(x.method)}</td><td>${x.ok ? '<span class="pill ok">Success</span>' : `<span class="pill bad">Failed</span>`}</td><td class="xs">${esc(typeof browser === 'function' ? browser(x.ua) : '')} ${esc(x.ip || '')}</td></tr>`).join('') || '<tr><td colspan="4" class="mu">None yet</td></tr>'}</table>`;
  }
  if (tab === 'privacy') {
    return `<h3>Messages</h3><label class="opt"><input type="checkbox" id="pvMk" style="width:auto" ${me.user.marketing_opt_out ? 'checked' : ''}> Stop offer messages on WhatsApp (order updates still come)</label>
      <label class="opt"><input type="checkbox" id="pvAn" style="width:auto" ${localStorage.getItem('us_consent') === 'essential' ? '' : 'checked'}> Let ${storeName()} record pages and searches on this device to improve the store</label>
      <h3 class="mt">Your data</h3><p class="sm">Download a copy of everything we hold about you: profile, addresses, orders, returns, reviews, messages and sign-ins.</p>
      <button class="btn-s" id="pvDl">${ic('download', 16)} Download my data</button>
      <h3 class="mt bad">Delete account</h3><p class="sm">This removes your name, contact details, addresses, bag, wishlist and saved preferences, and you won't be able to sign in. Orders and invoices are kept for 8 years as tax law requires, without your contact details. This can't be undone.</p>
      <button class="btn-s btn-r" id="pvDel">Delete my account</button>
      <p class="xs mu mt">Read our <a href="#/policy/privacy">privacy policy</a>.</p>`;
  }
  return '';
}
function wireAccountTab(tab) {
  if (tab === 'security' && $('#pwS')) $('#pwS').onclick = () => {
    const e = $('#pwE'); e.textContent = '';
    if ($('#pw1').value !== $('#pw2').value) { e.textContent = "The two passwords don't match"; return; }
    busy($('#pwS'), async () => { await POST('/auth/password', { current: $('#pw0') ? $('#pw0').value : '', next: $('#pw1').value }); toast('Password saved', 'ok'); route(); }, e);
  };
  if (tab === 'privacy') {
    $('#pvMk').onchange = async () => { await PATCH('/auth/me', { marketing_opt_out: $('#pvMk').checked }); toast('Saved', 'ok'); };
    $('#pvAn').onchange = () => { localStorage.setItem('us_consent', $('#pvAn').checked ? 'all' : 'essential'); toast('Saved', 'ok'); };
    $('#pvDl').onclick = async () => {
      const r = await fetch('/api/auth/me/export', { headers: { authorization: 'Bearer ' + S.token } });
      if (!r.ok) return toast('Download failed', 'bad');
      const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = `my-${storeName().toLowerCase()}-data.json`; a.click();
    };
    $('#pvDel').onclick = () => {
      const mm = modal(`<h3>Delete your account?</h3><p class="sm">This can't be undone. Type <b>DELETE</b> to confirm.</p><input id="dc" autocomplete="off">
        <div id="dw"></div><div class="ferr" id="de"></div><button class="btn-r w100 mt" id="dgo">Delete my account</button>`);
      let forfeit = false;
      $('#dgo', mm).onclick = () => busy($('#dgo', mm), async () => {
        try { await POST('/auth/me/delete', { confirm: $('#dc', mm).value.trim(), forfeitWallet: forfeit }); }
        catch (er) {
          if (er.data && er.data.wallet && !forfeit) { forfeit = true; $('#dw', mm).innerHTML = `<label class="opt"><input type="checkbox" checked disabled style="width:auto"> I give up my wallet balance of ${inr(er.data.wallet)}</label>`; }
          throw er;
        }
        mm.remove(); toast('Your account was deleted', 'ok'); logout();
      }, $('#de', mm));
    };
  }
}

// ---------- admin: store settings ----------
async function adminStoreSettings() {
  const d = await GET('/admin/store/settings');
  const groups = [['Business details (shown in the footer, policies and invoices)', ['store_name', 'legal_name', 'address', 'state', 'gstin', 'pan', 'cin', 'invoice_prefix']],
    ['Customer support', ['support_email', 'support_phone', 'support_hours', 'dpo_email']],
    ['Grievance officer (required by the E-Commerce Rules 2020)', ['grievance_name', 'grievance_designation', 'grievance_email', 'grievance_phone']],
    ['Social links', ['social_instagram', 'social_facebook', 'social_youtube', 'social_x']]];
  return `<h1>Store settings</h1>
    ${d.missing.length ? `<div class="note warn">Indian e-commerce rules require your real details to be shown to customers. Missing or still a sample value: <b>${esc(d.missing.join(', '))}</b>.</div>` : '<div class="note ok">All required business details are filled in.</div>'}
    ${groups.map(([t, ks]) => `<div class="card mb"><h3>${t}</h3><div class="grid g2">${ks.map((k) => `<div><label>${esc(d.fields[k])}${d.required.includes(k) ? ' *' : ''}</label>${k === 'address' ? `<textarea data-set="${k}" rows="2">${esc(d.values[k] || '')}</textarea>` : `<input data-set="${k}" value="${esc(d.values[k] || '')}">`}</div>`).join('')}</div></div>`).join('')}
    <button class="btn-p mb" id="setSave">Save settings</button><div class="ferr" id="setErr"></div>
    <div class="grid g2"><div class="card"><h3>Database backups</h3><p class="sm mu">A copy of the whole store database is saved every day in <code>backup/auto</code> (last 14 days kept). Copy them to another drive or cloud storage now and then.</p>
      <button class="btn-s" id="bkNow">Back up now</button><table class="mt"><tr><th>File</th><th>Size</th></tr>${d.backups.map((b) => `<tr><td class="sm">${esc(b.name)}</td><td class="sm">${(b.bytes / 1048576).toFixed(1)} MB</td></tr>`).join('') || '<tr><td colspan="2" class="mu">None yet</td></tr>'}</table></div>
    <div class="card"><h3>Newsletter</h3><p><b>${d.subscribers}</b> subscribers from the footer sign-up.</p><button class="btn-s" id="nlCsv">Download list (CSV)</button>
      <h3 class="mt">Store pages</h3><p class="sm"><a href="#/about">About</a> · <a href="#/contact">Contact</a> · <a href="#/policy/returns">Returns</a> · <a href="#/policy/shipping">Shipping</a> · <a href="#/policy/privacy">Privacy</a> · <a href="#/policy/terms">Terms</a> · <a href="#/policy/grievance">Grievance</a> · <a href="#/track">Track order</a></p>
      <p class="xs mu">The policy pages are written for an Indian marketplace and fill in your details automatically. Have a lawyer review them before launch.</p></div></div>`;
}
function wireAdminStoreSettings() {
  $('#setSave').onclick = () => busy($('#setSave'), async () => {
    const b = {}; $$('[data-set]').forEach((el) => (b[el.dataset.set] = el.value));
    const r = await PUT('/admin/store/settings', b); await loadStore(); toast(r.missing.length ? 'Saved. Still missing: ' + r.missing.join(', ') : 'Saved', r.missing.length ? '' : 'ok'); route();
  }, $('#setErr'));
  $('#bkNow').onclick = () => busy($('#bkNow'), async () => { const b = await POST('/admin/store/backup'); toast('Backup saved: ' + b.file, 'ok'); route(); });
  $('#nlCsv').onclick = async () => { const r = await fetch('/api/admin/store/newsletter.csv', { headers: { authorization: 'Bearer ' + S.token } }); const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = 'newsletter.csv'; a.click(); };
}

// ---------- page title & description for every page ----------
const metaDesc = document.querySelector('meta[name="description"]');
const baseDesc = metaDesc ? metaDesc.content : '';
let titleT;
new MutationObserver(() => {
  clearTimeout(titleT);
  titleT = setTimeout(() => {
    const h = $('#app h1'), name = storeName();
    const path = location.hash.slice(1) || '/';
    document.title = path === '/' || !h ? `${name} – Everything, delivered` : `${h.textContent.trim()} | ${name}`;
    if (metaDesc) { const p = $('#app .doc p, #app .pdesc, #app p'); metaDesc.content = path === '/' || !p ? baseDesc : p.textContent.trim().slice(0, 155); }
  }, 120);
}).observe($('#app'), { childList: true, subtree: false });

loadStore();
