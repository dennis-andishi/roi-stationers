import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { createReservationSweeper } from "../dist/reservation-sweeper.js";

test("reservation sweeps drain full batches and coalesce concurrent runs", async () => {
  let calls = 0;
  let active = 0;
  let maximumActive = 0;
  const sweeper = createReservationSweeper(async () => {
    active++;
    maximumActive = Math.max(maximumActive, active);
    await delay(5);
    active--;
    return ++calls === 1 ? 100 : 3;
  });

  try {
    const outcomes = await Promise.all([sweeper.runNow(), sweeper.runNow()]);
    assert.deepEqual(outcomes, [103, 103]);
    assert.equal(calls, 2, "the full batch should immediately trigger a second bounded query");
    assert.equal(maximumActive, 1, "concurrent ticks must share one drain operation");
  } finally {
    await sweeper.stop();
  }

  assert.equal(await sweeper.runNow(), 0, "a stopped sweeper must not start new database work");
});

test("a failed sweep can be retried on the next tick", async () => {
  let calls = 0;
  const sweeper = createReservationSweeper(async () => {
    if (++calls === 1) throw new Error("transient database failure");
    return 4;
  });

  try {
    await assert.rejects(sweeper.runNow(), /transient database failure/);
    assert.equal(await sweeper.runNow(), 4);
  } finally {
    await sweeper.stop();
  }
});
