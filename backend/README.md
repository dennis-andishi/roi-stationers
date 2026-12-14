# Roi Stationer Backend Workspaces

Backend workspace for the Roi Stationer storefront, local catalogue console and service APIs.

For the store's current implementation, proposed production architecture and delivery priorities, see the [project guide](../README.md).

## What is included

- `apps/admin`: Next.js local development catalogue console on port `3000`
- `services/product`: Express catalogue API on port `4000`
- `services/order`: Fastify API on port `4001`
- `services/payment`: Hono API on port `4002`
- `packages/common`: shared TypeScript helpers and Zod schemas
- `packages/tsconfig`: shared TypeScript configs
- `compose.yaml`: PostgreSQL, MongoDB, and Kafka for local infrastructure

## Commands

```bash
pnpm install
pnpm dev
pnpm build
pnpm lint
pnpm typecheck
pnpm format
```

Local URLs:

- Admin: http://localhost:3000
- Product health: http://localhost:4000/health
- Order health: http://localhost:4001/health
- Payment health: http://localhost:4002/health

## Infrastructure

Start Docker Desktop first, then run:

```bash
pnpm infra:up
pnpm infra:logs
pnpm infra:down
```

The compose file provides:

- PostgreSQL: `postgresql://lama:lama@localhost:5432/product_service`
- MongoDB: `mongodb://lama:lama@localhost:27017/order_service?authSource=admin`
- Kafka broker: `localhost:9092`

## Local catalogue console

Set `ADMIN_DEV_ACCESS=true` in the ignored local environment and start the product API plus the admin app. The console reads the current catalogue and supports version-checked edits to unapproved development records, reasoned stock adjustments, audit history and the evidence-backed approval manifest import. These operations require a loopback request from the local admin origin. The admin page and admin API routes are disabled in production until staff authentication and roles are implemented. See the [console and E2E workflow](../docs/DELIVERY.md#admin-console-and-seeded-catalogue-operations).

## Environment

Set `PRODUCT_DATABASE_URL` in this workspace's `.env` or the process environment to enable catalogue reads. The [catalogue setup](../docs/DELIVERY.md#run-the-catalogue-against-postgresql) covers migrations and the optional demo seed. Clerk, Stripe, Kafka consumers and webhooks are still tutorial integration points.
