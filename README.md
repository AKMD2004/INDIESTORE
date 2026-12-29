# INDIESTORE Fullstack

Turkish-language independent game storefront with an Express API, SQLite persistence, account roles, an inventory-backed key library, and a sandbox checkout.

## Run locally

```bash
npm install
npm start
```

Open `http://localhost:3000`. The default payment provider is `sandbox`; checkout uses server-side prices and assigns a stocked key atomically. Set `DB_PATH` to a non-empty path to use another database. Empty or whitespace-only values use `indiestore.db` beside `db.js`.

Node.js 18 or newer is recommended. Node 22.5+/24 uses the built-in synchronous SQLite driver when available; older supported Node releases continue through the configured fallbacks.

`db.js` tries `better-sqlite3`, Node's built-in `node:sqlite`, then `node-sqlite3-wasm`. Existing English-named tables are migrated in place; Turkish compatibility views (`Kullanicilar`, `Oyunlar`, `Oyun_Anahtarlari`, `Yorumlar_Puanlar`) expose the required relational entities. Shutdown checkpoints WAL and closes SQLite.

## Configuration

Set these environment variables in the process environment or a local `.env` file:

| Variable | Purpose |
| --- | --- |
| `PORT`, `HOST` | HTTP listener (defaults: `3000`, `0.0.0.0`) |
| `DB_PATH` | Optional SQLite file path |
| `JWT_SECRET` | Required in production; use a long, random value |
| `ADMIN_EMAIL` | Promote an existing account with this email to `Yönetici` at startup |
| `ADMIN_API_KEY` | Optional additional admin API credential; send as `x-admin-key` with an authenticated request |
| `PAYMENT_PROVIDER` | `sandbox` (default) or `stripe` |
| `STRIPE_SECRET_KEY` | Stripe test/live secret key when using Stripe Checkout |
| `STRIPE_WEBHOOK_SECRET` | Signing secret for the Stripe webhook endpoint |
| `STOREFRONT_URL` | Public storefront base URL used for Stripe return URLs |
| `FRONTEND_DIR` | Optional directory containing a standalone `index.html` |

In production, configure HTTPS, a strong `JWT_SECRET`, and gateway test/live keys appropriate to the deployment. Sandbox checkout is refused in production. Never expose Stripe secrets or `ADMIN_API_KEY` to the browser. Create the account named by `ADMIN_EMAIL` first, then restart the service. New developer accounts remain unverified until an administrator approves them.

For a separately hosted static frontend, set `window.API_BASE_URL` before `script.js` loads, or set the `api-base-url` meta tag. Use either the API origin (for example, `https://api.example.com`) or its `/api` URL. When served by Express, the frontend uses the same-origin `/api`; a `file://` preview defaults to `http://localhost:3000/api`.

## Stripe test checkout

1. Use Stripe test-mode credentials and set `PAYMENT_PROVIDER=stripe`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and `STOREFRONT_URL`.
2. Start the server and forward Stripe test events to `http://localhost:3000/api/payments/stripe/webhook` with the Stripe CLI.
3. Sign in, add an approved in-stock game, and proceed to Stripe Checkout using Stripe's documented test payment data.
4. Confirm the webhook completes the payment, `/api/orders/my-keys` shows the purchased key, and the storefront clears the cart after returning with a confirmed session.

Checkout validates the authoritative server price, TRY currency, approval, stock, and payment status. Stripe inventory is reserved while the hosted session is active; verified webhook events atomically fulfill orders. Sandbox mode requires no gateway credentials. Stripe Checkout is the implemented real gateway; an iyzico provider adapter is not included.

## Main API routes

- `GET /api/health`, `GET /api/games`, `GET /api/games/:gameId`
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/developer/apply`
- `POST /api/orders/checkout`, `GET /api/orders/my-keys`, `GET /api/orders/payment-status`
- `POST /api/games/:gameId/reviews`
- Verified developer: `POST /api/developer/games`, `POST /api/developer/games/:gameId/keys`, `GET /api/developer/analytics`
- Administrator: `GET /api/admin/developers/pending`, `PATCH /api/admin/developers/:userId/verification`, `GET /api/admin/games/pending`, `PATCH /api/admin/games/:gameId/approval`, `GET /api/admin/reviews`, `PATCH /api/admin/reviews/:reviewId/moderation`
- Stripe webhook: `POST /api/payments/stripe/webhook`

The store includes an approved catalog, game details/system requirements, account registration and login, cart/checkout, persistent keys, developer submissions and analytics, and admin approval/moderation. Ratings are restricted to 1-5 and feedback is limited to verified purchasers.
