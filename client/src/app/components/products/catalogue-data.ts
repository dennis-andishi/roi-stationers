import { cache } from "react";
import { catalogueResponse } from "./catalogue-contract";
import type { CatalogueProduct } from "./product-catalog";

export type CatalogueSnapshot = { products: CatalogueProduct[] };

const CATALOGUE_ATTEMPTS = 2;
const CATALOGUE_TIMEOUT_MS = 2_500;
const RETRY_DELAY_MS = 150;

function failureReason(error: unknown): string {
  if (error instanceof Error && error.name === "TimeoutError") return "timeout";
  if (error instanceof Error && error.name === "ZodError") return "invalid_payload";
  if (error instanceof TypeError) return "network_or_json";
  return "request";
}

export const getCatalogue = cache(async (): Promise<CatalogueSnapshot | null> => {
  const origin = process.env.CATALOGUE_API_URL ?? "http://127.0.0.1:4000";
  const url = new URL("/v1/catalogue", origin);

  for (let attempt = 1; attempt <= CATALOGUE_ATTEMPTS; attempt++) {
    try {
      const response = await fetch(url, {
        cache: "no-store",
        signal: AbortSignal.timeout(CATALOGUE_TIMEOUT_MS),
      });

      if (!response.ok) {
        if (response.status >= 500 && attempt < CATALOGUE_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
          continue;
        }
        console.warn("[catalogue] Snapshot request unavailable", {
          status: response.status,
          attempt,
        });
        return null;
      }

      const { data } = catalogueResponse.parse(await response.json());
      return {
        products: data.map(({ priceMinor, compareAtMinor, pack, ...product }) => ({
          ...product,
          priceMinor,
          price: priceMinor / 100,
          compareAtPrice: compareAtMinor === undefined ? undefined : compareAtMinor / 100,
          unitPrice: pack ? { amount: priceMinor / (100 * pack.quantity), unit: pack.unit } : undefined,
        })),
      };
    } catch (error) {
      if (attempt < CATALOGUE_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        continue;
      }
      console.warn("[catalogue] Snapshot request failed", {
        reason: failureReason(error),
        attempt,
      });
      return null;
    }
  }

  return null;
});
