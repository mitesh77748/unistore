// Tests for: payment link + Auto Appy capture, page-aware & catalog-aware chatbot, Google endpoint guard.
const fs = require('fs');
const env = Object.fromEntries(fs.readFileSync(__dirname + '/../.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).trim()]));
const B = process.env.BASE || 'http://localhost:4000';
async function call(method, path, body, token, expect = 200, headers = {}) {
  const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status !== expect) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(j)}`);
  return j;
}
(async () => {
  const cust = (await call('POST', '/api/auth/login', { id: 'customer@unistore.test', password: 'Customer@123' })).token;
  const addr = (await call('GET', '/api/addresses', null, cust))[0];
  await call('POST', '/api/cart', { variantId: 22, qty: 1 }, cust);
  if (!(await call('GET', '/api/config')).cashfreeLive) {
    const off = await call('POST', '/api/checkout/place', { addressId: addr.id, paymentMethod: 'link', idempotencyKey: 'L' + Date.now() }, cust, 400);
    console.log('Pay button without Cashfree keys →', off.error);
  }
  await call('POST', '/api/payments/autoappy', { link_id: 'USL_x', link_status: 'PAID' }, null, 401, { 'x-autoappy-secret': 'wrong' });
  console.log('auto appy capture, unknown link →', await call('POST', '/api/payments/autoappy', { data: { link_id: 'USL_nope', link_status: 'PAID' } }, null, 200, { 'x-autoappy-secret': env.AUTOAPPY_SHARED_SECRET }));
  await call('POST', '/api/payments/cashfree/link-webhook', { data: { link_id: 'x', link_status: 'PAID' } }, null, 401);
  await call('POST', '/api/auth/google', { credential: 'a.b.c' }, null, 400);
  const ask = async (message, page) => (await call('POST', '/api/chat', { message, page }, cust)).text.replace(/\n/g, ' | ');
  console.log('\nCHAT');
  console.log('[product: tee, selected L/Black] which page am I on? →', await ask('which page am i on?', { type: 'product', slug: 'classic-cotton-crew-neck-t-shirt', variantId: 3 }));
  console.log('[product: tee, selected L/Black] is this in stock? →', await ask('is this in stock?', { type: 'product', slug: 'classic-cotton-crew-neck-t-shirt', variantId: 3 }));
  console.log('[product: tee] price of the nova phone? →', await ask('what is the price of the nova phone?', { type: 'product', slug: 'classic-cotton-crew-neck-t-shirt' }));
  console.log('[product: BassPro] compare with BeatBuds →', await ask('compare this with beatbuds', { type: 'product', slug: 'basspro-anc-wireless-headphones' }));
  console.log('[home] laptops under 60000 →', await ask('show me laptops under 60000', { type: 'home' }));
  console.log('[home] what categories →', await ask('what categories do you sell?', { type: 'home' }));
  const s = await call('GET', '/api/products?cat=audio');
  console.log('[category audio] cheapest of these →', await ask('which is the cheapest of these?', { type: 'category', slug: 'audio', visible: s.items.map((x) => x.slug) }));
  console.log('[home] warranty of air fryer →', await ask('warranty of the air fryer', { type: 'home' }));
  const ctx = await call('POST', '/api/chat/context', { page: { type: 'product', slug: 'classic-cotton-crew-neck-t-shirt' } });
  console.log('\nAI context lines:', ctx.text.split('\n').length, '(open page + every product)');
  console.log('\nALL OK');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
