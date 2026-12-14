import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import {
  orderPlacementResponse,
  orderResponse,
  quoteResponse,
  type OrderAttempt,
  type OrderError,
  type OrderLookup,
  type OrderPlacement,
  type OrderRequest,
  type QuoteIssue,
} from "@repo/common";
import type { Pool, PoolClient } from "pg";
import { inTransaction } from "./database.js";
import { cataloguePublicationClause, requireCatalogueApproval } from "./catalogue.js";
import { fulfilmentFee, type DeliveryPolicy } from "./delivery-policy.js";

type OrderResult = { data: OrderPlacement; created: boolean } | { error: OrderError };
type StockRow = { id: number; name: string; published: boolean; available: number; price_minor: number };
type Connection = Pool | PoolClient;

function orderAccessKey(reference: string, lookupSeed: string) {
  return createHash("sha256").update(`roi/order-tracking/v1:${reference}:${lookupSeed}`).digest("hex");
}

export function canTrackOrder(lookup: OrderLookup, lookupSeed: string | undefined) {
  const expected = orderAccessKey(lookup.reference, lookupSeed ?? "");
  const matches = timingSafeEqual(Buffer.from(lookup.accessKey, "hex"), Buffer.from(expected, "hex"));
  return Boolean(lookupSeed) && matches;
}

export async function lookupOrder(pool: Pool, lookup: OrderLookup) {
  const { rows } = await pool.query<{ request_key: string; quote_reference: string; lookup_seed: string }>(
    "SELECT request_key, quote_reference, lookup_seed FROM checkout_orders WHERE reference = $1",
    [lookup.reference],
  );
  const order = rows[0];
  if (!canTrackOrder(lookup, order?.lookup_seed) || !order) return null;
  const receipt = await findOrder(pool, { requestKey: order.request_key, quoteReference: order.quote_reference });
  return receipt ? orderResponse.parse({ data: receipt }).data : null;
}

export async function findOrder(db: Connection, attempt: OrderAttempt) {
  const result = await db.query<{
    reference: string;
    status: string;
    reservation_expires_at: Date;
    confirmed_at: Date | null;
    lookup_seed: string;
    currency: string;
    total_minor: string;
    fulfilment_label: string;
    payment: unknown;
    lines: unknown;
  }>(
    `SELECT o.reference, o.status, o.reservation_expires_at, o.confirmed_at, o.lookup_seed, o.currency, o.total_minor,
            o.fulfilment->>'label' AS fulfilment_label,
            (SELECT jsonb_strip_nulls(jsonb_build_object('state', a.state, 'receipt', a.receipt))
             FROM mpesa_payment_attempts a WHERE a.order_reference = o.reference
             ORDER BY (a.state <> 'failed') DESC, a.created_at DESC, a.id DESC LIMIT 1) AS payment,
            (SELECT jsonb_agg(jsonb_build_object('productId', l.product_id, 'quantity', l.quantity,
                             'name', l.name, 'sku', l.sku, 'lineTotalMinor', l.line_total_minor)
                              ORDER BY l.product_id)
             FROM checkout_order_lines l WHERE l.order_reference = o.reference) AS lines
     FROM checkout_orders o WHERE o.request_key = $1 AND o.quote_reference = $2`,
    [attempt.requestKey, attempt.quoteReference],
  );
  const row = result.rows[0];
  if (!row) return null;
  return orderPlacementResponse.parse({ data: {
    reference: row.reference,
    accessKey: orderAccessKey(row.reference, row.lookup_seed),
    status: row.status,
    reservationExpiresAt: row.reservation_expires_at.toISOString(),
    confirmedAt: row.confirmed_at?.toISOString(),
    currency: row.currency,
    totalMinor: Number(row.total_minor),
    fulfilmentLabel: row.fulfilment_label,
    payment: row.payment ?? undefined,
    lines: row.lines,
  } }).data;
}

export function placeOrder(
  pool: Pool,
  policy: DeliveryPolicy | null,
  holdMinutes: number,
  request: OrderRequest,
): Promise<OrderResult> {
  const fingerprint = createHash("sha256").update(JSON.stringify(request)).digest("hex");
  return inTransaction(pool, async (db) => {
    // Serialize equal keys even when no order row exists yet.
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 420031))", [request.requestKey]);
    const previous = await db.query<{ request_fingerprint: string }>(
      "SELECT request_fingerprint FROM checkout_orders WHERE request_key = $1",
      [request.requestKey],
    );
    if (previous.rows[0]) {
      if (previous.rows[0].request_fingerprint !== fingerprint) return { error: { code: "REQUEST_KEY_REUSED" } };
      const order = await findOrder(db, request);
      if (!order) throw new Error("Order replay could not find the committed receipt");
      return { data: order, created: false };
    }
    if (!policy) return { error: { code: "ORDER_UNAVAILABLE" } };

    const quoteRows = await db.query<{ snapshot: unknown; expires_at: Date }>(
      "SELECT snapshot, expires_at FROM checkout_quotes WHERE reference = $1 FOR UPDATE",
      [request.quoteReference],
    );
    const quoteRow = quoteRows.rows[0];
    if (!quoteRow) return { error: { code: "QUOTE_NOT_FOUND" } };
    const used = await db.query("SELECT 1 FROM checkout_orders WHERE quote_reference = $1", [request.quoteReference]);
    if (used.rowCount) return { error: { code: "QUOTE_ALREADY_USED" } };

    const quote = quoteResponse.parse({ data: quoteRow.snapshot }).data;
    if (quoteRow.expires_at.getTime() <= Date.now()) return { error: { code: "QUOTE_EXPIRED" } };
    const option = policy.options.find(({ id }) => id === quote.fulfilment.id);
    if (!option || policy.version !== quote.policyVersion || option.method !== quote.fulfilment.method
      || option.label !== quote.fulfilment.label || fulfilmentFee(option, quote.subtotalMinor) !== quote.fulfilmentFeeMinor) {
      return { error: { code: "QUOTE_CHANGED" } };
    }
    if ((option.method === "delivery") !== Boolean(request.deliveryAddress)) {
      return { error: { code: "INVALID_ORDER" } };
    }

    const productIds = quote.lines.map(({ productId }) => productId);
    const stock = await db.query<StockRow>(
      `SELECT p.id, p.name, (${cataloguePublicationClause}) AS published, p.price_minor, i.on_hand - i.reserved AS available
       FROM catalogue_products p JOIN catalogue_inventory i ON i.product_id = p.id
       WHERE p.id = ANY($1::int[]) ORDER BY p.id FOR UPDATE OF p, i`,
      [productIds, requireCatalogueApproval()],
    );
    const now = (await db.query<{ now: Date }>("SELECT clock_timestamp() AS now")).rows[0].now;
    if (quoteRow.expires_at <= now) return { error: { code: "QUOTE_EXPIRED" } };
    const byId = new Map(stock.rows.map((product) => [product.id, product]));
    const issues: QuoteIssue[] = [];
    for (const line of quote.lines) {
      const product = byId.get(line.productId);
      const available = product?.published ? product.available : 0;
      if (available < line.quantity) issues.push({ productId: line.productId, name: line.name, available });
    }
    if (issues.length) return { error: { code: "ITEMS_UNAVAILABLE", issues } };
    if (quote.lines.some((line) => byId.get(line.productId)?.price_minor !== line.unitPriceMinor)) {
      return { error: { code: "QUOTE_CHANGED" } };
    }

    const orderReference = randomUUID();
    const expiresAt = new Date(now.getTime() + holdMinutes * 60_000);
    await db.query(
      `INSERT INTO checkout_orders
        (reference, quote_reference, request_key, request_fingerprint, guest_contact, fulfilment,
         delivery_address, policy_version, currency, subtotal_minor, fulfilment_fee_minor,
         total_minor, created_at, reservation_expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [orderReference, request.quoteReference, request.requestKey, fingerprint, request.contact,
        quote.fulfilment, request.deliveryAddress ?? null, quote.policyVersion, quote.currency,
        quote.subtotalMinor, quote.fulfilmentFeeMinor, quote.totalMinor, now, expiresAt],
    );
    await db.query(
      `INSERT INTO checkout_order_lines
         (order_reference, product_id, sku, name, quantity, unit_price_minor, line_total_minor)
       SELECT $1::uuid, l."productId", l.sku, l.name, l.quantity, l."unitPriceMinor", l."lineTotalMinor"
       FROM jsonb_to_recordset($2::jsonb)
         AS l("productId" int, sku text, name text, quantity int, "unitPriceMinor" int, "lineTotalMinor" bigint)`,
      [orderReference, JSON.stringify(quote.lines)],
    );
    const reservation = await db.query(
      `UPDATE catalogue_inventory i SET reserved = i.reserved + l.quantity
       FROM checkout_order_lines l WHERE l.order_reference = $1 AND l.product_id = i.product_id`,
      [orderReference],
    );
    if (reservation.rowCount !== quote.lines.length) throw new Error("Some order lines could not reserve stock");
    const order = await findOrder(db, request);
    if (!order) throw new Error("Order receipt was not stored");
    return { data: order, created: true };
  });
}

export function releaseExpiredOrders(pool: Pool) {
  return inTransaction(pool, async (db) => {
    const { rows } = await db.query<{ reference: string }>(
      `SELECT reference FROM checkout_orders
       WHERE status = 'pending_payment' AND reservation_expires_at <= clock_timestamp()
       ORDER BY reservation_expires_at, reference LIMIT 100 FOR UPDATE SKIP LOCKED`,
    );
    if (!rows.length) return 0;
    const references = rows.map(({ reference }) => reference);
    const lines = await db.query<{ product_id: number; quantity: number }>(
      `SELECT product_id, sum(quantity)::int AS quantity FROM checkout_order_lines
       WHERE order_reference = ANY($1::uuid[]) GROUP BY product_id ORDER BY product_id`,
      [references],
    );
    const ids = lines.rows.map(({ product_id }) => product_id);
    await db.query(
      "SELECT product_id FROM catalogue_inventory WHERE product_id = ANY($1::int[]) ORDER BY product_id FOR UPDATE",
      [ids],
    );
    const released = await db.query(
      `UPDATE catalogue_inventory i SET reserved = i.reserved - l.quantity
       FROM unnest($1::int[], $2::int[]) AS l(product_id, quantity) WHERE l.product_id = i.product_id`,
      [ids, lines.rows.map(({ quantity }) => quantity)],
    );
    if (released.rowCount !== ids.length) throw new Error("Some reserved inventory could not be released");
    await db.query(
      "UPDATE checkout_orders SET status = 'expired', released_at = clock_timestamp() WHERE reference = ANY($1::uuid[])",
      [references],
    );
    return references.length;
  });
}
