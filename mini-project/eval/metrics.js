#!/usr/bin/env node
// Tính số liệu đánh giá cho một lượt chạy simulator (CONTRACTS §10).
// Cách chạy: node eval/metrics.js --run runs/<runId> --target <URL> --key <KEY> [--out eval/out]
import { parseArgs } from "node:util";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { exportRun } from "./lib/export.js";
import { summarizeDist } from "./lib/stats.js";

const TIERS = ["edge", "stream", "batch"];
const RULES = ["velocity", "amount_spike", "new_device", "ml_score"];
const HEURISTIC_RULES = new Set(["velocity", "amount_spike", "new_device"]);

function readJsonl(filePath) {
  if (!existsSync(filePath)) return [];
  const raw = readFileSync(filePath, "utf8").trim();
  if (!raw) return [];
  return raw.split("\n").map((line) => JSON.parse(line));
}

function ratio(num, den) {
  return den === 0 ? null : Math.round((num / den) * 10000) / 10000;
}

function f1Score(p, r) {
  if (p === null || r === null || p + r === 0) return null;
  return Math.round(((2 * p * r) / (p + r)) * 10000) / 10000;
}

export function fmtMs(ms) {
  if (ms === null || ms === undefined) return "—";
  if (Math.abs(ms) < 1000) return `${Math.round(ms)} ms`;
  if (Math.abs(ms) < 60_000) return `${(ms / 1000).toFixed(2)} s`;
  return `${(ms / 60_000).toFixed(2)} phút`;
}

export function fmtPct(v) {
  if (v === null || v === undefined) return "—";
  return `${(v * 100).toFixed(1)}%`;
}

export function fmtCi(ci, formatter = fmtMs) {
  if (!ci || ci[0] === null || ci[1] === null) return "—";
  return `[${formatter(ci[0])}, ${formatter(ci[1])}]`;
}

export function computeMetrics({ meta, truth, client, exported }) {
  const txById = new Map(exported.transactions.map((t) => [t.tx_id, t]));
  const truthById = new Map(truth.map((t) => [t.txId, t]));

  let warmupExcluded = 0;
  let directExcluded = 0;
  let missingInDb = 0;

  // Các giao dịch đủ điều kiện so sánh giữa 3 tầng (loại warmup và via=direct theo CONTRACTS §7, §10)
  const eligible = [];
  const eligibleIds = new Set();
  for (const t of truth) {
    if (t.scenario === "warmup") {
      warmupExcluded++;
      continue;
    }
    const dbTx = txById.get(t.txId);
    if (!dbTx) {
      missingInDb++;
      continue;
    }
    if (dbTx.via === "direct") {
      directExcluded++;
      continue;
    }
    eligible.push({ truth: t, tx: dbTx });
    eligibleIds.add(t.txId);
  }

  // Lọc alerts thuộc tập eligible
  const eligibleAlerts = exported.alerts.filter((a) => eligibleIds.has(a.tx_id));

  // Gom các vụ gian lận (caseId) từ tập eligible
  const casesMap = new Map();
  for (const { truth: t, tx } of eligible) {
    if (t.label !== "fraud" || !t.caseId) continue;
    if (!casesMap.has(t.caseId)) {
      casesMap.set(t.caseId, {
        caseId: t.caseId,
        scenario: t.scenario,
        accountId: t.accountId,
        txIds: [],
        firstTxId: tx.tx_id,
        firstReceivedAt: tx.received_at,
      });
    }
    const c = casesMap.get(t.caseId);
    c.txIds.push(tx.tx_id);
    if (tx.received_at < c.firstReceivedAt || (tx.received_at === c.firstReceivedAt && tx.tx_id < c.firstTxId)) {
      c.firstReceivedAt = tx.received_at;
      c.firstTxId = tx.tx_id;
    }
  }
  const allCases = [...casesMap.values()].sort((a, b) => a.firstReceivedAt - b.firstReceivedAt);

  // Đánh giá theo từng tầng
  const tiers = {};
  const rawSamples = { ttdCase: {}, ttdTx: {}, notifyLag: {} };
  const caseDetails = allCases.map((c) => ({
    caseId: c.caseId,
    scenario: c.scenario,
    accountId: c.accountId,
    txCount: c.txIds.length,
    firstTxId: c.firstTxId,
    firstReceivedAt: c.firstReceivedAt,
    tiers: {},
  }));
  const caseDetailById = new Map(caseDetails.map((c) => [c.caseId, c]));

  for (const tier of TIERS) {
    const tierAlerts = eligibleAlerts.filter((a) => a.tier === tier);
    const flaggedTxIds = new Set(tierAlerts.map((a) => a.tx_id));

    let tp = 0, fp = 0, fn = 0, tn = 0;
    for (const { truth: t } of eligible) {
      const pred = flaggedTxIds.has(t.txId);
      const actual = t.label === "fraud";
      if (pred && actual) tp++;
      else if (pred && !actual) fp++;
      else if (!pred && actual) fn++;
      else tn++;
    }
    const precision = ratio(tp, tp + fp);
    const recall = ratio(tp, tp + fn);

    // TTD theo vụ & recall theo vụ
    const ttdCaseVals = [];
    let casesDetected = 0;
    for (const c of allCases) {
      const cTxSet = new Set(c.txIds);
      const cAlerts = tierAlerts.filter((a) => cTxSet.has(a.tx_id));
      const detail = caseDetailById.get(c.caseId);
      if (cAlerts.length > 0) {
        casesDetected++;
        const firstAlert = cAlerts.reduce((best, cur) => (cur.detected_at < best.detected_at ? cur : best), cAlerts[0]);
        const ttdMs = firstAlert.detected_at - c.firstReceivedAt;
        ttdCaseVals.push(ttdMs);
        detail.tiers[tier] = {
          detected: true,
          firstAlertTxId: firstAlert.tx_id,
          detectedAt: firstAlert.detected_at,
          ttdMs,
          rules: [...new Set(cAlerts.map((a) => a.rule))].sort(),
        };
      } else {
        detail.tiers[tier] = { detected: false, firstAlertTxId: null, detectedAt: null, ttdMs: null, rules: [] };
      }
    }

    // TTD theo giao dịch (từng alert: detected_at - tx_received_at)
    const ttdTxVals = tierAlerts.map((a) => a.detected_at - a.tx_received_at);
    // Độ trễ thông báo Telegram (nếu có notified_at)
    const notifyVals = tierAlerts.filter((a) => a.notified_at != null).map((a) => a.notified_at - a.tx_received_at);

    rawSamples.ttdCase[tier] = ttdCaseVals;
    rawSamples.ttdTx[tier] = ttdTxVals;
    rawSamples.notifyLag[tier] = notifyVals;

    // Báo cáo riêng cho card_testing
    const ctCases = allCases.filter((c) => c.scenario === "card_testing");
    let ctDetected = 0;
    let ctMlOnly = 0;
    for (const c of ctCases) {
      const rules = caseDetailById.get(c.caseId).tiers[tier].rules;
      if (rules.length > 0) {
        ctDetected++;
        const hasHeuristic = rules.some((r) => HEURISTIC_RULES.has(r));
        if (!hasHeuristic && rules.includes("ml_score")) ctMlOnly++;
      }
    }

    // Thống kê theo từng luật ở tầng này
    const rules = {};
    for (const rule of RULES) {
      const ruleAlerts = tierAlerts.filter((a) => a.rule === rule);
      const rFlagged = new Set(ruleAlerts.map((a) => a.tx_id));
      let rtp = 0, rfp = 0, rfn = 0, rtn = 0;
      for (const { truth: t } of eligible) {
        const pred = rFlagged.has(t.txId);
        const actual = t.label === "fraud";
        if (pred && actual) rtp++;
        else if (pred && !actual) rfp++;
        else if (!pred && actual) rfn++;
        else rtn++;
      }
      let rCases = 0;
      for (const c of allCases) {
        if (c.txIds.some((id) => rFlagged.has(id))) rCases++;
      }
      const rp = ratio(rtp, rtp + rfp);
      const rr = ratio(rtp, rtp + rfn);
      rules[rule] = {
        alerts: ruleAlerts.length,
        tp: rtp, fp: rfp, fn: rfn, tn: rtn,
        precision: rp,
        recall: rr,
        f1: f1Score(rp, rr),
        casesDetected: rCases,
        casesTotal: allCases.length,
        caseRecall: ratio(rCases, allCases.length),
      };
    }

    const degradedCount = tier === "edge" ? eligible.filter((x) => x.tx.inline_decision === "degraded").length : 0;
    const degradedRate = tier === "edge" ? ratio(degradedCount, eligible.length) : 0;

    tiers[tier] = {
      alerts: tierAlerts.length,
      tp, fp, fn, tn,
      precision,
      recall,
      f1: f1Score(precision, recall),
      degradedCount,
      degradedRate,
      casesDetected,
      casesTotal: allCases.length,
      caseRecall: ratio(casesDetected, allCases.length),
      ttdCase: summarizeDist(ttdCaseVals),
      ttdTx: summarizeDist(ttdTxVals),
      notifyLag: summarizeDist(notifyVals),
      cardTesting: {
        totalCases: ctCases.length,
        detectedCases: ctDetected,
        mlOnlyCases: ctMlOnly,
      },
      rules,
    };
  }

  // Thống kê bẫy (false positive trên trap_*) ở tầng edge
  const traps = {};
  for (const { truth: t } of eligible) {
    if (!t.scenario.startsWith("trap_")) continue;
    if (!traps[t.scenario]) traps[t.scenario] = { total: 0, edgeFlagged: 0 };
    traps[t.scenario].total++;
  }
  const edgeFlaggedSet = new Set(eligibleAlerts.filter((a) => a.tier === "edge").map((a) => a.tx_id));
  for (const { truth: t } of eligible) {
    if (t.scenario.startsWith("trap_") && edgeFlaggedSet.has(t.txId)) traps[t.scenario].edgeFlagged++;
  }

  // Client RTT từ client.jsonl (bỏ lỗi mạng status=0)
  const okClient = client.filter((c) => c.status === 200 && Number.isFinite(c.respAt - c.sentAt));
  const clientRttVals = okClient.map((c) => c.respAt - c.sentAt);

  return {
    meta,
    counts: {
      truthTotal: truth.length,
      exportedTx: exported.transactions.length,
      exportedAlerts: exported.alerts.length,
      batchRunsTotal: exported.batchRuns.length,
      warmupExcluded,
      directExcluded,
      missingInDb,
      eligibleTotal: eligible.length,
      eligibleFraudTx: eligible.filter((x) => x.truth.label === "fraud").length,
      eligibleNormalTx: eligible.filter((x) => x.truth.label === "normal").length,
      fraudCases: allCases.length,
    },
    tiers,
    traps,
    clientRtt: summarizeDist(clientRttVals),
    cases: caseDetails,
    rawSamples: { ...rawSamples, clientRtt: clientRttVals },
  };
}

export function renderMetricsMarkdown(m) {
  const lines = [];
  lines.push(`# Báo cáo đánh giá run \`${m.meta.runId}\``);
  lines.push("");
  lines.push(`- **Kịch bản:** \`${m.meta.scenario}\` · **Seed:** \`${m.meta.seed}\` · **Tài khoản:** ${m.meta.accounts} · **Site:** \`${m.meta.site ?? "edge"}\``);
  lines.push(`- **Giao dịch đủ điều kiện so sánh:** ${m.counts.eligibleTotal} (${m.counts.eligibleFraudTx} fraud trong ${m.counts.fraudCases} vụ, ${m.counts.eligibleNormalTx} normal).`);
  lines.push(`- **Loại trừ:** ${m.counts.warmupExcluded} warmup, ${m.counts.directExcluded} \`via=direct\`, ${m.counts.missingInDb} thiếu trong D1.`);
  lines.push("");

  lines.push("## 1. So sánh 3 tầng (TTD, Precision, Recall, Degraded)");
  lines.push("");
  lines.push("| Tầng | Precision (tx) | Recall (tx) | F1 (tx) | Recall (vụ) | Degraded (edge) | TTD vụ median (CI 95%) | TTD vụ p95 | TTD tx median | TTD tx p95 |");
  lines.push("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
  for (const tier of TIERS) {
    const t = m.tiers[tier];
    const degCol = tier === "edge" ? `${t.degradedCount} (${fmtPct(t.degradedRate)})` : "—";
    lines.push(
      `| ${tier} | ${fmtPct(t.precision)} | ${fmtPct(t.recall)} | ${fmtPct(t.f1)} | ${t.casesDetected}/${t.casesTotal} (${fmtPct(t.caseRecall)}) | ${degCol} | ${fmtMs(t.ttdCase.median)} ${fmtCi(t.ttdCase.medianCi)} | ${fmtMs(t.ttdCase.p95)} | ${fmtMs(t.ttdTx.median)} | ${fmtMs(t.ttdTx.p95)} |`,
    );
  }
  lines.push("");

  lines.push("## 2. Theo từng luật (tầng edge)");
  lines.push("");
  lines.push("| Luật | Cảnh báo | TP | FP | Precision (tx) | Recall (tx) | Vụ bắt được |");
  lines.push("|---|---:|---:|---:|---:|---:|---:|");
  for (const rule of RULES) {
    const r = m.tiers.edge.rules[rule];
    lines.push(`| \`${rule}\` | ${r.alerts} | ${r.tp} | ${r.fp} | ${fmtPct(r.precision)} | ${fmtPct(r.recall)} | ${r.casesDetected}/${r.casesTotal} |`);
  }
  lines.push("");

  lines.push("## 3. Kịch bản `card_testing` (ML vs luật)");
  lines.push("");
  lines.push("| Tầng | Tổng số vụ | Bắt được | Chỉ `ml_score` bắt được |");
  lines.push("|---|---:|---:|---:|");
  for (const tier of TIERS) {
    const ct = m.tiers[tier].cardTesting;
    lines.push(`| ${tier} | ${ct.totalCases} | ${ct.detectedCases} | ${ct.mlOnlyCases} |`);
  }
  lines.push("");

  lines.push("## 4. Chi tiết từng vụ gian lận (kiểm đối chiếu D1)");
  lines.push("");
  lines.push("| Vụ | Kịch bản | Tài khoản | TX đầu | Edge TTD | Stream TTD | Batch TTD | Luật (edge) |");
  lines.push("|---|---|---|---|---:|---:|---:|---|");
  for (const c of m.cases) {
    lines.push(
      `| \`${c.caseId}\` | \`${c.scenario}\` | \`${c.accountId}\` | \`${c.firstTxId}\` | ${fmtMs(c.tiers.edge.ttdMs)} | ${fmtMs(c.tiers.stream.ttdMs)} | ${fmtMs(c.tiers.batch.ttdMs)} | ${c.tiers.edge.rules.join(", ") || "—"} |`,
    );
  }
  lines.push("");

  if (m.tiers.edge.notifyLag.n > 0 || m.tiers.stream.notifyLag.n > 0 || m.tiers.batch.notifyLag.n > 0) {
    lines.push("## 5. Độ trễ thông báo Telegram");
    lines.push("");
    lines.push("| Tầng | Số cảnh báo đã gửi | Median | p95 |");
    lines.push("|---|---:|---:|---:|");
    for (const tier of TIERS) {
      const n = m.tiers[tier].notifyLag;
      lines.push(`| ${tier} | ${n.n} | ${fmtMs(n.median)} | ${fmtMs(n.p95)} |`);
    }
    lines.push("");
  }

  return lines.join("\n") + "\n";
}

async function main() {
  const { values } = parseArgs({
    options: {
      run: { type: "string" },
      target: { type: "string" },
      key: { type: "string" },
      out: { type: "string", default: "eval/out" },
      "export-file": { type: "string" },
    },
    strict: true,
  });

  if (!values.run) {
    console.error("Usage: node eval/metrics.js --run runs/<runId> --target <URL> --key <KEY> [--out eval/out]");
    process.exit(2);
  }

  const runDir = resolve(values.run);
  const meta = JSON.parse(readFileSync(join(runDir, "meta.json"), "utf8"));
  const truth = readJsonl(join(runDir, "truth.jsonl"));
  const client = readJsonl(join(runDir, "client.jsonl"));

  let exported;
  if (values["export-file"]) {
    exported = JSON.parse(readFileSync(resolve(values["export-file"]), "utf8"));
  } else {
    if (!values.target || !values.key) {
      console.error("--target and --key are required unless --export-file is given");
      process.exit(2);
    }
    exported = await exportRun({ target: values.target, key: values.key, runId: meta.runId });
  }

  const outDir = join(resolve(values.out), meta.runId);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "export.json"), JSON.stringify(exported, null, 2) + "\n");

  const metrics = computeMetrics({ meta, truth, client, exported });
  writeFileSync(join(outDir, "metrics.json"), JSON.stringify(metrics, null, 2) + "\n");
  const md = renderMetricsMarkdown(metrics);
  writeFileSync(join(outDir, "metrics.md"), md);

  console.log(`Metrics written -> ${outDir}/metrics.json & metrics.md`);
  for (const tier of TIERS) {
    const t = metrics.tiers[tier];
    console.log(
      `  ${tier.padEnd(6)} P=${fmtPct(t.precision)} R=${fmtPct(t.recall)} cases=${t.casesDetected}/${t.casesTotal} TTD_case_med=${fmtMs(t.ttdCase.median)} TTD_tx_med=${fmtMs(t.ttdTx.median)}`,
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`Error: ${err?.message ?? err}`);
    process.exit(1);
  });
}
