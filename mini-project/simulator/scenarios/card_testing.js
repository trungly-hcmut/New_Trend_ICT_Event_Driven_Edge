// Kịch bản card_testing (dành cho ML; 3 luật thường bỏ sót):
// 4 giao dịch nhỏ trong 50 s rồi 1 giao dịch 3–4 × trung vị, cùng thiết bị quen.
import { clampAmount } from "../lib/accounts.js";

export function cardTesting(rng, acc, { startMs, caseId }) {
  const deviceId = acc.devices[0];
  const events = [];
  // 4 giao dịch nhỏ rải trong ~38–42 s
  const offsets = [0, rng.int(8_000, 11_000), rng.int(19_000, 24_000), rng.int(31_000, 38_000)];
  for (let i = 0; i < 4; i++) {
    const smallAmt = clampAmount(Math.max(20_000, Math.min(120_000, acc.medianAmount * rng.float(0.25, 0.45))));
    events.push({
      offsetMs: startMs + offsets[i],
      accountId: acc.accountId,
      toAccount: `stranger-ct-${caseId}-${i + 1}`,
      amount: smallAmt,
      deviceId,
      label: "fraud",
      scenario: "card_testing",
      caseId,
    });
  }
  // Giao dịch thứ 5 sau ~44–49 s: 3.4–3.9 × trung vị (< ngưỡng amount_spike 5×, tổng 5 tx/60s <= velocityMax 5)
  const fifthOffset = rng.int(44_000, 49_000);
  const bigAmt = clampAmount(acc.medianAmount * rng.float(3.4, 3.9));
  events.push({
    offsetMs: startMs + fifthOffset,
    accountId: acc.accountId,
    toAccount: `stranger-ct-${caseId}-5`,
    amount: bigAmt,
    deviceId,
    label: "fraud",
    scenario: "card_testing",
    caseId,
  });

  // Giữ khoảng lặng ±65 s để luồng bình thường không đẩy count_60s vượt 5 (đảm bảo luật velocity bỏ sót).
  return { events, quietWindow: [startMs - 65_000, startMs + fifthOffset + 65_000] };
}
