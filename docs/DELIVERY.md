# Development and release guide

## Run the supplied applications

Use two terminals from the project root. The commands use Corepack to select each manifest's pnpm version. A working registry connection or populated package store is required for the first frozen install.

**Port assignment · 12 December 2026.** Backend admin uses [http://localhost:3000](http://localhost:3000), the storefront uses [http://localhost:3001](http://localhost:3001), and product, order and payment APIs use ports 4000, 4001 and 4002. Both Next apps previously defaulted to 3000. The client `dev` and `start` scripts now bind to 3001.

**Terminal 1 · backend and admin**

```powershell
cd backend
corepack pnpm install --frozen-lockfile
corepack pnpm dev
```

**Terminal 2 · storefront on its own port**

```powershell
cd client
corepack pnpm install --frozen-lockfile
corepack pnpm exec next dev --turbopack --port 3001
```

Open [storefront](http://localhost:3001) and [admin](http://localhost:3000). The storefront shows a catalogue availability message until the API can read PostgreSQL. The three health responses identify the process and timestamp. The legacy order and payment collections still return empty arrays. Stop the foreground dev servers with Ctrl+C.

```powershell
Invoke-RestMethod http://localhost:4000/health
Invoke-RestMethod http://localhost:4001/health
Invoke-RestMethod http://localhost:4002/health
Invoke-RestMethod http://localhost:4000/products
Invoke-RestMethod http://localhost:4001/orders
Invoke-RestMethod http://localhost:4002/payments
```

### Run the catalogue against PostgreSQL

From `backend/`, start PostgreSQL with `docker compose up -d postgres` and check that it is running with `docker compose ps`. An existing UTF-8 PostgreSQL development database also works. Set `PRODUCT_DATABASE_URL` in the backend's `.env`, or use the shell variable below. Existing shell variables take precedence over the file. Use either this filtered product service command or the full backend dev command above, since both bind the same product port.

```powershell
$env:PRODUCT_DATABASE_URL = 'postgresql://lama:lama@127.0.0.1:5432/product_service'
corepack pnpm --filter @repo/common build
corepack pnpm --filter @repo/product-service db:migrate
$env:CATALOGUE_ALLOW_DEMO_SEED = 'true'
corepack pnpm --filter @repo/product-service db:seed:demo
Remove-Item Env:CATALOGUE_ALLOW_DEMO_SEED
corepack pnpm --filter @repo/product-service dev
```

The seed contains sample prices, ratings, specifications and warranty text. The CLI refuses to run it unless `CATALOGUE_ALLOW_DEMO_SEED=true` is set. Set the flag only for an isolated development database. Reruns preserve existing price, publication and stock changes. If PostgreSQL is unavailable, `CATALOGUE_PREVIEW_DEMO=true` enables a development-only read preview directly from that fixture. The preview does not enable quoting, orders or payment. Use the [approval workflow](CATALOGUE-APPROVAL.md) to import real product records to staging or production.

### Run against the Neon development branch

The workspace is linked through `.neon` to project `roi-stationers-dev` (`tiny-cherry-70380051`) and branch `production`. The branch name is inherited from the requested Neon target; treat this project as disposable development infrastructure, not as the live shop database. Neon-generated connection values live in the ignored root `.env.local`. The product service loads `backend/.env` first and root `.env.local` second. A backend `PRODUCT_DATABASE_URL` explicitly overrides the generic Neon `DATABASE_URL`, which allows local and cloud configurations to remain intentional. Never paste the connection value into source control, tickets or logs.

The linked Neon config is `neon.ts`. Reconcile/provision it and refresh environment variables with:

```powershell
npx neon@latest deploy
```

Apply the service migrations to the linked development branch. Demo seed is opt-in and belongs only on a disposable development branch:

```powershell
corepack pnpm --dir backend --filter @repo/product-service db:migrate
$env:CATALOGUE_ALLOW_DEMO_SEED = 'true'
corepack pnpm --dir backend --filter @repo/product-service db:seed:demo
Remove-Item Env:CATALOGUE_ALLOW_DEMO_SEED
```

From the repository root, start the product API and storefront in separate terminals (Node 24.24.0 is pinned in `.node-version`):

```powershell
npm run dev --prefix backend/services/product
npm run dev --prefix client
```

The product API uses port 4000; the storefront uses port 3001. `/v1/products` should return the seeded records and a fresh request to `/` should server-render catalogue data. For the 14 December verification, the API returned HTTP 200 with 12 products (first SKU `HP-ST585`), the storefront returned HTTP 200 and its HTML contained “HP Smart Tank 585 All-in-One”. Migrations 001–008 were applied and Neon reported Postgres 18.7. CLI schema, seed and import operations prefer `PRODUCT_MIGRATION_DATABASE_URL`, then Neon's `DATABASE_URL_UNPOOLED`, before falling back to `PRODUCT_DATABASE_URL`; application traffic keeps using the normal application URL. This keeps migration traffic on Neon's direct connection path. The sample records are fixtures and must not be published as merchant-approved stock.

In local development the sample catalogue is displayed without a preview banner. Quote and order rules remain server-calculated; the production approval gate continues to hide unapproved demo records. Keep this branch and its seed separate from the live shop.

### Neon agent tooling for this project

The repository installs the official Neon `neon`, `neon-postgres` and `neon-auth` skills under `.agents/skills/`, with upstream versions recorded in `skills-lock.json`. The Codex project MCP entry lives in `.codex/config.toml`; it uses the OAuth URL (no API key in the repo), is pinned to project `tiny-cherry-70380051`, and exposes the `projects`, `branches`, `schema`, `querying`, `neon_auth`, `observability` and `docs` categories. Codex will request Neon sign-in when the MCP is first used. The CLI reported all three installed skills as `up to date`; verify later with `npx neon@latest skills status`. This setup preserved the existing `.neon` project/branch link and `neon.ts` service configuration; do not rerun `neon init` just to install these tools.

Root `npm run build` runs the client and backend production builds sequentially. The 14 December run passed both. Next.js emitted a non-blocking workspace-root warning because the Neon root `package-lock.json` and client `pnpm-lock.yaml` both exist; it selected the repository root. The dependency lockfiles are intentionally retained, and the warning did not affect build output or the live catalogue check.

### Run the local seeded-catalogue admin console

The admin app at [http://localhost:3000](http://localhost:3000) now reads the product service on port 4000 and displays the seeded 12-product catalogue, current KES prices, sellable stock and recent changes. Start the product service with `ADMIN_DEV_ACCESS=true` in the ignored root `.env.local` (already configured in this checkout), then start the admin app:

```powershell
npm run dev --prefix backend/services/product
npm run dev --prefix backend/apps/admin
```

The console supports search, edits to unapproved development product name/price/description, reasoned stock adjustments, audit history and JSON import through the evidence-backed catalogue manifest. Edits use expected row versions; stock decreases cannot cross reserved units. Approved product facts are locked and must be changed through reviewed import. Every imported product now produces a per-product `catalogue.imported` audit record in the same transaction as its product and inventory writes. The console does not provide staff accounts or production access yet: `NODE_ENV=production` makes the page unavailable, while the API requires the local opt-in flag, loopback caller and `http://localhost:3000` origin and fails closed outside development. Do not expose this development console to a network or use it as production authentication. The next admin gate is ADM-01 staff identity, roles and sessions.

### Admin experience and reference adaptation

The admin shell now uses the storefront's Libertinus Serif Display and Nunito fonts, warm paper background, restrained green accents, rounded surfaces, spacing scale, focus treatment and narrow-screen navigation. Its operational links target real areas on this page: catalogue, stock, evidence-backed approvals, recent activity and guest order lookup. The storefront itself was not modified. The data cards and table remain connected to the product API; no sales, customer or payment metrics are fabricated.

The supplied [`safak/e-commerce-ui` completed/admin reference](https://github.com/safak/e-commerce-ui/tree/completed/admin) was inspected at the `completed` commit's `admin/` directory. It offers dashboard and CRUD layout patterns, but its users, payments, orders, product catalogue, charts and sample content are mock data for a different business; its admin app is on Next 15.3 and the repository contains no license file. No source files, images or mock records were copied into Roi. The useful layout ideas were reimplemented against Roi's existing data/API and design system. Admin lint, typecheck and production build passed after the UI update; the client lint and typecheck also passed. The admin and product API returned HTTP 200 and the API exposed all 12 development seed products. A connected-browser screenshot review could not be completed in this environment; keyboard and narrow-screen visual review remain part of ADM-02 acceptance.

Migrations `007_catalogue_admin_operations.sql` and `008_catalogue_import_audit.sql` add version checks, the audit table and import audit actions. On 14 December, the Neon-backed API listed 12 fixture rows, saved a price edit and restored the original price, adjusted stock and restored the original count, rejected stale product/stock writes with 409, rejected a reduction below the reserved floor with 409, denied a missing Origin with 403, and rejected an incomplete approval manifest with 400. A transaction-scoped valid-manifest check verified that product creation, opening stock and the `catalogue.imported` actor/evidence audit are written together, then rolled the transaction back. A second end-to-end check changed the HP-ST585 price and stock through the admin API, confirmed the storefront detail rendered the changed values, then restored both values. All 12 database fixture prices and on-hand counts now exactly match `demo-catalogue.json` (`seed_drift=0`); HP-ST585 is KSh 31,500 with 7 on hand and 0 reserved. Eight audit records remain for the retained edit/stock test operations; the valid-import verification left no product or audit data behind. The admin app returned HTTP 200 with seeded product data.

After the banner removal and admin console implementation, root `npm run build` passed again after the import-audit migration/code changes: the Next 15.5.29 storefront built and all five backend Turbo build tasks succeeded, including the Next 16.5.1 admin. Backend lint passed; backend typecheck passed in all six packages; client lint passed. A production-mode product API previously returned 404 `ADMIN_OPERATIONS_DISABLED` from the admin route and continued to return zero unapproved products publicly. After restarting development, admin, storefront and API returned HTTP 200. The storefront rendered HP-ST585 and no preview-banner copy; the admin showed its import control and the API returned 12 seeded products with eight retained edit/stock audit rows. Database price and opening-stock values had zero drift from the 12-row fixture. The storefront needed a 55-second initial post-build dev compile; the successful response was verified after compilation.

### Staff identity and role foundation

Migration `009_admin_staff_access.sql` adds an application-owned staff identity subject/email/role map plus a separate grant/role-change/revocation audit. Allowed roles are `admin`, `merchandiser`, `stock_manager`, `order_operator` and `finance_operator`. A direct Neon transaction check accepted a `stock_manager` grant and its audit entry, rejected an unsupported `superuser` role at the database constraint, and rolled back both test rows. No staff rows are provisioned.

The earlier CLI timeout and “not configured” status are superseded by the 14 December Auth execution update below. The project is in AWS `eu-west-2`. CLI project settings showed zero IP allow-list entries and zero project-level VPC restrictions, with both public/VPC block flags false. The organization VPC endpoint query requires a region the installed CLI does not offer for this project, so organization-level endpoint inventory remains unverified. No network protections were changed. Keep customer checkout guest-first. Before hosted admin writes, configure the approved HTTPS admin domain, production email and secret storage, and verify the production session lifecycle and staff role matrix per the [Neon production checklist](https://neon.com/docs/auth/production-checklist).

#### 14 December Neon Managed Auth implementation

Managed Auth is provisioned on the disposable development project’s branch named `production`; that branch name does not mean the shop is production-ready. Neon reports Better Auth as active, localhost trusted, and email/password sign-up disabled. The same sign-up endpoint is rejected by the admin Next route. The root `.env.local` holds the branch URL/JWKS values and a generated 32-byte cookie secret and is ignored by Git; only the public configuration names are documented. `neon.ts` now enables Auth while preserving the prior branch TTL/configuration. No staff users, grants, or real credentials were created.

The admin uses Neon’s Next server/client SDK for session handling, renders a Roi-styled staff sign-in page, denies unprovisioned identities, and sends the signed session token to the API. The product API verifies JWT signatures/issuer through Neon JWKS, then resolves an active subject in `catalogue_admin_staff`; per-route role gates distinguish merchandiser edits/imports from stock-manager adjustments, with admin override. Audit actors come from the verified subject. The feature flag remains off in the live local console because the staff allow-list is empty; enable `ADMIN_AUTH_REQUIRED=true` in both app environments together only after an authorized staff identity has been provisioned.

An admin-only `/v1/admin/staff` API and dashboard panel now grant or change roles for **existing** Neon identities. Grant verifies both Auth subject and email against `neon_auth.user`; role/access changes require a reason and write before/after audit snapshots in the same transaction. A global transaction advisory lock serializes staff mutations, and the last active admin cannot be demoted or revoked. The API returns unavailable when `ADMIN_AUTH_REQUIRED` is off and requires an authenticated `admin` role otherwise. This is post-bootstrap staff management, not identity creation: self-sign-up remains disabled and the first administrator still requires a controlled Neon Auth bootstrap.

Verification on 14 December: backend lint, six-package typecheck and production build; admin session endpoint returned HTTP 200 with an unauthenticated `null` session; `/sign-in` and the local seeded admin returned HTTP 200; a test sign-up was denied with HTTP 403; auth-required API mode returned HTTP 401 for missing, malformed, forged and expired tokens. A valid signed-in session, unknown/inactive subject result, positive role permissions, per-role denials, and verified-actor mutation audit could not be exercised without a provisioned staff identity. The outer admin route still retains its local-development/network guard and the admin page remains unavailable in production, so the implementation is not a hosted staff deployment. Organization-level network inventory, approved HTTPS origin, production email/deliverability, hosted secret storage, and owner ratification of DEC-06 remain open.

### Admin order operations

Migration `010_order_operations.sql` adds a separate per-order fulfilment state/version and request-keyed staff audit. It has been applied to the disposable Neon branch. Payment confirmation remains owned by M-Pesa reconciliation; the staff API cannot manually mark an order paid. Staff can request a Daraja status check for reconcilable attempts, but the provider result and existing amount/phone/receipt validation remain authoritative.

The product API exposes `/v1/admin/orders` for a bounded recent queue, `GET /v1/admin/orders/:reference` for details and audit, `POST /:reference/fulfilment` for guarded state changes, and `POST /:reference/payments/reconcile` for reconciliation. These routes inherit the admin network/development guard and Neon subject/role middleware. Order operators (and admin override) can view customer handoff details and advance a confirmed order; finance operators can view payment data and request reconciliation, with contact and delivery-address fields removed from their detail response. The UI offers: start preparation; for collection, mark ready then record collection; for delivery, record dispatch then delivery. Each mutation requires a minimum-length reason, request UUID and expected fulfilment version. A replay with the same request key and payload returns the committed state, while a changed payload or stale version conflicts. State changes and actor/reason snapshots commit in one PostgreSQL transaction.

The printable panel is labeled an **internal order record**, not a tax invoice/fiscal receipt. It uses captured order lines and totals. Finance and merchant must still define the approved customer receipt, dispatch evidence, collection identity check, late-payment recovery, refund and exception procedures in DEC-02/DEC-03 before these are promised.

Verification on 15 December: migration 010 applied; product-service and admin TypeScript checks passed; backend six-package lint passed and production build succeeded (admin Next build and all five Turbo tasks). Live `GET /v1/admin/orders` returned HTTP 200 with `data: []`; malformed order reference returned HTTP 400. Admin, sign-in, storefront and product health routes returned HTTP 200; storefront rendered the seeded product, and public product API returned 12 records. No actual order rows exist to exercise details/transitions, and no staff identity exists for authenticated role/actor tests. OPS-01 is therefore Partial, not Verified.

#### 15 December demo administrator provisioning status

The requested development account is **not created**. The intended reserved address is `roi.dev.admin@example.test`; Neon Auth's `neon_auth.user` has zero rows for it and `catalogue_admin_staff` has zero staff grants. Provider sign-up remains disabled. A direct SDK request did not return before the local command was stopped; it is not counted as a provider-level sign-up test. The authenticated Neon CLI could not be started with `npx neon@latest` in this environment, and the connected-browser runtime timed out before the Neon Console could be opened. No Neon Auth setting was changed in this attempt, no credentials were saved, and no unsupported direct SQL was used to create an Auth user. This is the sole blocker to an actual demo-user sign-in and positive admin-role E2E test.

Once Neon Console or its authenticated CLI is reachable, create the dev identity through Neon’s supported Auth control plane (keep registration invitation-only; do not leave public sign-up enabled). Then grant its returned immutable Auth subject the `admin` role in `catalogue_admin_staff` and write the corresponding `catalogue_admin_staff_audit` entry in the same transaction. Verify sign-in/session restoration, full admin page access, catalogue edit and stock adjustment with audit actors matching that subject, then confirm merchandiser/stock-manager restrictions with separate roles or test identities. Only after this may `ADMIN_AUTH_REQUIRED=true` be enabled in the shared local environment. The local feature flag stays off until this is complete, preserving the existing localhost-only seeded console.

To make the first grant reproducible without weakening the closed sign-up boundary, [`bootstrap-first-admin.psql`](../backend/services/product/db/bootstrap-first-admin.psql) now prompts for the existing Neon Auth subject, exact email and operator name. It checks that the subject/email pair exists, refuses any non-empty staff table, takes the same advisory lock as staff management, and commits the initial `admin` grant with a bootstrap audit record in one transaction. Run it only after creating the identity through Neon Auth and verifying its subject in the Console; do not paste credentials into the script. A rollback-only dry run against the development branch confirmed PostgreSQL accepts the `DO` block and rejects a non-existent UUID before any staff-table write. No grant was committed; the full psql prompt flow and valid-identity branch remain unverified because `psql` is unavailable and no Neon Auth identity exists. Keep `ADMIN_AUTH_REQUIRED` off until the real sign-in and protected admin/API flow passes.

Start Next from `client/`. For a different API origin, set `CATALOGUE_API_URL` in the client server's environment. It defaults to `http://127.0.0.1:4000`. The Next server fetches `/v1/catalogue` on each fresh request. Reload a page to see a database change. API examples include `/v1/products?department=office-paper&sort=price-asc&pageSize=5` and `/v1/products/paperone-a4-80gsm`. Run `node backend/scripts/sync-catalogue-contract.mjs --check` from the project root after changing a shared schema.

To exercise the original tutorial topology, `corepack pnpm infra:up` requests all three Compose services. Check image availability and local ports 5432, 27017 and 9092. `corepack pnpm infra:down` stops that Compose stack.

### Run guest checkout quotes

Re-run the migration command to apply `002_checkout_quotes.sql`. In development, add the PaperOne A4 demo ream (SKU `PO-A4-80`) to the bag, follow **Proceed to checkout**, choose delivery or collection, then select **Get quote**. The Next server passes product IDs and quantities to the API, which reads current prices and available stock, computes fees and saves a dated quote snapshot.

The development policy offers Nairobi delivery at KSh 350 and waives that fee at a merchandise subtotal of KSh 5,000 or more. Store collection is free. Quotes expire in 15 minutes. Six demo reams at KSh 780 each total KSh 5,030 with delivery and KSh 4,680 with collection. Seven total KSh 5,460 with delivery. These values are for testing.

To exercise a different policy, set `CHECKOUT_DELIVERY_POLICY` to JSON in the backend environment and restart the product service. Give each zone or collection location a unique ID. Amounts are integer KES minor units, so `35000` means KSh 350. Omit `freeFromMinor` for a flat fee. Use a new version when rules change. The product service requires a configured policy to enable checkout in production. [Example environment](../backend/.env.example)

```powershell
$request = @{
  lines = @(@{ productId = 6; quantity = 6 })
  fulfilmentOptionId = 'nairobi'
} | ConvertTo-Json -Depth 4
Invoke-RestMethod http://localhost:4000/v1/checkout/options
Invoke-RestMethod http://localhost:4000/v1/quotes -Method Post -ContentType 'application/json' -Body $request
```

The endpoint returns HTTP 201 with a quote reference and expiry. HTTP 409 identifies an unavailable option or reports available quantities per affected line. HTTP 400 rejects invalid quantities and client-supplied prices. Before opening this endpoint publicly, configure request rate limits and a retention job for unused expired quotes. Keep quote rows that are referenced by orders.

With the local API running against a freshly seeded development database and the default demo policy, run `node --test backend/services/product/test/demo-quotes.mjs` from the project root. Set `QUOTE_TEST_API_URL` when the local API uses a different port. The smoke tests create development quotes for the demo ream.

#### Guest quote verification

On 11 December, PostgreSQL integration tests confirmed the migration and its rerun, persisted quote snapshots, the 15-minute demo expiry, quantity limits, rejected client-supplied prices, unavailable options and products, and unchanged inventory counts after quoting. Six demo reams cost KSh 5,030 with delivery and KSh 4,680 with collection. A controlled KSh 5,000 subtotal qualified for free delivery. Seven reams cost KSh 5,460 with delivery. A separate policy with a different fee, threshold and expiry produced the expected totals, and the production-mode API returned 503 without a configured policy.

#### Neon development database verification

On 14 December, `npx neon@latest init -y --org-id org-flat-bar-70065271 --project-id tiny-cherry-70380051 --branch production --services postgres` linked the configured workspace to `roi-stationers-dev`. `npx neon@latest deploy` succeeded and reported no pending branch policy changes; it refreshed five Neon environment variables into ignored root `.env.local`. The product service connected over TLS using `pg`, confirmed database `neondb` on PostgreSQL 18.7, applied catalogue migrations 001–007, and the development-only demo seed checked all 12 products. With the product API and Next storefront running, `GET /v1/products` returned HTTP 200 and `total: 12`; `/` returned HTTP 200 with the first product rendered in server HTML. No credentials or connection strings are included in this record. This verifies the disposable development connection and sample catalogue path, not production provisioning or approval of any fixture.

Build evidence from the repository root:

```text
> npm run build
> npm run build --prefix client && npm run build --prefix backend
▲ Next.js 15.5.29
✓ Compiled successfully in 2.7min
▲ Next.js 16.5.1 (admin)
✓ Compiled successfully in 38.4s
Tasks: 5 successful, 5 total
Time: 2m5.443s
exit_code: 0
```

#### Production catalogue gate verification

On 14 December, the Neon development database still contained 12 demo records with no merchandising approval. A separate local product-service process was started with `NODE_ENV=production`, port `4010`, and a temporary test-only delivery policy so quote behavior could be reached without touching the development service on port 4000:

```text
GET /v1/products                      HTTP 200 · total 0
GET /v1/products/hp-smart-tank-585    HTTP 404
POST /v1/quotes (demo product ID 1)   HTTP 409 · ITEMS_UNAVAILABLE
```

The production approval predicate excluded demo products from list, detail and quote inputs. The quote was rejected before a quote row could be written. The smoke process was stopped after verification. No demo record was approved or modified. This does not verify the evidence-backed importer against a real merchant manifest; that remains blocked on CAT-01 source evidence.

#### Navigation and support crawl

On 14 December, the configured 20 category links each returned HTTP 307 to the valid department-filter route. The implemented `/support/orders`, `/wishlist` and `/checkout` routes returned HTTP 200. The source crawl found the mobile drawer's “Sign in” CTA led to unimplemented `/account`, utility links led to unimplemented `/support` and `/journal`, and Instagram/X icons used `href="#"`. The drawer CTA now targets the implemented guest order tracker, the utility action opens the configured email client, and nonfunctional social placeholders were removed. Existing layout classes and spacing were left intact. Full keyboard interaction (open/close, Escape, focus trapping/return), mobile-width visual inspection, and approved support/policy destinations remain outstanding; see [UX-01](PROJECT-TRACKER.md#delivery-board).

The full root `npm run build` passed after the main navigation fixes (client Next 15.5.29 and backend Turbo 5/5). A final removal of the dormant account-link branch then passed `npm run lint --prefix client` and `npm run build --prefix client`. After stopping Next dev before building and restarting it once the build had finished, the Neon-backed home page and product API both returned HTTP 200; the home HTML included the first seeded product and the “Track an order” action. The computer-use runtime exposed only Docker Desktop and no browser window, so no interactive keyboard or responsive visual result is claimed from this pass.

On 15 December, a source-level keyboard audit found that the mobile focus trap checked whether each link itself was `inert`, but not whether it sat inside an inert collapsed department. It could therefore include hidden submenu links in the Tab cycle. `useFocusTrap` now excludes descendants of inert/ARIA-hidden ancestors and CSS-hidden items, wraps both forward and reverse Tab if focus leaves the dialog, and cancels pending autofocus on close. The mobile drawer is marked `inert`/`aria-hidden` as soon as it starts closing, while the exit animation continues. Focused ESLint, full client `tsc --noEmit`, and Next 15.5.29 production build passed. A 15 December connected-browser retry reported “Local browser access is unavailable for this chat”; live keyboard, Escape, focus restoration and mobile visual checks remain unverified. Keep UX-01 Partial until that runtime review is possible.

The follow-up environment check confirmed that all three local development services were listening and healthy: admin `http://localhost:3000/` (200), storefront `http://localhost:3001/` (200), and product API `http://localhost:4000/health` (200). The full client lint command was attempted but did not finish within the available run window; it was stopped, and ESLint was run directly on the two changed navigation files successfully. Do not represent this as a fresh full-repository lint pass. The storefront's live keyboard and responsive checks remain open.

Next dev and `next build` share the client's `.next` directory. Do not run them concurrently: this pass produced temporary manifest-file errors and a 500 while both were active. Stopping dev during the build, then restarting it after build completion, restored the app; the final warm request returned 200.

Both local API smoke tests passed. In mobile Chrome against the production storefront build, a guest added six demo reams from the product page, checked out through the bag, and obtained the expected Nairobi delivery and collection totals. After the database price changed to KSh 800 per ream, the quote showed KSh 5,150 with delivery. When stock fell to two, the guest accepted the smaller quantity and received a new KSh 1,950 quote. A simulated quote write outage kept the two reams saved. The request recovered after the table was restored. The browser showed an expiry message after its clock passed the quote deadline.

### Place and recover a guest order

Run the migration command again to apply `003_checkout_orders.sql`. In the storefront, request a quote, fill in a guest name and email, and select **Place order**. Delivery also requires an address. A successful response shows the order reference and the deadline for the pending-payment stock hold. The default hold is 30 minutes. Set `ORDER_HOLD_MINUTES` in the product service environment to change it.

The browser keeps the quote reference and request key in session storage so **Check saved order attempt** can recover an interrupted submission in the same tab. `POST /v1/orders` returns 201 for the first commit and 200 with the same reference for an identical replay. `POST /v1/orders/recovery` requires both identifiers and returns the order reference, status, hold deadline, fulfilment label, totals and line quantities. Expired, changed and consumed quotes, reused keys and stock conflicts receive a 409. A fresh order revalidates the quote and current stock.

Run the expiry worker from `backend/` to release overdue holds. Schedule the same command every minute in staging and production so expired stock returns to the catalogue promptly. The worker releases expired pending orders in batches, leaving on-hand units intact. Worker scheduling, payment settlement and fulfilment remain launch operations.

```powershell
corepack pnpm --filter @repo/common build
corepack pnpm --filter @repo/product-service orders:release-expired
```

The integration test changes stock in a disposable UTF-8 PostgreSQL database named `order_test` or `order_test_<suffix>`. Apply migrations and seed that empty database, then run the product API against it. From `backend/`, use the same connection string for `ORDER_TEST_DATABASE_URL` as the running API's `PRODUCT_DATABASE_URL`.

```powershell
corepack pnpm --filter @repo/product-service... run build
$env:ORDER_TEST_API_URL = 'http://127.0.0.1:4000'
$env:ORDER_TEST_DATABASE_URL = 'postgresql://lama:lama@127.0.0.1:5432/order_test'
node --test services/product/test/demo-orders.mjs
```

#### Guest order verification

On 11 December, the product service build and lint passed, and the storefront production build passed. PostgreSQL 17.12 applied the order migration and accepted a second migration run. The HTTP integration test submitted the same quote and request key twice concurrently. The API returned 201 and 200 with the same order reference, stored one order and reserved stock once. It rejected reused keys with changed inputs, independently keyed submissions of a consumed quote, changed prices, expired quotes and a recovery request with the wrong key.

The test held the inventory row with a separate database connection until both final-unit requests were waiting on locks. One request returned 201, one returned HTTP 409 for insufficient stock, and PostgreSQL showed one order against those two quotes with one unit held. An injected inventory-write failure rolled back the order and both stock lines. Two expiry workers together released one hold, and an identical replay returned the original reference with expired status.

Mobile Chrome also verified that a double click and a lost success response still produced one delivery order. The guest retried with the same details, received the original reference and recovered the receipt after a reload. Two separate browser contexts submitted independent quotes for the last ream. One received an order and the other saw the stock conflict. PostgreSQL recorded one order and one reserved ream.

### Track a guest order

Apply `004_order_tracking.sql` with the usual migration command. Once checkout issues a receipt, use **Track this order** to open `/support/orders`. It reads the latest private tracking code from the tab's session storage. Guests can copy the code from the receipt and paste it on another device. **Clear code** removes it from the current tab. Keep the code private.

The storefront sends the code to the API in a request body. The browser address stays at `/support/orders`. The API requires an order reference and its separately issued key, returns the same 404 for an incorrect key or unknown reference, and returns only the order status, fulfilment label, amounts, line snapshots and hold or confirmation timestamp. Order status responses use `Cache-Control: no-store`.

The page displays pending payment, confirmed payment or an expired hold from the database, and **Refresh status** retrieves the current state. The integration test changes a disposable order to confirmed to exercise that display. Merchant tender selection and real settlement remain tracked in PAY-01 and DEC-02.

#### Guest tracking verification

The PostgreSQL 17.12 integration test applied and replayed migrations through `004_order_tracking.sql`. It verified a pending receipt, an expired hold, a confirmed fixture and stock consumption for that fixture. The tracking route rejected a reference without a key, returned the same 404 for a wrong key or unknown reference, and returned the receipt without contact data or the lookup secret. The product service build and lint passed.

Mobile Chrome opened tracking directly from the receipt, retained access after a reload, accepted the code in a separate browser context, and rejected a wrong code. After refreshing a pending order whose test fixture had been settled, the guest saw Payment confirmed. Clearing the saved code removed the status on reload. The browser address stayed at `/support/orders` throughout tracking. The production storefront build passed.

### Run M-Pesa payment tests

Apply migrations through `005_mpesa_payments.sql` before restarting the product API. Run a disposable PostgreSQL development database with the demo seed. From `backend/`, start the loopback simulator in one terminal.

```powershell
corepack pnpm --filter @repo/product-service mpesa:simulator
```

In the product API terminal, set `MPESA_MODE=simulator` and start the API. The simulator defaults to port 4110 and the callback base defaults to the product API's loopback address. Start the storefront and submit a collection order for a demo ream. From the receipt or private tracking page, enter a synthetic Kenyan mobile number and select **Send M-Pesa prompt**. The simulator uses no carrier credentials or real mobile-money transaction.

To finish a prompt locally, inspect the simulator's requests, then return a failed result or three copies of a success callback. The example uses the most recent request in a disposable run.

```powershell
$simulator = 'http://127.0.0.1:4110'
$request = @(Invoke-RestMethod "$simulator/simulator/requests")[-1]
$body = @{ result = 'success'; copies = 3 } | ConvertTo-Json
Invoke-RestMethod "$simulator/simulator/requests/$($request.CheckoutRequestID)/result" -Method Post -ContentType 'application/json' -Body $body
```

Use `result = 'failed'` to test a cancellation. **Check M-Pesa status** on the receipt reads the latest state. A verified failure keeps the order unpaid and leaves its hold available for a retry until expiry. A paid order shows its M-Pesa receipt. Ambiguous requests keep the existing attempt so a retry cannot send a second prompt.

For repeatable API verification, run the following with a fresh seeded `order_test` database. Use the same database for the API. Set the simulator and API origins when running on different local ports.

```powershell
corepack pnpm --filter @repo/product-service... run build
$env:PAYMENT_TEST_DATABASE_URL = 'postgresql://lama:lama@127.0.0.1:5432/order_test'
$env:PAYMENT_TEST_API_URL = 'http://127.0.0.1:4000'
node --test services/product/test/mpesa-payments.mjs
```

#### Safaricom sandbox configuration

For the actual sandbox, set `MPESA_MODE=sandbox` and configure `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_PASSKEY`, `MPESA_SHORTCODE` and the public HTTPS origin in `MPESA_CALLBACK_BASE_URL`. The adapter uses Safaricom's sandbox STK initiation and query endpoints. Route `/v1/payments/mpesa/callback/*` to the product API, preserve the path, and redact callback paths in proxy logs because each contains a private capability. Keep credentials in the service environment. Sandbox STK attempts take the order's whole-shilling KES amount. [Safaricom M-Pesa Express specification](https://www.safaricom.co.ke/images/Downloads/Tender_Documents/EOI_Safaricom_M-PESA_Integration_V1_002.pdf#page=10)

Run `corepack pnpm --filter @repo/product-service payments:reconcile` regularly alongside the stock hold expiry worker in staging. The reconciliation command queries known attempts and lists cases requiring attention. A late success or amount or phone mismatch requires review before fulfilment. A successful query without a callback also requires review until the provider receipt and amount can be verified. Bring the provider record, order reference, amount and receipt to the merchant's settlement or refund procedure.

#### M-Pesa verification

PostgreSQL 17.12 applied and replayed the migrations. The integration test used the product API and local Daraja-shaped endpoints for token issuance, initiation, status query and callback. Concurrent initiation produced one prompt for the order total. The cancellation case preserved the unpaid order and its hold, and a retry created a distinct attempt. Three identical callbacks produced one event, one receipt and one inventory consumption. The test also exercised a wrong callback secret, success without an authoritative result, a missing callback, a mismatched amount and settlement after expiry.

Mobile Chrome sent a prompt from guest checkout, displayed a failed payment, retried, and resumed the active attempt from the private tracking page. Three copies of the successful callback produced one settlement. The receipt and confirmed status survived reload. The storefront production build and backend build and lint passed.

The simulator is the verified provider environment for this pass. Real Safaricom sandbox callback delivery and merchant reconciliation approval are open in the tracker.

## Reproduce static and production checks

Run the storefront commands from `client/` in the order shown. Run the backend commands from `backend/`. Turbo builds upstream shared packages before package typechecking. Inspect the exit status of each command individually.

```powershell
# client
corepack pnpm run lint
corepack pnpm exec tsc --noEmit
corepack pnpm run build
```

```powershell
# backend
corepack pnpm run lint
corepack pnpm run typecheck
corepack pnpm run build
```

## Initial audit verification record

The audit on 10 December 2026 used separate clean temporary copies of both workspaces on Windows, with Node v26.13.0 and each manifest's pnpm pin. The source checkout had no installed dependencies or Git metadata. Docker CLI was unavailable during the audit.

| Check | Observed result |
| --- | --- |
| Frozen installs | Passed for the storefront with pnpm 11.23.0 and all seven backend workspace projects with pnpm 11.3.0. Registry downloads needed retries. |
| Storefront lint, types and production build | All exited 0. The build generated all 12 product detail paths. Node emitted a deprecation warning for `module.register()` during the build. |
| Storefront HTTP checks | The homepage and `/products/paperone-a4-80gsm` returned 200. An unknown SKU, `/checkout`, `/bulk-orders` and `/categories/office-paper` each returned 404 at this baseline. |
| Backend workspace, including admin | Turbo typecheck, production build and lint each exited 0 with `--concurrency=1`. The production admin homepage returned HTTP 200. |
| Three API starters and common | Filtered TypeScript builds and ESLint checks passed. All six requests to the compiled starter API returned 200 with the expected health identities and empty collection arrays. |
| Infrastructure and integrations | The initial audit covered the starter apps and HTTP routes. Commerce workflows and database checks are recorded in the subsequent verification sections. |
| Documentation | Validated the 51 local links and checked that all 22 work and decision IDs were unique and resolved. |

## Catalogue verification

On 11 December, catalogue verification used a disposable PostgreSQL 17.12 instance on Windows. The migration applied to an empty database and a second invocation did no schema work. The development seed inserted 12 products. Repeating it after changing the paper price to KSh 899.50 and availability to 35 preserved both changes. The product service and common package passed TypeScript builds and lint.

HTTP checks covered the full catalogue snapshot, filtered and sorted lists, pagination, search, invalid queries, remaining stock, a missing slug and removal from public reads when a product was unpublished. The catalogue contract sync check passed.

The storefront production build passed, including lint and type checks. A headless Chrome run changed the demo ream to KSh 912.34, then observed the new price on the listing, SKU search, product page, wishlist and structured data. A restored two-ream bag showed KSh 1,824.68. The department link showed two Office & Paper items. An unpublished product returned 404 and a simulated catalogue outage preserved both saved-item stores. The bag recovered after the catalogue became available again.

**15 December catalogue availability and build isolation.** `getCatalogue` retries once after a network/timeout or upstream 5xx response, with a bounded 2.5-second request timeout and 150 ms delay; it never serves stale price or stock data. Final failures emit a safe server log reason/status without logging the API origin or response body, and invalid payloads still fail closed. A fault proxy returned 503 once, then the live Neon catalogue: the page returned 200 with the seeded HP item after exactly two catalogue requests. With persistent 503s, the page returned its unavailable state and rendered the “Try again” action with no stale HP product; after the proxy recovered, the page rendered the product again. The button click itself was not browser-automated. The Next dev server now writes to `.next-dev` while production builds use `.next`; a production build completed while dev remained up, and dev still returned 200 with seeded content afterward. Full client lint, client `tsc --noEmit` and Next 15.5.29 production build passed. The temporary proxy and ignored test env file were removed.

## Test the first release

Add each acceptance test with the feature it covers. Use a disposable PostgreSQL instance in integration tests, the provider's sandbox for protocol tests and synthetic customer details in staging.

| Layer | Representative case | Evidence to keep |
| --- | --- | --- |
| Domain and contract | Integer KES amounts, fractional per-unit display, invalid quantities, delivery threshold, unsupported zone, expired quote and incompatible API response | Automated tests at rule boundaries and a response fixture consumed by the storefront |
| Database integration | Migration from empty and previous schema, repeat seed, duplicate SKU, concurrent buyers competing for final stock, retry after commit and lost response | Transaction results showing one reservation, correct available units and stable order reference |
| Payment integration | Success, decline, cancellation, pending timeout, duplicate callback, incorrect amount, late confirmation and refund | Sandbox references or a documented manual-tender rehearsal and ledger comparison |
| Browser and accessibility | Filter a department, keyboard search by SKU, navigate to detail, save a bag, refresh, obtain a quote, place order and check status. Repeat at mobile width with reduced motion. | End-to-end results for guests and staff, focus return from overlays, labelled form errors, empty states, outage states and working public links |
| Staff access | Guest lookup is scoped to the order. Staff roles control publish, stock, fulfilment and refund actions. Concurrent staff edits surface a conflict. | Integration assertions and a redacted audit entry for each privileged operation |
| Operations | Restart the API during a pending order, retry an interrupted job, restore a backup and find the same test order | Correlated request and order references, age of oldest pending attempt, restore duration and reconciled counts |

## Release rehearsal

For a repeatable delivery test, the fixture ream at KSh 780 gives a subtotal of KSh 4,680 for six reams and KSh 5,460 for seven. Add a controlled quote at exactly KSh 5,000. Compare all three results to DEC-03. These are development examples until the merchant approves a pilot price.

1. **Prepare staging.** Record the revision, runtime and package pins. Use separate database, test credentials, callback URLs and origins. Configure one migration step for deployments. Check readiness against the database and migration version. Use the existing health path for liveness.
2. **Prepare a product.** Stock staff enter a verified price, pack size, stock and warranty. A second person checks the same SKU through search. Confirm the delivery threshold and supported zone against approved examples.
3. **Follow one sale.** A guest places a test order. Record the expected total, reference, payment status and remaining stock. Reload the customer page during payment. Staff locate the order, confirm the amount, issue the receipt and record handover. Reconcile the inventory and tender against the opening figures.
4. **Exercise failure and recovery.** Run an expired quote, a last-unit race and an unsettled payment. Deliver a duplicate confirmation or retry the equivalent manual action. Rehearse pausing new checkout while status and incoming payment reconciliation remain available.
5. **Release or hold.** Record defects and the merchant's go/no-go decision in REL-02. Deploy backward-compatible schema changes before the API and clients. Monitor errors, checkout conflicts, stale reservations, unmatched settlements and callback/job lag. Agree alert thresholds and an on-call contact during DEC-05.
6. **Roll back safely.** Pause order intake, keep callback evidence durable and reconcile outstanding attempts. Roll back application code to a schema-compatible revision. Restore a backup into an isolated environment to verify recovery. Reconcile the payment ledger and stock adjustments before reopening checkout.

Update the [project tracker](PROJECT-TRACKER.md) with dated evidence after each rehearsal. A green build, a successful payment and a fulfilled order answer three different release questions.



## 15 December storefront crawl metadata

Added a dynamically rendered `robots.txt` and `sitemap.xml`. Robots disallows checkout, private guest order tracking and wishlist pages. The sitemap lists the storefront root and only products returned by the current catalogue API, so production catalogue approval filters apply automatically. Both endpoints return HTTP 200 on the running storefront; robots emitted the expected crawl exclusions. This workspace has no `STOREFRONT_URL`, so the sitemap correctly returned an empty URL set and omitted the sitemap directive from robots. With an HTTPS origin configured at runtime, the dynamic routes will include canonical absolute URLs and the current catalogue. Client production build passed with lint/type validation; Next reports both metadata routes as dynamic server-rendered routes. SEO-01 remains Partial until the owner configures the production origin and a review confirms that only approved products appear.

## Reservation expiry automation

The product service now starts an immediate reservation sweep when PostgreSQL is configured, then repeats at `ORDER_EXPIRY_SWEEP_INTERVAL_MS` (default 60,000; accepted range 1,000–3,600,000 ms). A sweep uses the existing transactional expiry/release operation, coalesces concurrent timer ticks, drains full 100-order batches, and logs a count only when stock was released. Transient errors log a safe error name and the next tick retries. The one-shot `orders:release-expired` command remains available for operators. Two focused Node tests passed for full-batch draining, overlap coalescing, stop behavior and retry after an error; product service typecheck and build passed. OPS-02 remains Partial until the scheduled worker is deployed and observed against a staging database with an expired synthetic reservation. No orders or inventory were changed in the development database during this verification.

## Product service readiness

Added `GET /ready` as a database-aware readiness probe while preserving `/health` as process liveness. The readiness endpoint runs `SELECT 1`, returns HTTP 200 with PostgreSQL `available` when connected, and returns HTTP 503 with no connection details when the database is absent or unavailable. Unit checks cover missing-pool and query-failure handling; the running Neon-backed product service returned HTTP 200 for both `/health` and `/ready`, with PostgreSQL reported available. This does not yet prove a deployment platform is configured to honor readiness; OPS-03 remains Partial until staging checks gate traffic on `/ready` during database loss and recovery.

## Automated M-Pesa reconciliation

When both PostgreSQL and an M-Pesa provider are configured, the product service now immediately starts and periodically runs bounded reconciliation batches. `PAYMENT_RECONCILE_INTERVAL_MS` defaults to 60 seconds and is bounded to 5 seconds–1 hour. Each batch selects up to 50 pending/unknown/starting or missing-callback attempts that have provider IDs or callback evidence, processes them sequentially, and relies on the existing database claim plus eight-second throttle to avoid duplicate provider queries across overlapping requests or service instances. Per-attempt failures do not prevent later attempts in the batch; the next tick retries eligible work. Six product-service unit checks now cover the reconciler’s overlap, stop and transient-failure behavior alongside reservation-sweeper and readiness behavior. Full backend lint, typecheck and build passed. The prior M-Pesa simulator E2E covers settlement, duplicate callbacks, missing callbacks, mismatched amounts, failures and late payments, but the scheduled worker has not yet been exercised against an isolated database/simulator pair; OPS-04 remains Partial until that staging check and production provider configuration.

## Framework and dependency verification

**14 December 2026 · local CI environment: Node 24.24.0.** Dependency resolution and workspace CI commands were rerun after the framework patch. Frozen installs without script suppression passed in both workspaces. Commands matching `.github/workflows/ci.yml` passed:

- Client: `pnpm lint`, `pnpm exec tsc --noEmit`, `pnpm build`.
- Backend: `pnpm lint`, `pnpm typecheck`, `pnpm build`.

The client now pins Next 15.5.29 and `eslint-config-next` 15.5.29. Its lint command uses `eslint src --max-warnings=0`, which keeps generated `.next` files out of the source lint. The client workspace pins PostCSS 8.5.35 and tar 8.0.2. Its production dependency audit reports no known vulnerabilities; the full dependency tree retains two moderate `minimatch` 9.x dev-only advisories. An attempted v11 override failed because ESLint's `@eslint/eslintrc` imports the CommonJS default export; that override was removed to preserve a working lint/build.

The backend lock resolves admin to Next 16.5.1 / React 19.3.1 and payment to `@hono/node-server` 2.1.11 / Hono 4.13.26. The full backend audit and production-only audit both report no known vulnerabilities. Backend lint, typecheck and build pass after these updates.

The local browser/API smoke check returned 307 from `/categories/office-paper/notebooks` to `/?department=office-paper#catalogue`; that destination, `/` and `/products/staedtler-textsurfer-4` returned 200 with the development sample-data notice. `/categories/unknown/nope` returned 404. The preview is browse-only. PostgreSQL at 127.0.0.1:5432 refused connections, so catalogue approval import verification remains pending. `git ls-remote --heads origin` returned no branch refs; hosted GitHub Actions have not run. `STOREFRONT_URL` remains unset, so canonical URL verification is also pending.

Next.js 15.5.29's [official release notes](https://github.com/vercel/next.js/releases/tag/v15.5.29) identify its November security fixes. The [support policy](https://nextjs.org/support-policy) says security releases for Next.js 15 continue through 31 January 2027. The backend uses Next 16.5.1, listed in the [official release notes](https://github.com/vercel/next.js/releases/tag/v16.5.1).

## Git and hosted CI verification

On 15 December 2026, the full application, backend, docs, database migrations and project tooling were committed to `main` at [`707307d`](https://github.com/dennis-andishi/roi-stationers/commit/707307dcc7ed7621cedf5be48a729cc7599c6d56) and pushed to `origin`. GitHub Actions run [49420605880](https://github.com/dennis-andishi/roi-stationers/actions/runs/49420605880) completed successfully on the pinned Node 24.24.0 runtime. Storefront passed frozen install, ESLint, TypeScript and Next production build in 1m23s; backend passed frozen install, Turbo lint, six-package typecheck and production build in 53s. The workflow runs on pull requests and pushes to `main`, can be started with `workflow_dispatch`, cancels superseded PR runs and caps each job at 30 minutes. Local validation also passed both complete workspace command sets. The local shell was on Node 26.13.0; the hosted run is the evidence for the pinned Node 24.24.0 baseline. The unreferenced root PNG files and generated PID file were not committed; env files remain ignored.

The catalogue resilience/build-isolation follow-up was committed as [`f0e18f9`](https://github.com/dennis-andishi/roi-stationers/commit/f0e18f945e8cc62c944f765bcdc2d7c395f41be5). Hosted [CI run 49423638159](https://github.com/dennis-andishi/roi-stationers/actions/runs/49423638159) passed for this exact application-code commit; Storefront completed in 1m00s and Backend in 41s. The development server remained available after a concurrent production build, and fault injection verified recovery after one 503 plus fail-closed behavior after two 503 responses.

The crawl metadata follow-up was committed as [`5917117`](https://github.com/dennis-andishi/roi-stationers/commit/5917117c63b453a34805b67fb877aee09bbc5251). Hosted [CI run 49430741212](https://github.com/dennis-andishi/roi-stationers/actions/runs/49430741212) passed both jobs for that exact source revision: storefront in 1m09s and backend in 44s. Local storefront lint, TypeScript and production build also passed. The live dev server returned HTTP 200 for `/robots.txt` and `/sitemap.xml`; its unset `STOREFRONT_URL` correctly produced an empty sitemap, so production canonical sitemap contents remain unverified pending the approved origin.

Reservation automation and product readiness were committed as [`a7b7ac4`](https://github.com/dennis-andishi/roi-stationers/commit/a7b7ac4480e1a05b5110a618e05aeca980c30407). Hosted [CI run 49512603643](https://github.com/dennis-andishi/roi-stationers/actions/runs/49512603643) passed: storefront completed in 1m23s; backend completed in 52s, including lint, six-package typecheck, build and all four product-service unit checks. The live product API returned HTTP 200 for both liveness and database readiness against Neon.

Automated payment reconciliation was committed as [`ce692b6`](https://github.com/dennis-andishi/roi-stationers/commit/ce692b6557f088f89172b5eab037ead0f266e9d0). Hosted [CI run 49524446512](https://github.com/dennis-andishi/roi-stationers/actions/runs/49524446512) passed: storefront completed in 1m06s; backend completed in 47s, including lint, six-package typecheck, build and all six product-service unit checks.
