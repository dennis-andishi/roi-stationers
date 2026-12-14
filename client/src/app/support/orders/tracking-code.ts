import { orderLookup, type OrderLookup } from "../../checkout/checkout-contract";

const storageKey = "roi.guest-tracking.v1";

export function parseTrackingCode(code: string) {
  const parts = code.trim().split(".");
  if (parts.length !== 2) return null;
  const parsed = orderLookup.safeParse({ reference: parts[0], accessKey: parts[1] });
  return parsed.success ? parsed.data : null;
}

export const trackingCode = ({ reference, accessKey }: OrderLookup) => `${reference}.${accessKey}`;

export function lastTrackingCode() {
  try {
    return sessionStorage.getItem(storageKey) ?? "";
  } catch {
    return "";
  }
}

export function rememberTrackingCode(code: string) {
  try {
    if (code) sessionStorage.setItem(storageKey, code);
    else sessionStorage.removeItem(storageKey);
  } catch {
    // Guests can still use a copied tracking code when storage is blocked.
  }
}
