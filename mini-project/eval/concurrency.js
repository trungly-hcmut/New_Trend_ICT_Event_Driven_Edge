#!/usr/bin/env node
// Kiểm tra tính nguyên tử (concurrency) và chống trùng (idempotency) của Durable Object AccountState.
// Cách chạy: node eval/concurrency.js --target <URL> --key <KEY> [--out results]
import { parseArgs } from "node:util";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

async function sendTx(target, tx) {
  const t0 = Date.now();
  const res = await fetch(`${target}/tx`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(tx),
  });
  const body = await res.json().catch(() => null);
  return { txId: tx.txId, status: res.status, rttMs: Date.now() - t0, body };
}

async function getState(target, key, accountId) {
  const res = await fetch(`${target}/account/${encodeURIComponent(accountId)}/state`, {
    headers: { "x-admin-key": key },
  });
  if (!res.ok) throw new Error(`GET /account/${accountId}/state failed: HTTP ${res.status}`);
  return res.json();
}

async function main() {
  const { values } = parseArgs({
    options: {
      target: { type: "string" },
      key: { type: "string" },
      out: { type: "string", default: "results" },
    },
    strict: true,
  });

  const target = values.target?.replace(/\/+$/, "");
  const key = values.key;
  if (!target || !key) {
    console.error("Usage: node eval/concurrency.js --target <URL> --key <KEY> [--out results]");
    process.exit(2);
  }

  const stamp = Date.now();
  const accountId = `cc-${stamp}`;
  const runId = `cc-${stamp}`;

  const txs = Array.from({ length: 20 }, (_, idx) => ({
    txId: `${runId}:${String(idx + 1).padStart(6, "0")}`,
    runId,
    accountId,
    toAccount: "cc-merchant",
    amount: 100_000,
    deviceId: "cc-dev-1",
    sentAt: Date.now(),
  }));

  // Khởi tạo DO trống (txCount=0) trước khi bắn 20 request song song để tránh nhiễu cold-start DO (DO_TIMEOUT_MS=2000ms).
  await getState(target, key, accountId);
  console.log(`Sending 20 concurrent POST /tx for ${accountId} -> ${target}`);
  const burstRes = await Promise.all(txs.map((tx) => sendTx(target, tx)));
  const stateAfterBurst = await getState(target, key, accountId);

  const counts = {};
  for (const r of burstRes) {
    const d = r.body?.decision ?? `http_${r.status}`;
    counts[d] = (counts[d] ?? 0) + 1;
  }
  const flaggedOrBlocked = (counts.flag ?? 0) + (counts.block ?? 0);
  const allOk = burstRes.every((r) => r.status === 200 && r.body?.ok === true);
  const txCountAfterBurst = stateAfterBurst?.state?.txCount ?? null;

  // Gửi lại 5 txId cũ để kiểm tra chống trùng (via = "duplicate", txCount giữ nguyên 20)
  console.log("Replaying 5 existing txIds to verify idempotency...");
  const replayRes = await Promise.all(txs.slice(0, 5).map((tx) => sendTx(target, tx)));
  const stateAfterReplay = await getState(target, key, accountId);
  const dupCount = replayRes.filter((r) => r.status === 200 && r.body?.via === "duplicate").length;
  const txCountAfterReplay = stateAfterReplay?.state?.txCount ?? null;

  const checks = [
    { name: "20 request song song đều trả HTTP 200", expected: "20/20", actual: `${burstRes.filter((r) => r.status === 200).length}/20`, pass: allOk },
    { name: "txCount trong DO sau 20 request song song", expected: "20", actual: String(txCountAfterBurst), pass: txCountAfterBurst === 20 },
    { name: "Số giao dịch bị flag/block (giao dịch 6..20)", expected: "15", actual: String(flaggedOrBlocked), pass: flaggedOrBlocked === 15 },
    { name: "Gửi lại 5 txId cũ trả via=duplicate", expected: "5/5", actual: `${dupCount}/5`, pass: dupCount === 5 },
    { name: "txCount giữ nguyên sau khi gửi lại 5 txId cũ", expected: "20", actual: String(txCountAfterReplay), pass: txCountAfterReplay === 20 },
  ];

  const allPass = checks.every((c) => c.pass);
  const outDir = resolve(values.out);
  mkdirSync(outDir, { recursive: true });

  const md = [
    "# Kết quả kiểm thử đồng thời và chống trùng (Durable Object)",
    "",
    `- **Target:** \`${target}\` · **Tài khoản thử:** \`${accountId}\` · **Ngày:** ${new Date().toISOString().slice(0, 10)}`,
    `- **Phân bố quyết định trong 20 request song song:** \`${JSON.stringify(counts)}\``,
    `- **Bộ nhớ chống trùng (\`seen\`) sau lượt thử:** ${stateAfterReplay?.seen ?? "?"} giao dịch`,
    "",
    "| Kiểm tra | Kỳ vọng | Thực tế | Kết quả |",
    "|---|---:|---:|---|",
    ...checks.map((c) => `| ${c.name} | ${c.expected} | ${c.actual} | **${c.pass ? "PASS" : "FAIL"}** |`),
    "",
    `Kết luận: **${allPass ? "PASS" : "FAIL"}** — input gate của Durable Object xử lý tuần tự nguyên tử 20 yêu cầu song song trên cùng tài khoản, không bị race condition hay đếm trùng khi gửi lại \`txId\`.`,
    "",
  ].join("\n");

  writeFileSync(join(outDir, "concurrency.md"), md);
  console.log(md);
  process.exit(allPass ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`Error: ${err?.message ?? err}`);
    process.exit(1);
  });
}
