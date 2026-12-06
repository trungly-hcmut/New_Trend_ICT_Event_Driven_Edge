import { json, quantile, NOT_PROBE } from "./common.js";
import { notifyConfigured } from "../pipeline/notify.js";

const TIERS = ["edge", "stream", "batch"];

export async function handleStats(request, env) {
  const now = Date.now();
  const db = env.DB;
  const q = (sql, ...args) => db.prepare(sql).bind(...args);
  const [total, last60, decisions, via, byRule, ttdRows, lastBatch, recentTx, lagRows, notified, feed] = await db.batch([
    q(`SELECT COUNT(*) AS n FROM transactions WHERE ${NOT_PROBE}`),
    q(`SELECT COUNT(*) AS n FROM transactions WHERE received_at > ?1 AND ${NOT_PROBE}`, now - 60000),
    q(`SELECT inline_decision AS k, COUNT(*) AS n FROM transactions WHERE ${NOT_PROBE} GROUP BY 1`),
    q(`SELECT via AS k, COUNT(*) AS n FROM transactions WHERE ${NOT_PROBE} GROUP BY 1`),
    q(`SELECT tier, rule, COUNT(*) AS n FROM alerts WHERE ${NOT_PROBE} GROUP BY tier, rule`),
    q(`SELECT tier, MIN(detected_at) - tx_received_at AS ttd FROM alerts WHERE detected_at > ?1 AND ${NOT_PROBE}
       GROUP BY tx_id, tier LIMIT 3000`, now - 15 * 60000),
    q(`SELECT * FROM batch_runs ORDER BY id DESC LIMIT 1`),
    q(`SELECT a.tx_id, a.account_id, a.amount, a.tx_received_at, a.tier, MIN(a.detected_at) AS det,
              GROUP_CONCAT(DISTINCT a.rule) AS rules
       FROM alerts a JOIN (SELECT tx_id FROM alerts WHERE ${NOT_PROBE} GROUP BY tx_id ORDER BY MAX(tx_received_at) DESC LIMIT 8) t
         ON a.tx_id = t.tx_id GROUP BY a.tx_id, a.tier`),
    q(`SELECT stored_at - received_at AS lag FROM transactions WHERE via = 'queue' AND ${NOT_PROBE} ORDER BY received_at DESC LIMIT 50`),
    q(`SELECT COUNT(*) AS n FROM alerts WHERE notified_at IS NOT NULL`),
    q(`SELECT tx_id, account_id, tier, rule, detail, amount, tx_received_at, detected_at, notified_at FROM alerts
       WHERE ${NOT_PROBE} ORDER BY detected_at DESC, id DESC LIMIT 14`),
  ]);

  const kv = (r) => Object.fromEntries(r.results.map((x) => [x.k, x.n]));
  const tiers = {};
  for (const t of TIERS) {
    const ttd = ttdRows.results.filter((r) => r.tier === t).map((r) => r.ttd);
    const rules = Object.fromEntries(byRule.results.filter((r) => r.tier === t).map((r) => [r.rule, r.n]));
    tiers[t] = { alerts: Object.values(rules).reduce((a, b) => a + b, 0), rules, ttdMedianMs: quantile(ttd, 0.5), ttdP95Ms: quantile(ttd, 0.95), n: ttd.length };
  }

  const cases = new Map();
  for (const r of recentTx.results) {
    if (!cases.has(r.tx_id)) cases.set(r.tx_id, { txId: r.tx_id, accountId: r.account_id, amount: r.amount, receivedAt: r.tx_received_at, rules: new Set(), ttd: {} });
    const c = cases.get(r.tx_id);
    c.ttd[r.tier] = r.det - r.tx_received_at;
    for (const x of String(r.rules).split(",")) c.rules.add(x);
  }
  const recent = [...cases.values()].sort((a, b) => b.receivedAt - a.receivedAt).map((c) => ({ ...c, rules: [...c.rules] }));

  const cronMin = Number(env.BATCH_WINDOW_MIN ?? 5);
  const nextCronAt = Math.ceil((now + 1) / (cronMin * 60000)) * cronMin * 60000;
  return json({
    now,
    txTotal: total.results[0].n,
    tps: Math.round((last60.results[0].n / 60) * 10) / 10,
    decisions: kv(decisions),
    via: kv(via),
    tiers,
    batch: { last: lastBatch.results[0] ?? null, nextCronAt, cronMin },
    recent,
    feed: feed.results.map((a) => ({ ...a, detail: JSON.parse(a.detail ?? "null") })),
    pipelineLagMs: quantile(lagRows.results.map((r) => r.lag), 0.5),
    notify: { configured: notifyConfigured(env), sent: notified.results[0].n },
  });
}
