// Một Worker, ba tầng: fetch (edge + API), queue (stream), scheduled (batch); cùng Durable Object AccountState.
import { handleTx, probeInput } from "./edge/ingest.js";
import { accountStub } from "./durable/account.js";
import { handleQueue } from "./pipeline/consumer.js";
import { runBatch } from "./batch/run.js";
import { handleStats } from "./api/stats.js";
import { handleAlerts } from "./api/alerts.js";
import { handleExport, handleReset } from "./api/export.js";
import { json, authorized } from "./api/common.js";
import dashboardHtml from "./pages/dashboard.html";
import walletHtml from "./pages/wallet.html";
import loginHtml from "./pages/login.html";
import { injectDesignSystem } from "./pages/design-system.js";

export { AccountState } from "./durable/account.js";

const dashboardPage = injectDesignSystem(dashboardHtml);
const walletPage = injectDesignSystem(walletHtml);
const loginPage = injectDesignSystem(loginHtml);

const html = (body) => new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type" } });
    }
    try {
      if (path === "/tx") return handleTx(request, env, ctx);
      if (path === "/tx/probe") {
        const v = probeInput(url);
        if (v.error) return json({ ok: false, error: v.error }, 400);
        return handleTx(request, env, ctx, v.tx);
      }
      if (path === "/health") return json({ ok: true });
      if (path.startsWith("/account/") && path.endsWith("/state")) {
        if (!authorized(request, env)) return json({ ok: false, error: "forbidden" }, 403);
        const id = decodeURIComponent(path.split("/")[2]);
        return json(await accountStub(env, id, url.searchParams.get("site") ?? "edge").getState());
      }
      if (path === "/stats") return handleStats(request, env);
      if (path === "/alerts") return handleAlerts(request, env);
      if (path === "/export") return handleExport(request, env);
      if (path === "/reset" && request.method === "POST") return handleReset(request, env);
      if (path === "/batch" && request.method === "POST") {
        if (!authorized(request, env)) return json({ ok: false, error: "forbidden" }, 403);
        const w = url.searchParams.get("windowMin");
        return json({ ok: true, ...(await runBatch(env, ctx, { trigger: "manual", windowMin: w === null ? undefined : Number(w) })) });
      }
      if (path === "/dashboard") return html(dashboardPage);
      if (path === "/login") return html(loginPage);
      if (path === "/") return html(walletPage);
      return json({ ok: false, error: "not_found" }, 404);
    } catch (err) {
      console.log(JSON.stringify({ error: "unhandled", path, message: String(err?.stack ?? err) }));
      return json({ ok: false, error: "internal" }, 500);
    }
  },

  async queue(batch, env, ctx) {
    await handleQueue(batch, env, ctx);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runBatch(env, ctx, { trigger: "cron" }));
  },
};
