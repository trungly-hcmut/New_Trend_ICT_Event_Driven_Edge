// Kiểm tra giao dịch gửi vào POST /tx (CONTRACTS §2). Trả { tx } hoặc { error }.
const ID = /^[A-Za-z0-9_-]+$/;
const TXID = /^[A-Za-z0-9:_-]+$/;
const str = (v, re, max) => typeof v === "string" && v.length >= 1 && v.length <= max && re.test(v);

export const MAX_BODY = 4096;

export function validateTx(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return { error: "invalid_json" };
  const b = body;
  if (!str(b.txId, TXID, 80)) return { error: "invalid_field:txId" };
  if (b.runId !== undefined && b.runId !== null && !str(b.runId, ID, 40)) return { error: "invalid_field:runId" };
  if (!str(b.accountId, ID, 40)) return { error: "invalid_field:accountId" };
  if (!str(b.toAccount, ID, 40) || b.toAccount === b.accountId) return { error: "invalid_field:toAccount" };
  if (!Number.isInteger(b.amount) || b.amount < 1000 || b.amount > 500000000) return { error: "invalid_field:amount" };
  if (!str(b.deviceId, ID, 64)) return { error: "invalid_field:deviceId" };
  if (b.sentAt !== undefined && b.sentAt !== null && !Number.isInteger(b.sentAt)) return { error: "invalid_field:sentAt" };
  return {
    tx: {
      txId: b.txId,
      runId: b.runId ?? null,
      accountId: b.accountId,
      toAccount: b.toAccount,
      amount: b.amount,
      deviceId: b.deviceId,
      sentAt: b.sentAt ?? null,
    },
  };
}

// Đọc body tối đa MAX_BODY byte mà không tin Content-Length.
export async function readBody(request) {
  const buf = await request.arrayBuffer();
  if (buf.byteLength > MAX_BODY) return { error: "body_too_large" };
  try {
    return { body: JSON.parse(new TextDecoder().decode(buf)) };
  } catch {
    return { error: "invalid_json" };
  }
}
