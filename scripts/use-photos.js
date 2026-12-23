// Points products and home banners at the real photos in public/img (made in Muse). Changes images only:
// stock, prices and orders are untouched, so it is safe to run on a live database.
const fs = require('fs');
const path = require('path');
const { all, run } = require('../server/db');

const pub = path.join(__dirname, '..', 'public');
let n = 0;
for (const p of all('SELECT id, slug FROM products')) {
  const rel = `/img/p/${p.slug}-0.webp`;
  if (fs.existsSync(path.join(pub, rel))) { run('UPDATE products SET images_json=? WHERE id=?', JSON.stringify([rel]), p.id); n++; }
}
const B = [
  ['#/c/fashion', 'The Winter Edit', 'Coats, knits and boots — up to 60% off', '/img/banner/fashion.webp', 'Season sale', '#3b2a1e'],
  ['#/search?q=beatbuds', 'BeatBuds now ₹999', '40-hour battery, ENC calls. Limited stock.', '/img/banner/audio.webp', 'Deal of the day', '#111111'],
  ['#/c/grocery', 'Fresh groceries, delivered', 'Staples, oils and tea — buy 2 get 1 free', '/img/banner/grocery.webp', 'Daily essentials', '#e9e4da'],
];
for (const [link, title, subtitle, image, kicker, color] of B) run('UPDATE banners SET title=?, subtitle=?, image=?, kicker=?, color=? WHERE link=?', title, subtitle, image, kicker, color, link);
console.log(`Photos set for ${n} products; banners updated.`);
