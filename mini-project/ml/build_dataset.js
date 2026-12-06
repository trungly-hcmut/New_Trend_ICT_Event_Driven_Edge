#!/usr/bin/env node
// Sinh dữ liệu huấn luyện ML bằng simulator (--dry-run, seed 1000 khác seed đánh giá 42/43/44),
// replay theo (ts, txId) với emptyState/update + computeFeatures từ worker/src/shared/.
import { parseArgs } from "node:util";
import { mkdirSync, readFileSync, createWriteStream, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runSimulation } from "../simulator/sim.js";
import { emptyState, update, compareTx, DEFAULT_CONFIG } from "../worker/src/shared/rules/index.js";
import { computeFeatures, FEATURE_NAMES } from "../worker/src/shared/features.js";

async function main() {
  const { values } = parseArgs({
    options: {
      seed: { type: "string", default: "1000" },
      accounts: { type: "string", default: "200" },
      duration: { type: "string", default: "21600" },
      warmup: { type: "string", default: "120" },
      out: { type: "string", default: "ml/out" },
    },
    strict: true,
  });

  const seed = Number(values.seed);
  const accounts = Number(values.accounts);
  const duration = Number(values.duration);
  const warmup = Number(values.warmup);
  const outDir = resolve(values.out);
  const tmpRunsDir = join(outDir, "_sim_tmp");

  mkdirSync(outDir, { recursive: true });
  rmSync(tmpRunsDir, { recursive: true, force: true });

  const simRes = await runSimulation({
    target: "",
    scenario: "mixed",
    seed,
    accounts,
    duration,
    warmup,
    concurrency: 1,
    inlineEnabled: true,
    site: "edge",
    dryRun: true,
    out: tmpRunsDir,
  });

  const txsRaw = readFileSync(join(simRes.outDir, "txs.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
  const truthRows = readFileSync(join(simRes.outDir, "truth.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
  const truthById = new Map(truthRows.map((r) => [r.txId, r]));

  // Sắp xếp đúng thứ tự chuẩn (ts, txId) giống 3 tầng
  txsRaw.sort(compareTx);

  const states = new Map();
  const outPath = join(outDir, "dataset.jsonl");
  const ws = createWriteStream(outPath, { encoding: "utf8" });

  let total = 0;
  let fraud = 0;
  let skippedWarmup = 0;
  const byScenario = {};

  for (const tx of txsRaw) {
    const state = states.get(tx.accountId) ?? emptyState();
    const truth = truthById.get(tx.txId);
    const features = computeFeatures(state, tx);
    states.set(tx.accountId, update(state, tx, DEFAULT_CONFIG));

    if (truth.scenario === "warmup") {
      skippedWarmup++;
      continue;
    }

    const y = truth.label === "fraud" ? 1 : 0;
    total++;
    if (y === 1) fraud++;
    byScenario[truth.scenario] = (byScenario[truth.scenario] ?? 0) + 1;

    ws.write(
      JSON.stringify({
        txId: tx.txId,
        accountId: tx.accountId,
        label: y,
        scenario: truth.scenario,
        caseId: truth.caseId,
        features,
      }) + "\n",
    );
  }

  await new Promise((res, rej) => {
    ws.end();
    ws.on("finish", res);
    ws.on("error", rej);
  });

  rmSync(tmpRunsDir, { recursive: true, force: true });

  console.log(`Dataset written -> ${outPath}`);
  console.log(`Features (${FEATURE_NAMES.length}): ${FEATURE_NAMES.join(", ")}`);
  console.log(`Rows: ${total} (fraud=${fraud}, normal=${total - fraud}, warmup_skipped=${skippedWarmup})`);
  console.log(`By scenario: ${JSON.stringify(byScenario)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`Error: ${err?.message ?? err}`);
    process.exit(1);
  });
}
