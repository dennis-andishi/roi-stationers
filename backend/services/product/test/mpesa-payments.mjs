import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { URL } from "node:url";
import { Pool } from "pg";
import { releaseExpiredOrders } from "../dist/orders.js";

const api = new URL(process.env.PAYMENT_TEST_API_URL ?? "http://127.0.0.1:4000");
const simulator = new URL(process.env.MPESA_SIMULATOR_ORIGIN ?? "http://127.0.0.1:4110");
const database = new URL(process.env.PAYMENT_TEST_DATABASE_URL ?? "postgresql://127.0.0.1/order_test");
const local = ["127.0.0.1", "localhost", "[::1]"];
assert.ok(process.env.PAYMENT_TEST_DATABASE_URL && [api, simulator, database].every(({ hostname }) => local.includes(hostname))
  && /^\/order_test(?:_[a-z0-9]+)?$/.test(database.pathname), "Use a disposable local order_test database and local simulator");
const pool = new Pool({ connectionString: database.href });

async function post(origin, path, data, expected = 200) {
  const response = await globalThis.fetch(new URL(path, origin), {
    method: "POST", signal: globalThis.AbortSignal.timeout(16000),
    headers: { "content-type": "application/json" }, body: JSON.stringify(data),
  });
  const result = await response.json();
  assert.equal(response.status, expected, JSON.stringify(result));
  return result;
}

async function order(quantity = 1) {
  const quote = await post(api, "/v1/quotes", { lines: [{ productId: 6, quantity }], fulfilmentOptionId: "store-collection" }, 201);
  const { data } = await post(api, "/v1/orders", {
    quoteReference: quote.data.reference, requestKey: randomUUID(),
    contact: { name: "Simulator guest", email: "mpesa-test@example.test" },
  }, 201);
  return { reference: data.reference, accessKey: data.accessKey };
}

const start = (lookup, phone = "0712345678", code = 200) => post(api, "/v1/payments/mpesa/start", { ...lookup, phone }, code);
const status = async (lookup) => (await post(api, "/v1/orders/status", lookup)).data;
const inventory = async () => (await pool.query("SELECT on_hand,reserved FROM catalogue_inventory WHERE product_id=6")).rows[0];
const latest = async (lookup) => (await pool.query(
  "SELECT * FROM mpesa_payment_attempts WHERE order_reference=$1 ORDER BY created_at DESC,id DESC LIMIT 1", [lookup.reference],
)).rows[0];
const finish = (attempt, result, extra = {}) => post(simulator,
  `/simulator/requests/${encodeURIComponent(attempt.checkout_request_id)}/result`, { result, ...extra });

async function waitFor(lookup, state) {
  for (let retry = 0; retry < 70; retry++) {
    const current = await status(lookup);
    if (current.payment?.state === state) return current;
    await delay(100);
  }
  assert.fail(`Expected ${state}, got ${JSON.stringify(await status(lookup))}`);
}

test("the simulator settles, fails, deduplicates and reconciles guest payments", async () => {
  try {
    const availability = await globalThis.fetch(new URL("/v1/payments/mpesa/availability", api));
    assert.equal((await availability.json()).mode, "simulator");
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM mpesa_payment_attempts")).rows[0].count, 0);
    await pool.query("UPDATE catalogue_inventory SET on_hand=12,reserved=0 WHERE product_id=6");

    const initial = await order(2);
    await start({ ...initial, accessKey: "0".repeat(64) }, "0712345678", 404);
    await start(initial, "bad", 400);
    const starts = await Promise.all([start(initial), start(initial, "+254712345678")]);
    assert.ok(starts.every(({ data }) => ["starting", "pending"].includes(data.state)));
    const first = await latest(initial);
    assert.equal(first.amount_minor, "156000");
    assert.equal(first.phone, "254712345678");
    const provider = await globalThis.fetch(new URL("/simulator/requests", simulator));
    assert.equal((await provider.json()).length, 1, "Concurrent starts must send one provider prompt");
    assert.deepEqual((await finish(first, "success", { invalidSecret: true, callbackOnly: true })).acknowledgements, [404]);
    assert.deepEqual(await inventory(), { on_hand: 12, reserved: 2 });
    assert.deepEqual((await finish(first, "success", { copies: 3 })).acknowledgements, [200, 200, 200]);
    const confirmed = await waitFor(initial, "succeeded");
    assert.equal(confirmed.status, "confirmed");
    assert.match(confirmed.payment.receipt, /^[A-Z0-9]{10}$/);
    assert.deepEqual(await inventory(), { on_hand: 10, reserved: 0 });
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM mpesa_callback_events WHERE attempt_id=$1", [first.id])).rows[0].count, 1);
    await finish(first, "success", { copies: 2 });
    assert.deepEqual(await inventory(), { on_hand: 10, reserved: 0 });

    const retryable = await order();
    await start(retryable);
    const failing = await latest(retryable);
    await finish(failing, "success", { callbackOnly: true });
    assert.equal((await status(retryable)).status, "pending_payment", "A callback still requires an authoritative provider result");
    await finish(failing, "failed", { copies: 2 });
    assert.equal((await waitFor(retryable, "failed")).status, "pending_payment");
    assert.deepEqual(await inventory(), { on_hand: 10, reserved: 1 });
    await start(retryable);
    const retry = await latest(retryable);
    assert.notEqual(retry.id, failing.id);
    await finish(retry, "success");
    assert.equal((await waitFor(retryable, "succeeded")).status, "confirmed");

    const missing = await order();
    await start(missing);
    const delayed = await latest(missing);
    await finish(delayed, "success", { copies: 0 });
    assert.equal((await post(api, "/v1/payments/mpesa/check", missing)).data.payment.state, "review");
    assert.equal((await latest(missing)).review_reason, "missing_callback");
    await finish(delayed, "success");
    assert.equal((await waitFor(missing, "succeeded")).status, "confirmed");

    const mismatch = await order();
    await start(mismatch);
    await finish(await latest(mismatch), "success", { wrongAmount: true });
    assert.equal((await waitFor(mismatch, "review")).status, "pending_payment");
    assert.equal((await latest(mismatch)).review_reason, "amount_or_phone_mismatch");

    const late = await order();
    await start(late);
    const lateAttempt = await latest(late);
    await pool.query(`UPDATE checkout_orders SET created_at=now()-interval '2 minutes',
      reservation_expires_at=now()-interval '1 minute' WHERE reference=$1`, [late.reference]);
    assert.equal(await releaseExpiredOrders(pool), 1);
    const remaining = await inventory();
    await finish(lateAttempt, "success");
    assert.equal((await waitFor(late, "review")).status, "expired");
    assert.equal((await latest(late)).review_reason, "order_hold_closed");
    assert.deepEqual(await inventory(), remaining);
  } finally { await pool.end(); }
});
