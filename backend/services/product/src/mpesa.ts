import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mpesaPhone, type OrderLookup, type PaymentErrorCode, type PaymentProgress } from "@repo/common";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { DarajaRejected, type Daraja } from "./daraja.js";
import { inTransaction } from "./database.js";
import { canTrackOrder } from "./orders.js";

const identifiers = z.string().min(1).max(120);
const numeric = z.union([z.number(), z.string().regex(/^\d{1,12}(?:\.\d{1,2})?$/).transform(Number)]);
const callbackSchema = z.object({ Body: z.object({ stkCallback: z.object({
  MerchantRequestID: identifiers, CheckoutRequestID: identifiers,
  ResultCode: numeric.pipe(z.int().nonnegative().max(2_147_483_647)),
  CallbackMetadata: z.object({ Item: z.array(z.object({ Name: z.string(), Value: z.unknown() })).max(30) }).optional(),
}) }) });

type Event = {
  merchantId: string; checkoutId: string; code: number;
  amountMinor?: number; phone?: string; receipt?: string;
};
type Attempt = {
  id: string; order_reference: string; callback_hash: string; state: PaymentProgress["state"];
  merchant_request_id: string | null; checkout_request_id: string | null;
  amount_minor: string; phone: string; receipt: string | null; review_reason: string | null;
};
type PaymentOrder = { lookup_seed: string; status: string; reservation_expires_at: Date; total_minor: string };
type StartResult = { data: PaymentProgress } | { error: { code: PaymentErrorCode } };

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const progress = (attempt: Attempt): PaymentProgress => ({ state: attempt.state, receipt: attempt.receipt ?? undefined });
const isReconcilable = (attempt: Attempt) =>
  ["starting", "pending", "unknown"].includes(attempt.state) || attempt.review_reason === "missing_callback";

async function lockOrder(db: PoolClient, reference: string) {
  const rows = await db.query<PaymentOrder>(
    "SELECT lookup_seed, status, reservation_expires_at, total_minor FROM checkout_orders WHERE reference = $1 FOR UPDATE",
    [reference],
  );
  return rows.rows[0];
}

export async function startPayment(pool: Pool, daraja: Daraja, request: OrderLookup & { phone: string }): Promise<StartResult> {
  const callbackSecret = randomBytes(24).toString("hex");
  const claim = await inTransaction<StartResult | { attempt: { id: string; account: string; amountMinor: number } }>(pool, async (db) => {
    const order = await lockOrder(db, request.reference);
    if (!canTrackOrder(request, order?.lookup_seed) || !order) return { error: { code: "ORDER_NOT_FOUND" } } as const;
    const existing = (await db.query<Attempt>(
      "SELECT * FROM mpesa_payment_attempts WHERE order_reference = $1 AND state <> 'failed'",
      [request.reference],
    )).rows[0];
    if (existing) return { data: progress(existing) };
    const now = (await db.query<{ now: Date }>("SELECT clock_timestamp() AS now")).rows[0].now;
    if (order.status !== "pending_payment" || order.reservation_expires_at <= now) {
      return { error: { code: "ORDER_NOT_PAYABLE" } } as const;
    }
    const amountMinor = Number(order.total_minor);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || amountMinor % 100) {
      return { error: { code: "MPESA_AMOUNT_UNSUPPORTED" } } as const;
    }
    const attempt = { id: randomUUID(), account: randomBytes(6).toString("hex").toUpperCase(), amountMinor };
    await db.query(
      `INSERT INTO mpesa_payment_attempts (id, order_reference, account_reference, callback_hash, phone, amount_minor, state)
       VALUES ($1, $2, $3, $4, $5, $6, 'starting')`,
      [attempt.id, request.reference, attempt.account, sha(callbackSecret), request.phone, amountMinor],
    );
    return { attempt };
  });
  if (!("attempt" in claim)) return claim;
  const attempt = claim.attempt;
  let providerIds: Awaited<ReturnType<Daraja["initiate"]>> | undefined;
  let failure: "failed" | "unknown" = "unknown";
  try {
    providerIds = await daraja.initiate({ ...attempt, callbackSecret, phone: request.phone });
  } catch (error) {
    if (error instanceof DarajaRejected) failure = "failed";
  }
  if (providerIds) {
    await pool.query(
      `UPDATE mpesa_payment_attempts SET merchant_request_id = $2, checkout_request_id = $3,
       state = 'pending', updated_at = clock_timestamp() WHERE id = $1 AND state IN ('starting','unknown')
       AND (checkout_request_id IS NULL OR (checkout_request_id = $3 AND merchant_request_id = $2))`,
      [attempt.id, providerIds.MerchantRequestID, providerIds.CheckoutRequestID],
    );
  } else {
    await pool.query(
      `UPDATE mpesa_payment_attempts SET state = $2, updated_at = clock_timestamp()
       WHERE id = $1 AND state = 'starting' AND checkout_request_id IS NULL`, [attempt.id, failure],
    );
  }
  const stored = (await pool.query<Attempt>("SELECT * FROM mpesa_payment_attempts WHERE id = $1", [attempt.id])).rows[0];
  return { data: progress(stored) };
}

export async function recordCallback(pool: Pool, attemptId: string, secret: string, body: unknown) {
  const attempt = (await pool.query<Attempt>("SELECT * FROM mpesa_payment_attempts WHERE id = $1", [attemptId])).rows[0];
  if (!timingSafeEqual(Buffer.from(sha(secret), "hex"), Buffer.from(attempt?.callback_hash ?? "0".repeat(64), "hex")) || !attempt) {
    return "not_found";
  }
  const parsed = callbackSchema.safeParse(body);
  if (!parsed.success) return "invalid";
  const data = parsed.data.Body.stkCallback;
  if (attempt.checkout_request_id && (data.CheckoutRequestID !== attempt.checkout_request_id ||
    data.MerchantRequestID !== attempt.merchant_request_id)) return "invalid";
  const fields = new Map(data.CallbackMetadata?.Item.map(({ Name, Value }) => [Name, Value]));
  const amount = numeric.safeParse(fields.get("Amount"));
  const phone = mpesaPhone.safeParse(String(fields.get("PhoneNumber") ?? ""));
  const receipt = z.string().regex(/^[A-Za-z0-9]{6,32}$/).safeParse(fields.get("MpesaReceiptNumber"));
  const event: Event = {
    checkoutId: data.CheckoutRequestID, merchantId: data.MerchantRequestID, code: data.ResultCode,
    amountMinor: amount.success && Number.isSafeInteger(amount.data * 100) ? amount.data * 100 : undefined,
    phone: phone.success ? phone.data : undefined,
    receipt: receipt.success ? receipt.data.toUpperCase() : undefined,
  };
  const inserted = await pool.query(
    "INSERT INTO mpesa_callback_events (attempt_id, fingerprint, event) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
    [attemptId, sha(JSON.stringify(event)), event],
  );
  return inserted.rowCount ? "accepted" : "duplicate";
}

export async function reconcilePayment(pool: Pool, daraja: Daraja, id: string, force = false) {
  const claimed = await pool.query<Attempt>(
    `UPDATE mpesa_payment_attempts SET last_checked_at = clock_timestamp() WHERE id = $1
     AND (state IN ('starting','pending','unknown') OR review_reason = 'missing_callback')
     AND ($2 OR last_checked_at IS NULL OR last_checked_at < clock_timestamp() - interval '8 seconds')
     RETURNING *`, [id, force],
  );
  const attempt = claimed.rows[0];
  if (!attempt) return;
  const events = (await pool.query<{ event: Event }>(
    "SELECT event FROM mpesa_callback_events WHERE attempt_id = $1 ORDER BY received_at DESC, fingerprint LIMIT 16", [id],
  )).rows.map(({ event }) => event);
  const checkoutId = attempt.checkout_request_id ?? events[0]?.checkoutId;
  const merchantId = attempt.merchant_request_id ?? events[0]?.merchantId;
  if (!checkoutId || !merchantId) return;
  const result = await daraja.query(merchantId, checkoutId).catch(() => null);
  if (!result || (!attempt.checkout_request_id && !result.matchedIds)) return;

  await inTransaction(pool, async (db) => {
    const order = await lockOrder(db, attempt.order_reference);
    const current = (await db.query<Attempt>("SELECT * FROM mpesa_payment_attempts WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (!order || !current || !isReconcilable(current) ||
      (current.checkout_request_id && (current.checkout_request_id !== checkoutId || current.merchant_request_id !== merchantId))) return;
    const record = async (state: Attempt["state"], reason: string | null = null, receipt: string | null = null) => {
      await db.query(
        `UPDATE mpesa_payment_attempts SET state = $2, merchant_request_id = $3, checkout_request_id = $4,
         result_code = $5, review_reason = $6, receipt = $7, updated_at = clock_timestamp() WHERE id = $1`,
        [id, state, merchantId, checkoutId, result.code, reason, receipt],
      );
    };
    if (result.code !== 0) return record("failed");
    const success = events.find((event) => event.checkoutId === checkoutId && event.merchantId === merchantId && event.code === 0);
    if (!success?.receipt) return record("review", "missing_callback");
    if (success.amountMinor !== Number(current.amount_minor) || success.phone !== current.phone) {
      return record("review", "amount_or_phone_mismatch");
    }
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 420032))", [success.receipt]);
    const duplicate = await db.query("SELECT 1 FROM mpesa_payment_attempts WHERE receipt = $1 AND id <> $2", [success.receipt, id]);
    if (duplicate.rowCount) return record("review", "receipt_reused");
    if (order.status !== "pending_payment") {
      return record("review", "order_hold_closed", success.receipt);
    }
    const locked = await db.query(
      `SELECT i.product_id FROM catalogue_inventory i JOIN checkout_order_lines l ON l.product_id = i.product_id
       WHERE l.order_reference = $1 ORDER BY i.product_id FOR UPDATE OF i`, [attempt.order_reference],
    );
    const now = (await db.query<{ now: Date }>("SELECT clock_timestamp() AS now")).rows[0].now;
    if (order.reservation_expires_at <= now) return record("review", "order_hold_closed", success.receipt);
    const updated = await db.query(
      `UPDATE catalogue_inventory i SET reserved = i.reserved - l.quantity, on_hand = i.on_hand - l.quantity
       FROM checkout_order_lines l WHERE l.order_reference = $1 AND l.product_id = i.product_id AND i.reserved >= l.quantity`,
      [attempt.order_reference],
    );
    const expected = await db.query("SELECT 1 FROM checkout_order_lines WHERE order_reference = $1", [attempt.order_reference]);
    if (!expected.rowCount || expected.rowCount !== locked.rowCount || expected.rowCount !== updated.rowCount) {
      throw new Error("Payment reservation is incomplete");
    }
    await db.query(
      "UPDATE checkout_orders SET status = 'confirmed', confirmed_at = $2, released_at = $2 WHERE reference = $1",
      [attempt.order_reference, now],
    );
    await record("succeeded", null, success.receipt);
  });
}

export async function reconcileOrderPayment(pool: Pool, daraja: Daraja, reference: string) {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM mpesa_payment_attempts WHERE order_reference = $1
     AND (state IN ('starting','pending','unknown') OR review_reason = 'missing_callback')`, [reference],
  );
  if (rows[0]) await reconcilePayment(pool, daraja, rows[0].id);
}

export async function reconcileOutstandingPayments(pool: Pool, daraja: Daraja) {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT a.id FROM mpesa_payment_attempts a
     WHERE (a.state IN ('starting','pending','unknown') OR a.review_reason = 'missing_callback')
       AND (a.checkout_request_id IS NOT NULL OR EXISTS (
         SELECT 1 FROM mpesa_callback_events e WHERE e.attempt_id = a.id
       ))
       AND (a.last_checked_at IS NULL OR a.last_checked_at < clock_timestamp() - interval '8 seconds')
     ORDER BY a.last_checked_at NULLS FIRST, a.created_at, a.id LIMIT 50`,
  );
  let checked = 0;
  for (const { id } of rows) {
    try {
      await reconcilePayment(pool, daraja, id);
      checked++;
    } catch (error) {
      console.error("M-Pesa reconciliation attempt failed", error instanceof Error ? error.name : "UnknownError");
    }
  }
  return checked;
}
