#!/usr/bin/env node
// Đo chi phí kiểm tra inline tại edge: 300 request tuần tự xen kẽ inline=1 / inline=0, mỗi request một tài khoản riêng.
// Cách chạy: node eval/inline_cost.js --target <URL> [--n 300] [--out results]
import { parseArgs } from "node:util";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { summarizeDist } from "./lib/stats.js";
import { renderInlineChart } from "./lib/svg.js";
import { renderAggregateMarkdown } from "./aggregate.js";

async function main() {
  const { values } = parseArgs({
    options: {
      target: { type: "string" },
      n: { type: "string", default: "300" },
      out: { type: "string", default: "results" },
    },
    strict: true,
  });

  const target = values.target?.replace(/\/+$/, "");
  const total = Number(values.n);
  if (!target) {
    console.error("Usage: node eval/inline_cost.js --target <URL> [--n 300] [--out results]");
    process.exit(2);
  }

  const stamp = Date.now().toString(36);
  const runId = `ic-${stamp}`;
  const rttOn = [];
  const rttOff = [];
  const decisionsOn = {};
  const decisionsOff = {};
  let errors = 0;

  console.log(`Measuring inline cost: ${total} sequential requests (alternating inline=1 / inline=0) -> ${target}`);

  for (let i = 1; i <= total; i++) {
    const inlineOn = i % 2 === 1;
    const url = `${target}/tx${inlineOn ? "" : "?inline=0"}`;
    const accountId = `ic-${stamp}-${i}`;
    const txId = `${runId}:${String(i).padStart(6, "0")}`;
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
          amount: 150_000,
          deviceId: `dev-${accountId}-1`,
          sentAt: t0,
        }),
      });
      const rtt = Date.now() - t0;
      const body = await res.json().catch(() => null);
      if (res.status === 200 && body?.ok) {
        if (inlineOn) {
          rttOn.push(rtt);
          decisionsOn[body.decision] = (decisionsOn[body.decision] ?? 0) + 1;
        } else {
          rttOff.push(rtt);
          decisionsOff[body.decision] = (decisionsOff[body.decision] ?? 0) + 1;
        }
      } else {
        errors++;
      }
    } catch {
      errors++;
    }
    if (i % 50 === 0 || i === total) {
      console.log(`  progress: ${i}/${total} (on=${rttOn.length}, off=${rttOff.length}, errors=${errors})`);
    }
  }

  const inlineOn = summarizeDist(rttOn);
  const inlineOff = summarizeDist(rttOff);
  const data = {
    generatedAt: new Date().toISOString(),
    target,
    runId,
    totalRequests: total,
    errors,
    inlineOn,
    inlineOff,
    deltaP50Ms: inlineOn.median != null && inlineOff.median != null ? Math.round((inlineOn.median - inlineOff.median) * 100) / 100 : null,
    deltaP95Ms: inlineOn.p95 != null && inlineOff.p95 != null ? Math.round((inlineOn.p95 - inlineOff.p95) * 100) / 100 : null,
    decisionsOn,
    decisionsOff,
  };

  const outDir = resolve(values.out);
  const chartsDir = join(outDir, "charts");
  mkdirSync(chartsDir, { recursive: true });
  writeFileSync(join(outDir, "inline.json"), JSON.stringify(data, null, 2) + "\n");
  writeFileSync(join(chartsDir, "inline.svg"), renderInlineChart(data, "light"));
  writeFileSync(join(chartsDir, "inline-dark.svg"), renderInlineChart(data, "dark"));

  // Nếu đã có results/metrics.json thì ghép mục chi phí inline vào metrics.json và metrics.md
  const metricsJsonPath = join(outDir, "metrics.json");
  if (existsSync(metricsJsonPath)) {
    const agg = JSON.parse(readFileSync(metricsJsonPath, "utf8"));
    agg.inlineCost = data;
    writeFileSync(metricsJsonPath, JSON.stringify(agg, null, 2) + "\n");
    writeFileSync(join(outDir, "metrics.md"), renderAggregateMarkdown(agg));
  }

  console.log(`inline=1 (n=${inlineOn.n}): p50=${inlineOn.median}ms CI=${JSON.stringify(inlineOn.medianCi)}, p95=${inlineOn.p95}ms CI=${JSON.stringify(inlineOn.p95Ci)}, decisions=${JSON.stringify(decisionsOn)}`);
  console.log(`inline=0 (n=${inlineOff.n}): p50=${inlineOff.median}ms CI=${JSON.stringify(inlineOff.medianCi)}, p95=${inlineOff.p95}ms CI=${JSON.stringify(inlineOff.p95Ci)}, decisions=${JSON.stringify(decisionsOff)}`);
  console.log(`Delta: p50=${data.deltaP50Ms}ms, p95=${data.deltaP95Ms}ms -> ${outDir}/charts/inline.svg`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`Error: ${err?.message ?? err}`);
    process.exit(1);
  });
}
