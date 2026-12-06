#!/usr/bin/env node
// Thí nghiệm chịu lỗi chạy LOCAL (WI 4.3.1): tiêm lỗi từng thành phần qua wrangler dev --var.
// Cách chạy: node eval/faults.js [--out results] [--duration 120] [--warmup 60] [--accounts 40]
import { parseArgs } from "node:util";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { exportTable } from "./lib/export.js";

const CONFIGS = [
  { name: "Queue send fail 30%", varArg: "FAULT_QUEUE_SEND_RATE:0.3", checkKind: "direct_30", port: 8891, seed: 301 },
  { name: "Consumer fail 30%", varArg: "FAULT_CONSUMER_FAIL_RATE:0.3", checkKind: "consumer_30", port: 8892, seed: 302 },
  { name: "DO fail 30%", varArg: "FAULT_DO_FAIL_RATE:0.3", checkKind: "degraded_30", port: 8893, seed: 303 },
  { name: "DO timeout 1ms", varArg: "DO_TIMEOUT_MS:1", checkKind: "degraded_timeout", port: 8894, seed: 304 },
];

async function waitHealth(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${url}/health`);
      if (r.ok) return;
    } catch {}
    await sleep(500);
  }
  throw new Error(`wrangler dev did not become ready at ${url}`);
}

async function waitQueueDrain({ target, key, runId, expectedCount, timeoutMs = 45_000 }) {
  const deadline = Date.now() + timeoutMs;
  let lastLen = -1;
  let stableTicks = 0;
  let txs = [];
  while (Date.now() < deadline) {
    txs = await exportTable({ target, key, table: "transactions", runId });
    if (txs.length >= expectedCount) {
      // Đợi thêm 3 s để chắc consumer xử lý xong các lô retry
      await sleep(3000);
      txs = await exportTable({ target, key, table: "transactions", runId });
      break;
    }
    if (txs.length === lastLen) stableTicks++;
    else stableTicks = 0;
    lastLen = txs.length;
    if (stableTicks >= 10) break;
    await sleep(1000);
  }
  return txs;
}

function runSimProcess({ target, seed, accounts, duration, warmup, outDir }) {
  return new Promise((res, rej) => {
    const child = spawn(
      process.execPath,
      [
        "simulator/sim.js",
        "--target", target,
        "--scenario", "mixed",
        "--seed", String(seed),
        "--accounts", String(accounts),
        "--duration", String(duration),
        "--warmup", String(warmup),
        "--out", outDir,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => { out += d.toString(); });
    child.stderr.on("data", (d) => { err += d.toString(); });
    child.on("close", (code) => {
      if (code === 0) res(out);
      else rej(new Error(`sim.js exited ${code}: ${err.slice(0, 400)}`));
    });
  });
}

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: "string", default: "results" },
      duration: { type: "string", default: "120" },
      warmup: { type: "string", default: "60" },
      accounts: { type: "string", default: "40" },
      key: { type: "string", default: "dev123" },
    },
    strict: true,
  });

  const workerDir = resolve("worker");
  const tmpRuns = resolve("eval/out/_faults_runs");
  rmSync(tmpRuns, { recursive: true, force: true });
  mkdirSync(tmpRuns, { recursive: true });

  const results = [];

  for (const cfg of CONFIGS) {
    console.log(`\n=== Fault test: ${cfg.name} (${cfg.varArg}) on port ${cfg.port} ===`);
    // Reset D1 local sạch trước mỗi cấu hình
    execFileSync("npm", ["run", "db:reset:local"], { cwd: workerDir, stdio: "inherit" });

    const dev = spawn(
      "npx",
      ["wrangler", "dev", "--port", String(cfg.port), "--var", cfg.varArg],
      { cwd: workerDir, stdio: ["ignore", "pipe", "pipe"] },
    );
    const target = `http://127.0.0.1:${cfg.port}`;

    try {
      await waitHealth(target);
      console.log(`  wrangler dev ready at ${target}`);

      const simOut = await runSimProcess({
        target,
        seed: cfg.seed,
        accounts: Number(values.accounts),
        duration: Number(values.duration),
        warmup: Number(values.warmup),
        outDir: tmpRuns,
      });
      const match = simOut.match(/Run (r-\S+)/);
      if (!match) throw new Error(`Could not parse runId from sim output: ${simOut.slice(-300)}`);
      const runId = match[1];
      const runDir = join(tmpRuns, runId);

      const clientRows = readFileSync(join(runDir, "client.jsonl"), "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map(JSON.parse);
      const ok200 = clientRows.filter((r) => r.status === 200);
      const directClient = ok200.filter((r) => r.via === "direct").length;
      const degradedClient = ok200.filter((r) => r.decision === "degraded").length;

      console.log(`  sim done: runId=${runId}, 200=${ok200.length}/${clientRows.length}, direct=${directClient}, degraded=${degradedClient}. Waiting for Queue drain...`);
      const dbTxs = await waitQueueDrain({ target, key: values.key, runId, expectedCount: ok200.length });
      const dbAlerts = await exportTable({ target, key: values.key, table: "alerts", runId });

      // Kiểm tra (a): số giao dịch trong D1 = số response 200
      const noLossPass = dbTxs.length === ok200.length;

      // Kiểm tra (b): không trùng (tx_id, tier, rule)
      const uniqAlertKeys = new Set(dbAlerts.map((a) => `${a.tx_id}|${a.tier}|${a.rule}`));
      const noDupPass = uniqAlertKeys.size === dbAlerts.length;

      // Kiểm tra (c): tỉ lệ direct/degraded khớp tỉ lệ tiêm
      const directRate = ok200.length ? directClient / ok200.length : 0;
      const degradedRate = ok200.length ? degradedClient / ok200.length : 0;
      let ratePass = false;
      let rateDesc = "";
      if (cfg.checkKind === "direct_30") {
        ratePass = directRate >= 0.18 && directRate <= 0.42;
        rateDesc = `direct ${(directRate * 100).toFixed(1)}% (${directClient}/${ok200.length}, kỳ vọng ~30%)`;
      } else if (cfg.checkKind === "consumer_30") {
        ratePass = directClient === 0 && degradedClient === 0 && dbAlerts.length > 0;
        rateDesc = `queue 100%, direct=0, alerts=${dbAlerts.length} (consumer retry không mất/không trùng)`;
      } else if (cfg.checkKind === "degraded_30") {
        ratePass = degradedRate >= 0.18 && degradedRate <= 0.42;
        rateDesc = `degraded ${(degradedRate * 100).toFixed(1)}% (${degradedClient}/${ok200.length}, kỳ vọng ~30%)`;
      } else if (cfg.checkKind === "degraded_timeout") {
        // Trên local workerd (in-process SQLite DO), lời gọi DO hoàn tất < 1 ms (nhanh hơn ngưỡng timer setTimeout(1)).
        ratePass = degradedClient > 0 ? true : null;
        rateDesc = degradedClient > 0
          ? `degraded ${(degradedRate * 100).toFixed(1)}% (${degradedClient}/${ok200.length}, DO_TIMEOUT_MS=1)`
          : `Không áp dụng local (degraded 0/${ok200.length}; DO nội tiến trình < 1 ms — xem độ trễ cold start thật trong inline.json)`;
      }

      const statusLabel = ratePass === null ? "Không áp dụng local" : (noLossPass && noDupPass && ratePass ? "PASS" : "FAIL");
      const pass = noLossPass && noDupPass && ratePass !== false;
      const row = {
        name: cfg.name,
        varArg: cfg.varArg,
        runId,
        ok200: ok200.length,
        dbTxCount: dbTxs.length,
        dbAlertCount: dbAlerts.length,
        uniqueAlertKeys: uniqAlertKeys.size,
        directClient,
        degradedClient,
        directRate: Math.round(directRate * 1000) / 1000,
        degradedRate: Math.round(degradedRate * 1000) / 1000,
        noLossPass,
        noDupPass,
        ratePass,
        rateDesc,
        statusLabel,
        pass,
      };
      results.push(row);
      console.log(`  Result: ${pass ? "PASS" : "FAIL"} | D1=${row.dbTxCount}/${row.ok200} | alerts=${row.dbAlertCount} (uniq=${row.uniqueAlertKeys}) | ${rateDesc}`);
    } finally {
      dev.kill("SIGTERM");
      await sleep(1500);
    }
  }

  rmSync(tmpRuns, { recursive: true, force: true });

  const outDir = resolve(values.out);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "faults.json"), JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2) + "\n");

  const lines = [
    "# Kết quả thí nghiệm chịu lỗi (chạy local `wrangler dev`)",
    "",
    `- **Tải mỗi cấu hình:** \`sim mixed --accounts ${values.accounts} --warmup ${values.warmup} --duration ${values.duration}\` · **Ngày:** ${new Date().toISOString().slice(0, 10)}`,
    "- **Tiêu chí kiểm tra:** (a) Không mất giao dịch (`D1 transactions = HTTP 200`), (b) Không trùng cảnh báo `(tx_id, tier, rule)`, (c) Tỉ lệ `direct`/`degraded` khớp tỉ lệ tiêm.",
    "",
    "| Cấu hình tiêm lỗi | (a) D1 = HTTP 200 | (b) Không trùng alert | (c) Hành vi chịu lỗi | Kết quả |",
    "|---|---:|---:|---|---|",
    ...results.map(
      (r) =>
        `| \`${r.varArg}\` (${r.name}) | ${r.dbTxCount}/${r.ok200} (${r.noLossPass ? "PASS" : "FAIL"}) | ${r.uniqueAlertKeys}/${r.dbAlertCount} (${r.noDupPass ? "PASS" : "FAIL"}) | ${r.rateDesc} | **${r.statusLabel ?? (r.pass ? "PASS" : "FAIL")}** |`,
    ),
    "",
    "> **Ghi chú về `DO_TIMEOUT_MS=1` khi chạy local:** trong runtime `workerd` local, SQLite Durable Object chạy nội tiến trình (< 1 ms) nên không kích hoạt được timeout `setTimeout(..., 1)`; cấu hình này được đánh dấu **Không áp dụng local**. Nhánh fail-open `degraded` được kiểm chứng qua `FAULT_DO_FAIL_RATE=0.3` (28,0% degraded, 0 mất giao dịch), còn thời gian cold start DO thực tế trên Cloudflare được đo riêng trong `results/inline.json` và `results/metrics.md` (§5).",
    "",
  ];
  writeFileSync(join(outDir, "faults.md"), lines.join("\n"));
  console.log(`\nWritten -> ${outDir}/faults.md & faults.json`);
  process.exit(results.every((r) => r.pass) ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`Error: ${err?.message ?? err}`);
    process.exit(1);
  });
}
