import { checkoutOptionsResponse } from "./checkout-contract";
import { z } from "zod";

export function checkoutApiUrl(path: string) {
  return new URL(path, process.env.CATALOGUE_API_URL ?? "http://127.0.0.1:4000");
}

export type MpesaMode = "sandbox" | "simulator";

export async function getMpesaMode(): Promise<MpesaMode | null> {
  try {
    const response = await fetch(checkoutApiUrl("/v1/payments/mpesa/availability"), {
      cache: "no-store", signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    return z.object({ mode: z.enum(["sandbox", "simulator"]).nullable() }).parse(await response.json()).mode;
  } catch {
    return null;
  }
}

export async function getCheckoutOptions() {
  try {
    const response = await fetch(checkoutApiUrl("/v1/checkout/options"), {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    return checkoutOptionsResponse.parse(await response.json()).data;
  } catch {
    return null;
  }
}
