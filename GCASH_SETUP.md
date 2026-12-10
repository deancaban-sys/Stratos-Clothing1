# GCash payment setup (PayMongo + Supabase)

How it works: the shop page asks a **Supabase Edge Function** for a GCash checkout link.
That function holds your secret PayMongo key (it must never be in `js/`), creates the checkout,
and sends the customer to GCash. PayMongo then calls a second function (webhook) that marks the
order **paid**. Because it all lives in Supabase, the same setup works on localhost, GitHub Pages
and Railway. Nothing else needs hosting.

## 1. PayMongo account (test mode first)
1. Sign up at https://dashboard.paymongo.com and stay in **Test mode**.
2. Developers > API Keys: copy the **secret key** (`sk_test_...`).
3. Make sure GCash is enabled for your account (Settings / Payment methods).

## 2. Database
Supabase > SQL Editor > paste all of `database/payments.sql` > Run.
(Run order stays: schema.sql, admin.sql, payments.sql.)

## 3. Deploy the two functions
Install the Supabase CLI (https://supabase.com/docs/guides/cli), then in this folder:

```bash
supabase login
supabase link --project-ref zsiebhuvidpzrsmicjeg
supabase secrets set PAYMONGO_SECRET_KEY=sk_test_xxxxxxxx
supabase secrets set SITE_URLS=https://YOURNAME.github.io/YOURREPO,https://YOURAPP.up.railway.app
supabase functions deploy create-gcash-payment
supabase functions deploy paymongo-webhook --no-verify-jwt
```
- `SITE_URLS` = the real addresses your site will live on (comma separated, no spaces).
  `http://localhost:<any port>` is always allowed for testing.
- The webhook MUST be deployed with `--no-verify-jwt`.

## 4. Register the webhook with PayMongo (once)
Your webhook address is `https://zsiebhuvidpzrsmicjeg.supabase.co/functions/v1/paymongo-webhook`

```bash
curl https://api.paymongo.com/v1/webhooks \
  -u sk_test_xxxxxxxx: \
  -H "Content-Type: application/json" \
  -d '{"data":{"attributes":{"url":"https://zsiebhuvidpzrsmicjeg.supabase.co/functions/v1/paymongo-webhook","events":["checkout_session.payment.paid"]}}}'
```
The reply contains `"secret_key": "whsk_..."`. Save it:
```bash
supabase secrets set PAYMONGO_WEBHOOK_SECRET=whsk_xxxxxxxx
```
(Or create the webhook in the PayMongo dashboard > Developers > Webhooks.)

## 5. Test locally
```bash
npm install
npm start          # http://localhost:3000
```
Sign in, add an item, choose **GCash**, Confirm. You land on PayMongo's test page, approve the
test payment, and return to *My Orders* where the order shows **PAID**.

## 6. Deploy the website
- **GitHub Pages:** push this folder to a repo > Settings > Pages > deploy from branch. Put that
  `https://...github.io/repo` address in `SITE_URLS`.
- **Railway:** New Project > Deploy from GitHub repo. `npm start` is already set. Put the Railway
  address in `SITE_URLS`.
After adding an address to `SITE_URLS`, run the `supabase secrets set SITE_URLS=...` line again.

## 7. Go live
Complete PayMongo business verification, then repeat steps 3-4 with the **live** keys
(`sk_live_...`, and a new webhook created with the live key). Do not mix test and live keys.

## Behaviour to know
- GCash orders reserve stock as **pending**. Unpaid ones are cancelled and the stock returned after
  30 minutes (checked whenever someone places an order).
- Customers can retry a pending order from *My Orders > Pay with GCash*.
- Paid GCash orders can't be self-cancelled; the customer must message you and you refund in the
  PayMongo dashboard, then set the order to *cancelled* in the admin panel.
- The admin panel shows the PayMongo payment id and a red warning if a payment arrived late or with
  the wrong amount.
- Minimum GCash payment is PHP 20.
