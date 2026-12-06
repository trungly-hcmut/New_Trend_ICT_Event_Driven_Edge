// Tầng batch: dựng lại state từng tài khoản từ đầu bằng emptyState/update và chạy cùng bộ luật.
// rows: dòng transactions (snake_case). Chỉ trả hit của giao dịch có received_at trong [windowStart, windowEnd).
import { emptyState, update, compareTx } from "../shared/rules/index.js";
import { assess } from "../shared/assess.js";

export function replay(rows, cfg, { windowStart = -Infinity, windowEnd = Infinity } = {}, model = null) {
  const txs = rows
    .map((r) => ({ txId: r.tx_id, amount: r.amount, deviceId: r.device_id, ts: r.received_at, row: r }))
    .sort(compareTx);
  const states = new Map();
  const out = [];
  for (const tx of txs) {
    const acc = tx.row.account_id;
    const state = states.get(acc) ?? emptyState();
    if (tx.ts >= windowStart && tx.ts < windowEnd) {
      const { hits, score } = assess(state, tx, cfg, model);
      if (hits.length) out.push({ row: tx.row, hits, score });
    }
    states.set(acc, update(state, tx, cfg));
  }
  return out;
}
