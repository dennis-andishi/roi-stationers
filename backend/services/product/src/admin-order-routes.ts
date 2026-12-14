import { createHash } from "node:crypto";
import { json, Router } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import type { Daraja } from "./daraja.js";
import { inTransaction } from "./database.js";
import { reconcileOrderPayment } from "./mpesa.js";
import { requireStaffRoles, staffActor } from "./admin-auth.js";

const listQuery = z.object({
  search: z.string().trim().max(80).default(""),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
const referenceParam = z.uuid();
const fulfilmentRequest = z.strictObject({
  action: z.enum(["prepare", "ready", "dispatch", "collect", "deliver"]),
  expectedVersion: z.number().int().min(0),
  requestKey: z.uuid(),
  reason: z.string().trim().min(4).max(300),
});
const reconcileRequest = z.strictObject({
  requestKey: z.uuid(),
  reason: z.string().trim().min(4).max(300),
});
const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

type FulfilmentStatus = "unfulfilled" | "preparing" | "ready_for_collection" | "dispatched" | "collected" | "delivered";
type OrderMethod = "delivery" | "collection";

function fail(res: Parameters<import("express").RequestHandler>[1], status: number, code: string) {
  res.status(status).json({ error: { code } });
}

export function adminOrderRoutes(pool: Pool | undefined, daraja: Daraja | null): Router {
  const router = Router();
  router.use(json({ limit: "8kb" }));

  router.get("/", requireStaffRoles("order_operator", "finance_operator"), async (req, res) => {
    if (!pool) return fail(res, 503, "ORDER_SERVICE_UNAVAILABLE");
    const parsed = listQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, "INVALID_ORDER_QUERY");
    const { rows } = await pool.query(
      `SELECT o.reference, o.status AS "orderStatus", o.created_at AS "createdAt",
              o.currency, o.total_minor AS "totalMinor",
              o.fulfilment->>'method' AS "fulfilmentMethod",
              o.fulfilment->>'label' AS "fulfilmentLabel",
              COALESCE(f.status, 'unfulfilled') AS "fulfilmentStatus",
              COALESCE(f.version, 0) AS "fulfilmentVersion",
              COALESCE(p.state, 'not_started') AS "paymentState", p.receipt,
              (SELECT count(*)::int FROM checkout_order_lines l WHERE l.order_reference = o.reference) AS "lineCount"
         FROM checkout_orders o
         LEFT JOIN checkout_order_fulfilment f ON f.order_reference = o.reference
         LEFT JOIN LATERAL (
           SELECT state, receipt FROM mpesa_payment_attempts a
            WHERE a.order_reference = o.reference
            ORDER BY (a.state <> 'failed') DESC, a.created_at DESC, a.id DESC LIMIT 1
         ) p ON true
        WHERE ($1 = '' OR o.reference::text ILIKE '%' || $1 || '%')
        ORDER BY o.created_at DESC, o.reference DESC LIMIT $2`,
      [parsed.data.search, parsed.data.limit],
    );
    res.set("Cache-Control", "no-store").json({ data: rows });
  });

  router.get("/:reference", requireStaffRoles("order_operator", "finance_operator"), async (req, res) => {
    if (!pool) return fail(res, 503, "ORDER_SERVICE_UNAVAILABLE");
    const reference = referenceParam.safeParse(req.params.reference);
    if (!reference.success) return fail(res, 400, "INVALID_ORDER_REFERENCE");
    const { rows } = await pool.query(
      `SELECT o.reference, o.status AS "orderStatus", o.created_at AS "createdAt",
              o.reservation_expires_at AS "reservationExpiresAt", o.confirmed_at AS "confirmedAt",
              o.guest_contact AS contact, o.fulfilment AS "fulfilmentOption", o.delivery_address AS "deliveryAddress",
              o.currency, o.subtotal_minor AS "subtotalMinor", o.fulfilment_fee_minor AS "fulfilmentFeeMinor",
              o.total_minor AS "totalMinor", COALESCE(f.status, 'unfulfilled') AS "fulfilmentStatus",
              COALESCE(f.version, 0) AS "fulfilmentVersion",
              COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'sku', l.sku, 'name', l.name, 'quantity', l.quantity,
                'unitPriceMinor', l.unit_price_minor, 'lineTotalMinor', l.line_total_minor
              ) ORDER BY l.order_reference, l.product_id)
                FROM checkout_order_lines l WHERE l.order_reference = o.reference), '[]'::jsonb) AS lines,
              COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'state', a.state, 'receipt', a.receipt, 'amountMinor', a.amount_minor,
                'createdAt', a.created_at, 'updatedAt', a.updated_at, 'reviewReason', a.review_reason
              ) ORDER BY a.created_at DESC, a.id DESC)
                FROM mpesa_payment_attempts a WHERE a.order_reference = o.reference), '[]'::jsonb) AS payments
         FROM checkout_orders o LEFT JOIN checkout_order_fulfilment f ON f.order_reference = o.reference
        WHERE o.reference = $1`,
      [reference.data],
    );
    if (!rows[0]) return fail(res, 404, "ORDER_NOT_FOUND");
    const audit = await pool.query(
      `SELECT action, actor, reason, before_state AS "beforeState", after_state AS "afterState", created_at AS "createdAt"
         FROM checkout_order_admin_audit WHERE order_reference = $1 ORDER BY created_at DESC, id DESC LIMIT 50`,
      [reference.data],
    );
    const data = { ...rows[0], audit: audit.rows } as Record<string, unknown>;
    const identity = res.locals.staffIdentity as { role?: string } | undefined;
    if (identity?.role === "finance_operator") {
      delete data.contact;
      delete data.deliveryAddress;
    }
    res.set("Cache-Control", "no-store").json({ data });
  });

  router.post("/:reference/fulfilment", requireStaffRoles("order_operator"), async (req, res) => {
    if (!pool) return fail(res, 503, "ORDER_SERVICE_UNAVAILABLE");
    const reference = referenceParam.safeParse(req.params.reference);
    const input = fulfilmentRequest.safeParse(req.body);
    if (!reference.success || !input.success) return fail(res, 400, "INVALID_FULFILMENT_ACTION");
    const request = input.data;
    const fingerprint = sha({ reference: reference.data, ...request });
    const result = await inTransaction(pool, async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 420033))", [request.requestKey]);
      const previous = await db.query<{ request_fingerprint: string; after_state: { status: FulfilmentStatus; version: number } }>(
        "SELECT request_fingerprint, after_state FROM checkout_order_admin_audit WHERE request_key = $1",
        [request.requestKey],
      );
      if (previous.rows[0]) {
        if (previous.rows[0].request_fingerprint !== fingerprint) return { kind: "key_reused" as const };
        return { kind: "replayed" as const, state: previous.rows[0].after_state };
      }

      const orderResult = await db.query<{ status: string; method: OrderMethod }>(
        "SELECT status, fulfilment->>'method' AS method FROM checkout_orders WHERE reference = $1 FOR UPDATE",
        [reference.data],
      );
      const order = orderResult.rows[0];
      if (!order) return { kind: "missing" as const };
      if (order.status !== "confirmed") return { kind: "not_paid" as const };
      const fulfilmentResult = await db.query<{ status: FulfilmentStatus; version: number }>(
        "SELECT status, version FROM checkout_order_fulfilment WHERE order_reference = $1 FOR UPDATE",
        [reference.data],
      );
      const current = fulfilmentResult.rows[0] ?? { status: "unfulfilled" as const, version: 0 };
      if (current.version !== request.expectedVersion) return { kind: "version_conflict" as const, current };

      const transitions: Record<string, { from: FulfilmentStatus; to: FulfilmentStatus; method?: OrderMethod }> = {
        prepare: { from: "unfulfilled", to: "preparing" },
        ready: { from: "preparing", to: "ready_for_collection", method: "collection" },
        dispatch: { from: "preparing", to: "dispatched", method: "delivery" },
        collect: { from: "ready_for_collection", to: "collected", method: "collection" },
        deliver: { from: "dispatched", to: "delivered", method: "delivery" },
      };
      const transition = transitions[request.action];
      if (current.status !== transition.from || (transition.method && order.method !== transition.method)) {
        return { kind: "invalid_transition" as const, current };
      }
      const next = await db.query<{ status: FulfilmentStatus; version: number }>(
        `INSERT INTO checkout_order_fulfilment (order_reference, status, version)
         VALUES ($1, $2, 1)
         ON CONFLICT (order_reference) DO UPDATE
           SET status = EXCLUDED.status, version = checkout_order_fulfilment.version + 1, updated_at = clock_timestamp()
         RETURNING status, version`,
        [reference.data, transition.to],
      );
      const after = next.rows[0];
      const beforeState = { status: current.status, version: current.version };
      const afterState = { status: after.status, version: after.version };
      await db.query(
        `INSERT INTO checkout_order_admin_audit
          (order_reference, actor, action, request_key, request_fingerprint, reason, before_state, after_state)
         VALUES ($1,$2,'order.fulfilment.updated',$3,$4,$5,$6,$7)`,
        [reference.data, staffActor(res), request.requestKey, fingerprint, request.reason, beforeState, afterState],
      );
      return { kind: "updated" as const, state: afterState };
    });
    if (result.kind === "missing") return fail(res, 404, "ORDER_NOT_FOUND");
    if (result.kind === "not_paid") return fail(res, 409, "ORDER_NOT_PAID");
    if (result.kind === "key_reused") return fail(res, 409, "REQUEST_KEY_REUSED");
    if (result.kind === "version_conflict") return res.status(409).json({ error: { code: "FULFILMENT_CHANGED", current: result.current } });
    if (result.kind === "invalid_transition") return res.status(409).json({ error: { code: "INVALID_FULFILMENT_TRANSITION", current: result.current } });
    res.json({ data: result.state, replayed: result.kind === "replayed" });
  });

  router.post("/:reference/payments/reconcile", requireStaffRoles("order_operator", "finance_operator"), async (req, res) => {
    if (!pool) return fail(res, 503, "ORDER_SERVICE_UNAVAILABLE");
    if (!daraja) return fail(res, 503, "PAYMENT_RECONCILIATION_UNAVAILABLE");
    const reference = referenceParam.safeParse(req.params.reference);
    const input = reconcileRequest.safeParse(req.body);
    if (!reference.success || !input.success) return fail(res, 400, "INVALID_RECONCILIATION_REQUEST");
    const request = input.data;
    const fingerprint = sha({ reference: reference.data, ...request });
    const existing = await pool.query<{ request_fingerprint: string }>(
      "SELECT request_fingerprint FROM checkout_order_admin_audit WHERE request_key = $1",
      [request.requestKey],
    );
    if (existing.rows[0]) {
      if (existing.rows[0].request_fingerprint !== fingerprint) return fail(res, 409, "REQUEST_KEY_REUSED");
      const state = await pool.query("SELECT status FROM checkout_orders WHERE reference = $1", [reference.data]);
      if (!state.rowCount) return fail(res, 404, "ORDER_NOT_FOUND");
      return res.json({ data: { orderStatus: state.rows[0].status }, replayed: true });
    }
    const before = await pool.query<{ state: string; receipt: string | null; reviewReason: string | null }>(
      `SELECT state, receipt, review_reason AS "reviewReason" FROM mpesa_payment_attempts
        WHERE order_reference = $1 ORDER BY created_at DESC, id DESC`, [reference.data],
    );
    if (!before.rowCount) return fail(res, 404, "PAYMENT_ATTEMPT_NOT_FOUND");
    const reconcilable = before.rows.some(({ state, reviewReason }) =>
      ["starting", "pending", "unknown"].includes(state) || (state === "review" && reviewReason === "missing_callback"),
    );
    if (!reconcilable) return fail(res, 409, "PAYMENT_RECONCILIATION_NOT_AVAILABLE");
    const orderExists = await pool.query("SELECT 1 FROM checkout_orders WHERE reference = $1", [reference.data]);
    if (!orderExists.rowCount) return fail(res, 404, "ORDER_NOT_FOUND");
    await reconcileOrderPayment(pool, daraja, reference.data);
    const after = await pool.query(
      `SELECT state, receipt, review_reason AS "reviewReason" FROM mpesa_payment_attempts
        WHERE order_reference = $1 ORDER BY created_at DESC, id DESC`, [reference.data],
    );
    const order = await pool.query("SELECT status FROM checkout_orders WHERE reference = $1", [reference.data]);
    const afterState = { orderStatus: order.rows[0].status, attempts: after.rows };
    const inserted = await inTransaction(pool, async (db) => {
      return db.query(
        `INSERT INTO checkout_order_admin_audit
          (order_reference, actor, action, request_key, request_fingerprint, reason, before_state, after_state)
         VALUES ($1,$2,'order.payment.reconciliation_requested',$3,$4,$5,$6,$7)
         ON CONFLICT (request_key) DO NOTHING`,
        [reference.data, staffActor(res), request.requestKey, fingerprint, request.reason,
          { attempts: before.rows }, afterState],
      );
    });
    if (!inserted.rowCount) {
      const replay = await pool.query<{ request_fingerprint: string }>(
        "SELECT request_fingerprint FROM checkout_order_admin_audit WHERE request_key = $1", [request.requestKey],
      );
      if (replay.rows[0]?.request_fingerprint !== fingerprint) return fail(res, 409, "REQUEST_KEY_REUSED");
      return res.json({ data: afterState, replayed: true });
    }
    res.json({ data: afterState, replayed: false });
  });

  return router;
}
