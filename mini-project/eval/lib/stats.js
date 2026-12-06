// Thống kê phân vị (quantile) và khoảng tin cậy bootstrap 95% (seed cố định để tái lập).

function mulberry32(seed) {
  let state = (Number(seed) >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function quantile(values, q) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

export function mean(values) {
  if (!values.length) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

// Bootstrap CI 95% (mặc định 1 000 lần, seed cố định).
export function bootstrapCI(values, { stat = (arr) => quantile(arr, 0.5), iterations = 1000, seed = 20261206 } = {}) {
  if (!values.length) return { value: null, lo: null, hi: null, n: 0 };
  const value = stat(values);
  if (values.length === 1) return { value, lo: value, hi: value, n: 1 };

  const rand = mulberry32(seed);
  const n = values.length;
  const samples = new Array(iterations);
  const draw = new Array(n);

  for (let i = 0; i < iterations; i++) {
    for (let j = 0; j < n; j++) {
      draw[j] = values[Math.floor(rand() * n)];
    }
    samples[i] = stat(draw);
  }
  samples.sort((a, b) => a - b);
  return {
    value,
    lo: quantile(samples, 0.025),
    hi: quantile(samples, 0.975),
    n,
  };
}

export function summarizeDist(values, { iterations = 1000, seed = 20261206 } = {}) {
  if (!values.length) {
    return { n: 0, median: null, medianCi: [null, null], p95: null, p95Ci: [null, null], mean: null };
  }
  const med = bootstrapCI(values, { stat: (a) => quantile(a, 0.5), iterations, seed });
  const p95 = bootstrapCI(values, { stat: (a) => quantile(a, 0.95), iterations, seed: seed + 1 });
  const round = (x) => (x === null ? null : Math.round(x * 100) / 100);
  return {
    n: values.length,
    median: round(med.value),
    medianCi: [round(med.lo), round(med.hi)],
    p95: round(p95.value),
    p95Ci: [round(p95.lo), round(p95.hi)],
    mean: round(mean(values)),
  };
}
