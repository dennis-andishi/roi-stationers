import { z } from "zod";

export const MAX_QUOTE_LINE_QUANTITY = 99;
const productId = z.int().min(1).max(2_147_483_647);
const amountMinor = z.int().nonnegative();
const optionId = z.string().min(1).max(60).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

export const fulfilmentOption = z.strictObject({
  id: optionId,
  label: z.string().trim().min(1).max(100),
  method: z.enum(["delivery", "collection"]),
  feeMinor: amountMinor.max(2_147_483_647),
  freeFromMinor: amountMinor.optional(),
});

export const checkoutOptionsResponse = z.object({ data: z.array(fulfilmentOption).max(20) });

export const quoteLineRequest = z.strictObject({
  productId,
  quantity: z.int().min(1).max(MAX_QUOTE_LINE_QUANTITY),
});

export const quoteRequest = z.strictObject({
  lines: z.array(quoteLineRequest).min(1).max(100),
  fulfilmentOptionId: optionId,
});

export const quoteResponse = z.object({
  data: z.object({
    reference: z.uuid(),
    expiresAt: z.iso.datetime(),
    policyVersion: z.string(),
    currency: z.literal("KES"),
    fulfilment: fulfilmentOption,
    lines: z.array(quoteLineRequest.extend({
      sku: z.string(),
      name: z.string(),
      unitPriceMinor: amountMinor,
      lineTotalMinor: amountMinor,
    })),
    subtotalMinor: amountMinor,
    fulfilmentFeeMinor: amountMinor,
    totalMinor: amountMinor,
  }),
});

export const quoteIssue = z.object({
  productId,
  name: z.string().optional(),
  available: z.int().nonnegative(),
});

export const quoteErrorResponse = z.object({
  error: z.discriminatedUnion("code", [
    z.object({ code: z.literal("ITEMS_UNAVAILABLE"), issues: z.array(quoteIssue) }),
    z.object({ code: z.enum(["INVALID_QUOTE", "OPTION_UNAVAILABLE", "QUOTE_UNAVAILABLE"]) }),
  ]),
});

export type FulfilmentOption = z.infer<typeof fulfilmentOption>;
export type QuoteLineRequest = z.infer<typeof quoteLineRequest>;
export type QuoteRequest = z.infer<typeof quoteRequest>;
export type Quote = z.infer<typeof quoteResponse>["data"];
export type QuoteIssue = z.infer<typeof quoteIssue>;

export const orderAttempt = z.strictObject({
  quoteReference: z.uuid().toLowerCase(),
  requestKey: z.uuid().toLowerCase(),
});

export const orderRequest = orderAttempt.extend({
  contact: z.strictObject({
    name: z.string().trim().min(1).max(100),
    email: z.string().trim().max(254).pipe(z.email()),
  }),
  deliveryAddress: z.string().trim().min(1).max(500).optional(),
});

export const paymentProgress = z.object({
  state: z.enum(["starting", "pending", "unknown", "failed", "review", "succeeded"]),
  receipt: z.string().optional(),
});

const receipt = z.object({
  reference: z.uuid(),
  status: z.enum(["pending_payment", "confirmed", "expired"]),
  reservationExpiresAt: z.iso.datetime(),
  confirmedAt: z.iso.datetime().optional(),
  currency: z.literal("KES"),
  totalMinor: amountMinor,
  fulfilmentLabel: z.string(),
  payment: paymentProgress.optional(),
  lines: z.array(quoteLineRequest.extend({ name: z.string(), sku: z.string(), lineTotalMinor: amountMinor })),
});

export const orderResponse = z.object({ data: receipt });
const accessKey = z.string().regex(/^[a-fA-F0-9]{64}$/).toLowerCase();
export const orderLookup = z.strictObject({
  reference: z.uuid().toLowerCase(),
  accessKey,
});
export const orderPlacementResponse = z.object({ data: receipt.extend({ accessKey }) });

export const orderErrorResponse = z.object({
  error: z.discriminatedUnion("code", [
    z.object({ code: z.literal("ITEMS_UNAVAILABLE"), issues: z.array(quoteIssue) }),
    z.object({ code: z.enum([
      "INVALID_ORDER",
      "ORDER_UNAVAILABLE",
      "ORDER_NOT_FOUND",
      "QUOTE_NOT_FOUND",
      "QUOTE_EXPIRED",
      "QUOTE_CHANGED",
      "QUOTE_ALREADY_USED",
      "REQUEST_KEY_REUSED",
    ]) }),
  ]),
});

export type OrderAttempt = z.infer<typeof orderAttempt>;
export type OrderRequest = z.infer<typeof orderRequest>;
export type OrderReceipt = z.infer<typeof orderResponse>["data"];
export type OrderPlacement = z.infer<typeof orderPlacementResponse>["data"];
export type OrderLookup = z.infer<typeof orderLookup>;
export type OrderError = z.infer<typeof orderErrorResponse>["error"];

export const mpesaPhone = z.string().trim().regex(/^\+?[0-9 ()-]{9,24}$/)
  .transform((value) => value.replace(/[+ ()-]/g, "").replace(/^0/, "254"))
  .pipe(z.string().regex(/^254[17]\d{8}$/));
export const mpesaStart = orderLookup.extend({ phone: mpesaPhone });
export const paymentResponse = z.object({ data: paymentProgress });
export const paymentErrorResponse = z.object({
  error: z.object({ code: z.enum(["INVALID_PAYMENT", "PAYMENT_UNAVAILABLE", "ORDER_NOT_FOUND", "ORDER_NOT_PAYABLE", "MPESA_AMOUNT_UNSUPPORTED"]) }),
});

export type PaymentProgress = z.infer<typeof paymentProgress>;
export type PaymentErrorCode = z.infer<typeof paymentErrorResponse>["error"]["code"];
