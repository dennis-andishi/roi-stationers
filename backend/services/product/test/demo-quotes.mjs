import assert from "node:assert/strict";
import process from "node:process";
import { test } from "node:test";
import { URL } from "node:url";

const origin = new URL(process.env.QUOTE_TEST_API_URL ?? "http://127.0.0.1:4000");
if (!["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname)) {
  throw new Error("Run the demo quote smoke test against a local development API");
}

const paper = (quantity) => ({ productId: 6, quantity });

async function request(lines, fulfilmentOptionId = "nairobi", status = 201) {
  const response = await globalThis.fetch(new URL("/v1/quotes", origin), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lines, fulfilmentOptionId }),
    signal: globalThis.AbortSignal.timeout(8000),
  });
  const payload = await response.json();
  assert.equal(response.status, status, JSON.stringify(payload));
  assert.equal(response.headers.get("cache-control"), "no-store");
  return payload;
}

test("demo ream uses stored prices and the selected fulfilment option", async () => {
  const { data: below } = await request([paper(6)]);
  assert.equal(below.lines[0].sku, "PO-A4-80");
  assert.equal(below.lines[0].unitPriceMinor, 78_000);
  assert.equal(below.subtotalMinor, 468_000);
  assert.equal(below.fulfilmentFeeMinor, 35_000);
  assert.equal(below.totalMinor, 503_000);
  assert.ok(Date.parse(below.expiresAt) > Date.now());

  const { data: above } = await request([paper(7)]);
  assert.equal(above.fulfilmentFeeMinor, 0);
  assert.equal(above.totalMinor, 546_000);

  const { data: collection } = await request([paper(6)], "store-collection");
  assert.equal(collection.fulfilmentFeeMinor, 0);
  assert.equal(collection.totalMinor, 468_000);
});

test("invalid lines and unsupported options fail before quoting", async () => {
  const unknown = await request([paper(1)], "outside-nairobi", 409);
  assert.equal(unknown.error.code, "OPTION_UNAVAILABLE");
  const invalid = await request([paper(1.5)], "nairobi", 400);
  assert.equal(invalid.error.code, "INVALID_QUOTE");
  const suppliedPrice = await request([{ ...paper(1), unitPriceMinor: 1 }], "nairobi", 400);
  assert.equal(suppliedPrice.error.code, "INVALID_QUOTE");
});
