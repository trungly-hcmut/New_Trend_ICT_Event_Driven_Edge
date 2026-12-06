#!/usr/bin/env node
// Gộp nhiều lượt chạy (nhiều seed) thành results/metrics.json, results/metrics.md và biểu đồ SVG.
// Cách chạy: node eval/aggregate.js eval/out/<run1> eval/out/<run2> ... [--out results] [--inline results/inline.json]
import { parseArgs } from "node:util";
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { summarizeDist } from "./lib/stats.js";
import { fmtMs, fmtPct, fmtCi } from "./metrics.js";
import { renderTtdChart, renderPrChart, renderInlineChart } from "./lib/svg.js";

const TIERS = ["edge", "stream", "batch"];
const RULES = ["velocity", "amount_spike", "new_device", "ml_score"];

function ratio(num, den) {
  return den === 0 ? null : Math.round((num / den) * 10000) / 10000;
}

function f1Score(p, r) {
  if (p === null || r === null || p + r === 0) return null;
  return Math.round(((2 * p * r) / (p + r)) * 10000) / 10000;
}

function resolveMetricsPath(arg) {
  const p = resolve(arg);
  if (existsSync(p) && statSync(p).isFile()) return p;
  if (existsSync(join(p, "metrics.json"))) return join(p, "metrics.json");
  // Cho phép truyền đường dẫn runs/<runId> → tự tìm eval/out/<runId>/metrics.json
  const runId = basename(p);
  const candidate = resolve("eval/out", runId, "metrics.json");
  if (existsSync(candidate)) return candidate;
  throw new Error(`Cannot find metrics.json for "${arg}"`);
}

export function aggregateMetrics(runMetricsList, inlineData = null) {
  const counts = {
    runs: runMetricsList.length,
    eligibleTotal: 0,
    eligibleFraudTx: 0,
    eligibleNormalTx: 0,
    fraudCases: 0,
    warmupExcluded: 0,
    directExcluded: 0,
    missingInDb: 0,
  };
  for (const m of runMetricsList) {
    counts.eligibleTotal += m.counts.eligibleTotal;
    counts.eligibleFraudTx += m.counts.eligibleFraudTx;
    counts.eligibleNormalTx += m.counts.eligibleNormalTx;
    counts.fraudCases += m.counts.fraudCases;
    counts.warmupExcluded += m.counts.warmupExcluded;
    counts.directExcluded += m.counts.directExcluded;
    counts.missingInDb += m.counts.missingInDb;
  }

  const tiers = {};
  for (const tier of TIERS) {
    let alerts = 0, tp = 0, fp = 0, fn = 0, tn = 0, casesDetected = 0, casesTotal = 0, degradedCount = 0;
    let ctTotal = 0, ctDetected = 0, ctMlOnly = 0;
    const ttdCase = [];
    const ttdTx = [];
    const notifyLag = [];

    const rules = {};
    for (const rule of RULES) {
      rules[rule] = { alerts: 0, tp: 0, fp: 0, fn: 0, tn: 0, casesDetected: 0, casesTotal: 0 };
    }

    for (const m of runMetricsList) {
      const t = m.tiers[tier];
      alerts += t.alerts;
      tp += t.tp; fp += t.fp; fn += t.fn; tn += t.tn;
      degradedCount += t.degradedCount ?? 0;
      casesDetected += t.casesDetected;
      casesTotal += t.casesTotal;
      ctTotal += t.cardTesting?.totalCases ?? 0;
      ctDetected += t.cardTesting?.detectedCases ?? 0;
      ctMlOnly += t.cardTesting?.mlOnlyCases ?? 0;

      ttdCase.push(...(m.rawSamples?.ttdCase?.[tier] ?? []));
      ttdTx.push(...(m.rawSamples?.ttdTx?.[tier] ?? []));
      notifyLag.push(...(m.rawSamples?.notifyLag?.[tier] ?? []));

      for (const rule of RULES) {
        const r = t.rules?.[rule];
        if (!r) continue;
        rules[rule].alerts += r.alerts;
        rules[rule].tp += r.tp;
        rules[rule].fp += r.fp;
        rules[rule].fn += r.fn;
        rules[rule].tn += r.tn;
        rules[rule].casesDetected += r.casesDetected;
        rules[rule].casesTotal += r.casesTotal;
      }
    }

    for (const rule of RULES) {
      const r = rules[rule];
      r.precision = ratio(r.tp, r.tp + r.fp);
      r.recall = ratio(r.tp, r.tp + r.fn);
      r.f1 = f1Score(r.precision, r.recall);
      r.caseRecall = ratio(r.casesDetected, r.casesTotal);
    }

    const precision = ratio(tp, tp + fp);
    const recall = ratio(tp, tp + fn);
    const degradedRate = tier === "edge" ? ratio(degradedCount, counts.eligibleTotal) : 0;
    tiers[tier] = {
      alerts, tp, fp, fn, tn,
      precision,
      recall,
      f1: f1Score(precision, recall),
      degradedCount,
      degradedRate,
      casesDetected,
      casesTotal,
      caseRecall: ratio(casesDetected, casesTotal),
      ttdCase: summarizeDist(ttdCase),
      ttdTx: summarizeDist(ttdTx),
      notifyLag: summarizeDist(notifyLag),
      cardTesting: { totalCases: ctTotal, detectedCases: ctDetected, mlOnlyCases: ctMlOnly },
      rules,
    };
  }

  const allClientRtt = runMetricsList.flatMap((m) => m.rawSamples?.clientRtt ?? []);

  return {
    generatedAt: new Date().toISOString(),
    runs: runMetricsList.map((m) => ({
      runId: m.meta.runId,
      seed: m.meta.seed,
      scenario: m.meta.scenario,
      accounts: m.meta.accounts,
      eligibleTotal: m.counts.eligibleTotal,
      fraudCases: m.counts.fraudCases,
      edgeTtdTxMedianMs: m.tiers.edge.ttdTx.median,
      streamTtdTxMedianMs: m.tiers.stream.ttdTx.median,
      batchTtdTxMedianMs: m.tiers.batch.ttdTx.median,
    })),
    counts,
    tiers,
    clientRtt: summarizeDist(allClientRtt),
    inlineCost: inlineData ?? null,
  };
}

export function renderAggregateMarkdown(agg) {
  const lines = [];
  const seeds = agg.runs.map((r) => r.seed).join(", ");
  lines.push("# Kết quả đánh giá tổng hợp (Edge · Stream · Batch)");
  lines.push("");
  lines.push(`- **Số lượt chạy:** ${agg.runs.length} (seed: \`${seeds}\`) · **Ngày tổng hợp:** ${agg.generatedAt.slice(0, 10)}`);
  lines.push(`- **Tổng giao dịch so sánh:** ${agg.counts.eligibleTotal} (${agg.counts.eligibleFraudTx} fraud trong ${agg.counts.fraudCases} vụ, ${agg.counts.eligibleNormalTx} normal).`);
  lines.push(`- **Loại trừ:** ${agg.counts.warmupExcluded} warmup, ${agg.counts.directExcluded} \`via=direct\`, ${agg.counts.missingInDb} thiếu trong D1.`);
  lines.push("");

  lines.push("## 1. So sánh 3 tầng (gộp các seed)");
  lines.push("");
  lines.push("| Tầng | Precision (tx) | Recall (tx) | F1 (tx) | Recall (vụ) | Degraded (edge) | TTD vụ median (CI 95%) | TTD vụ p95 | TTD tx median (CI 95%) | TTD tx p95 |");
  lines.push("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
  for (const tier of TIERS) {
    const t = agg.tiers[tier];
    const degCol = tier === "edge" ? `${t.degradedCount ?? 0} (${fmtPct(t.degradedRate ?? 0)})` : "—";
    lines.push(
      `| ${tier} | ${fmtPct(t.precision)} | ${fmtPct(t.recall)} | ${fmtPct(t.f1)} | ${t.casesDetected}/${t.casesTotal} (${fmtPct(t.caseRecall)}) | ${degCol} | ${fmtMs(t.ttdCase.median)} ${fmtCi(t.ttdCase.medianCi)} | ${fmtMs(t.ttdCase.p95)} | ${fmtMs(t.ttdTx.median)} ${fmtCi(t.ttdTx.medianCi)} | ${fmtMs(t.ttdTx.p95)} |`,
    );
  }
  lines.push("");

  lines.push("## 2. Theo từng luật (tầng edge)");
  lines.push("");
  lines.push("| Luật | Cảnh báo | TP | FP | Precision (tx) | Recall (tx) | Vụ bắt được |");
  lines.push("|---|---:|---:|---:|---:|---:|---:|");
  for (const rule of RULES) {
    const r = agg.tiers.edge.rules[rule];
    lines.push(`| \`${rule}\` | ${r.alerts} | ${r.tp} | ${r.fp} | ${fmtPct(r.precision)} | ${fmtPct(r.recall)} | ${r.casesDetected}/${r.casesTotal} |`);
  }
  lines.push("");

  lines.push("## 3. Kịch bản `card_testing` (ML vs luật)");
  lines.push("");
  lines.push("| Tầng | Tổng số vụ | Bắt được | Chỉ `ml_score` bắt được |");
  lines.push("|---|---:|---:|---:|");
  for (const tier of TIERS) {
    const ct = agg.tiers[tier].cardTesting;
    lines.push(`| ${tier} | ${ct.totalCases} | ${ct.detectedCases} | ${ct.mlOnlyCases} |`);
  }
  lines.push("");
  lines.push("> **Lưu ý về tính khái quát của ML:** simulator đã được hiệu chỉnh phân phối số tiền (`09d68bf`) cho kịch bản `card_testing`, và tập huấn luyện (seed 1000) cùng tập đánh giá (seed 42–44) dùng chung bộ sinh dữ liệu (khác seed). Kết quả `ml_score` bắt được `card_testing` thể hiện năng lực phân tách trong điều kiện có kiểm soát, không suy trực tiếp ra dữ liệu ngân hàng thật.");
  lines.push("");

  lines.push("## 4. Chi tiết từng seed");
  lines.push("");
  lines.push("| Run ID | Seed | Giao dịch | Vụ fraud | Edge TTD tx (med) | Stream TTD tx (med) | Batch TTD tx (med) |");
  lines.push("|---|---:|---:|---:|---:|---:|---:|");
  for (const r of agg.runs) {
    lines.push(`| \`${r.runId}\` | ${r.seed} | ${r.eligibleTotal} | ${r.fraudCases} | ${fmtMs(r.edgeTtdTxMedianMs)} | ${fmtMs(r.streamTtdTxMedianMs)} | ${fmtMs(r.batchTtdTxMedianMs)} |`);
  }
  lines.push("");

  if (agg.inlineCost) {
    const ic = agg.inlineCost;
    const d50 = ic.inlineOn.median != null && ic.inlineOff.median != null ? (ic.inlineOn.median - ic.inlineOff.median).toFixed(1) : "—";
    const d95 = ic.inlineOn.p95 != null && ic.inlineOff.p95 != null ? (ic.inlineOn.p95 - ic.inlineOff.p95).toFixed(1) : "—";
    lines.push("## 5. Chi phí kiểm tra inline (tài khoản ấm và cold start DO)");
    lines.push("");
    lines.push("| Chế độ | n | p50 (CI 95%) | p95 (CI 95%) |");
    lines.push("|---|---:|---:|---:|");
    lines.push(`| Warm \`inline=1\` (RTT client) | ${ic.inlineOn.n} | ${fmtMs(ic.inlineOn.median)} ${fmtCi(ic.inlineOn.medianCi)} | ${fmtMs(ic.inlineOn.p95)} ${fmtCi(ic.inlineOn.p95Ci)} |`);
    lines.push(`| Warm \`inline=0\` (RTT client) | ${ic.inlineOff.n} | ${fmtMs(ic.inlineOff.median)} ${fmtCi(ic.inlineOff.medianCi)} | ${fmtMs(ic.inlineOff.p95)} ${fmtCi(ic.inlineOff.p95Ci)} |`);
    lines.push(`| **Chênh lệch Warm (on − off)** | — | **${d50} ms** | **${d95} ms** |`);
    if (ic.serverTimingDo?.n) {
      lines.push(`| Warm \`Server-Timing: do\` (Worker→DO) | ${ic.serverTimingDo.n} | ${fmtMs(ic.serverTimingDo.median)} ${fmtCi(ic.serverTimingDo.medianCi)} | ${fmtMs(ic.serverTimingDo.p95)} ${fmtCi(ic.serverTimingDo.p95Ci)} |`);
    }
    if (ic.coldStart?.n) {
      lines.push(`| Cold start DO (\`Server-Timing: do\`) | ${ic.coldStart.serverTimingDo?.n ?? ic.coldStart.n} | ${fmtMs(ic.coldStart.serverTimingDo?.median)} ${fmtCi(ic.coldStart.serverTimingDo?.medianCi)} | ${fmtMs(ic.coldStart.serverTimingDo?.p95)} ${fmtCi(ic.coldStart.serverTimingDo?.p95Ci)} |`);
      lines.push(`| Cold start DO (RTT client) | ${ic.coldStart.clientRtt?.n ?? ic.coldStart.n} | ${fmtMs(ic.coldStart.clientRtt?.median)} ${fmtCi(ic.coldStart.clientRtt?.medianCi)} | ${fmtMs(ic.coldStart.clientRtt?.p95)} ${fmtCi(ic.coldStart.clientRtt?.p95Ci)} |`);
    }
    lines.push("");
  }

  lines.push("## Biểu đồ");
  lines.push("");
  lines.push("- `charts/ttd.svg` (nền sáng) · `charts/ttd-dark.svg` (nền tối)");
  lines.push("- `charts/pr.svg` (nền sáng) · `charts/pr-dark.svg` (nền tối)");
  if (agg.inlineCost) {
    lines.push("- `charts/inline.svg` (nền sáng) · `charts/inline-dark.svg` (nền tối)");
  }
  lines.push("");

  return lines.join("\n");
}

export function writeAggregateOutputs(outDir, agg) {
  const absOut = resolve(outDir);
  const chartsDir = join(absOut, "charts");
  mkdirSync(chartsDir, { recursive: true });

  writeFileSync(join(absOut, "metrics.json"), JSON.stringify(agg, null, 2) + "\n");
  writeFileSync(join(absOut, "metrics.md"), renderAggregateMarkdown(agg));

  writeFileSync(join(chartsDir, "ttd.svg"), renderTtdChart(agg, "light"));
  writeFileSync(join(chartsDir, "ttd-dark.svg"), renderTtdChart(agg, "dark"));
  writeFileSync(join(chartsDir, "pr.svg"), renderPrChart(agg, "light"));
  writeFileSync(join(chartsDir, "pr-dark.svg"), renderPrChart(agg, "dark"));

  if (agg.inlineCost) {
    writeFileSync(join(chartsDir, "inline.svg"), renderInlineChart(agg.inlineCost, "light"));
    writeFileSync(join(chartsDir, "inline-dark.svg"), renderInlineChart(agg.inlineCost, "dark"));
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      out: { type: "string", default: "results" },
      inline: { type: "string" },
    },
    allowPositionals: true,
    strict: true,
  });

  if (!positionals.length) {
    console.error("Usage: node eval/aggregate.js <eval/out/run1> [...] [--out results] [--inline results/inline.json]");
    process.exit(2);
  }

  const runMetricsList = positionals.map((arg) => JSON.parse(readFileSync(resolveMetricsPath(arg), "utf8")));
  const inlinePath = values.inline ? resolve(values.inline) : join(resolve(values.out), "inline.json");
  const inlineData = existsSync(inlinePath) ? JSON.parse(readFileSync(inlinePath, "utf8")) : null;

  const agg = aggregateMetrics(runMetricsList, inlineData);
  writeAggregateOutputs(values.out, agg);
  console.log(`Aggregated ${runMetricsList.length} run(s) -> ${resolve(values.out)}/metrics.json, metrics.md, charts/*.svg`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`Error: ${err?.message ?? err}`);
    process.exit(1);
  });
}
