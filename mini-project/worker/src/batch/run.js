// Job batch: cron (hoặc POST /batch) quét lại D1 theo cửa sổ thời gian.
// Cửa sổ nối tiếp lần chạy trước để không bỏ sót; cạnh phải lùi BATCH_LAG_MS (watermark) để chờ
// các giao dịch còn nằm trong Queue kịp vào D1.
import { parseConfig } from "../shared/rules/index.js";
import { loadModel } from "../shared/model/index.js";
import { replay } from "./replay.js";
import { insertAlerts } from "../pipeline/store.js";
import { notifyAlerts, notifySummary } from "../pipeline/notify.js";

const HISTORY_MS = 24 * 3600 * 1000;

export async function runBatch(env, ctx, { trigger = "cron", windowMin } = {}) {
  const cfg = parseConfig(env);
  const model = loadModel(env);
  const startedAt = Date.now();
  const lag = Number(env.BATCH_LAG_MS ?? 10000);
  const winMs = Number(windowMin ?? env.BATCH_WINDOW_MIN ?? 5) * 60000;
  const windowEnd = startedAt - lag;
  const last = await env.DB.prepare("SELECT MAX(window_end) AS w FROM batch_runs").first();
  let windowStart = windowEnd - winMs;
  // Nối tiếp cửa sổ trước nếu không quá xa (cron trễ vài giây thì vẫn không hở).
  if (windowMin === undefined && last?.w && windowEnd - last.w < 3 * winMs) windowStart = Math.min(windowStart, last.w);

  const { results: rows } = await env.DB.prepare(
    `SELECT tx_id, run_id, account_id, amount, device_id, received_at FROM transactions
     WHERE received_at >= ?1 AND received_at < ?2 ORDER BY received_at, tx_id`,
  ).bind(windowStart - HISTORY_MS, windowEnd).all();

  const hits = replay(rows, cfg, { windowStart, windowEnd }, model);
  const detectedAt = Date.now();
  const alerts = hits.flatMap(({ row, hits }) => hits.map((h) => ({
    txId: row.tx_id, runId: row.run_id, accountId: row.account_id, tier: "batch", rule: h.rule, detail: h.detail,
    amount: row.amount, txReceivedAt: row.received_at, detectedAt,
  })));
  const fresh = [];
  for (let i = 0; i < alerts.length; i += 50) fresh.push(...(await insertAlerts(env.DB, alerts.slice(i, i + 50))));
  const scanned = rows.filter((r) => r.received_at >= windowStart).length;
  const finishedAt = Date.now();
  await env.DB.prepare(
    `INSERT INTO batch_runs (trigger, window_start, window_end, started_at, finished_at, tx_scanned, alerts_new)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
  ).bind(trigger, windowStart, windowEnd, startedAt, finishedAt, scanned, fresh.length).run();

  const summary = { trigger, windowStart, windowEnd, txScanned: scanned, historyRows: rows.length, alertsNew: fresh.length, ms: finishedAt - startedAt };
  console.log(JSON.stringify({ batch: summary }));
  const work = (async () => {
    await notifyAlerts(env, fresh);
    if (trigger === "cron" || fresh.length) {
      await notifySummary(env, `🕐 <b>BATCH</b> (${trigger}) quét ${scanned} giao dịch trong ${Math.round((windowEnd - windowStart) / 60000)} phút, ${fresh.length} cảnh báo mới, chạy ${finishedAt - startedAt} ms`);
    }
  })();
  if (ctx?.waitUntil) ctx.waitUntil(work);
  else await work;
  return summary;
}
