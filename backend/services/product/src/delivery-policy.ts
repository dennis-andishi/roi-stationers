import { fulfilmentOption, type FulfilmentOption } from "@repo/common";
import { z } from "zod";

const deliveryPolicy = z.strictObject({
  version: z.string().trim().min(1).max(60),
  ttlMinutes: z.int().min(1).max(60),
  options: z.array(fulfilmentOption).min(1).max(20),
}).refine(({ options }) => new Set(options.map(({ id }) => id)).size === options.length, {
  path: ["options"],
  message: "Fulfilment option IDs must be unique",
});

export type DeliveryPolicy = z.infer<typeof deliveryPolicy>;

export function fulfilmentFee(option: FulfilmentOption, subtotalMinor: number) {
  return option.freeFromMinor !== undefined && subtotalMinor >= option.freeFromMinor
    ? 0
    : option.feeMinor;
}

const demoPolicy: DeliveryPolicy = {
  version: "demo-v1",
  ttlMinutes: 15,
  options: [
    { id: "nairobi", label: "Nairobi delivery", method: "delivery", feeMinor: 35_000, freeFromMinor: 500_000 },
    { id: "store-collection", label: "Store collection", method: "collection", feeMinor: 0 },
  ],
};

export function loadDeliveryPolicy(json: string | undefined, production: boolean) {
  if (json === undefined) return production ? null : demoPolicy;
  try {
    return deliveryPolicy.parse(JSON.parse(json));
  } catch {
    throw new Error("CHECKOUT_DELIVERY_POLICY must contain a valid version, quote TTL and unique fulfilment options");
  }
}
