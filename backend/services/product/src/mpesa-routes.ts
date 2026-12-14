import { mpesaStart, orderLookup } from "@repo/common";
import { json, Router, type ErrorRequestHandler } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import type { Daraja } from "./daraja.js";
import { reconcileOrderPayment, reconcilePayment, recordCallback, startPayment } from "./mpesa.js";
import { lookupOrder } from "./orders.js";

const callbackParams = z.object({ attempt: z.uuid(), secret: z.string().regex(/^[a-f0-9]{48}$/) });

export function mpesaRoutes(pool: Pool | undefined, daraja: Daraja | null): Router {
  const router = Router();
  router.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  router.get("/availability", (_req, res) => { res.json({ mode: pool && daraja ? daraja.mode : null }); });

  router.post("/start", json({ limit: "1kb" }), async (req, res) => {
    const parsed = mpesaStart.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_PAYMENT" } });
      return;
    }
    if (!pool || !daraja) {
      res.status(503).json({ error: { code: "PAYMENT_UNAVAILABLE" } });
      return;
    }
    const result = await startPayment(pool, daraja, parsed.data);
    if ("data" in result) res.status(200).json(result);
    else res.status(result.error.code === "ORDER_NOT_FOUND" ? 404 : 409).json(result);
  });

  router.post("/check", json({ limit: "1kb" }), async (req, res) => {
    const parsed = orderLookup.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_PAYMENT" } });
      return;
    }
    if (!pool || !daraja) {
      res.status(503).json({ error: { code: "PAYMENT_UNAVAILABLE" } });
      return;
    }
    const order = await lookupOrder(pool, parsed.data);
    if (!order) {
      res.status(404).json({ error: { code: "ORDER_NOT_FOUND" } });
      return;
    }
    await reconcileOrderPayment(pool, daraja, order.reference);
    res.json({ data: await lookupOrder(pool, parsed.data) });
  });

  router.post("/callback/:attempt/:secret", json({ limit: "8kb" }), async (req, res) => {
    const parsed = callbackParams.safeParse(req.params);
    if (!parsed.success || !pool || !daraja) {
      res.sendStatus(404);
      return;
    }
    const { attempt, secret } = parsed.data;
    const result = await recordCallback(pool, attempt, secret, req.body);
    if (result === "not_found" || result === "invalid") {
      res.sendStatus(result === "not_found" ? 404 : 400);
      return;
    }
    res.json({ ResultCode: 0, ResultDesc: "Accepted" });
    if (result === "accepted") {
      void reconcilePayment(pool, daraja, attempt, true).catch(() => console.error("M-Pesa reconciliation failed", attempt));
    }
  });

  const handleError: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) { next(error); return; }
    if (error.status === 400 || error.status === 413) {
      res.status(error.status).json({ error: { code: "INVALID_PAYMENT" } });
    } else {
      console.error("M-Pesa request failed", error instanceof Error ? error.name : "UnknownError");
      res.status(503).json({ error: { code: "PAYMENT_UNAVAILABLE" } });
    }
  };
  router.use(handleError);
  return router;
}
