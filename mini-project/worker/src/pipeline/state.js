// Dựng state của một tài khoản từ các dòng D1 (tầng stream). Phải cho cùng kết quả với gọi update() tuần tự.
// recentRows: tối đa historySize dòng mới nhất, bất kỳ thứ tự; deviceRows: [{ device_id, last_ts }]; txCount: tổng số dòng.
export function buildStateFromRows(recentRows, deviceRows, txCount, cfg) {
  const recent = [...recentRows]
    .sort((a, b) => a.received_at - b.received_at || (a.tx_id < b.tx_id ? -1 : 1))
    .slice(-cfg.historySize)
    .map((r) => ({ ts: r.received_at, amount: r.amount, deviceId: r.device_id }));
  const devices = [...deviceRows]
    .sort((a, b) => a.last_ts - b.last_ts || (a.last_tx < b.last_tx ? -1 : 1))
    .slice(-cfg.maxDevices)
    .map((d) => d.device_id);
  return { v: 1, recent, devices, txCount };
}

// Ba câu truy vấn lấy lịch sử TRƯỚC giao dịch (theo thứ tự (received_at, tx_id)).
const BEFORE = "account_id = ?1 AND (received_at < ?2 OR (received_at = ?2 AND tx_id < ?3))";
export function historyStmts(db, accountId, receivedAt, txId, cfg) {
  return [
    db.prepare(`SELECT tx_id, received_at, amount, device_id FROM transactions WHERE ${BEFORE}
                ORDER BY received_at DESC, tx_id DESC LIMIT ?4`).bind(accountId, receivedAt, txId, cfg.historySize),
    db.prepare(`SELECT device_id, MAX(received_at) AS last_ts, MAX(tx_id) AS last_tx FROM transactions WHERE ${BEFORE}
                GROUP BY device_id ORDER BY last_ts DESC LIMIT ?4`).bind(accountId, receivedAt, txId, cfg.maxDevices),
    db.prepare(`SELECT COUNT(*) AS n FROM transactions WHERE ${BEFORE}`).bind(accountId, receivedAt, txId),
  ];
}
