import { json, quantile, NOT_PROBE } from "./common.js";
import { notifyConfigured } from "../pipeline/notify.js";

const TIERS = ["edge", "stream", "batch"];
const ALLOWED_WINDOWS = new Set([15, 60, 1440]);

// Lọc bỏ tài khoản traffic nền từ simulator / benchmark khi bật chế độ "Ẩn traffic nền" (?hideBg=1)
const NOT_BG_TX =
  "(account_id NOT LIKE 'dm%-c%-a%' AND account_id NOT LIKE '%-acc-%' AND account_id NOT LIKE 'smoke-%' AND account_id NOT LIKE 'cc-%' AND account_id NOT LIKE 'ic-%' AND account_id NOT LIKE 'gp-%')";
const NOT_BG_ALERT =
  "(a.account_id NOT LIKE 'dm%-c%-a%' AND a.account_id NOT LIKE '%-acc-%' AND a.account_id NOT LIKE 'smoke-%' AND a.account_id NOT LIKE 'cc-%' AND a.account_id NOT LIKE 'ic-%' AND a.account_id NOT LIKE 'gp-%')";

export async function handleStats(request, env) {
  const now = Date.now();
  const url = new URL(request.url);
  const rawWin = Number(url.searchParams.get("windowMin") ?? 15);
  const windowMin = ALLOWED_WINDOWS.has(rawWin) ? rawWin : 15;
  const windowMs = windowMin * 60_000;
  const sinceMs = now - windowMs;
  const hideBg = url.searchParams.get("hideBg") === "1";

  const txFilter = hideBg ? `${NOT_PROBE} AND ${NOT_BG_TX}` : NOT_PROBE;
  const alertFilter = hideBg ? `${NOT_PROBE} AND ${NOT_BG_TX}` : NOT_PROBE;
  const alertAliasFilter = hideBg ? `(a.run_id IS NULL OR a.run_id NOT LIKE 'probe-%') AND ${NOT_BG_ALERT}` : `(a.run_id IS NULL OR a.run_id NOT LIKE 'probe-%')`;

  const bucketCount = 12;
  const bucketMs = Math.max(1000, Math.floor(windowMs / bucketCount));

  const db = env.DB;
  const q = (sql, ...args) => db.prepare(sql).bind(...args);

  const [
    total,
    last60,
    decisions,
    via,
    byRule,
    ttdRows,
    lastBatch,
    recentAlertRows,
    lagRows,
    notified,
    feed,
    txList,
    seriesRows,
  ] = await db.batch([
    q(`SELECT COUNT(*) AS n FROM transactions WHERE received_at >= ?1 AND ${txFilter}`, sinceMs),
    q(`SELECT COUNT(*) AS n FROM transactions WHERE received_at > ?1 AND ${txFilter}`, now - 60_000),
    q(`SELECT inline_decision AS k, COUNT(*) AS n FROM transactions WHERE received_at >= ?1 AND ${txFilter} GROUP BY 1`, sinceMs),
    q(`SELECT via AS k, COUNT(*) AS n FROM transactions WHERE received_at >= ?1 AND ${txFilter} GROUP BY 1`, sinceMs),
    q(`SELECT tier, rule, COUNT(*) AS n FROM alerts WHERE detected_at >= ?1 AND ${alertFilter} GROUP BY tier, rule`, sinceMs),
    q(
      `SELECT tier, MIN(detected_at) - tx_received_at AS ttd FROM alerts WHERE detected_at >= ?1 AND ${alertFilter}
       GROUP BY tx_id, tier LIMIT 3000`,
      sinceMs,
    ),
    q(`SELECT * FROM batch_runs ORDER BY id DESC LIMIT 1`),
    q(
      `SELECT a.tx_id, a.account_id, a.amount, a.tx_received_at, a.tier, a.rule, a.detail, a.detected_at,
              t.to_account, t.device_id, t.colo, t.site, t.inline_decision, t.inline_score, t.via
       FROM alerts a
       JOIN (
         SELECT tx_id FROM alerts
         WHERE detected_at >= ?1 AND ${alertFilter}
         GROUP BY tx_id ORDER BY MAX(tx_received_at) DESC LIMIT 80
       ) sel ON a.tx_id = sel.tx_id
       LEFT JOIN transactions t ON t.tx_id = a.tx_id
       WHERE ${alertAliasFilter}`,
      sinceMs,
    ),
    q(`SELECT stored_at - received_at AS lag FROM transactions WHERE via = 'queue' AND received_at >= ?1 AND ${txFilter} ORDER BY received_at DESC LIMIT 50`, sinceMs),
    q(`SELECT COUNT(*) AS n FROM alerts WHERE notified_at IS NOT NULL AND detected_at >= ?1`, sinceMs),
    q(
      `SELECT tx_id, account_id, tier, rule, detail, amount, tx_received_at, detected_at, notified_at FROM alerts
       WHERE detected_at >= ?1 AND ${alertFilter} ORDER BY detected_at DESC, id DESC LIMIT 20`,
      sinceMs,
    ),
    q(
      `SELECT tx_id, account_id, to_account, amount, device_id, received_at, colo, site, inline_decision, inline_score, via
       FROM transactions WHERE received_at >= ?1 AND ${txFilter} ORDER BY received_at DESC LIMIT 60`,
      sinceMs,
    ),
    q(
      `SELECT CAST((detected_at - ?1) / ?2 AS INTEGER) AS b, tier, COUNT(*) AS n
       FROM alerts WHERE detected_at >= ?1 AND ${alertFilter}
       GROUP BY b, tier`,
      sinceMs,
      bucketMs,
    ),
  ]);

  const kv = (r) => Object.fromEntries(r.results.map((x) => [x.k, x.n]));
  const tiers = {};
  for (const t of TIERS) {
    const ttd = ttdRows.results.filter((r) => r.tier === t).map((r) => r.ttd);
    const rules = Object.fromEntries(byRule.results.filter((r) => r.tier === t).map((r) => [r.rule, r.n]));
    tiers[t] = {
      alerts: Object.values(rules).reduce((a, b) => a + b, 0),
      rules,
      ttdMedianMs: quantile(ttd, 0.5),
      ttdP95Ms: quantile(ttd, 0.95),
      n: ttd.length,
    };
  }

  // Gom alert theo tx_id kèm đầy đủ chi tiết cho bảng và panel phải
  const cases = new Map();
  for (const r of recentAlertRows.results) {
    if (!cases.has(r.tx_id)) {
      cases.set(r.tx_id, {
        txId: r.tx_id,
        accountId: r.account_id,
        toAccount: r.to_account ?? null,
        amount: r.amount,
        receivedAt: r.tx_received_at,
        deviceId: r.device_id ?? null,
        colo: r.colo ?? null,
        site: r.site ?? "edge",
        decision: r.inline_decision ?? "flag",
        score: r.inline_score ?? null,
        via: r.via ?? "queue",
        rules: new Set(),
        hits: new Map(),
        ttd: {},
        detectedAt: {},
      });
    }
    const c = cases.get(r.tx_id);
    const ttdVal = r.detected_at - r.tx_received_at;
    if (c.ttd[r.tier] == null || ttdVal < c.ttd[r.tier]) {
      c.ttd[r.tier] = ttdVal;
      c.detectedAt[r.tier] = r.detected_at;
    }
    c.rules.add(r.rule);
    if (!c.hits.has(r.rule)) {
      c.hits.set(r.rule, { rule: r.rule, detail: JSON.parse(r.detail ?? "null") });
    }
  }
  const recent = [...cases.values()]
    .sort((a, b) => b.receivedAt - a.receivedAt)
    .map((c) => ({
      ...c,
      rules: [...c.rules],
      hits: [...c.hits.values()],
    }));

  // Chuỗi thời gian số cảnh báo theo tầng (12 khoảng đều nhau)
  const series = Array.from({ length: bucketCount }, (_, i) => ({
    startAt: sinceMs + i * bucketMs,
    endAt: sinceMs + (i + 1) * bucketMs,
    edge: 0,
    stream: 0,
    batch: 0,
  }));
  for (const row of seriesRows.results) {
    const idx = Math.min(bucketCount - 1, Math.max(0, Number(row.b)));
    if (TIERS.includes(row.tier)) series[idx][row.tier] += row.n;
  }

  const cronMin = Number(env.BATCH_WINDOW_MIN ?? 5);
  const nextCronAt = Math.ceil((now + 1) / (cronMin * 60_000)) * cronMin * 60_000;
  return json({
    now,
    windowMin,
    hideBg,
    txTotal: total.results[0].n,
    tps: Math.round((last60.results[0].n / 60) * 10) / 10,
    decisions: kv(decisions),
    via: kv(via),
    tiers,
    batch: { last: lastBatch.results[0] ?? null, nextCronAt, cronMin },
    recent,
    transactions: txList.results,
    series,
    feed: feed.results.map((a) => ({ ...a, detail: JSON.parse(a.detail ?? "null") })),
    pipelineLagMs: quantile(lagRows.results.map((r) => r.lag), 0.5),
    notify: { configured: notifyConfigured(env), sent: notified.results[0].n },
  });
}
