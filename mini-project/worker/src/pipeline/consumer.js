// Tầng stream: Queue consumer lưu giao dịch, ghi alert tầng edge (từ quyết định inline) và chạy lại luật trên D1.
import { parseConfig, compareTx } from "../shared/rules/index.js";
import { assess } from "../shared/assess.js";
import { loadModel } from "../shared/model/index.js";
import { insertTxStmt, edgeAlerts, insertAlerts } from "./store.js";
import { buildStateFromRows, historyStmts } from "./state.js";
import { notifyAlerts } from "./notify.js";

export async function handleQueue(batch, env, ctx) {
  const cfg = parseConfig(env);
  const model = loadModel(env);
  const events = batch.messages.map((m) => m.body).filter((e) => e && e.v === 1);
  if (!events.length) return;

  // 1. Lưu giao dịch (INSERT OR IGNORE: Queue giao ít nhất một lần nên phải chịu được bản trùng).
  const storedAt = Date.now();
  await env.DB.batch(events.map((e) => insertTxStmt(env.DB, e, storedAt)));

  // Tiêm lỗi: ném lỗi SAU khi đã ghi một phần để Queue giao lại cả lô (kiểm tra chống trùng).
  if (Math.random() < Number(env.FAULT_CONSUMER_FAIL_RATE ?? 0)) throw new Error("fault_injected_consumer");

  // 2. Alert tầng edge lấy từ quyết định inline đã có trong sự kiện.
  const alerts = events.flatMap(edgeAlerts);

  // 3. Tầng stream: theo thứ tự (receivedAt, txId), dựng state từ D1 rồi chạy cùng bộ luật.
  const ordered = [...events].sort((a, b) => compareTx({ ts: a.receivedAt, txId: a.txId }, { ts: b.receivedAt, txId: b.txId }));
  const stmts = ordered.flatMap((e) => historyStmts(env.DB, e.accountId, e.receivedAt, e.txId, cfg));
  const res = await env.DB.batch(stmts);
  const detectedAt = Date.now();
  ordered.forEach((e, i) => {
    const [recent, devices, count] = res.slice(i * 3, i * 3 + 3).map((r) => r.results);
    const state = buildStateFromRows(recent, devices, count[0].n, cfg);
    const { hits } = assess(state, { txId: e.txId, amount: e.amount, deviceId: e.deviceId, ts: e.receivedAt }, cfg, model);
    for (const h of hits) {
      alerts.push({
        txId: e.txId, runId: e.runId, accountId: e.accountId, tier: "stream", rule: h.rule, detail: h.detail,
        amount: e.amount, txReceivedAt: e.receivedAt, detectedAt,
      });
    }
  });

  const fresh = await insertAlerts(env.DB, alerts);
  if (fresh.length) ctx.waitUntil(notifyAlerts(env, fresh));
  console.log(JSON.stringify({ consumer: events.length, alertsNew: fresh.length, lagMs: storedAt - Math.min(...events.map((e) => e.receivedAt)) }));
}
