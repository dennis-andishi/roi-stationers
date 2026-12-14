import { randomUUID } from "node:crypto";
import { MAX_QUOTE_LINE_QUANTITY, type Quote, type QuoteIssue, type QuoteRequest } from "@repo/common";
import type { Pool } from "pg";
import { cataloguePublicationClause, requireCatalogueApproval } from "./catalogue.js";
import { fulfilmentFee, type DeliveryPolicy } from "./delivery-policy.js";

type QuoteProduct = {
  id: number;
  sku: string;
  name: string;
  price_minor: number;
  available: number;
};

type QuoteResult =
  | { data: Quote }
  | { error: { code: "INVALID_QUOTE" | "OPTION_UNAVAILABLE" } }
  | { error: { code: "ITEMS_UNAVAILABLE"; issues: QuoteIssue[] } };

export async function createQuote(pool: Pool, policy: DeliveryPolicy, request: QuoteRequest): Promise<QuoteResult> {
  const fulfilment = policy.options.find(({ id }) => id === request.fulfilmentOptionId);
  if (!fulfilment) return { error: { code: "OPTION_UNAVAILABLE" } };

  const quantities = new Map<number, number>();
  for (const { productId, quantity } of request.lines) {
    const combined = (quantities.get(productId) ?? 0) + quantity;
    if (combined > MAX_QUOTE_LINE_QUANTITY) return { error: { code: "INVALID_QUOTE" } };
    quantities.set(productId, combined);
  }

  const { rows } = await pool.query<QuoteProduct>(
    `SELECT p.id, p.sku, p.name, p.price_minor, COALESCE(i.on_hand - i.reserved, 0) AS available
     FROM catalogue_products p
     LEFT JOIN catalogue_inventory i ON i.product_id = p.id
     WHERE ${cataloguePublicationClause} AND p.id = ANY($1::int[])`,
    [[...quantities.keys()], requireCatalogueApproval()],
  );
  const products = new Map(rows.map((product) => [product.id, product]));
  const issues: QuoteIssue[] = [];
  const lines: Quote["lines"] = [];
  for (const [productId, quantity] of quantities) {
    const product = products.get(productId);
    if (!product || product.available < quantity) {
      issues.push({ productId, name: product?.name, available: product?.available ?? 0 });
      continue;
    }
    lines.push({
      productId,
      quantity,
      sku: product.sku,
      name: product.name,
      unitPriceMinor: product.price_minor,
      lineTotalMinor: product.price_minor * quantity,
    });
  }
  if (issues.length) return { error: { code: "ITEMS_UNAVAILABLE", issues } };

  const subtotalMinor = lines.reduce((subtotal, line) => subtotal + line.lineTotalMinor, 0);
  const fulfilmentFeeMinor = fulfilmentFee(fulfilment, subtotalMinor);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + policy.ttlMinutes * 60_000).toISOString();
  const quote: Quote = {
    reference: randomUUID(),
    expiresAt,
    policyVersion: policy.version,
    currency: "KES",
    fulfilment,
    lines,
    subtotalMinor,
    fulfilmentFeeMinor,
    totalMinor: subtotalMinor + fulfilmentFeeMinor,
  };

  await pool.query(
    "INSERT INTO checkout_quotes (reference, created_at, expires_at, snapshot) VALUES ($1, $2, $3, $4)",
    [quote.reference, now, expiresAt, quote],
  );
  return { data: quote };
}
