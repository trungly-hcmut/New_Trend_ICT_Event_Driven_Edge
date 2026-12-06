// Gửi cảnh báo qua Telegram. Thiếu TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID thì bỏ qua (notified_at = null).
// Mỗi tài khoản tối đa 1 tin / NOTIFY_GROUP_MS (bảng notify_state), vì group Telegram giới hạn ~20 tin/phút.
const TIER_LABEL = { edge: "⚡ EDGE", stream: "🌊 STREAM", batch: "🕐 BATCH" };
const RULE_LABEL = {
  velocity: "giao dịch dồn dập",
  amount_spike: "số tiền bất thường",
  new_device: "thiết bị lạ",
  ml_score: "mô hình bất thường",
};
const vnd = (n) => (n == null ? "?" : Number(n).toLocaleString("vi-VN") + " ₫");

export function notifyConfigured(env) {
  return Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
}

function tiersEnabled(env) {
  return new Set(String(env.NOTIFY_TIERS ?? "edge,stream,batch").split(",").map((s) => s.trim()));
}

async function send(env, text) {
  if (Math.random() < Number(env.FAULT_NOTIFY_FAIL_RATE ?? 0)) throw new Error("fault_injected");
  const url = `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`;
  const body = JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, parse_mode: "HTML", disable_web_page_preview: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body });
    if (r.ok) return Date.now();
    if (r.status === 429 && attempt === 0) {
      const wait = Math.min(Number((await r.json().catch(() => ({})))?.parameters?.retry_after ?? 1), 10);
      await new Promise((res) => setTimeout(res, wait * 1000));
      continue;
    }
    throw new Error("telegram_" + r.status);
  }
  throw new Error("telegram_retry_failed");
}

export function formatMessage(accountId, alerts) {
  const a0 = alerts[0];
  const rules = [...new Set(alerts.map((a) => RULE_LABEL[a.rule] ?? a.rule))].join(", ");
  const lag = a0.detectedAt - a0.txReceivedAt;
  return [
    `<b>${TIER_LABEL[a0.tier] ?? a0.tier}</b> · tài khoản <code>${accountId}</code>`,
    `Luật: ${rules}`,
    `Số tiền: ${vnd(a0.amount)}`,
    `Phát hiện sau: ${lag < 1000 ? lag + " ms" : (lag / 1000).toFixed(1) + " s"} kể từ lúc nhận giao dịch`,
    `<code>${a0.txId}</code>`,
  ].join("\n");
}

// alerts: các alert VỪA được chèn mới (đã lọc trùng bằng UNIQUE(tx_id, tier, rule)).
export async function notifyAlerts(env, alerts) {
  if (!notifyConfigured(env) || !alerts.length) return;
  const tiers = tiersEnabled(env);
  const groupMs = Number(env.NOTIFY_GROUP_MS ?? 60000);
  const byKey = new Map();
  for (const a of alerts) {
    if (!tiers.has(a.tier) || String(a.runId ?? "").startsWith("probe-")) continue;
    const key = a.accountId + "|" + a.tier;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(a);
  }
  for (const [key, group] of byKey) {
    const [accountId, tier] = key.split("|");
    const stateKey = accountId + ":" + tier;
    const now = Date.now();
    // Giành quyền gửi: chỉ cập nhật được khi lần gửi trước đã quá groupMs (một câu lệnh, không race).
    const claim = await env.DB.prepare(
      `INSERT INTO notify_state (account_id, last_sent_at) VALUES (?1, ?2)
       ON CONFLICT(account_id) DO UPDATE SET last_sent_at = excluded.last_sent_at
       WHERE excluded.last_sent_at - notify_state.last_sent_at >= ?3`,
    ).bind(stateKey, now, groupMs).run();
    if (claim.meta.changes !== 1) continue; // đã gửi gần đây → gom, không gửi thêm
    try {
      const sentAt = await send(env, formatMessage(accountId, group));
      await env.DB.batch(group.map((a) =>
        env.DB.prepare("UPDATE alerts SET notified_at = ?1 WHERE tx_id = ?2 AND tier = ?3 AND rule = ?4")
          .bind(sentAt, a.txId, a.tier, a.rule)));
    } catch (err) {
      // Trả lại quyền gửi để lần sau thử lại; alert vẫn nằm trong D1 và trên dashboard.
      await env.DB.prepare("UPDATE notify_state SET last_sent_at = 0 WHERE account_id = ?1 AND last_sent_at = ?2").bind(stateKey, now).run();
      console.log(JSON.stringify({ warn: "notify_failed", accountId, tier, error: String(err?.message ?? err) }));
    }
  }
}

export async function notifySummary(env, text) {
  if (!notifyConfigured(env)) return;
  try {
    await send(env, text);
  } catch (err) {
    console.log(JSON.stringify({ warn: "notify_summary_failed", error: String(err?.message ?? err) }));
  }
}
