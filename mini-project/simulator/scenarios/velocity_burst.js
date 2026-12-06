// Kịch bản velocity_burst: 8 giao dịch trong 30 s tới người nhận lạ, cùng thiết bị quen.
import { clampAmount } from "../lib/accounts.js";

export function velocityBurst(rng, acc, { startMs, caseId }) {
  const events = [];
  const deviceId = acc.devices[0];
  let t = startMs;
  for (let i = 0; i < 8; i++) {
    events.push({
      offsetMs: t,
      accountId: acc.accountId,
      toAccount: `stranger-vb-${caseId}-${i + 1}`,
      amount: clampAmount(acc.medianAmount * rng.float(0.8, 1.4)),
      deviceId,
      label: "fraud",
      scenario: "velocity_burst",
      caseId,
    });
    // 7 khoảng cách tổng ~24–28 s (< 30 s)
    t += rng.int(2_800, 4_100);
  }
  return { events, quietWindow: [startMs - 5_000, t + 5_000] };
}
