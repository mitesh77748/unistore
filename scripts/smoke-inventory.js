// Tests the Auto Appy Inventory stock sync without leaving any net stock change behind.
const fs = require('fs');
const env = Object.fromEntries(fs.readFileSync(__dirname + '/../.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1).trim()]));
const B = process.env.BASE || 'http://localhost:4000';
async function call(method, path, body, headers = {}, expect = 200) {
  const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status !== expect) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(j)}`);
  return j;
}
const S = { 'x-autoappy-secret': env.AUTOAPPY_SHARED_SECRET };
const NAME = 'Classic Cotton Crew-Neck T-Shirt – S / Black', SKU = 'US-1000';
const org = { id: '36e97750-d667-4449-a20b-1e25cad3a5a4', name: 'UniStore' };
(async () => {
  const admin = { authorization: 'Bearer ' + (await call('POST', '/api/auth/login', { id: 'admin@unistore.test', password: 'Admin@123' })).token };
  const seller = { authorization: 'Bearer ' + (await call('POST', '/api/auth/login', { id: 'seller1@unistore.test', password: 'Seller@123' })).token };
  const stock = async () => (await call('GET', '/api/products/classic-cotton-crew-neck-t-shirt')).variants.find((v) => v.sku === SKU || v.id === 1);
  const before = (await stock());
  console.log('website stock before:', before.available, '(available)');
  const id = 'test-' + Date.now();
  const bill = { invoice: { id: 9001, number: 'INV/TEST/1', lines: [{ name: NAME, quantity: 2, total: 798 }, { name: 'Something not on the website', quantity: 1 }] } };
  await call('POST', '/api/inventory/event', { id, event: 'invoice.created', organisation: org, data: bill }, { 'x-autoappy-secret': 'wrong' }, 401);
  console.log('bill saved      →', JSON.stringify(await call('POST', '/api/inventory/event', { id, event: 'invoice.created', organisation: org, data: bill }, S)));
  console.log('  stock now:', (await stock()).available);
  console.log('same id again   →', JSON.stringify(await call('POST', '/api/inventory/event', { id, event: 'invoice.created', data: bill }, S)));
  // Auto Appy may send data as a JSON string inside { payload }
  console.log('bill cancelled  →', JSON.stringify(await call('POST', '/api/inventory/event', { payload: JSON.stringify({ id: id + 'c', event: 'invoice.cancelled', data: bill }) }, S)));
  console.log('  stock now:', (await stock()).available);
  const cur = before.available + 0;
  console.log('stock.low (SKU) →', JSON.stringify(await call('POST', '/api/inventory/event', { id: id + 'l', event: 'stock.low', data: { item: { sku: SKU, name: NAME, stock_on_hand: 999, reorder_level: 5 } } }, S)));
  console.log('  stock now:', (await stock()).available, '(set to Inventory count)');
  await call('POST', '/api/inventory/event', { id: id + 'r', event: 'stock.low', data: { item: { sku: SKU, stock_on_hand: before.available + (before.reserved || 0) } } }, S); // put it back
  console.log('  restored:', (await stock()).available);
  console.log('stock-in        →', JSON.stringify(await call('POST', '/api/inventory/event', { id: id + 'p', event: 'purchase.created', data: { purchase: { number: 'PUR/TEST/1', supplier: 'Test Supplier', total: 1000 } } }, S)));
  const sync = await call('GET', '/api/inventory/sync', null, admin);
  console.log('pending for Inventory after Inventory-only events:', sync.pending.length, '| events logged:', sync.events.length);
  // a website-side change is queued for Inventory
  const p = (await call('GET', '/api/seller/products', null, seller)).find((x) => x.title.startsWith('Classic Cotton'));
  console.log(p ? 'seller product found' : 'no seller product', p && p.variants.length);
  await call('GET', '/api/inventory/sync', null, seller, 403);
  console.log('\nALL OK');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
