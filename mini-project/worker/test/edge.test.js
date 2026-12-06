import { test } from "node:test";
import assert from "node:assert/strict";
import { validateTx } from "../src/edge/validate.js";
import { checkTx } from "../src/durable/core.js";
import { DEFAULT_CONFIG } from "../src/shared/rules/index.js";
import { memoryStorage } from "./helpers.js";

const good = { txId: "r-1:000001", runId: "r-1", accountId: "acc-1", toAccount: "acc-2", amount: 250000, deviceId: "dev-1", sentAt: 1 };

test("validate accepts a contract-shaped transaction", () => {
  assert.deepEqual(validateTx(good).tx, good);
});

for (const [field, bad] of [
  ["txId", "has space"], ["txId", "x".repeat(81)], ["runId", "bad:colon"], ["accountId", ""], ["toAccount", "acc-1"],
  ["amount", 999], ["amount", 500000001], ["amount", 1000.5], ["amount", "250000"], ["deviceId", "d/1"], ["sentAt", "now"],
]) {
  test(`validate rejects ${field}=${JSON.stringify(bad).slice(0, 20)}`, () => {
    assert.equal(validateTx({ ...good, [field]: bad }).error, `invalid_field:${field}`);
  });
}

test("validate rejects non-objects", () => {
  for (const b of [null, [], "x", 5]) assert.equal(validateTx(b).error, "invalid_json");
});

test("Durable Object: duplicate txId returns the old result and does not count again", async () => {
  const s = memoryStorage();
  const tx = (i, ts) => ({ txId: "t" + i, amount: 100000, deviceId: "d", ts });
  for (let i = 1; i <= 6; i++) await checkTx(s, tx(i, 1000 + i), DEFAULT_CONFIG, null);
  const again = await checkTx(s, tx(6, 99999), DEFAULT_CONFIG, null);
  assert.equal(again.duplicate, true);
  assert.equal(again.decision, "flag");
  assert.equal((await s.get("state")).txCount, 6);
});

test("Durable Object: sixth transaction in a minute is flagged", async () => {
  const s = memoryStorage();
  const decisions = [];
  for (let i = 1; i <= 7; i++) decisions.push((await checkTx(s, { txId: "t" + i, amount: 1e5, deviceId: "d", ts: i * 1000 }, DEFAULT_CONFIG, null)).decision);
  assert.deepEqual(decisions, ["allow", "allow", "allow", "allow", "allow", "flag", "flag"]);
});
