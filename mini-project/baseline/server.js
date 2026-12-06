#!/usr/bin/env node
// Baseline tập trung chạy bằng Node http thuần, gọi CÙNG bộ luật (assess/update) của Worker, lưu state trong Map.
// Cách chạy: node baseline/server.js [--port 8790]
import http from "node:http";
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseConfig, emptyState, update } from "../worker/src/shared/rules/index.js";
import { assess } from "../worker/src/shared/assess.js";
import { loadModel } from "../worker/src/shared/model/index.js";
import { validateTx, MAX_BODY } from "../worker/src/edge/validate.js";
import { SEEN_MAX } from "../worker/src/durable/core.js";

function probeInput(url) {
  const p = url.searchParams;
  const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const accountId = p.get("accountId") ?? "probe";
  return validateTx({
    txId: `probe-${day}:${accountId}:${Date.now()}-${Math.floor(Math.random() * 1e6)}`.slice(0, 80),
    runId: `probe-${day}`,
    accountId,
    toAccount: "probe-merchant",
    amount: Number(p.get("amount") ?? 100000),
    deviceId: p.get("deviceId") ?? "probe-device",
  });
}

function sendJson(res, data, status = 200) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function readJsonBody(req) {
  return new Promise((res) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) return res({ error: "body_too_large" });
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        return res({ body });
      } catch {
        return res({ error: "invalid_json" });
      }
    });
    req.on("error", () => res({ error: "invalid_json" }));
  });
}

export function createBaselineServer(env = process.env) {
  const cfg = parseConfig(env);
  const model = loadModel(env);
  const store = new Map(); // accountId -> { state, seen: [{ txId, result }] }

  function evaluateTx(tx, { inlineOn }) {
    if (!inlineOn) {
      return { ok: true, txId: tx.txId, decision: "skipped", hits: [], score: null, via: "memory", colo: "baseline", site: "central" };
    }
    let rec = store.get(tx.accountId);
    if (!rec) {
      rec = { state: emptyState(), seen: [] };
      store.set(tx.accountId, rec);
    }
    const prev = rec.seen.find((s) => s.txId === tx.txId);
    if (prev) {
      return { ok: true, txId: tx.txId, decision: prev.result.decision, hits: prev.result.hits, score: prev.result.score, via: "duplicate", colo: "baseline", site: "central" };
    }
    const txObj = { txId: tx.txId, amount: tx.amount, deviceId: tx.deviceId, ts: Date.now() };
    const { hits, score, decision } = assess(rec.state, txObj, cfg, model);
    const result = { decision, hits, score, ts: txObj.ts };
    rec.seen.push({ txId: tx.txId, result });
    if (rec.seen.length > SEEN_MAX) rec.seen.splice(0, rec.seen.length - SEEN_MAX);
    rec.state = update(rec.state, txObj, cfg);
    return { ok: true, txId: tx.txId, decision, hits, score, via: "memory", colo: "baseline", site: "central" };
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (req.method === "OPTIONS") {
      res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type" });
      res.end();
      return;
    }

    if (path === "/health") {
      return sendJson(res, { ok: true, colo: "baseline" });
    }

    const inlineOn = env.INLINE_ENABLED !== "0" && url.searchParams.get("inline") !== "0";

    if (path === "/tx") {
      if (req.method !== "POST") return sendJson(res, { ok: false, error: "method_not_allowed" }, 405);
      const { body, error } = await readJsonBody(req);
      if (error) return sendJson(res, { ok: false, error }, 400);
      const v = validateTx(body);
      if (v.error) return sendJson(res, { ok: false, error: v.error }, 400);
      return sendJson(res, evaluateTx(v.tx, { inlineOn }));
    }

    if (path === "/tx/probe") {
      const v = probeInput(url);
      if (v.error) return sendJson(res, { ok: false, error: v.error }, 400);
      return sendJson(res, evaluateTx(v.tx, { inlineOn }));
    }

    return sendJson(res, { ok: false, error: "not_found" }, 404);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({
    options: { port: { type: "string", default: process.env.PORT ?? "8790" } },
    strict: true,
  });
  const port = Number(values.port);
  const server = createBaselineServer(process.env);
  server.listen(port, "127.0.0.1", () => {
    console.log(`Baseline server listening on http://127.0.0.1:${port}`);
  });
}
