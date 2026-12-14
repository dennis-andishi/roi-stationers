# Catalogue approval and import

## Operating rule

Only merchant-verified products belong in the production catalogue. A product stays out of the production storefront, search, product detail, quote and order endpoints until merchandising records the approval evidence. There is no approved product in the current project inputs. The demo catalogue is fictional development content and is not a launch assortment.

The importer writes a product and its opening inventory in one transaction. It accepts a strict JSON manifest, rejects duplicate SKUs and slugs, requires evidence references, clears demo-only ratings and sale comparisons, and does not reset stock on a repeat import. When it matches an existing demo row by SKU and slug, it requires no active reservations before using the approved opening count. It refuses partial SKU/slug matches.

## Evidence to collect for each SKU

The merchant or product owner supplies the values and durable evidence references. A URL or internal document identifier is acceptable when staff can open it during review.

| Field | Evidence expected |
| --- | --- |
| `sku` | Merchant inventory SKU, unique without case differences |
| `name`, `brand`, `department`, `slug` | Merchant catalogue or supplier listing |
| `shortDescription`, `specs`, `detail`, `pack` | Product sheet or packaging, including what is in the box |
| `priceMinor` | Approved KES selling price in minor units (100 minor units per KSh) |
| `openingStock` | Physically counted saleable quantity, signed off by stock owner |
| product media in the product record | Original assets or a source record granting the shop publication rights |
| `approval.approvedBy`, `approvedOn` | Named approver and approval date |
| `approval.supplier` | Supplier identity and purchase/source record |
| `approval.specificationReference` | Product data sheet or packaging source |
| `approval.priceReference` | Merchant price approval record |
| `approval.stockReference` | Stock count record |
| `approval.mediaRightsReference` | Asset owner and permission/license record |
| `approval.warrantyReference` | Supplier warranty terms or an explicit `no warranty stated` source |

Do not infer stock, authenticity, ratings, discount comparisons, VAT treatment, warranty, dispatch promises, return terms, or media rights. Add them only when the merchant has supplied evidence and the product schema supports them. Customer rating fields are excluded from the import contract until verified review data is implemented.

## Import workflow

1. Build a manifest from the approved source material. Each product accepts `name`, `brand`, `department`, `shortDescription`, exactly three sourced `specs`, `glyph`, `accent`, `detail` (`overview`, `highlights`, `inTheBox`, optional `warranty`), optional `pack` (`quantity`, `unit`), `slug`, `sku`, `priceMinor`, `openingStock`, and the `approval` object above. The validator and bounds are defined in [approved-catalogue.ts](../backend/services/product/src/approved-catalogue.ts).
2. Review each field and evidence link with the merchant and stock owner. The person named by `approvedBy` must be the actual approver.
3. Apply catalogue migrations, then import using the intended database URL from `backend/`:

   ```powershell
   pnpm --filter @repo/product-service db:migrate
   pnpm --filter @repo/product-service catalogue:import-approved -- C:\path\to\approved-catalogue.json
   ```

4. Verify the API product listing, product detail, price, available stock, and a quote. Confirm the approval record and inventory in PostgreSQL. Record the SKU and verification evidence in `docs/PROJECT-TRACKER.md`.
5. Reconcile stock through an inventory adjustment workflow after launch. Re-importing a previously approved SKU updates its product facts and approval evidence without replacing live stock.

Use a restricted merchant-reviewed manifest and a database identity permitted to write the catalogue. Do not commit supplier files, private media, credentials, or customer data.

## Demo data and publication

Demo seeding is denied unless `CATALOGUE_ALLOW_DEMO_SEED=true` is explicitly set. Set it only for an isolated development database:

```powershell
$env:CATALOGUE_ALLOW_DEMO_SEED = "true"
pnpm --filter @repo/product-service db:seed:demo
Remove-Item Env:CATALOGUE_ALLOW_DEMO_SEED
```

Production catalogue reads, detail lookups, quotes and order creation require a non-null merchandising approval record. The migration leaves existing/demo records unapproved. This policy gives an empty production storefront until the merchant imports actual products. Do not disable the production approval gate to make a demo look populated.

## Current handoff

The import path, database approval field and production gate are implemented. The product owner still needs to provide the real SKU and supporting evidence before `CAT-01` can pass. No synthetic product record is offered as merchant-approved content.
