import assert from "node:assert/strict";
import { test } from "node:test";
import { databaseIsReady } from "../dist/readiness.js";

test("database readiness fails closed when no pool is configured", async () => {
  assert.equal(await databaseIsReady(undefined), false);
});

test("database readiness passes only when a database query succeeds", async () => {
  assert.equal(await databaseIsReady({ query: async () => ({ rows: [{ "?column?": 1 }] }) }), true);
  assert.equal(await databaseIsReady({ query: async () => { throw new Error("database unavailable"); } }), false);
});
