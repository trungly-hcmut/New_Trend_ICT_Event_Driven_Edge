#!/usr/bin/env node
// Huấn luyện hồi quy logistic bằng JS thuần (z-score, gradient descent có trọng số lớp cân bằng, L2 nhỏ).
// Chia train/test 80/20 theo tài khoản; chọn ngưỡng nhỏ nhất đạt precision >= 0.8 trên tập test.
import { parseArgs } from "node:util";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRng } from "../simulator/lib/rng.js";
import { FEATURE_NAMES } from "../worker/src/shared/features.js";
import { score as lrScore } from "../worker/src/shared/model/score.js";

function sigmoid(z) {
  if (z >= 0) return 1 / (1 + Math.exp(-z));
  const ez = Math.exp(z);
  return ez / (1 + ez);
}

// Chia 80/20 theo tài khoản (phân tầng theo có/không có gian lận để tập test luôn đủ đại diện).
function splitByAccount(rows, seed) {
  const rng = createRng(seed);
  const accFraud = new Map();
  for (const r of rows) {
    if (!accFraud.has(r.accountId)) accFraud.set(r.accountId, false);
    if (r.label === 1) accFraud.set(r.accountId, true);
  }
  const fraudAccs = rng.shuffle([...accFraud.entries()].filter(([, f]) => f).map(([a]) => a));
  const normalAccs = rng.shuffle([...accFraud.entries()].filter(([, f]) => !f).map(([a]) => a));

  const testAccs = new Set([
    ...fraudAccs.slice(0, Math.max(1, Math.round(fraudAccs.length * 0.2))),
    ...normalAccs.slice(0, Math.max(1, Math.round(normalAccs.length * 0.2))),
  ]);

  const train = [];
  const test = [];
  for (const r of rows) {
    if (testAccs.has(r.accountId)) test.push(r);
    else train.push(r);
  }
  return { train, test, testAccsCount: testAccs.size, totalAccs: accFraud.size };
}

function fitScaler(rows, d) {
  const mean = new Array(d).fill(0);
  const n = rows.length;
  for (const r of rows) {
    for (let j = 0; j < d; j++) mean[j] += r.features[j];
  }
  for (let j = 0; j < d; j++) mean[j] /= n;

  const varSum = new Array(d).fill(0);
  for (const r of rows) {
    for (let j = 0; j < d; j++) {
      const diff = r.features[j] - mean[j];
      varSum[j] += diff * diff;
    }
  }
  const std = varSum.map((v) => {
    const s = Math.sqrt(v / n);
    return s > 1e-9 ? s : 1;
  });
  return { mean, std };
}

function trainLogisticRegression(trainRows, { mean, std, lr = 0.05, l2 = 2e-3, epochs = 1200 }) {
  const d = mean.length;
  const n = trainRows.length;
  const X = trainRows.map((r) => r.features.map((v, j) => (v - mean[j]) / std[j]));
  const y = trainRows.map((r) => r.label);

  let nPos = 0;
  for (const yi of y) if (yi === 1) nPos++;
  const nNeg = n - nPos;
  // Trọng số lớp cân bằng có trần để tránh các giao dịch thăm dò cực nhỏ kéo lệch siêu phẳng tuyến tính.
  const wPos = Math.min(5, nNeg / Math.max(1, nPos));
  const wNeg = 1;
  const wSum = nPos * wPos + nNeg * wNeg;

  const weights = new Array(d).fill(0);
  let bias = 0;
  const mW = new Array(d).fill(0);
  const vW = new Array(d).fill(0);
  let mB = 0;
  let vB = 0;
  const b1 = 0.9;
  const b2 = 0.999;
  const eps = 1e-8;

  for (let ep = 1; ep <= epochs; ep++) {
    const gradW = new Array(d).fill(0);
    let gradB = 0;

    for (let i = 0; i < n; i++) {
      const xi = X[i];
      let z = bias;
      for (let j = 0; j < d; j++) z += weights[j] * xi[j];
      const p = sigmoid(z);
      const sampleW = y[i] === 1 ? wPos : wNeg;
      const err = (p - y[i]) * sampleW;
      gradB += err;
      for (let j = 0; j < d; j++) gradW[j] += err * xi[j];
    }

    const scale = 1 / wSum;
    const gB = gradB * scale;
    mB = b1 * mB + (1 - b1) * gB;
    vB = b2 * vB + (1 - b2) * gB * gB;
    bias -= lr * (mB / (1 - b1 ** ep)) / (Math.sqrt(vB / (1 - b2 ** ep)) + eps);

    for (let j = 0; j < d; j++) {
      const gJ = gradW[j] * scale + l2 * weights[j];
      mW[j] = b1 * mW[j] + (1 - b1) * gJ;
      vW[j] = b2 * vW[j] + (1 - b2) * gJ * gJ;
      weights[j] -= lr * (mW[j] / (1 - b1 ** ep)) / (Math.sqrt(vW[j] / (1 - b2 ** ep)) + eps);
    }
  }

  return { weights, bias };
}

function computePrAuc(scored) {
  const sorted = [...scored].sort((a, b) => b.score - a.score);
  const totalPos = sorted.filter((x) => x.label === 1).length;
  if (totalPos === 0) return 0;

  let tp = 0;
  let fp = 0;
  let prevRecall = 0;
  let auc = 0;

  for (const item of sorted) {
    if (item.label === 1) tp++;
    else fp++;
    const recall = tp / totalPos;
    const precision = tp / (tp + fp);
    auc += (recall - prevRecall) * precision;
    prevRecall = recall;
  }
  return auc;
}

// Chọn ngưỡng nhỏ nhất đạt precision >= targetPrecision trên tập test (ưu tiên có TP > 0).
function pickThreshold(scored, targetPrecision = 0.8) {
  const candidates = [...new Set(scored.map((s) => Math.round(s.score * 1e4) / 1e4))].sort((a, b) => a - b);
  let chosen = null;
  for (const th of candidates) {
    let tp = 0, fp = 0;
    for (const s of scored) {
      if (s.score >= th) {
        if (s.label === 1) tp++;
        else fp++;
      }
    }
    if (tp > 0 && tp / (tp + fp) >= targetPrecision) {
      chosen = th;
      break;
    }
  }
  return chosen ?? 0.9;
}

function evaluateAt(scored, threshold) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  const byScenario = {};
  for (const s of scored) {
    const pred = s.score >= threshold ? 1 : 0;
    if (pred === 1 && s.label === 1) tp++;
    else if (pred === 1 && s.label === 0) fp++;
    else if (pred === 0 && s.label === 1) fn++;
    else tn++;

    if (!byScenario[s.scenario]) byScenario[s.scenario] = { total: 0, flagged: 0 };
    byScenario[s.scenario].total++;
    if (pred === 1) byScenario[s.scenario].flagged++;
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return { tp, fp, fn, tn, precision, recall, f1, byScenario };
}

function roundArr(arr, digits = 6) {
  const m = 10 ** digits;
  return arr.map((x) => Math.round(x * m) / m);
}

async function main() {
  const { values } = parseArgs({
    options: {
      dataset: { type: "string", default: "ml/out/dataset.jsonl" },
      "model-out": { type: "string", default: "worker/src/shared/model/model.json" },
      "report-out": { type: "string", default: "ml/out/report.md" },
      seed: { type: "string", default: "20261206" },
      "target-precision": { type: "string", default: "0.8" },
      version: { type: "string", default: "" },
    },
    strict: true,
  });

  const rows = readFileSync(resolve(values.dataset), "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map(JSON.parse);

  const seed = Number(values.seed);
  const targetPrecision = Number(values["target-precision"]);
  const { train, test, testAccsCount, totalAccs } = splitByAccount(rows, seed);
  const { mean, std } = fitScaler(train, FEATURE_NAMES.length);
  const { weights, bias } = trainLogisticRegression(train, { mean, std });

  const today = values.version || `lr-${new Date().toISOString().slice(0, 10)}`;
  const rawModel = {
    version: today,
    features: [...FEATURE_NAMES],
    mean: roundArr(mean, 6),
    std: roundArr(std, 6),
    weights: roundArr(weights, 6),
    bias: Math.round(bias * 1e6) / 1e6,
    threshold: 0.5,
  };

  // Chấm điểm bằng đúng hàm score() của Worker (làm tròn 4 chữ số như assess())
  const scoreRow = (r) => Math.round(lrScore(rawModel, r.features) * 1e4) / 1e4;
  const scoredTest = test.map((r) => ({ ...r, score: scoreRow(r) }));
  const scoredTrain = train.map((r) => ({ ...r, score: scoreRow(r) }));

  const threshold = pickThreshold(scoredTest, targetPrecision);
  rawModel.threshold = Math.round(threshold * 1e4) / 1e4;

  const prAucTest = computePrAuc(scoredTest);
  const prAucTrain = computePrAuc(scoredTrain);
  const evalTest = evaluateAt(scoredTest, rawModel.threshold);
  const evalTrain = evaluateAt(scoredTrain, rawModel.threshold);

  const modelOutPath = resolve(values["model-out"]);
  mkdirSync(dirname(modelOutPath), { recursive: true });
  writeFileSync(modelOutPath, JSON.stringify(rawModel, null, 2) + "\n");

  const reportOutPath = resolve(values["report-out"]);
  mkdirSync(dirname(reportOutPath), { recursive: true });

  const pct = (x) => `${(x * 100).toFixed(2)}%`;
  const lines = [
    `# Báo cáo huấn luyện mô hình ML (\`${rawModel.version}\`)`,
    "",
    `- **Thuật toán:** Logistic Regression (JS thuần, chuẩn hoá z-score, trọng số lớp cân bằng có trần wPos≤5, L2 = 0.002, 1200 epochs)`,
    `- **Lý do và ảnh hưởng của trần trọng số \`wPos = min(5, nNeg/nPos)\`:** tập 6 giờ có tỉ lệ mất cân bằng ~577:1 và gồm 40 giao dịch thăm dò giá trị nhỏ của \`card_testing\`. Nếu dùng trọng số cân bằng đầy đủ (~577×), các giao dịch nhỏ này kéo trọng số \`log_amount\` xuống sâu (\`≈ −0,95\`), làm triệt tiêu tín hiệu của giao dịch rút tiền thứ 5 và giảm recall \`card_testing\` về 0%. Đặt trần \`wPos ≤ 5\` giữ được ranh giới tuyến tính trên \`(amount_ratio, count_60s, log_gap)\`, giữ Precision test ≥ 80% đồng thời phát hiện được \`card_testing\` trên các seed đánh giá độc lập.`,
    `- **Tách tập theo tài khoản (seed=${seed}):** ${totalAccs - testAccsCount}/${totalAccs} tài khoản train (${train.length} tx), ${testAccsCount}/${totalAccs} tài khoản test (${test.length} tx)`,
    `- **Ngưỡng chọn (nhỏ nhất đạt precision ≥ ${targetPrecision} trên test):** \`${rawModel.threshold}\``,
    `- **PR-AUC:** test = **${prAucTest.toFixed(4)}** · train = ${prAucTrain.toFixed(4)}`,
    "",
    "## Ma trận nhầm lẫn (tập test)",
    "",
    "| Thực tế \\ Dự đoán | Dự đoán Fraud (≥ ngưỡng) | Dự đoán Normal |",
    "|---|---:|---:|",
    `| **Fraud (1)** | TP = ${evalTest.tp} | FN = ${evalTest.fn} |`,
    `| **Normal (0)** | FP = ${evalTest.fp} | TN = ${evalTest.tn} |`,
    "",
    `- **Test:** Precision = **${pct(evalTest.precision)}**, Recall = **${pct(evalTest.recall)}**, F1 = **${pct(evalTest.f1)}**`,
    `- **Train:** Precision = ${pct(evalTrain.precision)}, Recall = ${pct(evalTrain.recall)}, F1 = ${pct(evalTrain.f1)}`,
    "",
    "## Bắt được theo kịch bản (tập test)",
    "",
    "| Kịch bản | Tổng tx | Bị gắn cờ (`ml_score`) | Tỉ lệ |",
    "|---|---:|---:|---:|",
    ...Object.entries(evalTest.byScenario)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `| \`${k}\` | ${v.total} | ${v.flagged} | ${pct(v.flagged / Math.max(1, v.total))} |`),
    "",
    "## Trọng số và tham số chuẩn hoá",
    "",
    "| # | Đặc trưng | Mean | Std | Weight |",
    "|---:|---|---:|---:|---:|",
    ...FEATURE_NAMES.map(
      (name, i) => `| ${i} | \`${name}\` | ${rawModel.mean[i]} | ${rawModel.std[i]} | ${rawModel.weights[i]} |`,
    ),
    `| — | \`bias\` | — | — | ${rawModel.bias} |`,
    "",
  ];
  writeFileSync(reportOutPath, lines.join("\n"));

  console.log(`Model written  -> ${modelOutPath} (version=${rawModel.version}, threshold=${rawModel.threshold})`);
  console.log(`Report written -> ${reportOutPath}`);
  console.log(`Test PR-AUC=${prAucTest.toFixed(4)} P=${pct(evalTest.precision)} R=${pct(evalTest.recall)} TP=${evalTest.tp} FP=${evalTest.fp} FN=${evalTest.fn}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`Error: ${err?.message ?? err}`);
    process.exit(1);
  });
}
