// Ba tầng phải cho cùng tập hit trên cùng một dãy giao dịch:
// (a) edge: checkTx tuần tự như Durable Object, (b) stream: buildStateFromRows trên các dòng "D1", (c) batch: replay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CONFIG, compareTx, emptyState, update } from "../src/shared/rules/index.js";
import { assess } from "../src/shared/assess.js";
import { loadModel } from "../src/shared/model/index.js";
import { checkTx } from "../src/durable/core.js";
import { buildStateFromRows } from "../src/pipeline/state.js";
import { replay } from "../src/batch/replay.js";
import { memoryStorage, randomTxs } from "./helpers.js";

const cfg = DEFAULT_CONFIG;
const model = loadModel({});
const key = (txId, hits) => hits.map((h) => `${txId}|${h.rule}`);

// Mô phỏng đúng ba câu SQL trong historyStmts trên một mảng dòng.
function historyFromRows(rows, accountId, ts, txId) {
  const before = rows.filter((r) => r.account_id === accountId && (r.received_at < ts || (r.received_at === ts && r.tx_id < txId)));
  const recent = [...before].sort((a, b) => b.received_at - a.received_at || (b.tx_id < a.tx_id ? -1 : 1)).slice(0, cfg.historySize);
  const dev = new Map();
  for (const r of before) {
    const d = dev.get(r.device_id) ?? { device_id: r.device_id, last_ts: -1, last_tx: "" };
    if (r.received_at > d.last_ts) d.last_ts = r.received_at;
    if (r.tx_id > d.last_tx) d.last_tx = r.tx_id;
    dev.set(r.device_id, d);
  }
  const devices = [...dev.values()].sort((a, b) => b.last_ts - a.last_ts).slice(0, cfg.maxDevices);
  return buildStateFromRows(recent, devices, before.length, cfg);
}

for (const seed of [1, 2, 3]) {
  test(`three tiers agree on 300 random transactions (seed ${seed})`, async () => {
    const txs = randomTxs(300, seed).sort(compareTx);
    const rows = txs.map((t) => ({ tx_id: t.txId, account_id: t.accountId, amount: t.amount, device_id: t.deviceId, received_at: t.ts }));

    const storages = new Map();
    const edge = [];
    for (const t of txs) {
      if (!storages.has(t.accountId)) storages.set(t.accountId, memoryStorage());
      const r = await checkTx(storages.get(t.accountId), t, cfg, model);
      edge.push(...key(t.txId, r.hits));
    }
    const stream = txs.flatMap((t) => key(t.txId, assess(historyFromRows(rows, t.accountId, t.ts, t.txId), t, cfg, model).hits));
    const batch = replay(rows, cfg, {}, model).flatMap(({ row, hits }) => key(row.tx_id, hits));

    assert.ok(edge.length > 10, "dữ liệu thử phải sinh đủ hit");
    assert.deepEqual(stream, edge);
    assert.deepEqual(batch.sort(), [...edge].sort());
  });
}

test("state rebuilt from rows equals sequential update (200 transactions)", () => {
  const txs = randomTxs(200, 9).filter((t) => t.accountId === "acc-1").sort(compareTx);
  const rows = txs.map((t) => ({ tx_id: t.txId, account_id: t.accountId, amount: t.amount, device_id: t.deviceId, received_at: t.ts }));
  let s = emptyState();
  for (const t of txs) s = update(s, t, cfg);
  const last = txs[txs.length - 1];
  assert.deepEqual(historyFromRows(rows, "acc-1", last.ts + 1, "~"), s);
});

test("replay only reports transactions inside the window but uses earlier history", () => {
  const txs = randomTxs(300, 4).sort(compareTx);
  const rows = txs.map((t) => ({ tx_id: t.txId, account_id: t.accountId, amount: t.amount, device_id: t.deviceId, received_at: t.ts }));
  const mid = txs[150].ts;
  const all = replay(rows, cfg);
  const win = replay(rows, cfg, { windowStart: mid });
  assert.deepEqual(win.map((h) => h.row.tx_id), all.filter((h) => h.row.received_at >= mid).map((h) => h.row.tx_id));
});
