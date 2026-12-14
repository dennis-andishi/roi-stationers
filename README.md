# Roi Stationer & Electronics

[![CI](https://github.com/dennis-andishi/roi-stationers/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/dennis-andishi/roi-stationers/actions/workflows/ci.yml)

A Nairobi stationery and electronics storefront with a Next.js client and a separate TypeScript backend workspace. Customers can browse the catalogue, request a guest quote and submit an order that reserves stock in PostgreSQL. The checkout verifies M-Pesa initiation and settlement against a local simulator. Merchant settlement setup and staff fulfilment are launch work.

## Project guide

| When you need to… | Open |
| --- | --- |
| Pick up the next task or report progress | [Project tracker](docs/PROJECT-TRACKER.md) |
| See what exists and what was verified | [Current status](docs/CURRENT-STATUS.md) |
| Implement the catalogue, order and payment boundaries | [Engineering architecture](docs/ARCHITECTURE.md) |
| Import merchant-approved products and keep demo fixtures out of production | [Catalogue approval guide](docs/CATALOGUE-APPROVAL.md) |
| Reproduce the baseline or rehearse a release | [Development and release guide](docs/DELIVERY.md) |

Start the local catalogue and checkout with the development guide. The next shop launch work is importing a merchant-approved pilot SKU, confirming commercial rules, and rehearsing payment reconciliation and staff fulfilment.

## Workspace

The storefront has its own [manifest](client/package.json) and lockfile. The [backend workspace](backend/pnpm-workspace.yaml) contains the admin app, three API starters and shared packages. Each workspace has a different pnpm pin. Run commands from the directory named in the guide. The storefront uses port 3001, admin uses 3000, and APIs use 4000–4002.

The [client README](client/README.md) covers icons and frontend commands. The [backend README](backend/README.md) covers the tutorial services and local infrastructure. Its [tooling map](backend/docs/TOOLS.md) records the original tutorial direction. The tracker records decisions about which pieces to use for the store.
