// Bộ luật dùng chung: edge (Durable Object), stream (consumer) và batch (replay) gọi CÙNG các hàm này,
// chỉ khác cách dựng state. tx = { txId, amount, deviceId, ts } với ts = receivedAt.
import { velocity } from "./velocity.js";
import { amountSpike } from "./amount_spike.js";
import { newDevice } from "./new_device.js";

export { DEFAULT_CONFIG, parseConfig } from "./config.js";
export { emptyState, update, median } from "./state.js";

export const RULES = [velocity, amountSpike, newDevice];

// state là lịch sử TRƯỚC tx. Trả mảng Hit { rule, detail }.
export function evaluate(state, tx, cfg) {
  const hits = [];
  for (const rule of RULES) {
    const hit = rule(state, tx, cfg);
    if (hit) hits.push(hit);
  }
  return hits;
}

// 0 hit → allow; 1 luật → flag; >= 2 luật khác nhau → block.
export function decide(hits) {
  const rules = new Set(hits.map((h) => h.rule));
  if (rules.size === 0) return "allow";
  if (rules.size === 1) return "flag";
  return "block";
}

// Thứ tự chuẩn để mọi tầng xử lý giống nhau: (receivedAt, txId) tăng dần.
export function compareTx(a, b) {
  return a.ts - b.ts || (a.txId < b.txId ? -1 : a.txId > b.txId ? 1 : 0);
}
