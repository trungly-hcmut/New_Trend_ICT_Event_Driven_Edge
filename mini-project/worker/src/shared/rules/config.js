// Ngưỡng luật dùng chung cho cả 3 tầng (CONTRACTS §5, §11).
export const DEFAULT_CONFIG = Object.freeze({
  velocityMax: 5, // hit khi số giao dịch trong cửa sổ (tính cả giao dịch hiện tại) > 5
  velocityWindowMs: 60000,
  spikeRatio: 5, // hit khi amount >= 5 × trung vị lịch sử
  spikeMinHistory: 5, // cần >= 5 giao dịch trước đó
  spikeMinAmount: 2000000, // và amount >= 2 triệu
  newDeviceMinHistory: 3, // tài khoản có >= 3 giao dịch trước đó mới xét thiết bị lạ
  historySize: 20,
  maxDevices: 10,
});

const ENV_KEYS = {
  velocityMax: "VELOCITY_MAX",
  velocityWindowMs: "VELOCITY_WINDOW_MS",
  spikeRatio: "SPIKE_RATIO",
  spikeMinHistory: "SPIKE_MIN_HISTORY",
  spikeMinAmount: "SPIKE_MIN_AMOUNT",
  newDeviceMinHistory: "NEW_DEVICE_MIN_HISTORY",
};

// Đọc ngưỡng từ env; thiếu hoặc sai kiểu thì lấy mặc định (và log cảnh báo).
export function parseConfig(env = {}) {
  const cfg = { ...DEFAULT_CONFIG };
  for (const [key, name] of Object.entries(ENV_KEYS)) {
    const raw = env[name];
    if (raw === undefined || raw === "") continue;
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0) cfg[key] = n;
    else console.warn(JSON.stringify({ warn: "invalid_config", name, value: String(raw) }));
  }
  return cfg;
}
