// State của một tài khoản: lịch sử TRƯỚC giao dịch đang xét (CONTRACTS §5).
export function emptyState() {
  return { v: 1, recent: [], devices: [], txCount: 0 };
}

export function median(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Trả state mới, không sửa object đầu vào.
export function update(state, tx, cfg) {
  const recent = [...state.recent, { ts: tx.ts, amount: tx.amount, deviceId: tx.deviceId }];
  if (recent.length > cfg.historySize) recent.splice(0, recent.length - cfg.historySize);
  // Thiết bị dùng gần nhất nằm cuối danh sách; vượt maxDevices thì bỏ thiết bị lâu không dùng nhất.
  const devices = state.devices.filter((d) => d !== tx.deviceId);
  devices.push(tx.deviceId);
  if (devices.length > cfg.maxDevices) devices.splice(0, devices.length - cfg.maxDevices);
  return { v: 1, recent, devices, txCount: state.txCount + 1 };
}
