import { json, Router, type RequestHandler } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { inTransaction } from "./database.js";
import { importApprovedCatalogue } from "./approved-catalogue.js";
import { requireStaffIdentity, requireStaffRoles, staffActor } from "./admin-auth.js";
import type { Daraja } from "./daraja.js";
import { adminOrderRoutes } from "./admin-order-routes.js";
import { adminStaffRoutes } from "./admin-staff-routes.js";

const productEdit = z.object({
  name: z.string().trim().min(1).max(180).optional(),
  priceMinor: z.number().int().min(1).max(2_147_483_647).optional(),
  shortDescription: z.string().trim().min(1).max(600).optional(),
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(4).max(300),
}).strict().refine(({ name, priceMinor, shortDescription }) =>
  name !== undefined || priceMinor !== undefined || shortDescription !== undefined,
  { message: "Provide at least one product field to change" },
);

const stockAdjustment = z.object({
  productId: z.number().int().positive(),
  delta: z.number().int().min(-2_147_483_647).max(2_147_483_647).refine((value) => value !== 0),
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(4).max(300),
}).strict();
const auditQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  productId: z.coerce.number().int().positive().optional(),
});

const requireLocalDevelopment: RequestHandler = (req, res, next) => {
  const origin = req.get("origin");
  const localOrigin = origin === "http://localhost:3000" || origin === "http://127.0.0.1:3000";
  const localAddress = req.ip === "127.0.0.1" || req.ip === "::1" || req.ip === "::ffff:127.0.0.1";
  if (process.env.NODE_ENV === "production" || process.env.ADMIN_DEV_ACCESS !== "true") {
    res.status(404).json({ error: { code: "ADMIN_OPERATIONS_DISABLED" } });
    return;
  }
  if (!localOrigin || !localAddress) {
    res.status(403).json({ error: { code: "LOCAL_ADMIN_ORIGIN_REQUIRED" } });
    return;
  }
  next();
};

export function adminRoutes(pool: Pool | undefined, daraja: Daraja | null): Router {
  const router = Router();
  router.use(requireLocalDevelopment);
  router.use(json({ limit: "128kb" }));
  router.use(requireStaffIdentity(pool));

  router.get("/access", (_req, res) => {
    const staff = res.locals.staffIdentity as { subject: string; email: string; role: string } | undefined;
    if (process.env.ADMIN_AUTH_REQUIRED === "true" && !staff) {
      res.status(401).json({ error: { code: "STAFF_SESSION_REQUIRED" } });
      return;
    }
    res.set("Cache-Control", "no-store").json({ data: staff ?? null });
  });

  router.use("/orders", adminOrderRoutes(pool, daraja));
  router.use("/staff", adminStaffRoutes(pool));

  router.get("/catalogue", async (_req, res) => {
    if (!pool) {
      res.status(503).json({ error: { code: "CATALOGUE_UNAVAILABLE" } });
      return;
    }
    const { rows } = await pool.query(
      `SELECT p.id, p.slug, p.sku, p.name, p.brand, p.department_slug AS department,
              p.short_description AS "shortDescription", p.price_minor AS "priceMinor",
              p.admin_version AS version, p.merchandising_approval IS NOT NULL AS approved,
              COALESCE(i.on_hand, 0) AS "onHand", COALESCE(i.reserved, 0) AS reserved,
              COALESCE(i.on_hand - i.reserved, 0) AS available, COALESCE(i.admin_version, 1) AS "stockVersion"
         FROM catalogue_products p LEFT JOIN catalogue_inventory i ON i.product_id = p.id
        ORDER BY p.department_slug, p.name`,
    );
    res.set("Cache-Control", "no-store").json({ data: rows });
  });

  router.get("/audit", async (req, res) => {
    if (!pool) {
      res.status(503).json({ error: { code: "CATALOGUE_UNAVAILABLE" } });
      return;
    }
    const query = auditQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: { code: "INVALID_AUDIT_QUERY" } });
      return;
    }
    const { rows } = await pool.query(
      `SELECT a.id, a.actor, a.action, a.product_id AS "productId", p.sku,
              a.reason, a.before_state AS "before", a.after_state AS "after", a.created_at AS "createdAt"
         FROM catalogue_admin_audit a JOIN catalogue_products p ON p.id = a.product_id
        WHERE ($1::integer IS NULL OR a.product_id = $1)
        ORDER BY a.created_at DESC, a.id DESC LIMIT $2`,
      [query.data.productId ?? null, query.data.limit],
    );
    res.set("Cache-Control", "no-store").json({ data: rows });
  });

  router.patch("/products/:id", requireStaffRoles("merchandiser"), async (req, res) => {
    if (!pool) {
      res.status(503).json({ error: { code: "CATALOGUE_UNAVAILABLE" } });
      return;
    }
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const input = productEdit.safeParse(req.body);
    if (!id.success || !input.success) {
      res.status(400).json({ error: { code: "INVALID_PRODUCT_EDIT" } });
      return;
    }
    const { name, priceMinor, shortDescription, expectedVersion, reason } = input.data;
    const result = await inTransaction(pool, async (db) => {
      const { rows } = await db.query(
        `SELECT id, name, price_minor AS "priceMinor", short_description AS "shortDescription",
                admin_version AS version, merchandising_approval IS NOT NULL AS approved
           FROM catalogue_products WHERE id = $1 FOR UPDATE`, [id.data],
      );
      const before = rows[0];
      if (!before) return { kind: "missing" as const };
      if (before.approved) return { kind: "approved" as const };
      if (before.version !== expectedVersion) return { kind: "conflict" as const };
      const updated = await db.query(
        `UPDATE catalogue_products
            SET name = COALESCE($2, name), price_minor = COALESCE($3, price_minor),
                short_description = COALESCE($4, short_description), admin_version = admin_version + 1
          WHERE id = $1 RETURNING id, name, price_minor AS "priceMinor",
                short_description AS "shortDescription", admin_version AS version`,
        [id.data, name ?? null, priceMinor ?? null, shortDescription ?? null],
      );
      await db.query(
        `INSERT INTO catalogue_admin_audit (actor, action, product_id, reason, before_state, after_state)
         VALUES ($1, 'product.updated', $2, $3, $4, $5)`,
        [staffActor(res), id.data, reason, before, updated.rows[0]],
      );
      return { kind: "updated" as const, product: updated.rows[0] };
    });
    if (result.kind === "missing") {
      res.status(404).json({ error: { code: "PRODUCT_NOT_FOUND" } });
      return;
    }
    if (result.kind === "approved") {
      res.status(409).json({ error: { code: "APPROVED_PRODUCT_REQUIRES_REVIEW" } });
      return;
    }
    if (result.kind === "conflict") {
      res.status(409).json({ error: { code: "PRODUCT_CHANGED", message: "Reload the product before editing it again." } });
      return;
    }
    res.json({ data: result.product });
  });

  router.post("/stock-adjustments", requireStaffRoles("stock_manager"), async (req, res) => {
    if (!pool) {
      res.status(503).json({ error: { code: "CATALOGUE_UNAVAILABLE" } });
      return;
    }
    const input = stockAdjustment.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ error: { code: "INVALID_STOCK_ADJUSTMENT" } });
      return;
    }
    const { productId, delta, expectedVersion, reason } = input.data;
    const result = await inTransaction(pool, async (db) => {
      const { rows } = await db.query(
        `SELECT p.id, p.sku, i.on_hand AS "onHand", i.reserved, i.admin_version AS version
           FROM catalogue_products p JOIN catalogue_inventory i ON i.product_id = p.id
          WHERE p.id = $1 FOR UPDATE OF i`, [productId],
      );
      const before = rows[0];
      if (!before) return { kind: "missing" as const };
      if (before.version !== expectedVersion) return { kind: "conflict" as const };
      if (before.onHand + delta < before.reserved) return { kind: "insufficient" as const, available: before.onHand - before.reserved };
      const updated = await db.query(
        `UPDATE catalogue_inventory SET on_hand = on_hand + $2, admin_version = admin_version + 1
          WHERE product_id = $1 RETURNING on_hand AS "onHand", reserved,
                on_hand - reserved AS available, admin_version AS version`,
        [productId, delta],
      );
      await db.query(
        `INSERT INTO catalogue_admin_audit (actor, action, product_id, reason, before_state, after_state)
         VALUES ($1, 'stock.adjusted', $2, $3, $4, $5)`,
        [staffActor(res), productId, reason, before, updated.rows[0]],
      );
      return { kind: "updated" as const, inventory: updated.rows[0] };
    });
    if (result.kind === "missing") {
      res.status(404).json({ error: { code: "PRODUCT_OR_INVENTORY_NOT_FOUND" } });
      return;
    }
    if (result.kind === "conflict") {
      res.status(409).json({ error: { code: "STOCK_CHANGED", message: "Reload stock before recording another adjustment." } });
      return;
    }
    if (result.kind === "insufficient") {
      res.status(409).json({ error: { code: "STOCK_BELOW_RESERVED", available: result.available } });
      return;
    }
    res.json({ data: result.inventory });
  });

  router.post("/catalogue/import-approved", requireStaffRoles("merchandiser"), async (req, res) => {
    if (!pool) {
      res.status(503).json({ error: { code: "CATALOGUE_UNAVAILABLE" } });
      return;
    }
    try {
      const imported = await inTransaction(pool, (db) => importApprovedCatalogue(db, req.body, staffActor(res)));
      res.status(201).json({ data: { imported } });
    } catch (error) {
      if (error instanceof z.ZodError) {
        res.status(400).json({ error: { code: "INVALID_APPROVED_CATALOGUE" } });
        return;
      }
      if (error instanceof Error && /duplicate SKU or slug|must both match|active reservations/.test(error.message)) {
        res.status(409).json({ error: { code: "CATALOGUE_IMPORT_CONFLICT", message: error.message } });
        return;
      }
      throw error;
    }
  });

  return router;
}
