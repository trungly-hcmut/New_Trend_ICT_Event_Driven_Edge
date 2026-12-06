// Câu lệnh D1 dùng chung cho consumer, đường fallback của edge và batch.
export function insertTxStmt(db, e, storedAt) {
  return db
    .prepare(
      `INSERT OR IGNORE INTO transactions
       (tx_id, run_id, account_id, to_account, amount, device_id, sent_at, received_at, country, colo, asn,
        site, inline_decision, inline_score, via, stored_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)`,
    )
    .bind(
      e.txId, e.runId ?? null, e.accountId, e.toAccount, e.amount, e.deviceId, e.sentAt ?? null, e.receivedAt,
      e.country ?? null, e.colo ?? null, e.asn ?? null, e.site ?? "edge", e.inlineDecision,
      e.inline?.score ?? null, e.via ?? "queue", storedAt,
    );
}

// alert: { txId, runId, accountId, tier, rule, detail, amount, txReceivedAt, detectedAt }
export function insertAlertStmt(db, a) {
  return db
    .prepare(
      `INSERT OR IGNORE INTO alerts (tx_id, run_id, account_id, tier, rule, detail, amount, tx_received_at, detected_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
    )
    .bind(a.txId, a.runId ?? null, a.accountId, a.tier, a.rule, JSON.stringify(a.detail ?? null), a.amount ?? null,
      a.txReceivedAt, a.detectedAt);
}

export function edgeAlerts(e) {
  if (!e.inline?.hits?.length) return [];
  return e.inline.hits.map((h) => ({
    txId: e.txId, runId: e.runId, accountId: e.accountId, tier: "edge", rule: h.rule, detail: h.detail,
    amount: e.amount, txReceivedAt: e.receivedAt, detectedAt: e.inline.decidedAt,
  }));
}

// Chạy các câu INSERT alert trong một batch, trả lại đúng những alert vừa được chèn mới (để chỉ thông báo một lần).
export async function insertAlerts(db, alerts) {
  if (!alerts.length) return [];
  const res = await db.batch(alerts.map((a) => insertAlertStmt(db, a)));
  return alerts.filter((_, i) => res[i].meta.changes === 1);
}
