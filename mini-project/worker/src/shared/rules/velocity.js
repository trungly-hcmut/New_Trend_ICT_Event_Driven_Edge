// Nhiều giao dịch dồn dập trong một cửa sổ ngắn.
export function velocity(state, tx, cfg) {
  const since = tx.ts - cfg.velocityWindowMs;
  const count = 1 + state.recent.filter((r) => r.ts > since).length;
  if (count <= cfg.velocityMax) return null;
  return { rule: "velocity", detail: { count, windowMs: cfg.velocityWindowMs } };
}
