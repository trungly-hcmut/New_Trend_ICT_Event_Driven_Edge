#!/usr/bin/env node
// Kiểm tra tương đương quyết định (100% khớp) giữa baseline tập trung và Worker local (wrangler dev)
// trên cùng dãy giao dịch từ sim --scenario mixed --seed 42 --dry-run.
// Cách chạy: node eval/equivalence.js [--out results]
import { parseArgs } from "node:util";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { runSimulation } from "../simulator/sim.js";
import { createBaselineServer } from "../baseline/server.js";

async function waitHealth(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${url}/health`);
      if (r.ok) return;
    } catch {}
    await sleep(500);
  }
  throw new Error(`Server did not become ready at ${url}`);
}

async function postTx(url, tx) {
  const res = await fetch(`${url}/tx`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(tx),
  });
  const body = await res.json().catch(() => null);
  if (res.status !== 200 || !body?.ok) {
    throw new Error(`POST ${url}/tx failed: HTTP ${res.status} ${JSON.stringify(body)}`);
  }
  return body;
}

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: "string", default: "results" },
      seed: { type: "string", default: "42" },
      "worker-port": { type: "string", default: "8895" },
      "baseline-port": { type: "string", default: "8896" },
    },
    strict: true,
  });

  const seed = Number(values.seed);
  const workerPort = Number(values["worker-port"]);
  const baselinePort = Number(values["baseline-port"]);
  const tmpDir = resolve("eval/out/_equiv_tmp");
  rmSync(tmpDir, { recursive: true, force: true });

  console.log(`Generating deterministic sequence: sim --scenario mixed --seed ${seed} --dry-run`);
  const simRes = await runSimulation({
    target: "",
    scenario: "mixed",
    seed,
    accounts: 40,
    duration: 300,
    warmup: 120,
    concurrency: 1,
    inlineEnabled: true,
    site: "edge",
    dryRun: true,
    out: tmpDir,
  });

  const txs = readFileSync(join(simRes.outDir, "txs.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map(JSON.parse);

  // Khởi động baseline server trong cùng tiến trình
  const baselineServer = createBaselineServer(process.env);
  await new Promise((r) => baselineServer.listen(baselinePort, "127.0.0.1", r));
  const baselineUrl = `http://127.0.0.1:${baselinePort}`;

  // Khởi động Worker local với D1 sạch
  const workerDir = resolve("worker");
  execFileSync("npm", ["run", "db:reset:local"], { cwd: workerDir, stdio: "inherit" });
  const dev = spawn("npx", ["wrangler", "dev", "--port", String(workerPort)], {
    cwd: workerDir,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const workerUrl = `http://127.0.0.1:${workerPort}`;

  const stamp = Date.now().toString(36);
  const mismatches = [];
  const decisionCounts = { allow: 0, flag: 0, block: 0 };

  try {
    await waitHealth(workerUrl);
    console.log(`Comparing ${txs.length} sequential transactions: baseline (${baselineUrl}) vs Worker (${workerUrl})`);

    for (let i = 0; i < txs.length; i++) {
      const t = txs[i];
      // Đổi tiền tố tài khoản giữa hai hệ thống (và theo stamp) để DO không dính state cũ
      const baseTx = {
        txId: `eqb-${stamp}:${String(i + 1).padStart(6, "0")}`,
        runId: `eq-${stamp}`,
        accountId: `b${stamp}-${t.accountId}`.slice(0, 40),
        toAccount: t.toAccount,
        amount: t.amount,
        deviceId: t.deviceId,
        sentAt: Date.now(),
      };
      const workTx = {
        ...baseTx,
        txId: `eqw-${stamp}:${String(i + 1).padStart(6, "0")}`,
        accountId: `w${stamp}-${t.accountId}`.slice(0, 40),
      };

      const [rb, rw] = await Promise.all([postTx(baselineUrl, baseTx), postTx(workerUrl, workTx)]);
      decisionCounts[rw.decision] = (decisionCounts[rw.decision] ?? 0) + 1;

      const bRules = (rb.hits ?? []).map((h) => h.rule).sort().join(",");
      const wRules = (rw.hits ?? []).map((h) => h.rule).sort().join(",");
      if (rb.decision !== rw.decision || bRules !== wRules) {
        mismatches.push({
          index: i + 1,
          origTxId: t.txId,
          baseline: { decision: rb.decision, rules: bRules, score: rb.score },
          worker: { decision: rw.decision, rules: wRules, score: rw.score },
        });
      }
    }
  } finally {
    dev.kill("SIGTERM");
    baselineServer.close();
    rmSync(tmpDir, { recursive: true, force: true });
    await sleep(1000);
  }

  const matched = txs.length - mismatches.length;
  const matchRate = txs.length ? (matched / txs.length) * 100 : 100;
  const pass = mismatches.length === 0;

  const outDir = resolve(values.out);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    join(outDir, "equivalence.json"),
    JSON.stringify({ generatedAt: new Date().toISOString(), seed, total: txs.length, matched, mismatches, decisionCounts, pass }, null, 2) + "\n",
  );

  const md = [
    "# Kiểm tra tương đương: Baseline tập trung vs Worker Edge",
    "",
    `- **Dãy thử:** \`sim --scenario mixed --seed ${seed} --dry-run\` (**${txs.length}** giao dịch tuần tự) · **Ngày:** ${new Date().toISOString().slice(0, 10)}`,
    `- **Phân bố quyết định:** allow = ${decisionCounts.allow ?? 0}, flag = ${decisionCounts.flag ?? 0}, block = ${decisionCounts.block ?? 0}`,
    `- **Khớp quyết định và tập luật:** **${matched}/${txs.length} (${matchRate.toFixed(2)}%)**`,
    `- **Kết quả:** **${pass ? "PASS" : "FAIL"}**`,
    "",
    mismatches.length
      ? ["## Sai lệch phát hiện", "", "```json", JSON.stringify(mismatches.slice(0, 10), null, 2), "```", ""].join("\n")
      : "Cả hai hệ thống gọi cùng `assess()` và `update()` từ `worker/src/shared/`, cho quyết định và danh sách luật hit giống hệt 100% trên toàn bộ dãy giao dịch.\n",
  ].join("\n");

  writeFileSync(join(outDir, "equivalence.md"), md);
  console.log(md);
  process.exit(pass ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`Error: ${err?.message ?? err}`);
    process.exit(1);
  });
}
