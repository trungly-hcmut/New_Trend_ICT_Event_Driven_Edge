import { median } from "./state.js";

// Số tiền lớn bất thường so với thói quen của tài khoản.
export function amountSpike(state, tx, cfg) {
  if (state.recent.length < cfg.spikeMinHistory) return null;
  if (tx.amount < cfg.spikeMinAmount) return null;
  const med = median(state.recent.map((r) => r.amount));
  if (!(med > 0) || tx.amount < cfg.spikeRatio * med) return null;
  return {
    rule: "amount_spike",
    detail: { amount: tx.amount, median: med, ratio: Math.round((tx.amount / med) * 100) / 100 },
  };
}
