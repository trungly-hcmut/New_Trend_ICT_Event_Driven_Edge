#!/usr/bin/env node
// Simulator giao dịch có nhãn (CONTRACTS §9). Sinh toàn bộ lịch từ seed trước khi phát.
import { parseArgs } from "node:util";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRng } from "./lib/rng.js";
import { generateAccounts, generateWarmup, generateNormalTraffic } from "./lib/accounts.js";
import { generateScenarios, summarizeSchedule } from "./scenarios/index.js";
import { dispatchSchedule } from "./lib/sender.js";
import { runDemoLoop } from "./scenarios/demo.js";

const SCENARIOS = new Set([
  "mixed",
  "velocity_burst",
  "amount_spike",
  "account_takeover",
  "card_testing",
  "demo",
]);

// Mốc cố định cho --dry-run để chạy lặp cùng seed ra txs.jsonl & truth.jsonl giống hệt nhau.
export const DRY_RUN_START_MS = Date.UTC(2026, 11, 1, 0, 0, 0);

export function formatRunId(startMs, seed) {
  const d = new Date(startMs);
  const pad = (n) => String(n).padStart(2, "0");
  const ymd = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
  const hm = `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
  return `r-${ymd}-${hm}-${seed}`;
}

export function parseCli(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv,
    options: {
      target: { type: "string", default: "" },
      scenario: { type: "string", default: "mixed" },
      seed: { type: "string", default: "42" },
      accounts: { type: "string", default: "40" },
      duration: { type: "string", default: "300" },
      warmup: { type: "string", default: "120" },
      concurrency: { type: "string", default: "10" },
      inline: { type: "string", default: "1" },
      site: { type: "string", default: "edge" },
      "dry-run": { type: "boolean", default: false },
      out: { type: "string", default: "runs" },
      "acc-prefix": { type: "string", default: "" },
    },
    strict: true,
  });

  if (!SCENARIOS.has(values.scenario)) {
    throw new Error(`Invalid --scenario "${values.scenario}". Allowed: ${[...SCENARIOS].join(", ")}`);
  }
  const site = values.site === "central" ? "central" : values.site === "edge" ? "edge" : null;
  if (!site) throw new Error(`Invalid --site "${values.site}". Allowed: edge, central`);

  const cfg = {
    target: values.target.replace(/\/+$/, ""),
    scenario: values.scenario,
    seed: Number(values.seed),
    accounts: Number(values.accounts),
    duration: Number(values.duration),
    warmup: Number(values.warmup),
    concurrency: Math.max(1, Number(values.concurrency)),
    inlineEnabled: values.inline !== "0",
    site,
    dryRun: Boolean(values["dry-run"]),
    out: values.out,
    accPrefix: values["acc-prefix"] ?? "",
  };

  if (!Number.isInteger(cfg.seed) || cfg.seed < 0) throw new Error("Invalid --seed");
  if (!Number.isInteger(cfg.accounts) || cfg.accounts < 1) throw new Error("Invalid --accounts");
  if (!Number.isFinite(cfg.duration) || cfg.duration < 0) throw new Error("Invalid --duration");
  if (!Number.isFinite(cfg.warmup) || cfg.warmup < 0) throw new Error("Invalid --warmup");
  if (!cfg.dryRun && !cfg.target) throw new Error("--target is required unless --dry-run is set");
  return cfg;
}

// Sinh hồ sơ tài khoản, warmup, kịch bản gian lận/bẫy và luồng bình thường.
export function buildSchedule(cfg) {
  const rng = createRng(cfg.seed);
  const accounts = generateAccounts(rng, { count: cfg.accounts, seed: cfg.seed, accPrefix: cfg.accPrefix ?? "" });
  const { events: warmupEvents, lastWarmupByAcc } = generateWarmup(rng, accounts, cfg.warmup);
  const { events: scenarioEvents, quietWindows } = generateScenarios(rng, accounts, {
    scenario: cfg.scenario,
    warmupSec: cfg.warmup,
    durationSec: cfg.duration,
    lastWarmupByAcc,
  });
  const normalEvents = generateNormalTraffic(rng, accounts, {
    warmupSec: cfg.warmup,
    durationSec: cfg.duration,
    lastWarmupByAcc,
    quietWindows,
  });
  const events = [...warmupEvents, ...scenarioEvents, ...normalEvents];
  events.sort((a, b) => a.offsetMs - b.offsetMs || (a.accountId < b.accountId ? -1 : a.accountId > b.accountId ? 1 : 0));
  return { accounts, events };
}

export function writeRunFiles(outDir, { meta, accounts, scheduled, clientRecords, dryRun }) {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "meta.json"), JSON.stringify(meta, null, 2) + "\n");
  writeFileSync(join(outDir, "accounts.json"), JSON.stringify(accounts, null, 2) + "\n");
  const truthLines = scheduled.map((e) =>
    JSON.stringify({
      txId: e.txId,
      accountId: e.accountId,
      label: e.label,
      scenario: e.scenario,
      caseId: e.caseId ?? null,
    }),
  );
  writeFileSync(join(outDir, "truth.jsonl"), truthLines.join("\n") + (truthLines.length ? "\n" : ""));
  const clientLines = clientRecords.map((r) => JSON.stringify(r));
  writeFileSync(join(outDir, "client.jsonl"), clientLines.join("\n") + (clientLines.length ? "\n" : ""));
  if (dryRun) {
    const txLines = scheduled.map((e) =>
      JSON.stringify({
        txId: e.txId,
        runId: meta.runId,
        accountId: e.accountId,
        toAccount: e.toAccount,
        amount: e.amount,
        deviceId: e.deviceId,
        sentAt: e.ts,
        ts: e.ts,
      }),
    );
    writeFileSync(join(outDir, "txs.jsonl"), txLines.join("\n") + (txLines.length ? "\n" : ""));
  }
}

export async function runSimulation(cfg) {
  if (cfg.scenario === "demo") {
    await runDemoLoop(cfg);
    return null;
  }
  const startedAt = Date.now();
  const baseTs = cfg.dryRun ? DRY_RUN_START_MS : startedAt;
  const runId = formatRunId(baseTs, cfg.seed);
  const { accounts, events } = buildSchedule(cfg);

  const scheduled = events.map((e, idx) => ({
    ...e,
    txId: `${runId}:${String(idx + 1).padStart(6, "0")}`,
    ts: baseTs + e.offsetMs,
  }));

  const outDir = join(cfg.out, runId);
  let clientRecords = [];
  if (!cfg.dryRun) {
    clientRecords = await dispatchSchedule(scheduled, {
      target: cfg.target,
      runId,
      inlineEnabled: cfg.inlineEnabled,
      site: cfg.site,
      concurrency: cfg.concurrency,
      startMs: startedAt,
    });
  }
  const finishedAt = Date.now();
  const meta = {
    runId,
    seed: cfg.seed,
    scenario: cfg.scenario,
    target: cfg.dryRun ? null : cfg.target,
    inlineEnabled: cfg.inlineEnabled,
    site: cfg.site,
    accounts: cfg.accounts,
    duration: cfg.duration,
    warmup: cfg.warmup,
    dryRun: cfg.dryRun,
    startedAt,
    finishedAt,
  };
  writeRunFiles(outDir, { meta, accounts, scheduled, clientRecords, dryRun: cfg.dryRun });
  const summary = summarizeSchedule(scheduled);
  console.log(`Run ${runId} (${cfg.scenario}, seed=${cfg.seed}) -> ${outDir}`);
  console.log(
    `Summary: total=${summary.total}, warmup=${summary.warmupTxs}, fraudCases=${summary.fraudCases}, fraudTxs=${summary.fraudTxs}, trapTxs=${summary.trapTxs}`,
  );
  console.log(`By scenario: ${JSON.stringify(summary.byScenario)}`);
  return { runId, outDir, meta, accounts, scheduled, summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runSimulation(parseCli()).catch((err) => {
    console.error(`Error: ${err?.message ?? err}`);
    process.exit(1);
  });
}
