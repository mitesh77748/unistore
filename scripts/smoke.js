// End-to-end API check: search → login → cart → checkout (COD; online needs Cashfree keys, never a dummy page) → seller ships → delivery with OTP → review/feedback → return.
const B = process.env.BASE || 'http://localhost:4000';
let ok = 0;
async function call(method, path, body, token, expect = 200) {
  const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status !== expect) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(j)}`);
  ok++; return j;
}
const login = async (id, pw) => (await call('POST', '/api/auth/login', { id, password: pw })).token;
(async () => {
  const s = await call('GET', '/api/products?q=tshirt&sort=price_asc');
  console.log('search tshirt →', s.total, s.items.map((i) => i.title));
  const typo = await call('GET', '/api/products?q=hedphones');
  console.log('typo "hedphones" →', typo.corrected, typo.items.length);
  const cat = await call('GET', '/api/products?cat=fashion&a.fabric=Cotton');
  console.log('fashion+cotton →', cat.total, Object.keys(cat.facets.brand));
  await call('POST', '/api/cart', { variantId: 1, qty: 1 }, null, 401); // guest → login popup
  const cust = await login('customer@unistore.test', 'Customer@123');
  await call('GET', '/api/seller/dashboard', null, cust, 403); // role lock
  const p = await call('GET', '/api/products/classic-cotton-crew-neck-t-shirt?pincode=400001', null, cust);
  console.log('product →', p.title, p.delivery.text, p.variants.length, 'variants');
  await call('POST', '/api/cart', { variantId: p.variants[0].id, qty: 2 }, cust);
  await call('POST', '/api/cart', { variantId: 33, qty: 1 }, cust); // another seller
  const addr = (await call('GET', '/api/addresses', null, cust))[0];
  const q = await call('POST', '/api/checkout/quote', { addressId: addr.id, coupon: 'WELCOME10', paymentMethod: 'cod' }, cust);
  console.log('quote →', { subtotal: q.subtotal, discount: q.discount, delivery: q.deliveryFee, cod: q.codFee, total: q.total, coupon: q.coupon && (q.coupon.error || 'ok') });
  const placed = await call('POST', '/api/checkout/place', { addressId: addr.id, coupon: 'WELCOME10', paymentMethod: 'cod', idempotencyKey: 'k' + Date.now() }, cust);
  const oid = placed.order.id;
  console.log('placed order', oid, placed.order.status);
  await new Promise((r) => setTimeout(r, 2500));
  let o = await call('GET', '/api/orders/' + oid, null, cust);
  console.log('after auto-confirm →', o.status, o.shipments.map((x) => x.status));
  // seller of first shipment packs and ships
  const sh = o.shipments[0];
  const sellerEmail = { 3: 'seller1', 4: 'seller2', 5: 'seller3' }[sh.seller_id] + '@unistore.test';
  const sel = await login(sellerEmail, 'Seller@123');
  await call('POST', `/api/seller/shipments/${sh.id}/status`, { status: 'packed' }, sel);
  await call('POST', `/api/seller/shipments/${sh.id}/status`, { status: 'shipped' }, sel);
  await call('POST', `/api/seller/shipments/${sh.id}/status`, { status: 'delivered' }, sel, 403);
  const dl = await login('delivery1@unistore.test', 'Delivery@123');
  const tasks = await call('GET', '/api/delivery/tasks', null, dl);
  console.log('delivery tasks →', tasks.tasks.map((t) => [t.order_id, t.status, 'collect ₹' + t.collect]));
  await call('POST', `/api/delivery/shipments/${sh.id}/status`, { status: 'out_for_delivery' }, dl);
  o = await call('GET', '/api/orders/' + oid, null, cust);
  const otp = o.shipments.find((x) => x.id === sh.id).delivery_otp;
  await call('POST', `/api/delivery/shipments/${sh.id}/status`, { status: 'delivered', otp: '0000', photo: 'x' }, dl, 400);
  await call('POST', `/api/delivery/shipments/${sh.id}/status`, { status: 'delivered', otp, photo: 'data:image/png;base64,AA' }, dl);
  // cancel the other shipment
  const other = o.shipments.find((x) => x.id !== sh.id);
  if (other) await call('POST', `/api/orders/${oid}/cancel`, { shipmentId: other.id, reason: 'Changed my mind' }, cust);
  o = await call('GET', '/api/orders/' + oid, null, cust);
  console.log('final →', o.status, o.shipments.map((x) => x.status), 'history', o.history.map((h) => h.status).join('>'));
  const item = o.shipments.find((x) => x.id === sh.id).items[0];
  console.log('review →', (await call('POST', '/api/reviews', { orderItemId: item.id, rating: 4, title: 'Nice tee', body: 'Comfortable fabric, true to size.' }, cust)).status);
  await call('POST', `/api/orders/${oid}/feedback`, { seller_rating: 5, delivery_rating: 4, nps: 9, comment: 'Quick' }, cust);
  console.log('return →', await call('POST', `/api/order-items/${item.id}/return`, { reason: 'Size / fit issue', refundMethod: 'wallet' }, cust));
  // online payment: without Cashfree keys it is refused up front (no dummy page). With keys see the Cashfree stand-in test.
  await call('POST', '/api/cart', { variantId: 20, qty: 1 }, cust);
  if (!(await call('GET', '/api/config')).cashfreeLive) {
    const off = await call('POST', '/api/checkout/place', { addressId: addr.id, paymentMethod: 'link', idempotencyKey: 'k2' + Date.now() }, cust, 400);
    console.log('pay online without keys →', off.error);
  }
  await call('POST', '/api/payments/demo', { orderId: oid, outcome: 'success' }, cust, 404); // the old dummy payment is gone
  const chat = await call('POST', '/api/chat', { message: 'is size L black available and will it reach 560001?', page: { type: 'product', slug: 'classic-cotton-crew-neck-t-shirt' } }, cust);
  console.log('chat →', chat.text);
  const chat2 = await call('POST', '/api/chat', { message: 'deliver to 560001', page: { type: 'product', slug: 'classic-cotton-crew-neck-t-shirt' } });
  console.log('chat2 →', chat2.text);
  const adm = await login('admin@unistore.test', 'Admin@123');
  console.log('jobs →', JSON.stringify(await call('POST', '/api/admin/jobs/run', {}, adm)).slice(0, 600));
  const notes = await call('GET', '/api/admin/notifications', null, adm);
  console.log('WhatsApp messages:', notes.length); notes.slice(0, 12).reverse().forEach((n) => console.log('  ', n.event, '→', n.message.slice(0, 90)));
  console.log(`\nALL OK (${ok} calls)`);
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
