// Tầng edge: nhận giao dịch, quyết định ngay trong request bằng Durable Object, rồi đẩy sang Queue.
import { validateTx, readBody } from "./validate.js";
import { accountStub } from "../durable/account.js";
import { insertTxStmt, edgeAlerts, insertAlerts } from "../pipeline/store.js";
import { notifyAlerts } from "../pipeline/notify.js";

const json = (data, status = 200, extraHeaders = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });

function rate(v) {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), 1) : 0;
}

// Gọi DO có giới hạn thời gian. Lỗi hoặc quá hạn → result=null (fail-open: vẫn cho giao dịch đi tiếp, ghi "degraded").
// Trả { result, durMs } để gắn header Server-Timing: do;dur=<ms>.
async function inlineCheck(env, tx, site) {
  const timeoutMs = Number(env.DO_TIMEOUT_MS ?? 2000);
  const t0 = Date.now();
  let timer;
  try {
    if (Math.random() < rate(env.FAULT_DO_FAIL_RATE)) throw new Error("fault_injected");
    const call = accountStub(env, tx.accountId, site).check({
      txId: tx.txId, amount: tx.amount, deviceId: tx.deviceId, ts: tx.receivedAt,
    });
    const timeout = new Promise((_, rej) => (timer = setTimeout(() => rej(new Error("do_timeout")), timeoutMs)));
    const result = await Promise.race([call, timeout]);
    return { result, durMs: Date.now() - t0 };
  } catch (err) {
    const durMs = Date.now() - t0;
    console.log(JSON.stringify({ warn: "do_failed", txId: tx.txId, durMs, error: String(err?.message ?? err) }));
    return { result: null, durMs };
  } finally {
    clearTimeout(timer);
  }
}

export async function handleTx(request, env, ctx, input) {
  const url = new URL(request.url);
  let tx = input;
  if (!tx) {
    if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
    const { body, error } = await readBody(request);
    if (error) return json({ ok: false, error }, 400);
    const v = validateTx(body);
    if (v.error) return json({ ok: false, error: v.error }, 400);
    tx = v.tx;
  }

  const cf = request.cf ?? {};
  const site = url.searchParams.get("site") === "central" ? "central" : "edge";
  const event = {
    v: 1,
    ...tx,
    receivedAt: Date.now(),
    country: cf.country ?? null,
    colo: cf.colo ?? null,
    asn: cf.asn ?? null,
    site,
    inline: null,
    inlineDecision: "skipped",
  };

  const inlineOn = env.INLINE_ENABLED !== "0" && url.searchParams.get("inline") !== "0";
  let doDurMs = null;
  if (inlineOn) {
    const { result: r, durMs } = await inlineCheck(env, event, site);
    doDurMs = durMs;
    if (r === null) {
      event.inlineDecision = "degraded";
    } else {
      if (r.duplicate) {
        // Đã nhận txId này: trả lại kết quả cũ, không đếm lại, không đẩy Queue lần nữa.
        return json(
          { ok: true, txId: tx.txId, decision: r.decision, hits: r.hits, score: r.score, via: "duplicate", colo: event.colo, site },
          200,
          { "Server-Timing": `do;dur=${doDurMs}` },
        );
      }
      event.inline = { decision: r.decision, hits: r.hits, score: r.score, decidedAt: Date.now() };
      event.inlineDecision = r.decision;
    }
  }

  // Đẩy sang Queue; Queue lỗi (hoặc lỗi được tiêm) thì ghi thẳng D1 trước khi trả lời để không mất giao dịch.
  event.via = "queue";
  try {
    if (Math.random() < rate(env.FAULT_QUEUE_SEND_RATE)) throw new Error("fault_injected");
    await env.TX_QUEUE.send(event, { contentType: "json" });
  } catch (err) {
    event.via = "direct";
    try {
      await env.DB.batch([insertTxStmt(env.DB, event, Date.now())]);
      const fresh = await insertAlerts(env.DB, edgeAlerts(event));
      if (fresh.length) ctx.waitUntil(notifyAlerts(env, fresh));
    } catch (dbErr) {
      console.log(JSON.stringify({ error: "store_failed", txId: tx.txId, queue: String(err), db: String(dbErr) }));
      return json({ ok: false, error: "unavailable", txId: tx.txId }, 503);
    }
  }

  const extraHeaders = doDurMs !== null ? { "Server-Timing": `do;dur=${doDurMs}` } : {};
  const decision = event.inlineDecision;
  console.log(JSON.stringify({ tx: tx.txId, acc: tx.accountId, amount: tx.amount, decision, hits: event.inline?.hits.map((h) => h.rule) ?? [], via: event.via, colo: event.colo, site, doDurMs }));
  return json({
    ok: true,
    txId: tx.txId,
    decision,
    hits: event.inline?.hits ?? [],
    score: event.inline?.score ?? null,
    via: event.via,
    colo: event.colo,
    site,
  }, 200, extraHeaders);
}

// GET /tx/probe?accountId=&amount=&deviceId=&site= : cho các probe chỉ gửi được GET (Globalping).
export function probeInput(url) {
  const p = url.searchParams;
  const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const accountId = p.get("accountId") ?? "probe";
  const body = {
    txId: `probe-${day}:${accountId}:${Date.now()}-${Math.floor(Math.random() * 1e6)}`.slice(0, 80),
    runId: `probe-${day}`,
    accountId,
    toAccount: "probe-merchant",
    amount: Number(p.get("amount") ?? 100000),
    deviceId: p.get("deviceId") ?? "probe-device",
  };
  return validateTx(body);
}

export { json };
