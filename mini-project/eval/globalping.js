#!/usr/bin/env node
// Đo độ trễ đa vùng qua Globalping API (https://api.globalping.io/v1/measurements):
// 6 vùng (VN, SG, JP, DE, US, BR) × 2 site (edge, central) × 3 vòng × 5 probe (≤ 200 phép đo).
// Bỏ vòng 1 (khởi tạo Durable Object), tổng hợp vòng 2 và 3.
// Cách chạy: node eval/globalping.js --target https://tx-alert.<subdomain>.workers.dev [--out results]
import { parseArgs } from "node:util";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { summarizeDist } from "./lib/stats.js";
import { renderEdgeVsCentralChart } from "./lib/svg.js";

const API = "https://api.globalping.io/v1/measurements";
const REGIONS = ["VN", "SG", "JP", "DE", "US", "BR"];
const SITES = ["edge", "central"];
const ROUNDS = 3;
const PROBE_LIMIT = 5;

async function runMeasurement({ hostname, path, query, country, limit = PROBE_LIMIT }) {
  const createRes = await fetch(API, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json",
      "User-Agent": "tx-alert-edu-benchmark/1.0",
    },
    body: JSON.stringify({
      type: "http",
      target: hostname,
      locations: [{ country, limit }],
      measurementOptions: {
        protocol: "HTTPS",
        request: {
          method: "GET",
          path,
          query,
          headers: { "Cache-Control": "no-cache" },
        },
      },
    }),
  });

  if (createRes.status === 429) {
    const retryAfter = Number(createRes.headers.get("retry-after") ?? 10);
    console.warn(`  [rate-limit] 429 for ${country}, sleeping ${retryAfter}s...`);
    await sleep(Math.min(retryAfter, 60) * 1000);
    return runMeasurement({ hostname, path, query, country, limit });
  }
  if (!createRes.ok) {
    const txt = await createRes.text().catch(() => "");
    throw new Error(`Globalping POST failed (${country}): HTTP ${createRes.status} ${txt.slice(0, 200)}`);
  }
  const { id } = await createRes.json();

  // Poll tới khi status !== "in-progress"
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    await sleep(1500);
    const pollRes = await fetch(`${API}/${id}`, {
      headers: { "Accept": "application/json", "User-Agent": "tx-alert-edu-benchmark/1.0" },
    });
    if (!pollRes.ok) continue;
    const data = await pollRes.json();
    if (data.status !== "in-progress") return data;
  }
  throw new Error(`Globalping measurement ${id} timed out`);
}

async function main() {
  const { values } = parseArgs({
    options: {
      target: { type: "string" },
      out: { type: "string", default: "results" },
    },
    strict: true,
  });

  if (!values.target) {
    console.error("Usage: node eval/globalping.js --target https://tx-alert.<subdomain>.workers.dev [--out results]");
    process.exit(2);
  }
  const parsed = new URL(values.target);
  const hostname = parsed.hostname;
  const stamp = Date.now().toString(36).slice(-5);

  console.log(`Globalping benchmark: ${hostname} | ${REGIONS.length} regions × ${SITES.length} sites × ${ROUNDS} rounds × ${PROBE_LIMIT} probes`);

  const collected = {};
  for (const region of REGIONS) {
    collected[region] = {
      edge: { total: [], firstByte: [], colos: new Set(), rawProbes: 0 },
      central: { total: [], firstByte: [], colos: new Set(), rawProbes: 0 },
    };
  }

  let totalProbes = 0;

  for (let round = 1; round <= ROUNDS; round++) {
    console.log(`\n--- Round ${round}/${ROUNDS} ${round === 1 ? "(warmup DO — discarded from stats)" : "(measured)"} ---`);
    for (const region of REGIONS) {
      for (const site of SITES) {
        const accountId = `gp-${region}-${site}-${stamp}`;
        const query = `accountId=${encodeURIComponent(accountId)}&amount=100000&deviceId=gp-dev-1&site=${site}`;
        try {
          const m = await runMeasurement({ hostname, path: "/tx/probe", query, country: region, limit: PROBE_LIMIT });
          const probes = m.results ?? [];
          let okCount = 0;
          for (const p of probes) {
            const r = p.result;
            if (r?.status !== "finished" || r.statusCode !== 200) continue;
            okCount++;
            totalProbes++;
            if (round === 1) continue; // bỏ vòng đầu khởi tạo DO
            const bucket = collected[region][site];
            if (Number.isFinite(r.timings?.total)) bucket.total.push(r.timings.total);
            if (Number.isFinite(r.timings?.firstByte)) bucket.firstByte.push(r.timings.firstByte);
            bucket.rawProbes++;
            try {
              const body = JSON.parse(r.rawBody ?? "{}");
              if (body.colo) bucket.colos.add(body.colo);
            } catch {}
          }
          console.log(`  ${region} ${site.padEnd(7)} round ${round}: ${okCount}/${probes.length} ok`);
        } catch (err) {
          console.warn(`  [warn] ${region} ${site} round ${round}: ${err.message}`);
        }
        // Nghỉ nhẹ giữa các yêu cầu để tôn trọng hạn mức Globalping API
        await sleep(600);
      }
    }
  }

  const regionsSummary = REGIONS.map((region) => {
    const e = collected[region].edge;
    const c = collected[region].central;
    const edgeTotal = summarizeDist(e.total);
    const edgeFb = summarizeDist(e.firstByte);
    const centTotal = summarizeDist(c.total);
    const centFb = summarizeDist(c.firstByte);
    const diffP50 = edgeTotal.median != null && centTotal.median != null
      ? Math.round((centTotal.median - edgeTotal.median) * 10) / 10
      : null;
    return {
      region,
      edge: { n: e.rawProbes, colos: [...e.colos], total: edgeTotal, firstByte: edgeFb },
      central: { n: c.rawProbes, colos: [...c.colos], total: centTotal, firstByte: centFb },
      centralMinusEdgeP50Ms: diffP50,
    };
  });

  const payload = {
    generatedAt: new Date().toISOString(),
    target: values.target,
    rounds: ROUNDS,
    discardedWarmupRound: 1,
    probesPerRound: PROBE_LIMIT,
    totalMeasurements: totalProbes,
    regions: regionsSummary,
  };

  const outDir = resolve(values.out);
  const chartsDir = join(outDir, "charts");
  mkdirSync(chartsDir, { recursive: true });
  writeFileSync(join(outDir, "edge_vs_central.json"), JSON.stringify(payload, null, 2) + "\n");
  writeFileSync(join(chartsDir, "edge_vs_central.svg"), renderEdgeVsCentralChart(payload, "light"));
  writeFileSync(join(chartsDir, "edge_vs_central-dark.svg"), renderEdgeVsCentralChart(payload, "dark"));

  const fmt = (x) => (x == null ? "—" : `${Math.round(x)} ms`);
  const md = [
    "# So sánh độ trễ đa vùng: Edge DO vs Central (Globalping)",
    "",
    `- **Target:** \`${values.target}\` · **Ngày:** ${payload.generatedAt.slice(0, 10)}`,
    `- **Thiết kế đo:** 6 vùng (VN, SG, JP, DE, US, BR) × 2 chế độ (\`edge\`, \`central\`) × 3 vòng × 5 probe (tổng ${totalProbes} mẫu thành công); **bỏ vòng 1** (khởi tạo Durable Object), tính thống kê trên vòng 2 và 3.`,
    "- **Hạn chế phương pháp (cần nêu rõ trong báo cáo):** chế độ `central` sử dụng Durable Object ghim vùng `apac` (`CENTRAL_LOCATION=apac`), trong khi kết nối TCP/TLS và Worker entry vẫn đi vào PoP Cloudflare gần probe nhất. Do đó chênh lệch đo được phản ánh chi phí định tuyến RPC từ PoP biên tới DO tập trung tại APAC, nhỏ hơn so với một máy chủ tập trung thuần không qua mạng Anycast của Cloudflare.",
    "",
    "| Vùng | Edge n | Edge total p50 | Edge total p95 | Edge TTFB p50 | Central n | Central total p50 | Central total p95 | Central TTFB p50 | Chênh lệch p50 (central − edge) |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
    ...regionsSummary.map(
      (r) =>
        `| ${r.region} | ${r.edge.n} | ${fmt(r.edge.total.median)} | ${fmt(r.edge.total.p95)} | ${fmt(r.edge.firstByte.median)} | ${r.central.n} | ${fmt(r.central.total.median)} | ${fmt(r.central.total.p95)} | ${fmt(r.central.firstByte.median)} | ${r.centralMinusEdgeP50Ms == null ? "—" : `${r.centralMinusEdgeP50Ms >= 0 ? "+" : ""}${r.centralMinusEdgeP50Ms} ms`} |`,
    ),
    "",
    "Biểu đồ: `charts/edge_vs_central.svg` (nền sáng) · `charts/edge_vs_central-dark.svg` (nền tối).",
    "",
  ].join("\n");

  writeFileSync(join(outDir, "edge_vs_central.md"), md);
  console.log(`\nWritten -> ${outDir}/edge_vs_central.md & charts/edge_vs_central.svg`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`Error: ${err?.message ?? err}`);
    process.exit(1);
  });
}
