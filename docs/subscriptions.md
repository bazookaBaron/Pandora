# Subscriptions (Razorpay recurring)

Pro/Max are sold only as Razorpay subscriptions. One-time orders remain for AutoApply/wallet.

## Env (Railway)
- RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET
- RAZORPAY_SUBSCRIPTIONS_ENABLED=true (kill switch; off => pricing shows "Coming soon", no one-time fallback)
- INR plans: RAZORPAY_PLAN_{PRO,MAX}_{MONTHLY,YEARLY}
- USD plans: RAZORPAY_PLAN_{PRO,MAX}_{MONTHLY,YEARLY}_USD
- RAZORPAY_LEGACY_PLAN_IDS=plan_x=pro:monthly:INR,plan_y=pro:yearly:INR : plan ids no longer sold that still renew (see "Changing a price")
- TRUST_GEO_HEADERS=true when behind Cloudflare (uses cf-ipcountry); TRUST_PROXY_HOPS=2 on Railway (verified 2026-11-28: its edge adds two X-Forwarded-For hops; with 1, req.ip is a proxy address that geoip maps to BR). Add 1 more if Cloudflare is put in front.

## Changing a price
A Razorpay plan has a fixed amount, so a new price needs a new plan.
1. Create the new plan(s) in Razorpay with exactly the amount in `config/tiers.js`, same currency and period.
2. Append the OLD id(s) to RAZORPAY_LEGACY_PLAN_IDS, then put the new id(s) in the RAZORPAY_PLAN_* variables. Existing subscribers keep their old plan, price and access; a renewal webhook with an id in neither place is not recognised as a plan.
3. Deploy the `tiers.js` change together with the variables.

Guard: create / change fetch the Razorpay plan (cached 6 h) and refuse checkout when amount, currency or period differ from the site (`price_mismatch`, logged as PLAN PRICE MISMATCH), when the plan cannot be read (`price_unverified`), or when the browser showed another price (`price_changed`). `/api/entitlements/me` returns `subscription.price` = what the subscriber's own plan charges, or null.

## Webhook events
subscription.activated, .charged, .pending, .halted, .cancelled, .completed, .updated, payment.failed
(order.paid stays enabled for AutoApply and in-flight legacy orders.)

## Gating paid-only features (AutoApply / wallet)
```js
import { requiresActivePlan } from "../lib/entitlements.js";
const gate = await requiresActivePlan(userId);          // { ok, plan, required }
if (!gate.ok) return res.status(402).json({ error: "plan_required" });
```
Uses the effective plan (halted, lapsed, grace-expired => free). `planAtLeast(plan, min)` is the pure variant.
