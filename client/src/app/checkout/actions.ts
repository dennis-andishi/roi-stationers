"use server";

import { checkoutApiUrl } from "./checkout-api";
import {
  orderAttempt,
  orderErrorResponse,
  orderLookup,
  orderPlacementResponse,
  orderRequest,
  orderResponse,
  mpesaStart,
  paymentErrorResponse,
  paymentResponse,
  quoteErrorResponse,
  quoteRequest,
  quoteResponse,
} from "./checkout-contract";

export async function requestQuote(input: unknown) {
  const parsed = quoteRequest.safeParse(input);
  if (!parsed.success) return { error: { code: "INVALID_QUOTE" } } as const;

  try {
    const response = await fetch(checkoutApiUrl("/v1/quotes"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(parsed.data),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    const payload: unknown = await response.json();
    return response.ok ? quoteResponse.parse(payload) : quoteErrorResponse.parse(payload);
  } catch {
    return { error: { code: "QUOTE_UNAVAILABLE" } } as const;
  }
}

async function postOrder<T>(path: string, body: unknown, success: { parse: (data: unknown) => { data: T } }) {
  try {
    const response = await fetch(checkoutApiUrl(path), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    const payload: unknown = await response.json();
    return response.ok ? success.parse(payload) : orderErrorResponse.parse(payload);
  } catch {
    return { error: { code: "ORDER_UNAVAILABLE" } } as const;
  }
}

export async function submitOrder(input: unknown) {
  const parsed = orderRequest.safeParse(input);
  if (!parsed.success) return { error: { code: "INVALID_ORDER" } } as const;
  return postOrder("/v1/orders", parsed.data, orderPlacementResponse);
}

export async function recoverOrder(input: unknown) {
  const parsed = orderAttempt.safeParse(input);
  if (!parsed.success) return { error: { code: "INVALID_ORDER" } } as const;
  return postOrder("/v1/orders/recovery", parsed.data, orderPlacementResponse);
}

export async function lookupOrderStatus(input: unknown) {
  const parsed = orderLookup.safeParse(input);
  if (!parsed.success) return { error: { code: "INVALID_ORDER" } } as const;
  return postOrder("/v1/orders/status", parsed.data, orderResponse);
}

async function postPayment<T>(path: string, body: unknown, ok: { parse: (data: unknown) => { data: T } }) {
  try {
    const response = await fetch(checkoutApiUrl(`/v1/payments/mpesa/${path}`), {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(14000),
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const data: unknown = await response.json();
    return response.ok ? ok.parse(data) : paymentErrorResponse.parse(data);
  } catch {
    return { error: { code: "PAYMENT_UNAVAILABLE" } } as const;
  }
}

export async function startMpesa(input: unknown) {
  const parsed = mpesaStart.safeParse(input);
  if (!parsed.success) return { error: { code: "INVALID_PAYMENT" } } as const;
  return postPayment("start", parsed.data, paymentResponse);
}

export async function checkMpesa(input: unknown) {
  const parsed = orderLookup.safeParse(input);
  if (!parsed.success) return { error: { code: "INVALID_PAYMENT" } } as const;
  return postPayment("check", parsed.data, orderResponse);
}
