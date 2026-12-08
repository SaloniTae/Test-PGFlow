# OOR — Multi-Merchant Payment Gateway

One central gateway; every merchant has **their own** Paytm MID, UPI VPA and display name, their own gateway API credentials, webhook config, orders, QR codes, transactions and analytics. All processing and verification happen server-side.

## Preserved payment mechanism (from the original `server.js`)
- Verification: `GET https://securegw.paytm.in/order/status?JsonData={"MID":<merchant MID>,"ORDERID":<OOR id>}` via axios; response fields `STATUS` (`TXN_SUCCESS`), `TXNAMOUNT`, `TXNID`.
- **There is no Paytm merchant key and no checksum in this integration** — none is required, stored, or asked for anywhere. Per-merchant provider config is exactly: `paytm_mid`, `upi_vpa`, `upi_display_name`.
- UPI string: `upi://pay?pa=<VPA>&am=<rupees>&pn=<name>&tr=<OOR id>&tn=<OOR id>&cu=INR`, built server-side from the **order's config snapshot**.
- **Change from the original:** amount check is now **exact equality** (the original used `>=`). Underpayment → order goes to `requires_review`, never `SUCCESS`.

## Architecture
```
server.js                 entry: app + webhook worker + expiry sweep
src/config.js             env only — no hardcoded secrets/MIDs/VPAs (removed)
src/app.js                wiring, demo seller (dev), bootstrap/seed helpers
src/lib/  oorid.js        "OOR" + 13 chars [A-Z0-9], crypto rejection sampling
          crypto.js       AES-256-GCM at rest, scrypt passwords, HMAC, masking
          auth.js         HS256 session tokens; merchant API HMAC scheme
          ratelimit.js    Redis (Upstash) or in-memory limits + nonce store
          ssrf.js         webhook URL validation (https, private-IP/metadata block)
src/db/store.js           repository interface: PgStore + MemoryStore (dev/test only)
db/migrations/001_init.sql  all tables (admins, merchants, configs, credentials,
                            orders, attempts, transactions, webhook events/deliveries,
                            api activity, audit logs, idempotency)
src/services/ paytm.js (preserved call) · orders.js (create/verify/cancel/sweep,
              config snapshot, collision retry, exactly-once SUCCESS+webhook)
              webhooks.js (signed delivery, exp. backoff, manual retry)
              accounts.js · analytics.js
src/routes/   v1.js (merchant API) · checkout.js · auth.js · admin.js · merchant.js
public/       checkout.html, admin.html, merchant.html, shop.html (demo), style.css
tests/        node:test suite against in-memory store + local stub Paytm server
```

## Setup
1. `cp .env.example .env` and fill it. Required: `ENCRYPTION_KEY` (32-byte hex/base64), `SESSION_SECRET`, `ADMIN_EMAIL`/`ADMIN_PASSWORD`. Production also requires `DATABASE_URL` (PostgreSQL) and Redis (`UPSTASH_REDIS_REST_URL/TOKEN` or `REDIS_URL`).
2. `npm install`
3. `npm run migrate` (PostgreSQL schema) · `npm run seed` (dev demo merchants A/B + admin)
4. `npm start` — without `DATABASE_URL` it boots in **in-memory dev mode** (data lost on restart; never production).

## Flow
Merchant backend → `POST /v1/orders` (HMAC) → gateway snapshots that merchant's MID/VPA onto the order → hosted `/checkout/<token>` renders that merchant's QR → customer pays → gateway verifies with the **snapshot MID** → exact-amount `TXN_SUCCESS` marks `SUCCESS` once, writes a permanent transaction, and fires a signed webhook. Full API reference: [docs/API.md](docs/API.md).

Order IDs: `OOR` + 13 cryptographically-random uppercase alphanumerics (16 chars), DB-unique, collision-retried, generated only on the backend.

## Tests
`npm test` — runs the full suite (merchant A/B MID+VPA isolation, OOR format/10k uniqueness, cross-merchant 404, amount tampering, fake success, exact amount, inactive config, idempotency, signature/nonce/timestamp attacks, secret leakage, role isolation, analytics vs stored transactions) against the in-memory store and a local stub Paytm HTTP server. Do not trust a claim of passing that you have not run.

## Deployment (Render)
Web service: build `npm install`, start `npm start`. Set all env vars above, provision PostgreSQL + Redis, run `npm run migrate` once, set `BASE_URL` to the public URL and `NODE_ENV=production`.

## Honest limitations
- The preserved Paytm `order/status` check is **unauthenticated by design of the original integration** (no merchant key/checksum exists to add). Anyone who knows a MID + order ID could query Paytm directly; the gateway mitigates by exact-amount + status checks and `requires_review` on mismatch, but it cannot cryptographically authenticate the provider response. Treat `requires_review` volume as a fraud signal.
- In-memory store and in-memory nonce/rate-limit fallbacks are **dev/test only**; production needs PostgreSQL + Redis.
- Webhook SSRF checks resolve DNS at config time; a DNS-rebinding attacker with a custom domain could still race delivery — pin/validate at delivery in high-assurance deployments.
- PgStore is implemented against the same repository interface and migration SQL, but the automated test suite runs against the in-memory store + stub Paytm; run a staging pass against real PostgreSQL before production.
- Checkout QR uses the qr-code-styling CDN (as the original did) with a server-side `qrcode` fallback image at `/api/checkout/:token/qr.png`.
