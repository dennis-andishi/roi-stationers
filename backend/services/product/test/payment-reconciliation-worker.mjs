import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { createPaymentReconciliationWorker } from "../dist/payment-reconciliation-worker.js";

test("payment worker coalesces overlapping batch checks and can stop", async () => {
  let calls = 0;
  let active = 0;
  let maximumActive = 0;
  const worker = createPaymentReconciliationWorker(async () => {
    calls++;
    active++;
    maximumActive = Math.max(maximumActive, active);
    await delay(5);
    active--;
    return 2;
  });

  try {
    const outcomes = await Promise.all([worker.runNow(), worker.runNow()]);
    assert.deepEqual(outcomes, [2, 2]);
    assert.equal(calls, 1);
    assert.equal(maximumActive, 1);
  } finally {
    await worker.stop();
  }
  assert.equal(await worker.runNow(), 0);
});

test("payment worker retries after a transient batch failure", async () => {
  let calls = 0;
  const worker = createPaymentReconciliationWorker(async () => {
    if (++calls === 1) throw new Error("temporary provider/database issue");
    return 1;
  });

  try {
    await assert.rejects(worker.runNow(), /temporary provider\/database issue/);
    assert.equal(await worker.runNow(), 1);
  } finally {
    await worker.stop();
  }
});
