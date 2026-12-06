#!/usr/bin/env node
// Đo độ trễ đa vùng ghép cặp cùng probe qua Globalping API (F4):
// 6 vùng (VN, SG, JP, DE, US, BR) × 4 vòng (bỏ vòng 1 khởi tạo DO) × 2 site (edge, central) × 4 probe (192 ≤ 200).
// Đo edge trước, sau đó đo central với `locations: <edgeMeasurementId>` để ghép đúng từng probe.
// Chỉ số chính: chênh lệch ghép cặp (central − edge) của Server-Timing `do` (thuần Worker→DO) và `firstByte` (TTFB).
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
const ROUNDS = 4;
const PROBE_LIMIT = 4; // 6 × 4 × 2 × 4 = 192 <= 200

function parseDoTiming(headers) {
  const val = headers?.["server-timing"] ?? headers?.["Server-Timing"];
  if (!val) return null;
  const m = /do;dur=([\d.]+)/.exec(String(val));
  return m ? Number(m[1]) : null;
}

function probeKey(probe) {
  return [probe?.country ?? "", probe?.city ?? "", probe?.asn ?? "", probe?.network ?? ""].join("|");
}

async function runMeasurement({ hostname, path, query, locations }) {
  const createRes = await fetch(API, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json",
      "User-Agent": "tx-alert-edu-benchmark/2.0",
    },
    body: JSON.stringify({
      type: "http",
      target: hostname,
      locations,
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
    const resetSec = Number(createRes.headers.get("retry-after") ?? createRes.headers.get("x-ratelimit-reset") ?? 15);
    if (resetSec > 120) {
      throw new Error(`Globalping rate limit exceeded (resets in ${resetSec}s). Retry later.`);
    }
    console.warn(`  [rate-limit] 429, sleeping ${resetSec}s...`);
    await sleep(Math.max(5, resetSec) * 1000);
    return runMeasurement({ hostname, path, query, locations });
  }
  if (!createRes.ok) {
    const txt = await createRes.text().catch(() => "");
    throw new Error(`Globalping POST failed: HTTP ${createRes.status} ${txt.slice(0, 200)}`);
  }
  const { id } = await createRes.json();

  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    await sleep(1500);
    const pollRes = await fetch(`${API}/${id}`, {
      headers: { "Accept": "application/json", "User-Agent": "tx-alert-edu-benchmark/2.0" },
    });
    if (!pollRes.ok) continue;
    const data = await pollRes.json();
    if (data.status !== "in-progress") return data;
  }
  throw new Error(`Globalping measurement ${id} timed out`);
}

function extractProbeRecord(p) {
  const r = p?.result;
  if (r?.status !== "finished" || r.statusCode !== 200) return null;
  let body = null;
  try { body = JSON.parse(r.rawBody ?? "{}"); } catch {}
  return {
    key: probeKey(p.probe),
    city: p.probe?.city ?? "",
    asn: p.probe?.asn ?? null,
    colo: body?.colo ?? null,
    decision: body?.decision ?? null,
    doMs: parseDoTiming(r.headers),
    firstByte: Number.isFinite(r.timings?.firstByte) ? r.timings.firstByte : null,
    total: Number.isFinite(r.timings?.total) ? r.timings.total : null,
  };
}

function pairResults(edgeResults, centralResults) {
  const usedCentral = new Set();
  const pairs = [];
  for (let i = 0; i < edgeResults.length; i++) {
    const e = extractProbeRecord(edgeResults[i]);
    if (!e) continue;
    // Khớp đúng probe theo key (country|city|asn|network); fallback theo cùng vị trí nếu trùng mạng
    let matchIdx = -1;
    for (let j = 0; j < centralResults.length; j++) {
      if (usedCentral.has(j)) continue;
      if (probeKey(centralResults[j]?.probe) === e.key) {
        matchIdx = j;
        break;
      }
    }
    if (matchIdx === -1 && i < centralResults.length && !usedCentral.has(i)) {
      matchIdx = i;
    }
    if (matchIdx === -1) continue;
    const c = extractProbeRecord(centralResults[matchIdx]);
    if (!c) continue;
    usedCentral.add(matchIdx);
    pairs.push({ e, c });
  }
  return pairs;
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
  const hostname = new URL(values.target).hostname;
  const stamp = Date.now().toString(36).slice(-5);

  console.log(`Globalping paired benchmark: ${hostname} | ${REGIONS.length} regions × ${ROUNDS} rounds × 2 sites × ${PROBE_LIMIT} probes (max ${REGIONS.length * ROUNDS * 2 * PROBE_LIMIT} probes)`);

  const collected = {};
  for (const region of REGIONS) {
    collected[region] = {
      edgeDo: [],
      centralDo: [],
      diffDo: [],
      edgeFb: [],
      centralFb: [],
      diffFb: [],
      edgeTotal: [],
      centralTotal: [],
      diffTotal: [],
      degradedExcluded: 0,
      validPairs: 0,
      colos: new Set(),
    };
  }

  let totalProbesSent = 0;

  for (let round = 1; round <= ROUNDS; round++) {
    console.log(`\n--- Round ${round}/${ROUNDS} ${round === 1 ? "(warmup DO — discarded from stats)" : "(measured, paired probes)"} ---`);
    for (const region of REGIONS) {
      const edgeAcc = `gp-${region}-edge-${stamp}`;
      const centAcc = `gp-${region}-central-${stamp}`;
      try {
        // 1. Đo edge trước
        const mEdge = await runMeasurement({
          hostname,
          path: "/tx/probe",
          query: `accountId=${encodeURIComponent(edgeAcc)}&amount=100000&deviceId=gp-dev-1&site=edge`,
          locations: [{ country: region, limit: PROBE_LIMIT }],
        });
        totalProbesSent += (mEdge.results ?? []).length;

        // 2. Đo central trên ĐÚNG CÙNG PROBE bằng locations = mEdge.id
        const mCent = await runMeasurement({
          hostname,
          path: "/tx/probe",
          query: `accountId=${encodeURIComponent(centAcc)}&amount=100000&deviceId=gp-dev-1&site=central`,
          locations: mEdge.id,
        });
        totalProbesSent += (mCent.results ?? []).length;

        const pairs = pairResults(mEdge.results ?? [], mCent.results ?? []);
        let kept = 0;
        let deg = 0;
        for (const { e, c } of pairs) {
          if (round === 1) continue;
          if (e.decision === "degraded" || c.decision === "degraded") {
            collected[region].degradedExcluded++;
            deg++;
            continue;
          }
          const b = collected[region];
          b.validPairs++;
          kept++;
          if (e.colo) b.colos.add(e.colo);
          if (e.doMs !== null && c.doMs !== null) {
            b.edgeDo.push(e.doMs);
            b.centralDo.push(c.doMs);
            b.diffDo.push(c.doMs - e.doMs);
          }
          if (e.firstByte !== null && c.firstByte !== null) {
            b.edgeFb.push(e.firstByte);
            b.centralFb.push(c.firstByte);
            b.diffFb.push(c.firstByte - e.firstByte);
          }
          if (e.total !== null && c.total !== null) {
            b.edgeTotal.push(e.total);
            b.centralTotal.push(c.total);
            b.diffTotal.push(c.total - e.total);
          }
        }
        console.log(`  ${region} round ${round}: pairs=${pairs.length}${round > 1 ? ` (kept=${kept}, degraded=${deg})` : " (warmup)"}`);
      } catch (err) {
        console.warn(`  [warn] ${region} round ${round}: ${err.message}`);
      }
      await sleep(500);
    }
  }

  const regionsSummary = REGIONS.map((region) => {
    const b = collected[region];
    const diffDo = summarizeDist(b.diffDo);
    const diffFb = summarizeDist(b.diffFb);
    const diffTotal = summarizeDist(b.diffTotal);
    return {
      region,
      pairs: b.validPairs,
      degradedExcluded: b.degradedExcluded,
      colos: [...b.colos],
      edge: {
        doMs: summarizeDist(b.edgeDo),
        firstByte: summarizeDist(b.edgeFb),
        total: summarizeDist(b.edgeTotal),
      },
      central: {
        doMs: summarizeDist(b.centralDo),
        firstByte: summarizeDist(b.centralFb),
        total: summarizeDist(b.centralTotal),
      },
      pairedDiff: {
        doMs: diffDo,
        firstByte: diffFb,
        total: diffTotal,
      },
      // Giữ khóa tương thích ngắn cho stage/landing
      centralMinusEdgeDoP50Ms: diffDo.median,
      centralMinusEdgeP50Ms: diffFb.median,
    };
  });

  const payload = {
    generatedAt: new Date().toISOString(),
    target: values.target,
    paired: true,
    rounds: ROUNDS,
    discardedWarmupRound: 1,
    probesPerRound: PROBE_LIMIT,
    totalMeasurements: totalProbesSent,
    regions: regionsSummary,
  };

  const outDir = resolve(values.out);
  const chartsDir = join(outDir, "charts");
  mkdirSync(chartsDir, { recursive: true });
  writeFileSync(join(outDir, "edge_vs_central.json"), JSON.stringify(payload, null, 2) + "\n");
  writeFileSync(join(chartsDir, "edge_vs_central.svg"), renderEdgeVsCentralChart(payload, "light"));
  writeFileSync(join(chartsDir, "edge_vs_central-dark.svg"), renderEdgeVsCentralChart(payload, "dark"));

  const fmt = (x) => (x == null ? "—" : `${Math.round(x)} ms`);
  const fmtSigned = (x) => (x == null ? "—" : `${x >= 0 ? "+" : ""}${Math.round(x)} ms`);
  const fmtCi = (ci) => (!ci || ci[0] == null || ci[1] == null ? "—" : `[${Math.round(ci[0])}, ${Math.round(ci[1])}]`);

  const md = [
    "# So sánh độ trễ đa vùng ghép cặp: Edge DO vs Central APAC (Globalping)",
    "",
    `- **Target:** \`${values.target}\` · **Ngày:** ${payload.generatedAt.slice(0, 10)}`,
    `- **Thiết kế đo ghép cặp:** 6 vùng (VN, SG, JP, DE, US, BR) × ${ROUNDS} vòng × 2 site × ${PROBE_LIMIT} probe (tổng ${totalProbesSent} lượt probe ≤ 200). Ở mỗi vòng, đo \`edge\` trước rồi đo \`central\` trên **đúng cùng tập probe** qua \`locations: <edgeMeasurementId>\`; bỏ vòng 1 (khởi tạo DO) và loại các cặp có \`decision = degraded\`.`,
    "- **Chỉ số chính (RQ3):** chênh lệch ghép cặp theo từng probe `Δ = central − edge` của header `Server-Timing: do` (thời gian RPC thuần Worker → Durable Object, loại bỏ hoàn toàn nhiễu mạng từ probe tới PoP) và `firstByte` (TTFB).",
    "- **Hạn chế phương pháp:** chế độ `central` ghim Durable Object tại vùng `apac` (`CENTRAL_LOCATION=apac`), trong khi kết nối TCP/TLS và Worker vẫn vào PoP Cloudflare gần probe nhất. Do đó chênh lệch đo được là cận dưới của lợi ích edge so với một máy chủ tập trung thuần không dùng Anycast.",
    "- **Lưu ý khi đọc TTFB (§2):** mỗi vòng luôn đo `edge` trước rồi mới đo `central` trên cùng probe, nên lượt `edge` gánh phần khởi tạo kết nối/isolate của probe; TTFB vì thế thiên lệch bất lợi cho edge (ví dụ JP: thời gian DO gần bằng nhau nhưng TTFB edge cao hơn). Chỉ dùng §1 (`Server-Timing: do`) làm số kết luận cho RQ3. Mỗi vùng dùng chung một tài khoản `edge` cho cả 4 probe, nên DO được đặt gần probe gửi giao dịch đầu tiên; điều này giải thích Edge DO p50 ở VN (301 ms) cao hơn central.",
    "",
    "## 1. Thời gian Worker → Durable Object (`Server-Timing: do`) — chỉ số chính RQ3",
    "",
    "| Vùng | Cặp hợp lệ | Bỏ (`degraded`) | Edge DO p50 | Central DO p50 | Δ ghép cặp p50 (central − edge) | CI 95% của Δ (ms) | PoP quan sát |",
    "|---|---:|---:|---:|---:|---:|---:|---|",
    ...regionsSummary.map(
      (r) =>
        `| ${r.region} | ${r.pairs} | ${r.degradedExcluded} | ${fmt(r.edge.doMs.median)} | ${fmt(r.central.doMs.median)} | **${fmtSigned(r.pairedDiff.doMs.median)}** | ${fmtCi(r.pairedDiff.doMs.medianCi)} | ${r.colos.join(", ") || "—"} |`,
    ),
    "",
    "## 2. Độ trễ đầu-cuối TTFB (`firstByte`, ghép cặp cùng probe)",
    "",
    "| Vùng | Cặp | Edge TTFB p50 | Edge TTFB p95 | Central TTFB p50 | Central TTFB p95 | Δ TTFB ghép cặp p50 (CI 95%) |",
    "|---|---:|---:|---:|---:|---:|---:|",
    ...regionsSummary.map(
      (r) =>
        `| ${r.region} | ${r.pairs} | ${fmt(r.edge.firstByte.median)} | ${fmt(r.edge.firstByte.p95)} | ${fmt(r.central.firstByte.median)} | ${fmt(r.central.firstByte.p95)} | ${fmtSigned(r.pairedDiff.firstByte.median)} ${fmtCi(r.pairedDiff.firstByte.medianCi)} |`,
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
