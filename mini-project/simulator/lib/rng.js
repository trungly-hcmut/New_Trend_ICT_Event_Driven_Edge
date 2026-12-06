// Bộ sinh số ngẫu nhiên tái lập được (mulberry32) và các phân phối xác suất cho simulator.
export function createRng(seed) {
  let state = (Number(seed) >>> 0) || 1;

  // Số thực đều trong [0, 1)
  function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function float(min = 0, max = 1) {
    return min + next() * (max - min);
  }

  function int(min, max) {
    return Math.floor(float(min, max + 1));
  }

  function choice(arr) {
    if (!arr.length) throw new Error("choice() on empty array");
    return arr[Math.floor(next() * arr.length)];
  }

  function shuffle(arr) {
    const out = [...arr];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  // Phân phối chuẩn chuẩn hoá (Box-Muller)
  function normal(mean = 0, std = 1) {
    const u1 = Math.max(next(), 1e-12);
    const u2 = next();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return mean + std * z;
  }

  function lognormal(mu = 0, sigma = 1) {
    return Math.exp(normal(mu, sigma));
  }

  // Khoảng cách giữa hai sự kiện liên tiếp theo quá trình Poisson (trả về ms)
  function poissonGapMs(ratePerMin) {
    const u = Math.max(1 - next(), 1e-12);
    return Math.max(1, Math.round((-Math.log(u) / ratePerMin) * 60000));
  }

  // Số sự kiện trong một khoảng theo phân phối Poisson (thuật toán Knuth)
  function poisson(lambda) {
    if (lambda <= 0) return 0;
    const L = Math.exp(-lambda);
    let k = 0;
    let p = 1;
    do {
      k++;
      p *= next();
    } while (p > L);
    return k - 1;
  }

  return { next, float, int, choice, shuffle, normal, lognormal, poissonGapMs, poisson };
}
