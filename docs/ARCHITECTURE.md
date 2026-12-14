# Engineering architecture

**Proposed first release.** A guest can buy an in-stock item in KES using one merchant-approved method. The guest receives an order reference and a way to check its status. A staff member can find the order, verify settlement, dispatch or hand it over, and resolve a failed or delayed payment. The store owner still needs to approve this scope and its commercial terms. Decision IDs and acceptance criteria live in the [tracker](PROJECT-TRACKER.md).

## Deployment decision

The project owner set shop launch as the priority on 11 December 2026 (DEC-01). Deploy the Next.js storefront, Next.js staff app and one **modular Express commerce API**, with PostgreSQL as the system of record. The API already owns the PostgreSQL catalogue and quote snapshots. Putting orders and stock in that database lets the API create an order and reserve its inventory in one transaction. Keep ownership explicit across catalogue, inventory, checkout, payments and fulfilment modules.

The port-3000 catalogue console currently supports the seeded local development workflow. Its outer API routes still require an explicit development flag, a loopback caller and the local admin origin; the page and API remain unavailable in production. Neon Managed Auth sign-in/session handling and API token/role checks are implemented behind `ADMIN_AUTH_REQUIRED`, but that flag remains off in the live development console because no staff subject has been provisioned. Do not deploy it or expose mutations until an approved staff identity is added, the flag is enabled in both apps, and the production origin/secret/network controls are verified.

### Staff identity and permissions

Neon Managed Better Auth is provisioned on the disposable development project’s branch named `production`; the branch label is not a production-readiness claim. CLI project settings showed no project IP allow-list or VPC restriction, and Auth reports active. The organization-level VPC endpoint inventory could not be independently checked; no network rule was changed. Keep customer purchase guest-first. Staff self-registration is disabled in Neon and blocked again at the app route. Grant access only to a verified identity explicitly provisioned by an owner.

Neon Managed Auth provides identity and sessions; it does not supply this shop's granular permissions through its partial organization roles. Migration 009 therefore adds an application-owned identity-to-role mapping and a separate append-only access-change audit. Map the immutable auth subject ID to one least-privilege role: `merchandiser`, `stock_manager`, `order_operator`, `finance_operator` or `admin`. Proposed permissions: merchandisers maintain catalogue records and submit evidence-backed imports; stock managers adjust inventory; order operators view and fulfil paid orders; finance operators reconcile tenders/refunds; admins manage staff and have all operational capabilities. The API must check roles on every mutation and stamp the authenticated subject into every audit record. Never trust a role or actor supplied by the browser.

| Role | Proposed permissions |
| --- | --- |
| `merchandiser` | View catalogue; edit unapproved development products; import or revise products only with a complete approval manifest. |
| `stock_manager` | View catalogue and reservations; record reasoned inventory adjustments that preserve stock invariants. |
| `order_operator` | View order/customer details needed to prepare an order; record dispatch or collection and customer-safe status notes. |
| `finance_operator` | View tender details; reconcile payment exceptions and record approved refunds. No stock edits or staff management. |
| `admin` | Grant/revoke staff roles and perform all operational actions; high-risk payment/stock actions remain audited. |

These are proposed application roles, not Neon Auth roles. Confirm names and separation of duties with the project owner before provisioning real staff. Each operator gets one role initially; add multi-role grants only when a named operational need is recorded.

The Next admin now handles Neon sessions and exposes a styled sign-in screen. With `ADMIN_AUTH_REQUIRED=true`, it exchanges the session for a signed token; the API verifies its signature/issuer with the configured JWKS and checks the active subject/role in PostgreSQL before serving staff routes. Merchandiser and stock-manager mutation routes are role-gated, admin has the override, and mutation audit actors derive from the verified subject. The generated cookie secret is local-only in ignored `.env.local`. Keep the flag off until a named staff subject is provisioned. Before hosted access, confirm organization network eligibility, owner approval, HTTPS/trusted domains, email/deliverability and hosted secret storage; provision least-privilege staff; exercise sign-in/out, unknown/inactive identity denials, each role's allow/deny matrix, cross-origin writes and actor-linked audit. Forged/expired tokens are already rejected in auth-required API mode. The page and outer API local-only gate remain closed in production. See [DEC-06 and ADM-01](PROJECT-TRACKER.md#delivery-board).

Order operations are separate from settlement. Migration 010 stores per-order fulfilment state/version and an append-only request-keyed actor audit. The API accepts fulfilment transitions only for a `confirmed` order, which the payment reconciler sets only after authoritative M-Pesa callback validation. It also binds each transition to the stored collection/delivery method, requires expected version and records the reason in the same transaction. A repeated request key with the same payload replays the committed state; key reuse with a different payload conflicts. Finance and order staff may request a reconciliation query for an eligible unresolved attempt; only the provider-integrated reconciler can change settlement. Finance order-detail responses omit customer contact/address; order operators/admins can access handoff details. The printable panel is an internal order record pending finance-approved tax-receipt requirements. See [OPS-01](PROJECT-TRACKER.md#delivery-board).

Staff role management is admin-only and only active while authenticated admin mode is enabled. A grant first confirms the subject/email pair exists in Neon Auth, then changes the application role and writes the access audit atomically. Admins can change or revoke grants, but a serialized last-admin guard keeps at least one active administrator. Identity creation and password reset stay in the Neon Auth control plane; this app does not expose public staff signup. The first admin therefore needs a one-time controlled bootstrap before the in-app access manager can be used.

```mermaid
flowchart LR
  Guest --> Shop[Next storefront]
  Staff --> Admin[Next staff app]
  Shop --> API[Commerce API]
  Admin --> API
  API --> DB[(PostgreSQL)]
  API --> Pay[Payment provider]
  Pay -->|callback| API
  Worker[Expiry and reconciliation worker] --> DB
  Worker --> Pay
```

Both Next apps call the API server-side, using same-origin routes for browser mutations. Keep provider credentials, database access and pricing rules in the backend. The callback is a provider-facing route. The worker can ship from the API codebase as a scheduled process. No broker is required for the proposed launch. Keep the tutorial starters available during the transition and remove them from the deployment path once their callers and health checks have been accounted for.

## Data ownership and invariants

| Module | Records and constraints | Responsibility |
| --- | --- | --- |
| Catalogue | Department, product, ordered specifications and detail copy. Unique SKU and slug, stable product ID, publication flag and price version. | Own the sellable identity, price, pack size and searchable content. Publish only approved stock descriptions. Preserve product URLs and existing numeric IDs through seeding or an explicit mapping. |
| Inventory | Stock row per sellable SKU, units on hand, units reserved, reservation lines, expiry, and append-only adjustments with actor and reason. | Enforce `0 <= reserved <= on_hand`. Available units equal on-hand minus reserved. A box of 50 pens is one sellable box. Its per-pen price is display information. |
| Checkout and orders | Quote with expiry and policy version, order, lines, contact and delivery snapshot, unique guest-scoped request key and payload fingerprint. | Store currency and integer minor-unit amounts. Snapshot SKU, description, unit sale price, quantity, delivery charge, tax breakdown and total. Later product edits cannot change a receipt. |
| Payments | Attempt, provider reference, expected amount and currency, status, provider event identity, reconciliation result, refund reference. | Deduplicate attempts and callbacks using unique constraints. Keep money movement and fulfilment status independently queryable. |
| Fulfilment and support | Order transitions, tracking or collection reference, staff actor, timestamp and reason. | Gate dispatch on the approved payment rule. Restrict refunds and stock edits by role. Keep access to customer contact details scoped to the operation. |

Use versioned migrations and a repeatable development seed. Keep the 12 examples in development until each saleable SKU is verified. For the existing KSh 780 ream, store 78,000 minor units in the proposed KES model. Derive KSh 1.56 per sheet from the pack of 500. Never multiply a rounded display unit price to calculate a line total. Confirm the provider's amount convention in its adapter.

## First contracts to agree

The catalogue slice implements `GET /v1/catalogue`, `GET /v1/products` and `GET /v1/products/{slug}`. For the pilot, one snapshot feeds search, details, stock labels and saved items. The paginated API filters and sorts the small published assortment in process. The guest checkout slice implements `GET /v1/checkout/options`, `POST /v1/quotes`, `POST /v1/orders` and `POST /v1/orders/recovery`. The shared Zod schemas are generated into the independent client workspace by a sync script. Guest tracking implements `POST /v1/orders/status`. M-Pesa Express test payment initiation and settlement run inside the commerce API. Staff fulfilment remains proposed. [Catalogue schema](../backend/packages/common/src/catalogue.ts) · [Checkout schema](../backend/packages/common/src/checkout.ts) · [Sync script](../backend/scripts/sync-catalogue-contract.mjs)

| Interface | Inputs | Response and failure behaviour |
| --- | --- | --- |
| `GET /v1/products` and `GET /v1/products/{slug}` | List accepts query, department, sort and page. Detail accepts a stable slug. | Return published summaries, department counts and paging, or full detail and related IDs. Define a stable tie-breaker. Return 404 for unavailable slugs and an empty list for a valid search with zero hits. |
| `GET /v1/checkout/options` and `POST /v1/quotes` | List returns configured options. Quote accepts product IDs, integer quantities and a selected fulfilment option identifying a zone or collection point. | Read current published prices and available units. Return and persist an expiring quote with a reference, policy version, line prices and fee. Report unavailable options or items with HTTP 409. |
| `POST /v1/orders` and `POST /v1/orders/recovery` | Order accepts the quote reference, guest contact, delivery address if applicable and a random request key. Recovery requires the original quote reference and request key. | Revalidate price, policy and availability. Commit an immutable order snapshot and stock hold together. Return the same order on identical retry. Reject stale or used quotes and keys reused with different input. Recovery returns a receipt scoped to the saved attempt. |
| `POST /v1/payments/mpesa/start` | Private order reference and tracking key, plus a Kenyan mobile number. | Read the amount from the committed order, create one unresolved attempt and send the STK prompt. Repeated requests reuse the existing attempt. |
| `POST /v1/payments/mpesa/callback/{attempt}/{secret}` and `POST /v1/payments/mpesa/check` | Daraja posts to the per-attempt capability URL. The guest check uses the order reference and tracking key. | Store callbacks idempotently and query Daraja for the outcome. Apply settlement once and consume a valid hold. Route late or mismatched payments to reconciliation. |
| `POST /v1/orders/status` | Order reference and a tracking key derived from a separate server-generated random seed. The guest enters a private code on `/support/orders`. | Return customer-safe receipt lines, total, fulfilment option and pending, confirmed or expired status. A validly formatted unknown reference or wrong key returns the same 404. |
| `/v1/admin/products`, `/v1/admin/stock-adjustments`, `/v1/admin/orders` | Staff identity and role, validated changes, expected version for contested edits. | Record who changed what, surface conflicting edits and restrict payment overrides. Expose filters for pending, paid, fulfilment and exceptions. |

Use consistent validation, conflict and not-found errors with a stable code, field or line reference and request ID. Log that ID across the order, payment attempt and callback. Keep sensitive contact details and provider secrets out of logs.

## One sale from quote to handover

1. **Quote.** Resolve each ID, aggregate repeated lines, validate supported quantities and the selected option, and calculate the total on the server. Delivery policy is versioned and threshold comparisons are inclusive. The demo values apply in development. The snapshot stores the prices and fees shown to the guest. An expired or changed quote requires customer acceptance before payment.
2. **Reserve.** Within one transaction, serialize matching request keys, lock the quote and then lock product and stock rows in product ID order. Recheck quote expiry, current price and availability before writing the order and its lines and increasing the reserved count. The order's lines record quantities held until its deadline. A failure on any line rolls the whole transaction back. Commit before contacting the payment provider. [PostgreSQL row locking](https://www.postgresql.org/docs/17/explicit-locking.html)
3. **Initiate.** Persist an attempt with a stable merchant reference before the outbound request. On an ambiguous timeout, query the provider or retry using its idempotency mechanism. Do not initiate a second charge while the first is unresolved.
4. **Confirm.** Verify provider identity, amount, currency, merchant and reference. In one transaction, deduplicate the event and advance the order once. A confirmed, timely payment consumes the reservation, decrementing both on-hand and reserved units. Duplicate, delayed and out-of-order events must be safe to replay. A browser return displays the persisted status. Stripe documents signature and duplicate-event handling. M-Pesa evaluation can begin in Daraja's sandbox. [Stripe webhooks](https://docs.stripe.com/webhooks) · [Safaricom Daraja](https://developer.safaricom.co.ke/)
5. **Recover.** Expiry releases a reservation once. Serialize expiry and payment confirmation against the same order. Route money received after release, incorrect amounts and unrecognized references to an exception queue. Staff can reallocate available stock or record a refund following an approved procedure. A refund and a physical stock return have separate effects.
6. **Fulfil.** Move a settled order through ready, dispatched or ready for collection, then completed. Audit staff actions. Keep the payment states pending, confirmed, failed and refunded separate from delivery progress. Send receipts or status messages from durable jobs keyed by order and transition, so retrying delivery cannot duplicate a sale.

## Storefront integration

- Replace fixture access behind a catalogue data adapter. Cover the grid, list, search palette, facet counts, detail metadata, JSON-LD, related rail, bag and saved items. Fix lookup and hydration together. Resolving stored IDs against an empty loading state could erase a returning shopper's basket.
- Keep tabular specifications, pack sizes, per-unit prices, keyboard search, reduced-motion support and the low-stock indicator. These features help a buyer compare a ream with a box or choose compatible toner. Use verified media and omit unsupported ratings from both the visible page and structured data.
- Allow caching for published descriptions with explicit invalidation on staff edits. Define the freshness window for displayed stock and price. Always recheck them at checkout. Provide skeleton, empty, unavailable and retry states. A catalogue outage should never silently switch the customer back to sample prices.
- Keep the first purchase available to a guest. Evaluate staff identity independently of customer accounts. Protect admin mutations in the API, verify session claims, restrict origins, and protect cookie-based writes against cross-site requests. Apply rate limits to quote, order lookup and payment initiation. Use hosted or provider-native payment collection. The legacy raw-card form schema in `client/src/types.ts` is outside the proposed checkout.
- If the merchant prefers pay-on-collection for the pilot, record an unpaid collection order with an agreed hold deadline. An authorized staff settlement records amount, tender reference and actor before handover. Online callbacks become a subsequent delivery gate for any advertised online method.

## When to revisit the design

Reconsider a separate payment service when there is an independently owned payment workload, a distinct trust boundary, or measured scaling pressure. Introduce a broker when there are multiple durable consumers and the database-backed job queue can no longer meet measured throughput or delivery needs. Revisit account-based reorders, school supply lists and saved bulk quotes after staff can complete an ordinary sale. Capture the motivating evidence, owner, migration and rollback plan in the tracker before changing topology.
