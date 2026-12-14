import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { URL } from "node:url";
import { Pool } from "pg";
import { releaseExpiredOrders } from "../dist/orders.js";

const origin = new URL(process.env.ORDER_TEST_API_URL ?? "http://127.0.0.1:4000");
const database = new URL(process.env.ORDER_TEST_DATABASE_URL ?? "postgresql://127.0.0.1/order_test");
const loopback = ["127.0.0.1", "localhost", "[::1]"];
assert.ok(process.env.ORDER_TEST_DATABASE_URL && loopback.includes(origin.hostname)
  && loopback.includes(database.hostname) && /^\/order_test(?:_[a-z0-9]+)?$/.test(database.pathname),
"Set ORDER_TEST_DATABASE_URL to a disposable local database named order_test or order_test_<suffix>");

const paperId = 6;
const pool = new Pool({ connectionString: database.href, connectionTimeoutMillis: 5000 });

async function post(path, body) {
  const response = await globalThis.fetch(new URL(path, origin), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: globalThis.AbortSignal.timeout(15000),
  });
  assert.equal(response.headers.get("cache-control"), "no-store");
  return { status: response.status, payload: await response.json() };
}

async function quote(lines, fulfilmentOptionId = "store-collection") {
  const { status, payload } = await post("/v1/quotes", { lines, fulfilmentOptionId });
  assert.equal(status, 201, JSON.stringify(payload));
  return payload.data;
}

function submit({ reference }, name = "Test Guest") {
  return { quoteReference: reference, requestKey: randomUUID(), contact: { name, email: "guest@example.test" } };
}

async function inventory() {
  const { rows } = await pool.query("SELECT on_hand, reserved FROM catalogue_inventory WHERE product_id = $1", [paperId]);
  return rows[0];
}

async function expireAllHolds() {
  await pool.query(`UPDATE checkout_orders
    SET created_at = clock_timestamp() - interval '2 minutes',
        reservation_expires_at = clock_timestamp() - interval '1 minute'
    WHERE status = 'pending_payment'`);
}

test("orders reserve stock once, recover after a retry, and serialize final-unit claims", async () => {
  try {
    const initial = await pool.query("SELECT count(*)::int AS count FROM checkout_orders");
    assert.equal(initial.rows[0].count, 0, "Start with a freshly migrated and seeded database");
    await pool.query("UPDATE catalogue_inventory SET on_hand = 8, reserved = 0 WHERE product_id = $1", [paperId]);

    const offer = await quote([{ productId: paperId, quantity: 2 }]);
    const request = submit(offer);
    const duplicates = await Promise.all([post("/v1/orders", request), post("/v1/orders", request)]);
    assert.deepEqual(duplicates.map(({ status }) => status).sort(), [200, 201], JSON.stringify(duplicates));
    const receipt = duplicates[0].payload.data;
    assert.deepEqual(duplicates[1].payload.data, receipt);
    assert.match(receipt.accessKey, /^[a-f0-9]{64}$/);
    assert.equal(receipt.status, "pending_payment");
    assert.equal(receipt.totalMinor, 156_000);
    const lines = await pool.query(
      "SELECT sku, quantity, unit_price_minor, line_total_minor::int FROM checkout_order_lines WHERE order_reference = $1",
      [receipt.reference],
    );
    assert.deepEqual(lines.rows, [{ sku: "PO-A4-80", quantity: 2, unit_price_minor: 78_000, line_total_minor: 156_000 }]);
    assert.deepEqual(await inventory(), { on_hand: 8, reserved: 2 });
    assert.equal((await post("/v1/orders", { ...request, contact: { ...request.contact, name: "Other Guest" } })).payload.error.code, "REQUEST_KEY_REUSED");
    assert.equal((await post("/v1/orders", submit(offer))).payload.error.code, "QUOTE_ALREADY_USED");
    const attempt = { quoteReference: offer.reference, requestKey: request.requestKey };
    assert.deepEqual((await post("/v1/orders/recovery", attempt)).payload.data, receipt);
    assert.equal((await post("/v1/orders/recovery", { ...attempt, requestKey: randomUUID() })).status, 404);
    const access = { reference: receipt.reference, accessKey: receipt.accessKey };
    const visible = await post("/v1/orders/status", access);
    assert.equal(visible.status, 200);
    assert.equal(visible.payload.data.status, "pending_payment");
    assert.equal(visible.payload.data.lines[0].sku, "PO-A4-80");
    assert.ok(!("accessKey" in visible.payload.data) && !("contact" in visible.payload.data));
    assert.equal((await post("/v1/orders/status", { reference: access.reference })).status, 400);
    const wrongKey = await post("/v1/orders/status", { ...access, accessKey: "0".repeat(64) });
    const wrongReference = await post("/v1/orders/status", { ...access, reference: randomUUID() });
    assert.deepEqual(wrongKey, wrongReference);
    assert.equal(wrongKey.status, 404);

    await expireAllHolds();
    const releases = await Promise.all([releaseExpiredOrders(pool), releaseExpiredOrders(pool)]);
    assert.deepEqual(releases.sort(), [0, 1]);
    assert.deepEqual(await inventory(), { on_hand: 8, reserved: 0 });
    assert.equal((await post("/v1/orders", request)).payload.data.status, "expired");
    assert.equal((await post("/v1/orders/status", access)).payload.data.status, "expired");

    const outdatedQuote = await quote([{ productId: paperId, quantity: 1 }]);
    await pool.query("UPDATE catalogue_products SET price_minor = 79000 WHERE id = $1", [paperId]);
    const stale = await post("/v1/orders", submit(outdatedQuote));
    assert.equal(stale.status, 409);
    assert.equal(stale.payload.error.code, "QUOTE_CHANGED");
    await pool.query("UPDATE catalogue_products SET price_minor = 78000 WHERE id = $1", [paperId]);

    const expiredQuote = await quote([{ productId: paperId, quantity: 1 }]);
    await pool.query(`UPDATE checkout_quotes SET created_at = clock_timestamp() - interval '2 minutes',
      expires_at = clock_timestamp() - interval '1 minute' WHERE reference = $1`, [expiredQuote.reference]);
    assert.equal((await post("/v1/orders", submit(expiredQuote))).payload.error.code, "QUOTE_EXPIRED");

    const rollbackQuote = await quote([{ productId: paperId, quantity: 1 }, { productId: 7, quantity: 1 }]);
    const readStock = () => pool.query("SELECT product_id, reserved FROM catalogue_inventory WHERE product_id IN (6, 7) ORDER BY product_id");
    const beforeFailure = await readStock();
    await pool.query(`CREATE FUNCTION reject_test_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.product_id = 6 AND NEW.reserved > OLD.reserved THEN RAISE EXCEPTION 'test reservation failure'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER reject_test_reservation BEFORE UPDATE ON catalogue_inventory
      FOR EACH ROW EXECUTE FUNCTION reject_test_reservation()`);
    try {
      assert.equal((await post("/v1/orders", submit(rollbackQuote))).status, 503);
      const orderAfterFailure = await pool.query("SELECT 1 FROM checkout_orders WHERE quote_reference = $1", [rollbackQuote.reference]);
      assert.equal(orderAfterFailure.rowCount, 0);
      assert.deepEqual((await readStock()).rows, beforeFailure.rows);
    } finally {
      await pool.query("DROP TRIGGER reject_test_reservation ON catalogue_inventory; DROP FUNCTION reject_test_reservation()");
    }

    await pool.query("UPDATE catalogue_inventory SET on_hand = 1 WHERE product_id = $1", [paperId]);
    const raceQuotes = await Promise.all([
      quote([{ productId: paperId, quantity: 1 }]),
      quote([{ productId: paperId, quantity: 1 }]),
    ]);
    const blocker = await pool.connect();
    let race;
    let waiting = 0;
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT product_id FROM catalogue_inventory WHERE product_id = $1 FOR UPDATE", [paperId]);
      race = Promise.all(raceQuotes.map((racingQuote) => post("/v1/orders", submit(racingQuote))));
      for (let attempt = 0; attempt < 25 && waiting < 2; attempt++) {
        const result = await pool.query(`SELECT count(*)::int AS count FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FOR UPDATE OF p, i%'`);
        waiting = result.rows[0].count;
        if (waiting < 2) await delay(75);
      }
    } finally {
      try { await blocker.query("ROLLBACK"); }
      finally { blocker.release(); }
    }
    const outcomes = await race;
    assert.equal(waiting, 2, "Both order requests must contend for the inventory row");
    assert.deepEqual(outcomes.map(({ status }) => status).sort(), [201, 409], JSON.stringify(outcomes));
    const loser = outcomes.find(({ status }) => status === 409);
    assert.equal(loser.payload.error.code, "ITEMS_UNAVAILABLE");
    assert.equal(loser.payload.error.issues[0].available, 0);
    assert.deepEqual(await inventory(), { on_hand: 1, reserved: 1 });
    const orders = await pool.query("SELECT count(*)::int AS count FROM checkout_orders WHERE quote_reference = ANY($1::uuid[])",
      [raceQuotes.map(({ reference }) => reference)]);
    assert.equal(orders.rows[0].count, 1);

    // Simulate a future trusted settlement on this disposable database.
    const winner = outcomes.find(({ status }) => status === 201).payload.data;
    const settlement = await pool.connect();
    try {
      await settlement.query("BEGIN");
      await settlement.query("UPDATE catalogue_inventory SET on_hand = 0, reserved = 0 WHERE product_id = $1", [paperId]);
      await settlement.query(`UPDATE checkout_orders SET status = 'confirmed', confirmed_at = now(), released_at = now()
        WHERE reference = $1`, [winner.reference]);
      await settlement.query("COMMIT");
    } catch (error) {
      await settlement.query("ROLLBACK");
      throw error;
    } finally {
      settlement.release();
    }
    const confirmed = await post("/v1/orders/status", { reference: winner.reference, accessKey: winner.accessKey });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.payload.data.status, "confirmed");
    assert.ok(Date.parse(confirmed.payload.data.confirmedAt));
    assert.equal(await releaseExpiredOrders(pool), 0);
    assert.deepEqual(await inventory(), { on_hand: 0, reserved: 0 });
  } finally {
    await pool.end();
  }
});
