#!/usr/bin/env node
// Đo chi phí kiểm tra inline tại edge (F3):
// (a) Cold start: n=30 tài khoản mới hoàn toàn (giao dịch đầu tiên khởi tạo SQLite DO), ghi client RTT + Server-Timing do.
// (b) Warm inline on/off: 300 request tuần tự xen kẽ inline=1 / inline=0 xoay vòng trên 30 tài khoản đã ấm.
// Cách chạy: node eval/inline_cost.js --target <URL> [--n 300] [--warm 30] [--out results]
import { parseArgs } from "node:util";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { summarizeDist } from "./lib/stats.js";
import { renderInlineChart } from "./lib/svg.js";
import { renderAggregateMarkdown } from "./aggregate.js";

function parseDoTiming(headerVal) {
  if (!headerVal) return null;
  const m = /do;dur=([\d.]+)/.exec(String(headerVal));
  return m ? Number(m[1]) : null;
}

async function sendReq({ target, inlineOn, txId, runId, accountId }) {
  const url = `${target}/tx${inlineOn ? "" : "?inline=0"}`;
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        txId,
        runId,
        accountId,
        toAccount: "ic-merchant",
        amount: 100_000,
        deviceId: `dev-${accountId}-1`,
        sentAt: t0,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const rttMs = Date.now() - t0;
    const doMs = parseDoTiming(res.headers.get("server-timing"));
    const body = await res.json().catch(() => null);
    return { ok: res.status === 200 && body?.ok === true, status: res.status, rttMs, doMs, decision: body?.decision ?? null, via: body?.via ?? null };
  } catch {
    return { ok: false, status: 0, rttMs: Date.now() - t0, doMs: null, decision: null, via: null };
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      target: { type: "string" },
      n: { type: "string", default: "300" },
      warm: { type: "string", default: "30" },
      out: { type: "string", default: "results" },
    },
    strict: true,
  });

  const target = values.target?.replace(/\/+$/, "");
  const total = Number(values.n);
  const warmCount = Math.max(20, Number(values.warm));
  if (!target) {
    console.error("Usage: node eval/inline_cost.js --target <URL> [--n 300] [--warm 30] [--out results]");
    process.exit(2);
  }

  const stamp = Date.now().toString(36);
  const runId = `ic-${stamp}`;
  const accounts = Array.from({ length: warmCount }, (_, i) => `ic-w-${stamp}-${i + 1}`);

  // Giai đoạn 1: Khởi tạo & đo cold start trên n = warmCount (>= 30) tài khoản mới hoàn toàn
  console.log(`Phase 1 (cold start & warmup): ${warmCount} brand-new accounts -> ${target}`);
  const coldRtt = [];
  const coldDo = [];
  const coldDecisions = {};
  let coldErrors = 0;

  for (let i = 0; i < accounts.length; i++) {
    const r = await sendReq({
      target,
      inlineOn: true,
      txId: `${runId}:cold-${String(i + 1).padStart(4, "0")}`,
      runId,
      accountId: accounts[i],
    });
    if (r.ok) {
      coldRtt.push(r.rttMs);
      if (r.doMs !== null) coldDo.push(r.doMs);
      coldDecisions[r.decision] = (coldDecisions[r.decision] ?? 0) + 1;
    } else {
      coldErrors++;
    }
  }
  console.log(`  cold start done: ok=${coldRtt.length}/${warmCount}, decisions=${JSON.stringify(coldDecisions)}`);

  // Giai đoạn 2: Đo warm inline=1 vs inline=0 xen kẽ trên 300 request xoay vòng qua các tài khoản đã ấm
  console.log(`Phase 2 (warm inline on/off): ${total} sequential requests alternating inline=1 / inline=0...`);
  const warmOnRtt = [];
  const warmOnDo = [];
  const warmOffRtt = [];
  const decisionsOn = {};
  const decisionsOff = {};
  let warmErrors = 0;
  let onIdx = 0;
  let offIdx = 0;

  for (let i = 1; i <= total; i++) {
    const inlineOn = i % 2 === 1;
    const acc = inlineOn ? accounts[onIdx++ % accounts.length] : accounts[offIdx++ % accounts.length];
    const r = await sendReq({
      target,
      inlineOn,
      txId: `${runId}:w-${String(i).padStart(6, "0")}`,
      runId,
      accountId: acc,
    });
    if (r.ok) {
      if (inlineOn) {
        warmOnRtt.push(r.rttMs);
        if (r.doMs !== null) warmOnDo.push(r.doMs);
        decisionsOn[r.decision] = (decisionsOn[r.decision] ?? 0) + 1;
      } else {
        warmOffRtt.push(r.rttMs);
        decisionsOff[r.decision] = (decisionsOff[r.decision] ?? 0) + 1;
      }
    } else {
      warmErrors++;
    }
    if (i % 50 === 0 || i === total) {
      console.log(`  progress: ${i}/${total} (on=${warmOnRtt.length}, off=${warmOffRtt.length}, errors=${warmErrors})`);
    }
  }

  const inlineOn = summarizeDist(warmOnRtt);
  const inlineOff = summarizeDist(warmOffRtt);
  const serverTimingDo = summarizeDist(warmOnDo);
  const coldStartRtt = summarizeDist(coldRtt);
  const coldStartDo = summarizeDist(coldDo);

  const data = {
    generatedAt: new Date().toISOString(),
    target,
    runId,
    warmAccounts: warmCount,
    totalRequests: total,
    errors: warmErrors,
    // Warm stats (chỉ số chính cho RQ2)
    inlineOn,
    inlineOff,
    serverTimingDo,
    deltaP50Ms: inlineOn.median != null && inlineOff.median != null ? Math.round((inlineOn.median - inlineOff.median) * 100) / 100 : null,
    deltaP95Ms: inlineOn.p95 != null && inlineOff.p95 != null ? Math.round((inlineOn.p95 - inlineOff.p95) * 100) / 100 : null,
    decisionsOn,
    decisionsOff,
    // Cold start stats (phát hiện quan trọng về khởi tạo SQLite DO)
    coldStart: {
      n: coldRtt.length,
      errors: coldErrors,
      clientRtt: coldStartRtt,
      serverTimingDo: coldStartDo,
      decisions: coldDecisions,
    },
  };

  const outDir = resolve(values.out);
  const chartsDir = join(outDir, "charts");
  mkdirSync(chartsDir, { recursive: true });
  writeFileSync(join(outDir, "inline.json"), JSON.stringify(data, null, 2) + "\n");
  writeFileSync(join(chartsDir, "inline.svg"), renderInlineChart(data, "light"));
  writeFileSync(join(chartsDir, "inline-dark.svg"), renderInlineChart(data, "dark"));

  const metricsJsonPath = join(outDir, "metrics.json");
  if (existsSync(metricsJsonPath)) {
    const agg = JSON.parse(readFileSync(metricsJsonPath, "utf8"));
    agg.inlineCost = data;
    writeFileSync(metricsJsonPath, JSON.stringify(agg, null, 2) + "\n");
    writeFileSync(join(outDir, "metrics.md"), renderAggregateMarkdown(agg));
  }

  console.log(`\nWarm inline=1 (n=${inlineOn.n}): client p50=${inlineOn.median}ms CI=${JSON.stringify(inlineOn.medianCi)}, p95=${inlineOn.p95}ms | Server-Timing do p50=${serverTimingDo.median}ms p95=${serverTimingDo.p95}ms | decisions=${JSON.stringify(decisionsOn)}`);
  console.log(`Warm inline=0 (n=${inlineOff.n}): client p50=${inlineOff.median}ms CI=${JSON.stringify(inlineOff.medianCi)}, p95=${inlineOff.p95}ms`);
  console.log(`Warm delta: p50=${data.deltaP50Ms}ms, p95=${data.deltaP95Ms}ms`);
  console.log(`Cold start (n=${coldStartRtt.n}): client p50=${coldStartRtt.median}ms p95=${coldStartRtt.p95}ms | Server-Timing do p50=${coldStartDo.median}ms p95=${coldStartDo.p95}ms | decisions=${JSON.stringify(coldDecisions)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`Error: ${err?.message ?? err}`);
    process.exit(1);
  });
}
