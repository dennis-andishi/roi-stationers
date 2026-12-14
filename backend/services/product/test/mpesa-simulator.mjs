import { Buffer } from "node:buffer";
import { randomBytes, randomUUID } from "node:crypto";
import process from "node:process";
import { pathToFileURL, URL } from "node:url";
import express from "express";

export function startSimulator(port) {
  const app = express();
  const requests = new Map();
  app.use(express.json({ limit: "8kb" }));
  app.get("/oauth/v1/generate", (req, res) => {
    if (req.get("Authorization") !== "Basic cm9pLXRlc3Q6cm9pLXRlc3Q=" || req.query.grant_type !== "client_credentials") {
      return res.sendStatus(401);
    }
    return res.json({ access_token: "roi-local-token", expires_in: "3600" });
  });

  app.use("/mpesa", (req, res, next) => {
    const time = req.body?.Timestamp;
    const proof = typeof time === "string" && Buffer.from(`174379roi-test${time}`).toString("base64");
    if (req.get("Authorization") !== "Bearer roi-local-token" || !/^\d{14}$/.test(time ?? "") ||
      req.body?.BusinessShortCode !== "174379" || req.body?.Password !== proof) return res.sendStatus(401);
    return next();
  });

  app.post("/mpesa/stkpush/v1/processrequest", (req, res) => {
    const body = req.body;
    let callback;
    try { callback = new URL(body.CallBackURL); } catch { return res.status(400).json({ errorCode: "bad-callback" }); }
    if (callback.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(callback.hostname) ||
      !/^\/v1\/payments\/mpesa\/callback\/[a-f0-9-]{36}\/[a-f0-9]{48}$/.test(callback.pathname) ||
      callback.username || callback.password || callback.search || callback.hash) {
      return res.status(400).json({ errorCode: "bad-callback" });
    }
    if (!Number.isSafeInteger(body.Amount) || body.Amount <= 0 || !/^254[17]\d{8}$/.test(body.PhoneNumber) ||
      body.PartyA !== body.PhoneNumber || body.PartyB !== "174379" || body.TransactionType !== "CustomerPayBillOnline" ||
      !/^[A-Z0-9]{1,12}$/.test(body.AccountReference)) return res.status(400).json({ errorCode: "bad-stk-body" });
    const request = {
      MerchantRequestID: randomUUID(), CheckoutRequestID: `ws_CO_${randomUUID()}`,
      receipt: randomBytes(5).toString("hex").toUpperCase(), callback: callback.href,
      Amount: body.Amount, PhoneNumber: body.PhoneNumber, AccountReference: body.AccountReference,
    };
    requests.set(request.CheckoutRequestID, request);
    return res.json({ MerchantRequestID: request.MerchantRequestID, CheckoutRequestID: request.CheckoutRequestID, ResponseCode: "0" });
  });

  app.post("/mpesa/stkpushquery/v1/query", (req, res) => {
    const request = requests.get(req.body.CheckoutRequestID);
    if (!request) return res.status(404).json({ errorCode: "unknown-checkout" });
    if (request.resultCode === undefined) return res.status(400).json({ errorCode: "still-processing" });
    return res.json({
      MerchantRequestID: request.MerchantRequestID, CheckoutRequestID: request.CheckoutRequestID,
      ResponseCode: "0", ResultCode: String(request.resultCode),
    });
  });

  app.get("/simulator/requests", (_req, res) => {
    res.json([...requests.values()].map(({ CheckoutRequestID, PhoneNumber, Amount, receipt }) => ({ CheckoutRequestID, PhoneNumber, Amount, receipt })));
  });
  app.post("/simulator/requests/:checkoutId/result", async (req, res) => {
    const request = requests.get(req.params.checkoutId);
    if (!request) return res.sendStatus(404);
    const { result, copies = 1, wrongAmount = false, callbackOnly = false, invalidSecret = false } = req.body;
    if (!["success", "failed"].includes(result) || !Number.isInteger(copies) || copies < 0 || copies > 5) {
      return res.sendStatus(400);
    }
    const code = result === "success" ? 0 : 1032;
    if (!callbackOnly) request.resultCode = code;
    const stkCallback = {
      MerchantRequestID: request.MerchantRequestID, CheckoutRequestID: request.CheckoutRequestID, ResultCode: code,
      ...(code === 0 ? { CallbackMetadata: { Item: [
        { Name: "Amount", Value: request.Amount + (wrongAmount ? 1 : 0) },
        { Name: "PhoneNumber", Value: request.PhoneNumber }, { Name: "MpesaReceiptNumber", Value: request.receipt },
      ] } } : {}),
    };
    const callback = invalidSecret ? request.callback.replace(/.$/, (char) => char === "0" ? "1" : "0") : request.callback;
    const callbacks = await Promise.all(Array.from({ length: copies }, () => globalThis.fetch(callback, {
      method: "POST", redirect: "error", signal: globalThis.AbortSignal.timeout(7000),
      headers: { "content-type": "application/json" }, body: JSON.stringify({ Body: { stkCallback } }),
    })));
    return res.json({ acknowledgements: callbacks.map(({ status }) => status) });
  });
  return app.listen(port, "127.0.0.1");
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.env.MPESA_SIMULATOR_PORT ?? 4110);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid MPESA_SIMULATOR_PORT");
  const server = startSimulator(port);
  server.once("listening", () => process.stdout.write(`Local M-Pesa simulator listening on 127.0.0.1:${port}\n`));
}
