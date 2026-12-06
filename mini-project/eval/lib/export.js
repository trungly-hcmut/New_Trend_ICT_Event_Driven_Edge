// Tải toàn bộ dữ liệu từ GET /export (transactions, alerts, batch_runs) theo con trỏ phân trang `next`.

export async function exportTable({ target, key, table, runId = null, limit = 1000 }) {
  const base = target.replace(/\/+$/, "");
  const rows = [];
  let after = null;

  while (true) {
    const params = new URLSearchParams({ table, limit: String(limit) });
    if (runId && table !== "batch_runs") params.set("runId", runId);
    if (after !== null) params.set("after", after);

    const url = `${base}/export?${params.toString()}`;
    const res = await fetch(url, { headers: { "x-admin-key": key } });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Export ${table} failed: HTTP ${res.status} ${text.slice(0, 200)}`);
    }
    const body = await res.json();
    if (!Array.isArray(body?.rows)) {
      throw new Error(`Export ${table} returned invalid payload`);
    }
    rows.push(...body.rows);
    if (!body.next) break;
    after = String(body.next);
  }

  return rows;
}

export async function exportRun({ target, key, runId }) {
  const [transactions, alerts, batchRuns] = await Promise.all([
    exportTable({ target, key, table: "transactions", runId }),
    exportTable({ target, key, table: "alerts", runId }),
    exportTable({ target, key, table: "batch_runs" }),
  ]);
  return { transactions, alerts, batchRuns };
}
