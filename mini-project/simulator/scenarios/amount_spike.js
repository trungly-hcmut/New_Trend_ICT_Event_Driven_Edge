// Kịch bản amount_spike: 1 giao dịch 10–30 × trung vị (≥ 2 triệu) tới người nhận lạ.
import { clampAmount } from "../lib/accounts.js";

export function amountSpike(rng, acc, { startMs, caseId }) {
  const raw = Math.max(2_000_000, acc.medianAmount * rng.float(10, 30));
  return {
    events: [
      {
        offsetMs: startMs,
        accountId: acc.accountId,
        toAccount: `stranger-as-${caseId}`,
        amount: clampAmount(raw),
        deviceId: acc.devices[0],
        label: "fraud",
        scenario: "amount_spike",
        caseId,
      },
    ],
    quietWindow: null,
  };
}
