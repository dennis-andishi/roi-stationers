import { orderAttempt, orderLookup, orderRequest, quoteRequest } from "@repo/common";
import { json, Router, type ErrorRequestHandler } from "express";
import type { Pool } from "pg";
import type { DeliveryPolicy } from "./delivery-policy.js";
import { createQuote } from "./quotes.js";
import { findOrder, lookupOrder, placeOrder } from "./orders.js";

export function checkoutRoutes(pool: Pool | undefined, policy: DeliveryPolicy | null, holdMinutes: number): Router {
  const router = Router();

  router.get("/checkout/options", (_req, res) => {
    res.set("Cache-Control", "no-store");
    if (!policy) {
      res.status(503).json({ error: { code: "QUOTE_UNAVAILABLE" } });
      return;
    }
    res.json({ data: policy.options });
  });

  router.post("/quotes", json({ limit: "16kb" }), async (req, res) => {
    res.set("Cache-Control", "no-store");
    const parsed = quoteRequest.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_QUOTE" } });
      return;
    }
    if (!pool || !policy) {
      res.status(503).json({ error: { code: "QUOTE_UNAVAILABLE" } });
      return;
    }

    const result = await createQuote(pool, policy, parsed.data);
    if ("data" in result) {
      res.status(201).json(result);
    } else {
      res.status(result.error.code === "INVALID_QUOTE" ? 400 : 409).json(result);
    }
  });

  router.post("/orders", json({ limit: "4kb" }), async (req, res) => {
    res.set("Cache-Control", "no-store");
    const parsed = orderRequest.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_ORDER" } });
      return;
    }
    if (!pool) {
      res.status(503).json({ error: { code: "ORDER_UNAVAILABLE" } });
      return;
    }
    const result = await placeOrder(pool, policy, holdMinutes, parsed.data);
    if ("data" in result) {
      res.status(result.created ? 201 : 200).json({ data: result.data });
      return;
    }
    const status = { INVALID_ORDER: 400, QUOTE_NOT_FOUND: 404, ORDER_UNAVAILABLE: 503 };
    const code = result.error.code;
    res.status(status[code as keyof typeof status] ?? 409).json(result);
  });

  router.post("/orders/recovery", json({ limit: "4kb" }), async (req, res) => {
    res.set("Cache-Control", "no-store");
    const parsed = orderAttempt.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_ORDER" } });
      return;
    }
    if (!pool) {
      res.status(503).json({ error: { code: "ORDER_UNAVAILABLE" } });
      return;
    }
    const order = await findOrder(pool, parsed.data);
    if (!order) {
      res.status(404).json({ error: { code: "ORDER_NOT_FOUND" } });
      return;
    }
    res.json({ data: order });
  });

  router.post("/orders/status", json({ limit: "1kb" }), async (req, res) => {
    res.set("Cache-Control", "no-store");
    const parsed = orderLookup.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_ORDER" } });
      return;
    }
    if (!pool) {
      res.status(503).json({ error: { code: "ORDER_UNAVAILABLE" } });
      return;
    }
    const order = await lookupOrder(pool, parsed.data);
    if (!order) {
      res.status(404).json({ error: { code: "ORDER_NOT_FOUND" } });
      return;
    }
    res.json({ data: order });
  });

  const handleError: ErrorRequestHandler = (error, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    res.set("Cache-Control", "no-store");
    const isOrder = req.path.startsWith("/orders");
    if (error.status === 400 || error.status === 413) {
      res.status(error.status).json({ error: { code: isOrder ? "INVALID_ORDER" : "INVALID_QUOTE" } });
      return;
    }
    console.error("Checkout request failed", error instanceof Error ? error.name : "UnknownError");
    res.status(503).json({ error: { code: isOrder ? "ORDER_UNAVAILABLE" : "QUOTE_UNAVAILABLE" } });
  };
  router.use(handleError);
  return router;
}
