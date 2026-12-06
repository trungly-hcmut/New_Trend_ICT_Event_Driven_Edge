// Các tình huống "bẫy" (nhãn normal) để đánh giá tỉ lệ báo động giả (false positive).
import { clampAmount } from "../lib/accounts.js";

// Đổi điện thoại hợp lệ: thiết bị mới, số tiền thường, người nhận quen.
export function trapPhoneChange(rng, acc, { startMs }) {
  const newDevice = `dev-${acc.accountId}-new`;
  return {
    events: [
      {
        offsetMs: startMs,
        accountId: acc.accountId,
        toAccount: rng.choice(acc.peers),
        amount: clampAmount(acc.medianAmount * rng.float(0.8, 1.2)),
        deviceId: newDevice,
        label: "normal",
        scenario: "trap_phone_change",
        caseId: null,
      },
    ],
    quietWindow: null,
  };
}

// Mua lớn hợp lệ: 1 giao dịch 6–8 × trung vị, thiết bị quen, người nhận quen.
export function trapBigPurchase(rng, acc, { startMs }) {
  const raw = Math.max(2_000_000, acc.medianAmount * rng.float(6, 8));
  return {
    events: [
      {
        offsetMs: startMs,
        accountId: acc.accountId,
        toAccount: rng.choice(acc.peers),
        amount: clampAmount(raw),
        deviceId: acc.devices[0],
        label: "normal",
        scenario: "trap_big_purchase",
        caseId: null,
      },
    ],
    quietWindow: null,
  };
}

// Chia tiền nhóm: 6 giao dịch nhỏ trong 50 s tới 6 người quen.
export function trapGroupSplit(rng, acc, { startMs }) {
  const deviceId = acc.devices[0];
  const peers = [...acc.peers];
  while (peers.length < 6) peers.push(`peer-${acc.accountId}-${peers.length + 1}`);
  const events = [];
  let t = startMs;
  for (let i = 0; i < 6; i++) {
    events.push({
      offsetMs: t,
      accountId: acc.accountId,
      toAccount: peers[i],
      amount: clampAmount(Math.min(150_000, Math.max(30_000, acc.medianAmount * rng.float(0.15, 0.4)))),
      deviceId,
      label: "normal",
      scenario: "trap_group_split",
      caseId: null,
    });
    t += rng.int(6_500, 9_000);
  }
  return { events, quietWindow: [startMs - 5_000, t + 5_000] };
}
