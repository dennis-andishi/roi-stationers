# Roi Stationares Client

Frontend-first Next.js storefront for the ecommerce tutorial.

For the full-stack workflow, including how to run this client alongside the admin app, see the [development guide](../docs/DELIVERY.md). The [project tracker](../docs/PROJECT-TRACKER.md) covers the remaining storefront integrations.

## Package Manager

This client uses pnpm.

```bash
pnpm install
pnpm dev
```

Open http://localhost:3001 after the dev server is ready. The backend admin app uses port 3000.

The Next server reads the catalogue from `CATALOGUE_API_URL`, with a local default of `http://127.0.0.1:4000`. Start the product API and migrate the database before browsing products. See [catalogue setup](../docs/DELIVERY.md#run-the-catalogue-against-postgresql).

## Checks

```bash
pnpm run lint
pnpm exec tsc --noEmit
pnpm run build
```

## Icons

Use Tabler React icons only. Import shared app icons from:

```ts
import { IconSearch, IconShoppingCart } from "./components/icons";
```

Add new exports to `src/app/components/icons.ts` when the UI needs more icons.
