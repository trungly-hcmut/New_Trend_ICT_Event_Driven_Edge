// Bộ sinh dữ liệu ngẫu nhiên có seed dùng cho test.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function memoryStorage() {
  const m = new Map();
  return {
    get: async (k) => structuredClone(m.get(k)),
    put: async (entries) => { for (const [k, v] of Object.entries(entries)) m.set(k, structuredClone(v)); },
  };
}

// Dãy giao dịch ngẫu nhiên của vài tài khoản, có đợt dồn dập, số tiền lớn, thiết bị lạ.
export function randomTxs(n, seed = 1) {
  const r = rng(seed);
  const out = [];
  let ts = 1_800_000_000_000;
  for (let i = 0; i < n; i++) {
    ts += Math.floor(r() < 0.3 ? r() * 3000 : r() * 40000);
    const acc = "acc-" + Math.floor(r() * 4);
    const amount = r() < 0.08 ? 3_000_000 + Math.floor(r() * 2e7) : 50_000 + Math.floor(r() * 300_000);
    const deviceId = r() < 0.1 ? "dev-x" + Math.floor(r() * 30) : acc + "-d" + Math.floor(r() * 2);
    out.push({ txId: `t:${String(i).padStart(5, "0")}`, accountId: acc, amount, deviceId, ts });
  }
  return out;
}
