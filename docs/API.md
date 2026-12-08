# OOR Merchant API — v1

Base: `https://gateway.example` · All amounts are **integer paise**. Currency: `INR` only.

## Authentication (HMAC-SHA256)
Every request carries:
- `X-OOR-Key-Id`: your key id (`oor_key_…`)
- `X-OOR-Timestamp`: unix seconds (must be within ±300s)
- `X-OOR-Nonce`: unique random string per request (replays are rejected)
- `X-OOR-Signature`: hex HMAC-SHA256 of `timestamp + "." + nonce + "." + METHOD + "." + path + "." + sha256hex(rawBody)` using your API secret.

```js
const crypto = require('crypto');
function sign(secret, method, path, body) {
  const ts = String(Math.floor(Date.now()/1000));
  const nonce = crypto.randomBytes(8).toString('hex');
  const bodyHash = crypto.createHash('sha256').update(body).digest('hex');
  const sig = crypto.createHmac('sha256', secret).update(`${ts}.${nonce}.${method}.${path}.${bodyHash}`).digest('hex');
  return { 'X-OOR-Key-Id': KEY_ID, 'X-OOR-Timestamp': ts, 'X-OOR-Nonce': nonce, 'X-OOR-Signature': sig, 'Content-Type':'application/json' };
}
fetch(BASE + '/v1/orders', { method:'POST', headers: sign(SECRET,'POST','/v1/orders', body), body });
```

## Endpoints
### POST /v1/orders
Body: `{ "amount_paise": 7900, "currency": "INR", "merchant_reference": "ORDER-10025", "description": "Premium subscription" }`
Optional header `Idempotency-Key`: same key + same body replays the stored response; same key + different body → `409`.
Response `201`: `{ "status":"created", "order_id":"OOR8F2K9XQ1M7AB", "amount_paise":7900, "currency":"INR", "payment_url":"https://gateway.example/checkout/<token>" }`
Redirect/return the customer to `payment_url`. Never create orders from a browser and never trust a browser-reported amount or success.

### GET /v1/orders/:order_id — own orders only (another merchant's order → 404)
### POST /v1/orders/:order_id/cancel
### GET /v1/webhooks/config · PUT /v1/webhooks/config `{webhook_url, events}` · POST /v1/webhooks/test
### GET /v1/health — `{ ok, merchant_status, payment_config_active, webhook_configured }`

Errors: `400` validation · `401` signature/timestamp/nonce · `403` merchant not approved / config not active · `404` not found (incl. cross-merchant) · `409` idempotency conflict · `429` rate limited.

## Webhooks
POSTed to your HTTPS URL with headers `X-OOR-Signature` (HMAC-SHA256 of the raw body with your webhook secret) and `X-OOR-Event-Id`.
Payload: `{ "event":"payment.success", "event_id":"EVT_…", "order_id":"OOR…", "merchant_reference":"ORDER-10025", "amount_paise":7900, "currency":"INR", "status":"SUCCESS" }`
Events: `payment.success`, `payment.failed`, `payment.expired`, `payment.amount_mismatch`. Deliveries retry with exponential backoff; verify the signature and deduplicate on `event_id` before fulfilling.
`payment.amount_mismatch` fires when the provider confirms a payment whose amount differs from the order amount (underpaid or overpaid): the order moves to `requires_review` and is closed — it can never become successful afterwards. Its payload adds `expected_amount_paise`, `paid_amount_paise` and `reason` (`underpaid` | `overpaid`). `payment.expired` fires when no payment arrives before the order's expiry; that order is closed too.
