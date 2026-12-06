// Sinh hồ sơ tài khoản, giai đoạn warmup và luồng giao dịch bình thường theo quá trình Poisson.
const MIN_TX_AMOUNT = 1_000;
const MAX_TX_AMOUNT = 500_000_000;

export function clampAmount(v) {
  const rounded = Math.round(v / 1000) * 1000;
  return Math.min(MAX_TX_AMOUNT, Math.max(MIN_TX_AMOUNT, rounded));
}

export function generateAccounts(rng, { count, seed, accPrefix = "" }) {
  const accounts = [];
  const ns = accPrefix ? `${accPrefix}r${seed}` : `r${seed}`;
  for (let i = 1; i <= count; i++) {
    const accountId = `${ns}-acc-${String(i).padStart(3, "0")}`;
    // Trung vị số tiền theo lognormal, kẹp trong [50k, 2tr]
    const rawMedian = Math.exp(rng.normal(Math.log(300_000), 0.75));
    const medianAmount = Math.round(Math.min(2_000_000, Math.max(50_000, rawMedian)) / 1000) * 1000;
    // Tần suất 0,5 - 3 giao dịch/phút (lệch phải tự nhiên)
    const ratePerMin = Math.round(0.5 * Math.pow(6, rng.next()) * 100) / 100;
    const deviceCount = rng.int(1, 2);
    const devices = Array.from({ length: deviceCount }, (_, d) => `dev-${accountId}-${d + 1}`);
    const peerCount = rng.int(3, 6);
    const peers = Array.from({ length: peerCount }, (_, p) => `peer-${accountId}-${p + 1}`);

    accounts.push({ accountId, medianAmount, ratePerMin, devices, peers });
  }
  return accounts;
}

export function normalAmount(rng, medianAmount, maxMultiplier = 2.5) {
  const raw = medianAmount * rng.lognormal(0, 0.25);
  return clampAmount(Math.min(raw, medianAmount * maxMultiplier));
}

// Warmup: mỗi tài khoản 6 giao dịch cách nhau 20 s ± 3 s để có lịch sử mà không chạm velocity (>5/60s).
export function generateWarmup(rng, accounts, warmupSec) {
  const warmupMs = warmupSec * 1000;
  const events = [];
  const lastWarmupByAcc = new Map();

  // Khi warmup >= 120s dùng đúng 20s ± 3s; khi ngắn hơn vẫn giữ khoảng cách > 12s để 6 giao dịch không chạm velocity.
  const baseStep = warmupSec >= 120 ? 20_000 : Math.max(12_500, Math.floor((warmupMs * 0.9) / 5));
  const jitter = warmupSec >= 120 ? 3_000 : Math.min(1_500, Math.floor(baseStep * 0.1));
  const maxStagger = Math.max(0, Math.min(5_000, warmupMs - 5 * (baseStep + jitter)));

  for (const acc of accounts) {
    let t = maxStagger > 0 ? rng.int(0, maxStagger) : rng.int(0, 1000);
    for (let k = 0; k < 6; k++) {
      // Đảm bảo tất cả thiết bị quen đều xuất hiện trong 2 giao dịch đầu (trước ngưỡng newDeviceMinHistory=3).
      const deviceId = k < acc.devices.length ? acc.devices[k] : rng.choice(acc.devices);
      const amount = clampAmount(acc.medianAmount * rng.lognormal(0, 0.22));
      events.push({
        offsetMs: t,
        accountId: acc.accountId,
        toAccount: rng.choice(acc.peers),
        amount: Math.min(amount, clampAmount(acc.medianAmount * 2.5)),
        deviceId,
        label: "normal",
        scenario: "warmup",
        caseId: null,
      });
      lastWarmupByAcc.set(acc.accountId, t);
      t += baseStep + rng.int(-jitter, jitter);
    }
  }

  return { events, lastWarmupByAcc };
}

// Luồng bình thường sau warmup theo quá trình Poisson trong [startMs, endMs].
export function generateNormalTraffic(rng, accounts, { warmupSec, durationSec, lastWarmupByAcc, quietWindows = new Map() }) {
  const warmupMs = warmupSec * 1000;
  const endMs = warmupMs + durationSec * 1000;
  const events = [];

  for (const acc of accounts) {
    const lastWarmup = lastWarmupByAcc.get(acc.accountId) ?? 0;
    let t = Math.max(warmupMs, lastWarmup + 15_000) + rng.poissonGapMs(acc.ratePerMin);
    const quiet = quietWindows.get(acc.accountId) ?? [];

    while (t < endMs) {
      const blocked = quiet.some(([qStart, qEnd]) => t >= qStart && t <= qEnd);
      if (!blocked) {
        events.push({
          offsetMs: t,
          accountId: acc.accountId,
          toAccount: rng.choice(acc.peers),
          amount: normalAmount(rng, acc.medianAmount),
          deviceId: rng.choice(acc.devices),
          label: "normal",
          scenario: "normal",
          caseId: null,
        });
      }
      t += rng.poissonGapMs(acc.ratePerMin);
    }
  }
  return events;
}
