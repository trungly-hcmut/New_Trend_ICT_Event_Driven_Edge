// Kịch bản account_takeover: thiết bị mới + 3–5 giao dịch 5–15 × trung vị tới người nhận lạ trong 2 phút.
import { clampAmount } from "../lib/accounts.js";

export function accountTakeover(rng, acc, { startMs, caseId }) {
  const count = rng.int(3, 5);
  const newDevice = `dev-ato-${caseId}`;
  const events = [];
  let t = startMs;
  const maxStep = Math.floor(110_000 / Math.max(1, count - 1));
  for (let i = 0; i < count; i++) {
    const raw = Math.max(2_000_000, acc.medianAmount * rng.float(5, 15));
    events.push({
      offsetMs: t,
      accountId: acc.accountId,
      toAccount: `stranger-ato-${caseId}-${i + 1}`,
      amount: clampAmount(raw),
      deviceId: newDevice,
      label: "fraud",
      scenario: "account_takeover",
      caseId,
    });
    t += rng.int(Math.min(12_000, maxStep), Math.min(28_000, maxStep));
  }
  return { events, quietWindow: [startMs - 5_000, t + 5_000] };
}
