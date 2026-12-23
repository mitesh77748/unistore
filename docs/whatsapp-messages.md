# UniStore WhatsApp messages

Every WhatsApp message the store sends, as plain text messages (no templates). The wording lives in `server/messages.js`; this page shows each one with sample data.

## Sign-in & account

### auth.otp

```
*492695* is your UniStore login code.

It expires in 5 minutes. Never share this code with anyone, not even our staff.

_Didn't ask for it? You can ignore this message._
```

### user.welcome

```
👋 *Welcome to UniStore, Mitesh!*

Your account is ready. Order updates will come here on WhatsApp.

Your welcome offer: 10% off your first order with code *WELCOME10*

👉 Start shopping: http://localhost:4000/

_UniStore_ · Help: http://localhost:4000/#/help
```

### user.security

```
🔒 *Your password was changed*

If this was you, no action is needed.
If it wasn't you, sign in with a WhatsApp code right away, set a new password and contact support.

👉 Secure your account: http://localhost:4000/#/account?tab=security

_UniStore_ · Help: http://localhost:4000/#/help
```

## Order journey

### order.placed

```
🛒 *Order placed*

Thanks for shopping with UniStore! We'll confirm your order shortly.

Order: #1042
Items: Cotton Kurta (Teal, M) +1 more
Total: ₹1,299
Payment: Cash on delivery

👉 View order: http://localhost:4000/#/orders/1042

_UniStore_ · Help: http://localhost:4000/#/help
```

### order.confirmed

```
✅ *Order confirmed*

The seller has accepted your order and is getting it ready.

Order: #1042
Items: Cotton Kurta (Teal, M) +1 more
Expected delivery: Fri, 26 Dec

👉 View order: http://localhost:4000/#/orders/1042

_UniStore_ · Help: http://localhost:4000/#/help
```

### order.packed

```
📦 *Order packed*

Your order is packed and will be handed to the courier soon.

Order: #1042
Items: Cotton Kurta (Teal, M) +1 more
Expected delivery: Fri, 26 Dec

👉 View order: http://localhost:4000/#/orders/1042

_UniStore_ · Help: http://localhost:4000/#/help
```

### order.shipped

```
🚚 *Order shipped*

Your order is on its way.

Order: #1042
Items: Cotton Kurta (Teal, M) +1 more
Courier: UniStore Express
Tracking no.: USX1042881
Expected delivery: Fri, 26 Dec

👉 Track your order: http://localhost:4000/#/orders/1042

_UniStore_ · Help: http://localhost:4000/#/help
```

### order.out_for_delivery

```
🛵 *Out for delivery today*

Our delivery partner is on the way. Please keep your phone reachable.

Order: #1042
Items: Cotton Kurta (Teal, M) +1 more
Delivery code: *4821*
Amount to pay: ₹1,299 (cash or UPI)

👉 Track your order: http://localhost:4000/#/orders/1042

_Share the delivery code only after you receive your package · UniStore_
```

### order.delivered

```
🎉 *Delivered*

Your order has been delivered. We hope you love it!

Order: #1042
Items: Cotton Kurta (Teal, M) +1 more

👉 Rate your order: http://localhost:4000/#/orders/1042

_UniStore_ · Help: http://localhost:4000/#/help
```

### order.delivery_failed

```
⚠️ *We couldn't deliver today*

We'll try again on the next working day. Reply to support if you want to change the address or time.

Order: #1042
Items: Cotton Kurta (Teal, M) +1 more
Reason: Customer not reachable

👉 View order: http://localhost:4000/#/orders/1042

_UniStore_ · Help: http://localhost:4000/#/help
```

### order.cancelled

```
❌ *Order cancelled*

No payment was taken for this order.

Order: #1042
Items: Cotton Kurta (Teal, M) +1 more
Reason: Customer not reachable

👉 View order: http://localhost:4000/#/orders/1042

_UniStore_ · Help: http://localhost:4000/#/help
```

### order.rto

```
↩️ *Order returning to seller*

We couldn't deliver after 3 attempts, so the package is going back to the seller. Any amount paid will be refunded.

Order: #1042
Items: Cotton Kurta (Teal, M) +1 more
Note: Customer not reachable

👉 View order: http://localhost:4000/#/orders/1042

_UniStore_ · Help: http://localhost:4000/#/help
```

### order.payment_failed

```
⚠️ *Payment failed*

Your payment didn't go through and no money was taken. The items are back in stock, so you can try again.

Order: #1042
Items: Cotton Kurta (Teal, M) +1 more
Amount: ₹1,299

👉 Try again: http://localhost:4000/#/orders/1042

_UniStore_ · Help: http://localhost:4000/#/help
```

### payment.link

```
💳 *Complete your payment*

Use this secure Cashfree link to pay for your order.

Order: #1042
Amount: ₹1,299
Link valid for: 30 minutes

👉 Pay now: https://payments.cashfree.com/links/abc

_UniStore_ · Help: http://localhost:4000/#/help
```

### digital.delivered

```
💾 *Your download is ready*

Your digital item has been delivered to your account.

Order: #1042

👉 Download: http://localhost:4000/#/orders/1042

_UniStore_ · Help: http://localhost:4000/#/help
```

## Returns, refunds & support

### order.return_requested

```
↩️ *Return request received*

We'll schedule a free pickup and message you the date.

Order: #1042
Items: Cotton Kurta (Teal, M) +1 more

👉 View return: http://localhost:4000/#/orders/1042

_UniStore_ · Help: http://localhost:4000/#/help
```

### order.return_picked

```
📦 *Return picked up*

Your refund starts after a quick quality check, usually within 2 days.

Order: #1042
Items: Cotton Kurta (Teal, M) +1 more

👉 View return: http://localhost:4000/#/orders/1042

_UniStore_ · Help: http://localhost:4000/#/help
```

### return.rejected

```
❗ *Return not approved*

If you think this is a mistake, reply to support from your order page.

Order: #1042
Reason: Customer not reachable

👉 Get help: http://localhost:4000/#/orders/1042

_UniStore_ · Help: http://localhost:4000/#/help
```

### return.exchanged

```
🔁 *Exchange approved*

Your replacement will ship within 2 days.

Order: #1042

👉 View order: http://localhost:4000/#/orders/1042

_UniStore_ · Help: http://localhost:4000/#/help
```

### order.refunded

```
💰 *Refund sent*

Your refund is on its way.

Order: #1042
Items: Cotton Kurta (Teal, M) +1 more
Amount: ₹1,299
Refunded to: original payment method (5-7 days)

👉 View order: http://localhost:4000/#/orders/1042

_UniStore_ · Help: http://localhost:4000/#/help
```

### ticket.reply

```
💬 *Support replied to ticket #57*

"We have arranged a replacement. It ships tomorrow."

👉 Reply: http://localhost:4000/#/account?tab=support

_UniStore_ · Help: http://localhost:4000/#/help
```

### feedback.review

```
⭐ *How was your order?*

Rate the product, seller and delivery. It takes 30 seconds and helps other shoppers.
Also: how likely are you to recommend us to a friend (0–10)?

Order: #1042

👉 Rate now: http://localhost:4000/#/orders/1042

_UniStore_ · Help: http://localhost:4000/#/help
```

### stock.back

```
🔔 *Back in stock*

Good news! An item you asked about is available again.

Item: BeatBuds TWS Earbuds
Price: ₹999

👉 Buy now: http://localhost:4000/#/orders/1042

_UniStore · You asked us to tell you when it's back_
```

## Offers (max 2 a week, only to people who allow them)

### offer.sellout

```
⏳ *Selling out fast*

An item you looked at may be gone soon.

Item: BeatBuds TWS Earbuds
Left in stock: 3
Expected to sell out in: 2 day(s)

👉 Buy now: http://localhost:4000/#/orders/1042

_UniStore_ · Stop offers: http://localhost:4000/#/account?tab=privacy
```

### offer.cart1

Bag reminder 1: about 1 hour after the last item is added. No discount.

```
🛒 *You left something in your bag*

Your items are saved. Finish your order in a few taps.

In your bag: Cotton Kurta (Teal, M) +1 more
Total: ₹1,798

👉 Complete your order: http://localhost:4000/#/cart

_UniStore_ · Stop offers: http://localhost:4000/#/account?tab=privacy
```

### offer.cart2

Bag reminder 2: about 24 hours later. The headline changes: "Selling fast" when stock is low, "Price dropped" when something got cheaper, otherwise this one.

```
⏳ *Still thinking it over?*

Your bag is waiting. Free delivery above ₹499 and easy returns.

In your bag: Cotton Kurta (Teal, M) +1 more
Total: ₹1,798

👉 Go to your bag: http://localhost:4000/#/cart

_UniStore_ · Stop offers: http://localhost:4000/#/account?tab=privacy
```

### offer.cart3

Bag reminder 3 (last): about 72 hours later, with a 5% code valid 48 hours.

```
🎁 *Here is 5% off your bag*

Last reminder: this code is just for you.

In your bag: Cotton Kurta (Teal, M) +1 more
Code: *BAG5-8F2K*
Valid for: 48 hours

👉 Use it now: http://localhost:4000/#/cart

_UniStore_ · Stop offers: http://localhost:4000/#/account?tab=privacy
```

### offer.pricedrop

```
💸 *Price drop on your wishlist*

Item: BeatBuds TWS Earbuds
Now: ₹999
Was: ₹1,499

👉 View item: http://localhost:4000/#/orders/1042

_UniStore_ · Stop offers: http://localhost:4000/#/account?tab=privacy
```

### offer.winback

```
👋 *We miss you!*

Come back for new arrivals and enjoy 10% off this week.

Code: *MISSYOU42*
Valid for: 7 days

👉 Shop now: http://localhost:4000/#/orders/1042

_UniStore_ · Stop offers: http://localhost:4000/#/account?tab=privacy
```

### offer.birthday

```
🎂 *Happy birthday, Mitesh!*

A little gift from us to you.

Your gift: ₹250 off
Code: *BDAY4226*

👉 Treat yourself: http://localhost:4000/#/orders/1042

_UniStore_ · Stop offers: http://localhost:4000/#/account?tab=privacy
```

## Sellers

### seller.new_order

```
🛍️ *New order #1042*

Please confirm and pack it within 24 hours.

Items: Cotton Kurta (Teal, M) +1 more
Value: ₹1,299

👉 Open seller panel: http://localhost:4000/#/seller/orders

_UniStore partner team_
```

### seller.kyc.approved

```
✅ *Seller account approved*

You can now list products and start selling.

👉 Add your first product: http://localhost:4000/#/seller/products

_UniStore partner team_
```

### seller.kyc.rejected

```
❗ *Seller application not approved*

Please fix the details below and apply again.

Reason: Customer not reachable

👉 Update details: http://localhost:4000/#/seller

_UniStore partner team_
```

### product.approved

```
✅ *Product is live*

Product: BeatBuds TWS Earbuds

👉 View listing: http://localhost:4000/#/orders/1042

_UniStore partner team_
```

### product.rejected

```
❗ *Product rejected*

Please update the listing and submit it again.

Product: BeatBuds TWS Earbuds
Reason: Customer not reachable

👉 Edit product: http://localhost:4000/#/seller/products

_UniStore partner team_
```

### inventory.reorder

```
📉 *Time to restock*

This item will run out soon at the current sales rate.

Item: BeatBuds TWS Earbuds (Black)
SKU: BB-TWS-BLK
In stock: 3
Selling: 4.2 a day
Runs out in: about 2 day(s)

👉 Update stock: http://localhost:4000/#/seller/products

_UniStore partner team_
```

### inventory.stock_in

```
📦 *Stock-in saved in Auto Appy Inventory*

Update the website stock to match.

Purchase: PUR-0012
Supplier: Sharma Traders

👉 Open inventory sync: http://localhost:4000/#/admin/inventory

_UniStore partner team_
```

## Delivery partners

### delivery.assigned

```
🛵 *New delivery assigned*

Order: #1042
Area: Pune 411001

👉 Open delivery app: http://localhost:4000/#/delivery

_UniStore partner team_
```
