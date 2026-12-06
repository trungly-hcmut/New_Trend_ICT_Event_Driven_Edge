import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DEFAULT_CONFIG, parseConfig, emptyState, evaluate, update, decide } from "../src/shared/rules/index.js";

const cases = JSON.parse(fs.readFileSync(new URL("../../fixtures/rules-cases.json", import.meta.url)));

for (const c of cases) {
  test(`rules case: ${c.name}`, () => {
    const hits = evaluate(c.state, c.tx, DEFAULT_CONFIG);
    assert.deepEqual(hits.map((h) => h.rule).sort(), [...c.expectHits].sort());
    assert.equal(decide(hits), c.expectDecision);
  });
}

test("update does not mutate input and caps history/devices", () => {
  const cfg = { ...DEFAULT_CONFIG, historySize: 3, maxDevices: 2 };
  let s = emptyState();
  const frozen = JSON.stringify(s);
  const s1 = update(s, { txId: "a", ts: 1, amount: 10, deviceId: "d1" }, cfg);
  assert.equal(JSON.stringify(s), frozen);
  s = s1;
  for (let i = 2; i <= 5; i++) s = update(s, { txId: "t" + i, ts: i, amount: i, deviceId: "d" + i }, cfg);
  assert.equal(s.recent.length, 3);
  assert.deepEqual(s.recent.map((r) => r.ts), [3, 4, 5]);
  assert.deepEqual(s.devices, ["d4", "d5"]);
  assert.equal(s.txCount, 5);
});

test("device list keeps most recently used last", () => {
  let s = emptyState();
  for (const d of ["a", "b", "a"]) s = update(s, { ts: 1, amount: 1, deviceId: d }, DEFAULT_CONFIG);
  assert.deepEqual(s.devices, ["b", "a"]);
});

test("parseConfig: env changes thresholds, bad values fall back", () => {
  const burst = { ...emptyState(), recent: [1, 2, 3].map((i) => ({ ts: 1000 - i, amount: 1, deviceId: "d" })), devices: ["d"], txCount: 3 };
  const tx = { txId: "x", ts: 1000, amount: 1, deviceId: "d" };
  assert.equal(evaluate(burst, tx, parseConfig({})).length, 0);
  assert.equal(evaluate(burst, tx, parseConfig({ VELOCITY_MAX: "3" }))[0].rule, "velocity");
  const orig = console.warn;
  console.warn = () => {};
  assert.equal(parseConfig({ VELOCITY_MAX: "abc" }).velocityMax, DEFAULT_CONFIG.velocityMax);
  console.warn = orig;
});
