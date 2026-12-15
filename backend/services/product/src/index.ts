import cors from "cors";
import express from "express";
import type { ErrorRequestHandler } from "express";
import { z } from "zod";
import { departments, health, productSlug } from "@repo/common";
import { getDemoCataloguePreview, getPublishedProducts } from "./catalogue.js";
import { createPool, env } from "./database.js";
import { loadDeliveryPolicy } from "./delivery-policy.js";
import { checkoutRoutes } from "./checkout-routes.js";
import { loadDaraja } from "./daraja.js";
import { adminRoutes } from "./admin-routes.js";
import { mpesaRoutes } from "./mpesa-routes.js";
import { releaseExpiredOrders } from "./orders.js";
import { createReservationSweeper } from "./reservation-sweeper.js";
import { databaseIsReady } from "./readiness.js";
import { reconcileOutstandingPayments } from "./mpesa.js";
import { createPaymentReconciliationWorker } from "./payment-reconciliation-worker.js";

const pool = env.PRODUCT_DATABASE_URL ? createPool(env.PRODUCT_DATABASE_URL) : undefined;
const policy = loadDeliveryPolicy(env.CHECKOUT_DELIVERY_POLICY, process.env.NODE_ENV === "production");
const daraja = loadDaraja(process.env, env.PRODUCT_SERVICE_PORT);
const app = express();
app.use(cors());
app.use("/v1/payments/mpesa", mpesaRoutes(pool, daraja));
app.use("/v1", checkoutRoutes(pool, policy, env.ORDER_HOLD_MINUTES));
app.use("/v1/admin", adminRoutes(pool, daraja));
app.use("/v1", (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (!pool) {
    const previewPath = _req.method === "GET" && (
      _req.path === "/catalogue" || _req.path === "/products" || _req.path.startsWith("/products/")
    );
    if (previewPath && getDemoCataloguePreview()) {
      res.set("X-Catalogue-Mode", "development-demo-preview");
      next();
      return;
    }
    res.status(503).json({ error: { code: "CATALOGUE_UNAVAILABLE" } });
    return;
  }
  next();
});

app.get("/health", (_req, res) => {
  res.json(health("product-service"));
});

app.get("/ready", async (_req, res) => {
  const ready = await databaseIsReady(pool);
  res.status(ready ? 200 : 503).json({
    service: "product-service",
    status: ready ? "ready" : "not_ready",
    dependencies: { postgresql: ready ? "available" : "unavailable" },
  });
});

app.get("/products", async (_req, res) => {
  res.json({ data: pool ? await getPublishedProducts(pool) : getDemoCataloguePreview() ?? [] });
});

app.get("/v1/catalogue", async (_req, res) => {
  res.json({ data: await getPublishedProducts(pool) });
});

const listQuery = z.object({
  department: z.enum(departments).optional(),
  query: z.string().trim().max(120).default(""),
  sort: z.enum(["featured", "price-asc", "price-desc", "rating", "name"]).default("featured"),
  page: z.string().regex(/^\d{1,5}$/).transform(Number).pipe(z.int().min(1)).prefault("1"),
  pageSize: z.string().regex(/^\d{1,3}$/).transform(Number).pipe(z.int().min(1).max(100)).prefault("24"),
});

app.get("/v1/products", async (req, res) => {
  const result = listQuery.safeParse(req.query);
  if (!result.success) {
    res.status(400).json({ error: { code: "INVALID_CATALOGUE_QUERY" } });
    return;
  }
  const { department, query, sort, page, pageSize } = result.data;
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const products = (await getPublishedProducts(pool)).filter((item) => {
    const searchable = [
      item.name, item.brand, item.sku, item.shortDescription, item.department,
      ...item.badges, ...item.specs.map(({ label, value }) => `${label} ${value}`),
    ].join(" ").toLowerCase();
    return terms.every((term) => searchable.includes(term));
  });
  const departmentCounts = Object.fromEntries(departments.map((id) => [id, 0]));
  for (const item of products) departmentCounts[item.department]++;

  const filtered = department ? products.filter((item) => item.department === department) : products;
  const offset = (page - 1) * pageSize;
  switch (sort) {
    case "price-asc":
      filtered.sort((a, b) => a.priceMinor - b.priceMinor);
      break;
    case "price-desc":
      filtered.sort((a, b) => b.priceMinor - a.priceMinor);
      break;
    case "rating":
      filtered.sort((a, b) => b.rating - a.rating || b.reviewCount - a.reviewCount);
      break;
    case "name":
      filtered.sort((a, b) => a.name.localeCompare(b.name, "en-KE"));
      break;
  }
  res.json({ data: filtered.slice(offset, offset + pageSize), page, pageSize, total: filtered.length, departmentCounts });
});

app.get("/v1/products/:slug", async (req, res) => {
  const slug = productSlug.safeParse(req.params.slug);
  const [product] = slug.success ? await getPublishedProducts(pool, slug.data) : [];
  if (!product) {
    res.status(404).json({ error: { code: "PRODUCT_NOT_FOUND" } });
    return;
  }
  res.json({ data: product });
});

const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  console.error("Catalogue request failed", error instanceof Error ? error.name : "UnknownError");
  res.status(503).json({ error: { code: "CATALOGUE_UNAVAILABLE" } });
};
app.use(handleError);

app.listen(env.PRODUCT_SERVICE_PORT, () => {
  console.log(`Product service listening on :${env.PRODUCT_SERVICE_PORT}`);
});

if (pool) {
  const reservationSweeper = createReservationSweeper(() => releaseExpiredOrders(pool));
  reservationSweeper.start(env.ORDER_EXPIRY_SWEEP_INTERVAL_MS);
}

if (pool && daraja) {
  const paymentReconciler = createPaymentReconciliationWorker(() => reconcileOutstandingPayments(pool, daraja));
  paymentReconciler.start(env.PAYMENT_RECONCILE_INTERVAL_MS);
}
