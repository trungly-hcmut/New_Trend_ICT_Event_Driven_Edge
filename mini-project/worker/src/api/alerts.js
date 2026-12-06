import { json } from "./common.js";

export async function handleAlerts(request, env) {
  const p = new URL(request.url).searchParams;
  const limit = Math.min(Math.max(Number(p.get("limit") ?? 50) || 50, 1), 200);
  const since = Number(p.get("since") ?? 0) || 0;
  const runId = p.get("runId");
  const where = ["detected_at > ?1"];
  const args = [since];
  if (runId) { where.push("run_id = ?2"); args.push(runId); }
  const { results } = await env.DB.prepare(
    `SELECT * FROM alerts WHERE ${where.join(" AND ")} ORDER BY detected_at DESC, id DESC LIMIT ${limit}`,
  ).bind(...args).all();
  return json({ alerts: results.map((a) => ({ ...a, detail: JSON.parse(a.detail ?? "null") })) });
}
