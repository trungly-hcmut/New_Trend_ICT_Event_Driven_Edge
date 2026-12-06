// Kiểm thử mô hình ML (CONTRACTS §8): công thức score, hit ml_score trong assess, tắt bằng ML_ENABLED=0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { score } from "../src/shared/model/score.js";
import { loadModel } from "../src/shared/model/index.js";
import { assess } from "../src/shared/assess.js";
import { DEFAULT_CONFIG, emptyState } from "../src/shared/rules/index.js";

const toyModel = {
  version: "lr-test",
  features: ["f0", "f1", "f2", "f3", "f4", "f5"],
  mean: [5, 1, 2, 0, 1, 1],
  std: [1, 0.5, 1, 1, 0.5, 1],
  weights: [0.5, 2.0, 1.0, 1.5, -0.5, -0.2],
  bias: -3.0,
  threshold: 0.7,
};

test("score matches manual sigmoid formula on 3 hand-computed vectors", () => {
  const cases = [
    // v1 = mean -> z = bias = -3.0
    { x: [5, 1, 2, 0, 1, 1], expected: 1 / (1 + Math.exp(3.0)) },
    // v2: z = -3 + 0.5*1 + 2*(2/0.5) + 1*3 + 1.5*1 - 0.5*(-0.5/0.5) - 0.2*0 = -3 + 0.5 + 8 + 3 + 1.5 + 0.5 = 10.5
    { x: [6, 3, 5, 1, 0.5, 1], expected: 1 / (1 + Math.exp(-10.5)) },
    // v3: z = -3 + 0.5*(-1) + 2*(-0.5/0.5) + 1*(-1) + 0 - 0.5*(1/0.5) - 0.2*(1) = -3 - 0.5 - 2 - 1 - 1 - 0.2 = -7.7
    { x: [4, 0.5, 1, 0, 2, 2], expected: 1 / (1 + Math.exp(7.7)) },
  ];
  for (const { x, expected } of cases) {
    const got = score(toyModel, x);
    assert.ok(Math.abs(got - expected) < 1e-12, `expected ${expected}, got ${got}`);
  }
});

test("assess adds ml_score hit when score >= threshold and omits when below", () => {
  const state = {
    v: 1,
    recent: [
      { ts: 1000, amount: 200_000, deviceId: "d1" },
      { ts: 20_000, amount: 200_000, deviceId: "d1" },
      { ts: 40_000, amount: 200_000, deviceId: "d1" },
      { ts: 50_000, amount: 200_000, deviceId: "d1" },
    ],
    devices: ["d1"],
    txCount: 4,
  };
  // Giao dịch tỷ lệ cao + nhanh -> vượt ngưỡng toyModel (threshold=0.7), không chạm 3 luật thường (ratio=3.5<5, count=5<=5, d1 quen)
  const highTx = { txId: "t-high", amount: 700_000, deviceId: "d1", ts: 55_000 };
  const highRes = assess(state, highTx, DEFAULT_CONFIG, toyModel);
  assert.ok(highRes.score >= toyModel.threshold, `expected score >= 0.7, got ${highRes.score}`);
  assert.equal(highRes.decision, "flag");
  assert.deepEqual(highRes.hits.map((h) => h.rule), ["ml_score"]);
  assert.deepEqual(highRes.hits[0].detail, { score: highRes.score, threshold: toyModel.threshold });

  // Giao dịch bình thường -> dưới ngưỡng
  const lowTx = { txId: "t-low", amount: 200_000, deviceId: "d1", ts: 120_000 };
  const lowRes = assess(state, lowTx, DEFAULT_CONFIG, toyModel);
  assert.ok(lowRes.score < toyModel.threshold);
  assert.equal(lowRes.decision, "allow");
  assert.deepEqual(lowRes.hits, []);
});

test("ML_ENABLED=0 disables model and assess returns score: null", () => {
  assert.equal(loadModel({ ML_ENABLED: "0" }), null);
  const loaded = loadModel({ ML_ENABLED: "1" });
  assert.ok(loaded && loaded.version.startsWith("lr-"), "trained model.json should load when enabled");

  const tx = { txId: "t-1", amount: 200_000, deviceId: "d1", ts: 1000 };
  const res = assess(emptyState(), tx, DEFAULT_CONFIG, loadModel({ ML_ENABLED: "0" }));
  assert.equal(res.score, null);
  assert.equal(res.decision, "allow");
});
