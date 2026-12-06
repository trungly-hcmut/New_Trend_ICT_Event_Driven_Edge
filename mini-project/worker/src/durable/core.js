// Logic của Durable Object tách khỏi runtime để test được bằng Node (storage giả).
// storage: { get(key), put(key, value) } (async).
import { emptyState, update } from "../shared/rules/index.js";
import { assess } from "../shared/assess.js";

export const SEEN_MAX = 50;

// Một lần gọi = đọc state → (trùng txId thì trả kết quả cũ) → assess → update → ghi state.
// Không có await nào ngoài storage nên input gate của DO giữ thao tác này nguyên tử.
export async function checkTx(storage, tx, cfg, model) {
  const state = (await storage.get("state")) ?? emptyState();
  const seen = (await storage.get("seen")) ?? [];
  const prev = seen.find((s) => s.txId === tx.txId);
  if (prev) return { ...prev.result, duplicate: true };

  const { hits, score, decision } = assess(state, tx, cfg, model);
  const result = { decision, hits, score, ts: tx.ts };
  seen.push({ txId: tx.txId, result });
  if (seen.length > SEEN_MAX) seen.splice(0, seen.length - SEEN_MAX);
  await storage.put({ state: update(state, tx, cfg), seen });
  return { ...result, duplicate: false };
}
