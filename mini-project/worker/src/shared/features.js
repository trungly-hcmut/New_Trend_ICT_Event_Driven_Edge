// Đặc trưng cho mô hình bất thường (CONTRACTS §8), tính từ state TRƯỚC giao dịch, giống evaluate().
import { median } from "./rules/state.js";

export const FEATURE_NAMES = ["log_amount", "amount_ratio", "count_60s", "is_new_device", "log_gap", "log_tx_count"];

export function computeFeatures(state, tx) {
  const med = median(state.recent.map((r) => r.amount));
  const last = state.recent.length ? state.recent[state.recent.length - 1].ts : null;
  const gapSec = last === null ? 86400 : Math.min(Math.max(0, (tx.ts - last) / 1000), 86400);
  return [
    Math.log10(tx.amount),
    med > 0 ? tx.amount / med : 1,
    1 + state.recent.filter((r) => r.ts > tx.ts - 60000).length,
    state.txCount >= 3 && !state.devices.includes(tx.deviceId) ? 1 : 0,
    Math.log10(1 + gapSec),
    Math.log10(1 + state.txCount),
  ];
}
