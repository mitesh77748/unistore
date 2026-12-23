// Creates demo data: categories for every kind of product, users for every role,
// ~36 products with variants, generated product images, coupons, reviews and sales history.
// Run: npm run seed   (wipes data/unistore.db first)
const fs = require('fs');
const path = require('path');
const dbFile = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'unistore.db'); // same file db.js opens
for (const f of [dbFile, dbFile + '-wal', dbFile + '-shm']) if (fs.existsSync(f)) fs.rmSync(f);

const { run, get, tx, now } = require('./db');
const { hashPassword, slugify } = require('./util');

const DAY = 864e5;
const imgDir = path.join(__dirname, '..', 'public', 'img', 'p');
fs.mkdirSync(imgDir, { recursive: true });

// ---------- images (generated SVG; swap with Muse/AI images later by editing images_json) ----------
function svg(title, brand, emoji, hue, variant) {
  const h2 = (hue + 40 + variant * 25) % 360;
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},70%,92%)"/><stop offset="1" stop-color="hsl(${h2},65%,80%)"/></linearGradient></defs>
<rect width="600" height="600" fill="url(#g)"/>
<circle cx="300" cy="270" r="${170 - variant * 15}" fill="hsl(${hue},60%,97%)" opacity=".7"/>
<text x="300" y="${330 - variant * 5}" font-size="${190 - variant * 25}" text-anchor="middle">${emoji}</text>
<text x="300" y="510" font-family="Segoe UI,Arial" font-size="30" font-weight="700" text-anchor="middle" fill="hsl(${hue},45%,25%)">${esc(brand)}</text>
<text x="300" y="550" font-family="Segoe UI,Arial" font-size="22" text-anchor="middle" fill="hsl(${hue},30%,35%)">${esc(title.slice(0, 38))}</text>
</svg>`;
}

// ---------- reference data ----------
const pincodes = [
  ['400001', 'Mumbai', 'west', 2, 1], ['411001', 'Pune', 'west', 2, 1], ['110001', 'New Delhi', 'north', 3, 1],
  ['560001', 'Bengaluru', 'south', 3, 1], ['600001', 'Chennai', 'south', 4, 1], ['700001', 'Kolkata', 'east', 4, 1],
  ['380001', 'Ahmedabad', 'west', 2, 1], ['302001', 'Jaipur', 'north', 4, 0], ['500001', 'Hyderabad', 'south', 3, 1],
  ['226001', 'Lucknow', 'north', 5, 0],
];

// attribute schema per category: what fields a product in it has, and which become filters
const A = (key, label, filter = true) => ({ key, label, filter });
const cats = [
  { name: 'Fashion', icon: '👗', children: [
    { name: "Men's Clothing", icon: '👕', attrs: [A('fabric', 'Fabric'), A('fit', 'Fit'), A('sleeve', 'Sleeve'), A('occasion', 'Occasion')], axes: ['Size', 'Color'], ret: 30, gst: 12, com: 18 },
    { name: "Women's Clothing", icon: '👗', attrs: [A('fabric', 'Fabric'), A('pattern', 'Pattern'), A('occasion', 'Occasion')], axes: ['Size', 'Color'], ret: 30, gst: 12, com: 20 },
    { name: 'Footwear', icon: '👟', attrs: [A('material', 'Material'), A('sole', 'Sole'), A('type', 'Type')], axes: ['Size', 'Color'], ret: 30, gst: 18, com: 15 },
  ] },
  { name: 'Electronics', icon: '📱', children: [
    { name: 'Mobiles', icon: '📱', attrs: [A('ram', 'RAM'), A('storage', 'Storage'), A('display', 'Display', false), A('battery', 'Battery'), A('camera', 'Camera', false), A('network', '5G')], axes: ['Storage', 'Color'], ret: 7, gst: 18, com: 6 },
    { name: 'Laptops', icon: '💻', attrs: [A('processor', 'Processor'), A('ram', 'RAM'), A('storage', 'Storage'), A('display', 'Display', false), A('os', 'OS')], axes: ['Configuration'], ret: 7, gst: 18, com: 5 },
    { name: 'Audio', icon: '🎧', attrs: [A('type', 'Type'), A('battery', 'Battery life'), A('anc', 'Noise cancelling'), A('connectivity', 'Connectivity')], axes: ['Color'], ret: 7, gst: 18, com: 10 },
  ] },
  { name: 'Home & Kitchen', icon: '🏠', children: [
    { name: 'Furniture', icon: '🛋️', attrs: [A('material', 'Material'), A('dimensions', 'Dimensions', false), A('assembly', 'Assembly')], axes: ['Color'], ret: 10, gst: 18, com: 12 },
    { name: 'Kitchen & Appliances', icon: '🍳', attrs: [A('capacity', 'Capacity'), A('power', 'Power'), A('material', 'Material')], axes: ['Capacity'], ret: 10, gst: 18, com: 10 },
  ] },
  { name: 'Grocery', icon: '🛒', attrs: [A('weight', 'Net weight'), A('diet', 'Veg/Non-veg'), A('shelf_life', 'Shelf life', false), A('organic', 'Organic')], axes: ['Pack'], ret: 0, gst: 5, com: 8 },
  { name: 'Beauty & Personal Care', icon: '💄', attrs: [A('skin_type', 'Skin type'), A('volume', 'Volume'), A('ingredients', 'Key ingredient')], axes: ['Size'], ret: 7, gst: 18, com: 14 },
  { name: 'Books', icon: '📚', attrs: [A('author', 'Author'), A('language', 'Language'), A('pages', 'Pages', false), A('format', 'Format')], axes: ['Format'], ret: 7, gst: 0, com: 10 },
  { name: 'Sports & Fitness', icon: '🏏', attrs: [A('material', 'Material'), A('sport', 'Sport'), A('level', 'Level')], axes: ['Size'], ret: 10, gst: 18, com: 12 },
  { name: 'Toys & Baby', icon: '🧸', attrs: [A('age', 'Age group'), A('material', 'Material'), A('battery', 'Battery needed')], axes: ['Color'], ret: 10, gst: 12, com: 12 },
  { name: 'Digital Products', icon: '💾', type: 'digital', attrs: [A('format', 'Format'), A('license', 'License'), A('delivery', 'Delivery')], axes: ['License'], ret: 0, gst: 18, com: 20 },
  { name: 'Services', icon: '🛠️', type: 'service', attrs: [A('duration', 'Duration'), A('coverage', 'Coverage'), A('visit', 'Visit type')], axes: ['Plan'], ret: 0, gst: 18, com: 15 },
];

const users = [
  ['Store Admin', 'admin@unistore.test', '9000000001', 'admin'],
  ['Priya Support', 'support@unistore.test', '9000000002', 'support'],
  ['TrendWear Fashions', 'seller1@unistore.test', '9000000011', 'seller'],
  ['GadgetHub Electronics', 'seller2@unistore.test', '9000000012', 'seller'],
  ['HomeNest & Daily', 'seller3@unistore.test', '9000000013', 'seller'],
  ['Ravi Delivery (West)', 'delivery1@unistore.test', '9000000021', 'delivery', 'west'],
  ['Arjun Delivery (North/South/East)', 'delivery2@unistore.test', '9000000022', 'delivery', 'north,south,east'],
  ['Aisha Customer', 'customer@unistore.test', '9000000031', 'customer'],
  ['Rahul Sharma', 'rahul@unistore.test', '9000000032', 'customer'],
  ['Meera Iyer', 'meera@unistore.test', '9000000033', 'customer'],
];

// product list: [category, seller#, title, brand, emoji, attrs, variants[[options, mrp, price, stock]], extra]
const P = [
  ["Men's Clothing", 1, 'Classic Cotton Crew-Neck T-Shirt', 'TrendWear', '👕', { fabric: 'Cotton', fit: 'Regular', sleeve: 'Half', occasion: 'Casual' },
    [[{ Size: 'S', Color: 'Black' }, 799, 399, 40], [{ Size: 'M', Color: 'Black' }, 799, 399, 6], [{ Size: 'L', Color: 'Black' }, 799, 399, 25], [{ Size: 'M', Color: 'White' }, 799, 399, 30], [{ Size: 'L', Color: 'Navy' }, 799, 449, 0]]],
  ["Men's Clothing", 1, 'Slim Fit Stretch Denim Jeans', 'UrbanBlue', '👖', { fabric: 'Denim', fit: 'Slim', sleeve: 'NA', occasion: 'Casual' },
    [[{ Size: '30', Color: 'Indigo' }, 2499, 1299, 18], [{ Size: '32', Color: 'Indigo' }, 2499, 1299, 3], [{ Size: '34', Color: 'Black' }, 2499, 1399, 12]]],
  ["Men's Clothing", 1, 'Formal Oxford Shirt', 'TrendWear', '👔', { fabric: 'Cotton Blend', fit: 'Slim', sleeve: 'Full', occasion: 'Formal' },
    [[{ Size: 'M', Color: 'Sky Blue' }, 1999, 999, 20], [{ Size: 'L', Color: 'White' }, 1999, 999, 15]]],
  ["Women's Clothing", 1, 'Floral Print Maxi Dress', 'Bloom', '👗', { fabric: 'Rayon', pattern: 'Floral', occasion: 'Party' },
    [[{ Size: 'S', Color: 'Red' }, 2999, 1499, 9], [{ Size: 'M', Color: 'Red' }, 2999, 1499, 4], [{ Size: 'M', Color: 'Yellow' }, 2999, 1599, 14]]],
  ["Women's Clothing", 1, 'Handloom Cotton Kurta Set', 'Desi Threads', '🥻', { fabric: 'Cotton', pattern: 'Printed', occasion: 'Festive' },
    [[{ Size: 'M', Color: 'Teal' }, 3499, 1799, 22], [{ Size: 'L', Color: 'Maroon' }, 3499, 1799, 17]]],
  ['Footwear', 1, 'Running Shoes AirLite', 'Stride', '👟', { material: 'Mesh', sole: 'EVA', type: 'Sports' },
    [[{ Size: 'UK 7', Color: 'Grey' }, 3999, 1999, 11], [{ Size: 'UK 8', Color: 'Grey' }, 3999, 1999, 5], [{ Size: 'UK 9', Color: 'Blue' }, 3999, 2199, 8]]],
  ['Footwear', 1, 'Leather Formal Derby Shoes', 'Oakstep', '👞', { material: 'Genuine Leather', sole: 'Rubber', type: 'Formal' },
    [[{ Size: 'UK 8', Color: 'Brown' }, 4999, 2999, 7], [{ Size: 'UK 9', Color: 'Black' }, 4999, 2999, 10]]],
  ['Mobiles', 2, 'Nova X5 5G Smartphone', 'Nova', '📱', { ram: '8 GB', storage: '128 GB', display: '6.6" AMOLED 120Hz', battery: '5000 mAh', camera: '50 MP + 8 MP', network: 'Yes' },
    [[{ Storage: '128 GB', Color: 'Midnight' }, 24999, 18999, 14], [{ Storage: '256 GB', Color: 'Midnight' }, 27999, 21999, 5], [{ Storage: '128 GB', Color: 'Aqua' }, 24999, 18999, 9]], { warranty: '1 year manufacturer warranty', max: 2 }],
  ['Mobiles', 2, 'Pulse Lite 4G Phone', 'Pulse', '📲', { ram: '4 GB', storage: '64 GB', display: '6.5" LCD', battery: '6000 mAh', camera: '13 MP', network: 'No' },
    [[{ Storage: '64 GB', Color: 'Black' }, 10999, 7999, 30]], { warranty: '1 year manufacturer warranty', max: 2 }],
  ['Laptops', 2, 'AeroBook 14 Thin & Light Laptop', 'Aero', '💻', { processor: 'Intel Core i5 13th Gen', ram: '16 GB', storage: '512 GB SSD', display: '14" FHD IPS', os: 'Windows 11' },
    [[{ Configuration: 'i5 / 16GB / 512GB' }, 69999, 54990, 6], [{ Configuration: 'i7 / 16GB / 1TB' }, 89999, 72990, 2]], { warranty: '2 years onsite warranty', max: 1 }],
  ['Audio', 2, 'BassPro ANC Wireless Headphones', 'BassPro', '🎧', { type: 'Over-ear', battery: '40 hours', anc: 'Yes', connectivity: 'Bluetooth 5.3' },
    [[{ Color: 'Black' }, 7999, 3499, 25], [{ Color: 'Beige' }, 7999, 3699, 8]], { warranty: '1 year warranty' }],
  ['Audio', 2, 'BeatBuds TWS Earbuds', 'BeatBuds', '🎵', { type: 'In-ear', battery: '30 hours with case', anc: 'No', connectivity: 'Bluetooth 5.3' },
    [[{ Color: 'White' }, 2999, 1299, 60], [{ Color: 'Black' }, 2999, 1299, 4]], { warranty: '6 months warranty' }],
  ['Audio', 2, 'Boom Portable Bluetooth Speaker', 'BassPro', '🔊', { type: 'Speaker', battery: '12 hours', anc: 'No', connectivity: 'Bluetooth 5.0, AUX' },
    [[{ Color: 'Red' }, 3499, 1799, 19]], { warranty: '1 year warranty' }],
  ['Furniture', 3, 'Ergo Mesh Office Chair', 'HomeNest', '🪑', { material: 'Mesh & Nylon', dimensions: '66 x 60 x 120 cm', assembly: 'DIY (15 min)' },
    [[{ Color: 'Black' }, 12999, 6999, 10], [{ Color: 'Grey' }, 12999, 7299, 3]], { warranty: '1 year warranty', max: 2 }],
  ['Furniture', 3, '3-Seater Fabric Sofa', 'HomeNest', '🛋️', { material: 'Engineered wood & Fabric', dimensions: '190 x 80 x 85 cm', assembly: 'Free installation' },
    [[{ Color: 'Teal' }, 34999, 21999, 4]], { warranty: '3 years warranty', max: 1 }],
  ['Kitchen & Appliances', 3, 'Stainless Steel Pressure Cooker', 'CookWell', '🍲', { capacity: '5 L', power: 'NA', material: 'Stainless steel' },
    [[{ Capacity: '3 L' }, 2499, 1499, 20], [{ Capacity: '5 L' }, 2999, 1849, 14]], { warranty: '5 years warranty' }],
  ['Kitchen & Appliances', 3, 'Air Fryer 4.2L Digital', 'CookWell', '🍟', { capacity: '4.2 L', power: '1500 W', material: 'Plastic & steel' },
    [[{ Capacity: '4.2 L' }, 8999, 4999, 12]], { warranty: '2 years warranty' }],
  ['Kitchen & Appliances', 3, 'Mixer Grinder 750W 3 Jars', 'CookWell', '🥤', { capacity: '3 jars', power: '750 W', material: 'Steel jars' },
    [[{ Capacity: '3 Jars' }, 5499, 2999, 16]], { warranty: '2 years warranty' }],
  ['Grocery', 3, 'Organic Basmati Rice', 'FarmFresh', '🍚', { weight: '5 kg', diet: 'Veg', shelf_life: '12 months', organic: 'Yes' },
    [[{ Pack: '1 kg' }, 220, 179, 80], [{ Pack: '5 kg' }, 999, 799, 26]]],
  ['Grocery', 3, 'Cold Pressed Groundnut Oil', 'FarmFresh', '🫒', { weight: '1 L', diet: 'Veg', shelf_life: '9 months', organic: 'No' },
    [[{ Pack: '1 L' }, 320, 259, 45], [{ Pack: '5 L' }, 1550, 1199, 7]]],
  ['Grocery', 3, 'Premium Assam Tea', 'LeafCo', '🍵', { weight: '500 g', diet: 'Veg', shelf_life: '18 months', organic: 'No' },
    [[{ Pack: '250 g' }, 180, 149, 50], [{ Pack: '500 g' }, 340, 279, 33]]],
  ['Grocery', 3, 'Dark Chocolate 70% (Pack of 3)', 'Cocoa Lane', '🍫', { weight: '3 x 90 g', diet: 'Veg', shelf_life: '9 months', organic: 'No' },
    [[{ Pack: 'Pack of 3' }, 450, 359, 6]]],
  ['Beauty & Personal Care', 3, 'Vitamin C Face Serum', 'GlowLab', '🧴', { skin_type: 'All', volume: '30 ml', ingredients: 'Vitamin C, Hyaluronic acid' },
    [[{ Size: '30 ml' }, 799, 499, 40], [{ Size: '50 ml' }, 1199, 749, 12]]],
  ['Beauty & Personal Care', 3, 'Matte Lipstick Set of 4', 'GlowLab', '💄', { skin_type: 'All', volume: '4 x 3.5 g', ingredients: 'Shea butter' },
    [[{ Size: 'Set of 4' }, 1299, 699, 20]]],
  ['Beauty & Personal Care', 3, 'Herbal Anti-Dandruff Shampoo', 'NatureRoot', '🧼', { skin_type: 'Oily scalp', volume: '340 ml', ingredients: 'Neem, Tea tree' },
    [[{ Size: '340 ml' }, 399, 299, 55]]],
  ['Books', 3, 'The Habit Builder (Paperback)', 'Lighthouse Press', '📘', { author: 'A. Mehta', language: 'English', pages: '320', format: 'Paperback' },
    [[{ Format: 'Paperback' }, 499, 349, 35], [{ Format: 'Hardcover' }, 799, 599, 8]]],
  ['Books', 3, 'Learn Python in 30 Days', 'CodePress', '📗', { author: 'S. Rao', language: 'English', pages: '410', format: 'Paperback' },
    [[{ Format: 'Paperback' }, 699, 449, 20]]],
  ['Sports & Fitness', 2, 'Yoga Mat 6mm Anti-Slip', 'FitCore', '🧘', { material: 'TPE', sport: 'Yoga', level: 'All' },
    [[{ Size: '6 mm' }, 1499, 699, 40], [{ Size: '8 mm' }, 1799, 899, 15]]],
  ['Sports & Fitness', 2, 'English Willow Cricket Bat', 'PowerHit', '🏏', { material: 'English willow', sport: 'Cricket', level: 'Professional' },
    [[{ Size: 'Full (SH)' }, 8999, 5499, 5]], { warranty: '6 months' }],
  ['Sports & Fitness', 2, 'Adjustable Dumbbells 20 kg Set', 'FitCore', '🏋️', { material: 'Cast iron', sport: 'Gym', level: 'Beginner' },
    [[{ Size: '20 kg' }, 3999, 2499, 9]]],
  ['Toys & Baby', 3, 'Wooden Building Blocks 100 pcs', 'TinyHands', '🧱', { age: '3+ years', material: 'Pine wood', battery: 'No' },
    [[{ Color: 'Multicolor' }, 1499, 899, 18]]],
  ['Toys & Baby', 3, 'Remote Control Racing Car', 'ZoomKid', '🏎️', { age: '6+ years', material: 'ABS plastic', battery: 'Yes (included)' },
    [[{ Color: 'Red' }, 2499, 1399, 13], [{ Color: 'Blue' }, 2499, 1399, 2]]],
  ['Toys & Baby', 3, 'Soft Teddy Bear 3 ft', 'TinyHands', '🧸', { age: '0+ years', material: 'Polyester plush', battery: 'No' },
    [[{ Color: 'Brown' }, 1999, 999, 24]]],
  ['Digital Products', 2, 'Office Suite Lifetime License', 'DocSoft', '💾', { format: 'Download', license: 'Lifetime', delivery: 'Instant email key' },
    [[{ License: '1 PC' }, 4999, 1999, 999], [{ License: '3 PCs' }, 9999, 3999, 999]]],
  ['Digital Products', 3, 'Healthy Recipes eBook', 'Lighthouse Press', '📱', { format: 'PDF + ePub', license: 'Personal', delivery: 'Instant download' },
    [[{ License: 'Personal' }, 299, 149, 999]]],
  ['Services', 3, 'AC Service & Gas Check', 'FixIt Home', '🛠️', { duration: '60-90 min', coverage: 'Split & window AC', visit: 'At home' },
    [[{ Plan: 'Basic service' }, 799, 499, 50], [{ Plan: 'Service + gas top-up' }, 2999, 2199, 20]]],
];

tx(() => {
  for (const p of pincodes) run('INSERT INTO pincodes VALUES (?,?,?,?,?)', ...p);

  const catId = {};
  const insCat = (c, parent) => {
    const r = run(`INSERT INTO categories (parent_id,name,slug,icon,attributes_json,variant_axes_json,return_days,gst_rate,commission_pct,product_type)
      VALUES (?,?,?,?,?,?,?,?,?,?)`, parent, c.name, slugify(c.name), c.icon, JSON.stringify(c.attrs || []), JSON.stringify(c.axes || []),
      c.ret ?? 7, c.gst ?? 18, c.com ?? 10, c.type || 'physical');
    catId[c.name] = Number(r.lastInsertRowid);
    for (const ch of c.children || []) insCat(ch, catId[c.name]);
  };
  cats.forEach((c) => insCat(c, null));

  const uid = {};
  for (const [name, email, phone, role, zone] of users) {
    const pw = role.charAt(0).toUpperCase() + role.slice(1) + '@123'; // e.g. Customer@123
    const r = run('INSERT INTO users (name,email,phone,password_hash,role,zone,loyalty_points,created_at) VALUES (?,?,?,?,?,?,?,?)',
      name, email, phone, hashPassword(pw), role, zone || null, role === 'customer' ? 250 : 0, now() - 90 * DAY);
    uid[email] = Number(r.lastInsertRowid);
  }
  const sellerIds = [uid['seller1@unistore.test'], uid['seller2@unistore.test'], uid['seller3@unistore.test']];
  ['TrendWear Fashions', 'GadgetHub Electronics', 'HomeNest & Daily'].forEach((n, i) =>
    run("INSERT INTO sellers VALUES (?,?,?,?, 'approved', ?, ?)", sellerIds[i], n, `27ABCDE${1234 + i}F1Z5`, `ABCDE${1234 + i}F`, '400001', now()));
  run("INSERT INTO addresses (user_id,name,phone,line1,city,state,pincode,is_default) VALUES (?,?,?,?,?,?,?,1)",
    uid['customer@unistore.test'], 'Aisha Khan', '9000000031', '12, Sea View Apartments, Marine Drive', 'Mumbai', 'Maharashtra', '400001');
  run("INSERT INTO addresses (user_id,name,phone,line1,city,state,pincode,is_default) VALUES (?,?,?,?,?,?,?,1)",
    uid['rahul@unistore.test'], 'Rahul Sharma', '9000000032', '45, MG Road', 'Bengaluru', 'Karnataka', '560001');
  for (const id of Object.values(uid)) run('INSERT INTO wallet (user_id, balance) VALUES (?, 0)', id);

  const hueOf = (cat) => (catId[cat] * 37) % 360;
  let sku = 1000;
  P.forEach(([cat, sellerNo, title, brand, emoji, attrs, vars, extra = {}], i) => {
    const slug = slugify(title);
    const hue = hueOf(cat);
    // real product photos made in Muse (public/img/p/<slug>-0.webp) win over the generated drawings
    const photo = path.join(imgDir, `${slug}-0.webp`);
    const images = fs.existsSync(photo) ? [`/img/p/${slug}-0.webp`] : [0, 1, 2].map((v) => {
      const f = `${slug}-${v}.svg`;
      fs.writeFileSync(path.join(imgDir, f), svg(title, brand, emoji, hue, v));
      return `/img/p/${f}`;
    });
    const catRow = get('SELECT * FROM categories WHERE id=?', catId[cat]);
    const desc = `${title} by ${brand}. ` + Object.entries(attrs).map(([k, v]) => `${k.replace('_', ' ')}: ${v}`).join(', ') +
      `. Quality-checked by UniStore, sold by a verified seller, ${catRow.return_days ? catRow.return_days + '-day easy returns' : 'non-returnable'}.`;
    const highlights = Object.entries(attrs).slice(0, 4).map(([k, v]) => `${k.replace('_', ' ').replace(/^\w/, (c) => c.toUpperCase())}: ${v}`);
    const pr = run(`INSERT INTO products (seller_id,category_id,title,slug,brand,description,highlights_json,attributes_json,images_json,product_type,warranty,max_per_order,status,sold_count,boost,inventory_ref,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'active',?,?,?,?)`, sellerIds[sellerNo - 1], catId[cat], title, slug, brand, desc, JSON.stringify(highlights),
      JSON.stringify(attrs), JSON.stringify(images), catRow.product_type, extra.warranty || null, extra.max || 5,
      20 + ((i * 53) % 400), i % 7 === 0 ? 1 : 0, `INV-${1000 + i}`, now() - (40 - i) * DAY);
    const pid = Number(pr.lastInsertRowid);
    for (const [opts, mrp, price, stock] of vars) {
      const vr = run('INSERT INTO variants (product_id,sku,options_json,mrp,price,stock,reorder_level,weight_g,handling_days) VALUES (?,?,?,?,?,?,?,?,?)',
        pid, `US-${sku++}`, JSON.stringify(opts), mrp, price, stock, catRow.product_type === 'physical' ? 5 : 0, 500, 1);
      const vid = Number(vr.lastInsertRowid);
      run('INSERT INTO price_history VALUES (?,?,?)', vid, Math.round(price * 1.1), now() - 20 * DAY);
      run('INSERT INTO price_history VALUES (?,?,?)', vid, price, now() - 2 * DAY);
      // sales history for the last 7 days (used by the "selling out in 1-2 days" forecast)
      if (catRow.product_type === 'physical' && stock > 0) {
        const perDay = stock <= 6 ? 3 : (i % 3 === 0 ? 2 : 1);
        for (let d = 1; d <= 7; d++) run("INSERT INTO stock_moves (variant_id,delta,reason,ref,at) VALUES (?,?, 'sale','seed',?)", vid, -perDay, now() - d * DAY);
      }
    }
  });

  // reviews (seeded as verified purchases)
  const texts = [[5, 'Excellent!', 'Exactly as described. Great quality and fast delivery.'], [4, 'Good value', 'Worth the price. Packaging could be better.'],
    [5, 'Loved it', 'Second time buying, never disappoints.'], [3, 'Okay', 'Decent, but expected slightly better finish.'], [4, 'Recommended', 'Works well, seller was helpful.']];
  const custs = [uid['customer@unistore.test'], uid['rahul@unistore.test'], uid['meera@unistore.test']];
  for (let pid = 1; pid <= P.length; pid++) {
    let sum = 0, n = 0;
    for (let k = 0; k < 3; k++) {
      const [r, t, b] = texts[(pid + k) % texts.length];
      run("INSERT INTO reviews (product_id,user_id,rating,title,body,verified,helpful,created_at) VALUES (?,?,?,?,?,1,?,?)", pid, custs[k], r, t, b, (pid * k) % 9, now() - (k + 2) * 3 * DAY);
      sum += r; n++;
    }
    run('UPDATE products SET rating_avg=?, rating_count=? WHERE id=?', Math.round((sum / n) * 10) / 10, n, pid);
  }
  run("INSERT INTO questions (product_id,user_id,question,answer,answered_by,at) VALUES (8,?, 'Does it support 5G on Jio and Airtel?', 'Yes, it supports all Indian 5G bands (n28, n78).', ?, ?)",
    uid['rahul@unistore.test'], uid['seller2@unistore.test'], now() - 5 * DAY);
  run("INSERT INTO questions (product_id,user_id,question,answer,answered_by,at) VALUES (1,?, 'Does it shrink after washing?', 'It is pre-shrunk 100% cotton; wash cold for best results.', ?, ?)",
    uid['meera@unistore.test'], uid['seller1@unistore.test'], now() - 4 * DAY);

  // coupons
  const C = (code, description, type, value, max, min, opts = {}) => run(`INSERT INTO coupons (code,description,type,value,max_discount,min_cart,starts_at,ends_at,usage_limit,per_user_limit,category_id,first_order_only)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, code, description, type, value, max, min, now() - DAY, now() + 60 * DAY, opts.limit ?? 1000, opts.perUser ?? 1, opts.cat ?? null, opts.first ? 1 : 0);
  C('WELCOME10', '10% off your first order (max ₹300)', 'percent', 10, 300, 299, { first: true });
  C('FLAT200', '₹200 off on orders above ₹1,999', 'flat', 200, null, 1999, { perUser: 3 });
  C('FREESHIP', 'Free delivery on any order', 'freeship', 0, null, 0, { perUser: 5 });
  C('FASHION15', '15% off on Fashion (max ₹500)', 'percent', 15, 500, 999, { cat: catId['Fashion'], perUser: 2 });
  C('BUY2GET1', 'Buy 2 get the cheapest 1 free (Grocery)', 'bxgy', 0, null, 0, { cat: catId['Grocery'], perUser: 2 });

  // flash sale on the earbuds (first variant)
  const ear = get("SELECT v.id FROM variants v JOIN products p ON p.id=v.product_id WHERE p.title LIKE 'BeatBuds%' LIMIT 1");
  run('INSERT INTO flash_sales (variant_id,sale_price,qty_limit,starts_at,ends_at) VALUES (?,?,?,?,?)', ear.id, 999, 20, now() - 3600e3, now() + 2 * DAY);

  run("INSERT INTO banners (title,subtitle,link,color,image,kicker) VALUES ('The Winter Edit','Coats, knits and boots — up to 60% off','#/c/fashion','#3b2a1e','/img/banner/fashion.webp','Season sale')");
  run("INSERT INTO banners (title,subtitle,link,color,image,kicker) VALUES ('BeatBuds now ₹999','40-hour battery, ENC calls. Limited stock.','#/search?q=beatbuds','#111111','/img/banner/audio.webp','Deal of the day')");
  run("INSERT INTO banners (title,subtitle,link,color,image,kicker) VALUES ('Fresh groceries, delivered','Staples, oils and tea — buy 2 get 1 free','#/c/grocery','#e9e4da','/img/banner/grocery.webp','Daily essentials')");
});

// stock in Auto Appy Inventory is imported from this data, so nothing is waiting to sync
require('./inventory').clearAll();
console.log('Seeded. Logins (email / password):');
for (const [, email, , role] of users) console.log(`  ${role.padEnd(9)} ${email.padEnd(26)} ${role.charAt(0).toUpperCase() + role.slice(1)}@123`);
