# UniStore — universal e-commerce store

One store for any kind of product (fashion, electronics, home, grocery, books, digital downloads, services), from search to delivery to feedback.

## Run it

```powershell
npm install
npm run seed      # resets demo data (data/unistore.db) and product images
npm start         # http://localhost:4000
node scripts/smoke.js   # end-to-end API test (server must be running)
```

Demo logins (email / password): `customer@unistore.test / Customer@123`, `seller1@unistore.test / Seller@123`,
`delivery1@unistore.test / Delivery@123`, `support@unistore.test / Support@123`, `admin@unistore.test / Admin@123`.
Customers can also log in with WhatsApp OTP; while WhatsApp is not connected the code is shown on screen (test mode).

## Settings (`.env`, copy from `.env.example`)

| Setting | What it does |
|---|---|
| `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_ENV` | Cashfree online payment: the checkout's Pay button opens a Cashfree payment link for the final amount. Empty = online payment off, checkout offers cash on delivery only (there is no demo page). Webhook URL to set in Cashfree: `<APP_URL>/api/payments/cashfree/webhook` |
| `AUTOAPPY_EVENTS_WEBHOOK` | Every WhatsApp message is POSTed here. Auto Appy workflow **"UniStore – WhatsApp notifications"** sends it with WhatsApp Cloud API. URL: `https://api.autoappy.com/workflows/execute/YOUR-WORKFLOW-ID` |
| `AUTOAPPY_CHAT_WEBHOOK` | Optional: send chatbot questions + full page context to an Auto Appy AI workflow; it must reply with `{ "reply": "..." }`. Without it the built-in assistant answers from store data. |
| `INVENTORY_API_KEY` | Enables `/api/inventory/items` (read SKUs/stock) and `/api/inventory/stock` (set stock by SKU) for Auto Appy Inventory sync. Header: `x-api-key`. |

Events sent to Auto Appy: `order.*` (placed, confirmed, packed, shipped, out_for_delivery, delivered, delivery_failed, cancelled, rto, return_*, refunded, payment_failed),
`auth.otp`, `offer.*` (sellout, abandon1, abandon24, pricedrop, winback, birthday), `stock.back`, `inventory.reorder`, `seller.*`, `delivery.assigned`, `feedback.review`, `ticket.reply`.
Payload: `{ event, channel: "whatsapp", to: "91XXXXXXXXXX", name, message, data, at }`.

## Where the logic lives

- `server/logic.js` — prices, coupons, delivery dates, stock holds, order status machine, refunds, payouts
- `server/shop.js` — search (synonyms, spelling fix, facets, relevance), product page, cart, checkout, orders, returns, reviews
- `server/panels.js` — seller, delivery partner, support and admin APIs (each locked to its role)
- `server/jobs.js` — sell-out forecast, offers, abandoned carts, review requests (every 10 min)
- `server/chat.js` — page-aware chatbot
- `public/js/*` — the website (customer pages + role panels)

Product images are generated placeholders in `public/img/p/`. Replace them with real/AI photos (e.g. from Muse) via Seller → Edit product.
