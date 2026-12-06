#!/usr/bin/env node
// Smoke test 3 tầng (edge, stream, batch) cho bản local và bản deploy.
// Cách chạy: node eval/smoke.js --target <URL> --key <ADMIN_KEY>
import { parseArgs } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";

const { values: args } = parseArgs({
  options: {
    target: { type: "string" },
    key: { type: "string" },
  },
  strict: true,
});

const target = args.target?.replace(/\/+$/, "");
const key = args.key;

if (!target || !key) {
  console.error("Usage: node eval/smoke.js --target <URL> --key <ADMIN_KEY>");
  process.exit(2);
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }
  return { status: res.status, ok: res.ok, body };
}

async function main() {
  const stamp = Date.now();
  const accountId = `smoke-${stamp}`;
  const runId = `smoke-${stamp}`;

  console.log(`Target: ${target}`);
  console.log(`Run/Account: ${runId}`);

  // 0. Kiểm tra /health
  const health = await fetchJson(`${target}/health`);
  if (!health.ok || health.body?.ok !== true) {
    console.error(`FAIL  health: status=${health.status} body=${JSON.stringify(health.body)}`);
    process.exit(1);
  }

  // 1. Tầng edge: gửi 7 giao dịch dồn dập vào cùng tài khoản mới
  const txResults = [];
  for (let i = 1; i <= 7; i++) {
    const txId = `${runId}:${String(i).padStart(6, "0")}`;
    const t0 = Date.now();
    const r = await fetchJson(`${target}/tx`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        txId,
        runId,
        accountId,
        toAccount: "smoke-merchant",
        amount: 100000,
        deviceId: "smoke-dev-1",
        sentAt: t0,
      }),
    });
    const rttMs = Date.now() - t0;
    txResults.push({ i, txId, status: r.status, body: r.body, rttMs });
  }
  const burstDoneAt = Date.now();

  const allOk = txResults.every((r) => r.status === 200 && r.body?.ok === true);
  const tx6 = txResults[5];
  const tx6Hits = tx6?.body?.hits?.map((h) => h.rule) ?? [];
  const edgePass = allOk && tx6?.body?.decision === "flag" && tx6Hits.includes("velocity");

  console.log(
    `${edgePass ? "PASS" : "FAIL"}  edge: tx6 decision=${tx6?.body?.decision} hits=[${tx6Hits.join(",")}] via=${tx6?.body?.via} colo=${tx6?.body?.colo} rtt=${tx6?.rttMs}ms (all7Ok=${allOk})`,
  );

  // 2. Tầng stream: chờ tối đa 15 s cho alert stream của runId
  const streamDeadline = burstDoneAt + 15000;
  let streamAlert = null;
  let lastAlerts = [];
  while (Date.now() < streamDeadline) {
    const r = await fetchJson(`${target}/alerts?runId=${encodeURIComponent(runId)}&limit=50`);
    if (r.ok && Array.isArray(r.body?.alerts)) {
      lastAlerts = r.body.alerts;
      streamAlert = lastAlerts.find((a) => a.tier === "stream" && a.tx_id === tx6.txId)
        ?? lastAlerts.find((a) => a.tier === "stream");
      if (streamAlert) break;
    }
    await sleep(500);
  }
  const streamPass = Boolean(streamAlert);
  const streamTtd = streamAlert ? streamAlert.detected_at - streamAlert.tx_received_at : null;
  console.log(
    `${streamPass ? "PASS" : "FAIL"}  stream: ${
      streamPass
        ? `tx=${streamAlert.tx_id} rule=${streamAlert.rule} ttd=${streamTtd}ms`
        : `no stream alert within 15s (seen alerts=${lastAlerts.length})`
    }`,
  );

  // 3. Tầng batch: đợi ít nhất 12 s kể từ sau burst (vượt watermark BATCH_LAG_MS=10s) rồi gọi POST /batch?windowMin=10
  const waitMs = burstDoneAt + 12000 - Date.now();
  if (waitMs > 0) await sleep(waitMs);

  const batchRes = await fetchJson(`${target}/batch?windowMin=10`, {
    method: "POST",
    headers: { "x-admin-key": key },
  });
  let batchAlert = null;
  if (batchRes.ok && batchRes.body?.ok === true) {
    const r = await fetchJson(`${target}/alerts?runId=${encodeURIComponent(runId)}&limit=50`);
    if (r.ok && Array.isArray(r.body?.alerts)) {
      lastAlerts = r.body.alerts;
      batchAlert = lastAlerts.find((a) => a.tier === "batch" && a.tx_id === tx6.txId)
        ?? lastAlerts.find((a) => a.tier === "batch");
    }
  }
  const batchPass = Boolean(batchRes.ok && batchRes.body?.ok === true && batchAlert);
  const batchTtd = batchAlert ? batchAlert.detected_at - batchAlert.tx_received_at : null;
  console.log(
    `${batchPass ? "PASS" : "FAIL"}  batch: ${
      batchPass
        ? `tx=${batchAlert.tx_id} rule=${batchAlert.rule} ttd=${batchTtd}ms scanned=${batchRes.body.txScanned} alertsNew=${batchRes.body.alertsNew}`
        : `status=${batchRes.status} body=${JSON.stringify(batchRes.body)}`
    }`,
  );

  const ok = edgePass && streamPass && batchPass;
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.error(`FAIL  error: ${err?.message ?? err}`);
  process.exit(1);
});
