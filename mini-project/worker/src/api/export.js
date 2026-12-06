import { json, authorized } from "./common.js";

// Xuất theo trang bằng con trỏ: transactions theo (received_at, tx_id), alerts theo id.
export async function handleExport(request, env) {
  if (!authorized(request, env)) return json({ ok: false, error: "forbidden" }, 403);
  const p = new URL(request.url).searchParams;
  const table = p.get("table");
  const runId = p.get("runId");
  const after = p.get("after");
  const limit = Math.min(Math.max(Number(p.get("limit") ?? 1000) || 1000, 1), 1000);
  let stmt;
  if (table === "transactions") {
    const [ra, id] = after ? [Number(after.split("|")[0]), after.slice(after.indexOf("|") + 1)] : [-1, ""];
    stmt = env.DB.prepare(
      `SELECT * FROM transactions WHERE (?1 IS NULL OR run_id = ?1) AND (received_at > ?2 OR (received_at = ?2 AND tx_id > ?3))
       ORDER BY received_at, tx_id LIMIT ?4`,
    ).bind(runId, ra, id, limit);
  } else if (table === "alerts") {
    stmt = env.DB.prepare(`SELECT * FROM alerts WHERE (?1 IS NULL OR run_id = ?1) AND id > ?2 ORDER BY id LIMIT ?3`)
      .bind(runId, Number(after ?? 0), limit);
  } else if (table === "batch_runs") {
    stmt = env.DB.prepare(`SELECT * FROM batch_runs WHERE id > ?1 ORDER BY id LIMIT ?2`).bind(Number(after ?? 0), limit);
  } else {
    return json({ ok: false, error: "invalid_field:table" }, 400);
  }
  const { results } = await stmt.all();
  const last = results[results.length - 1];
  const next = results.length < limit ? null : table === "transactions" ? `${last.received_at}|${last.tx_id}` : String(last.id);
  return json({ rows: results, next });
}

export async function handleReset(request, env) {
  if (!authorized(request, env)) return json({ ok: false, error: "forbidden" }, 403);
  await env.DB.batch(["transactions", "alerts", "notify_state", "batch_runs"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  return json({ ok: true });
}
