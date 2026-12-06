// Tài khoản đã có lịch sử nhưng giao dịch từ thiết bị chưa từng thấy.
export function newDevice(state, tx, cfg) {
  if (state.txCount < cfg.newDeviceMinHistory) return null;
  if (state.devices.includes(tx.deviceId)) return null;
  return { rule: "new_device", detail: { deviceId: tx.deviceId, knownDevices: state.devices.length } };
}
