// Gửi giao dịch thật tới Worker theo đúng lịch offsetMs với giới hạn concurrency.
// Không bao giờ gửi nhãn (label/scenario/caseId) lên Worker.
import { setTimeout as sleep } from "node:timers/promises";

const ANSI = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  allow: "\x1b[32m",
  flag: "\x1b[33m",
  block: "\x1b[31m",
  skipped: "\x1b[36m",
  degraded: "\x1b[35m",
  err: "\x1b[31m",
};

function fmtTime(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function fmtVnd(amount) {
  return Number(amount).toLocaleString("vi-VN") + "₫";
}

export function formatTxLine(e, rec) {
  const dec = rec.decision ?? (rec.status === 0 ? "ERR" : `HTTP${rec.status}`);
  const color = ANSI[rec.decision] ?? ANSI.err;
  const rtt = rec.respAt - rec.sentAt;
  const time = `${ANSI.dim}${fmtTime(rec.sentAt)}${ANSI.reset}`;
  const acc = e.accountId.padEnd(16);
  const amt = fmtVnd(e.amount).padStart(13);
  const label = `${color}${String(dec).toUpperCase().padEnd(8)}${ANSI.reset}`;
  return `${time}  ${acc}  ${amt}  ${label}  ${String(rtt).padStart(4)}ms`;
}

export function buildTxUrl(target, { inlineEnabled = true, site = "edge" } = {}) {
  const params = new URLSearchParams();
  if (!inlineEnabled) params.set("inline", "0");
  if (site === "central") params.set("site", "central");
  const qs = params.toString();
  return `${target.replace(/\/+$/, "")}/tx${qs ? "?" + qs : ""}`;
}

export async function sendOne(url, runId, e) {
  const sentAt = Date.now();
  const payload = {
    txId: e.txId,
    runId,
    accountId: e.accountId,
    toAccount: e.toAccount,
    amount: e.amount,
    deviceId: e.deviceId,
    sentAt,
  };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    const respAt = Date.now();
    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return {
      txId: e.txId,
      sentAt,
      respAt,
      status: res.status,
      decision: body?.decision ?? null,
      via: body?.via ?? null,
    };
  } catch {
    return {
      txId: e.txId,
      sentAt,
      respAt: Date.now(),
      status: 0,
      decision: null,
      via: null,
    };
  }
}

// Phát toàn bộ danh sách scheduled (đã sắp theo offsetMs) theo thời gian thực với pool concurrency.
export async function dispatchSchedule(scheduled, { target, runId, inlineEnabled, site, concurrency = 10, quiet = false, startMs = Date.now() }) {
  const url = buildTxUrl(target, { inlineEnabled, site });
  const results = new Array(scheduled.length);
  const inFlight = new Set();

  let baseStart = startMs;
  let prevOffset = 0;
  let prevWall = Date.now();

  for (let i = 0; i < scheduled.length; i++) {
    const e = scheduled[i];
    // Nếu máy ngủ (macOS idle sleep) làm đồng hồ nhảy cóc, dịch baseStart để không xả dồn giao dịch gây velocity giả.
    const nowWall = Date.now();
    const expectedDelta = Math.max(0, e.offsetMs - prevOffset);
    if (nowWall - prevWall > expectedDelta + 5_000) {
      baseStart += (nowWall - prevWall) - expectedDelta;
    }
    const waitMs = baseStart + e.offsetMs - Date.now();
    if (waitMs > 0) await sleep(waitMs);
    prevOffset = e.offsetMs;
    prevWall = Date.now();

    while (inFlight.size >= concurrency) {
      await Promise.race(inFlight);
    }

    const idx = i;
    const p = sendOne(url, runId, e).then((rec) => {
      results[idx] = rec;
      if (!quiet) console.log(formatTxLine(e, rec));
    }).finally(() => {
      inFlight.delete(p);
    });
    inFlight.add(p);
  }

  await Promise.all(inFlight);
  return results;
}
