// Vẽ biểu đồ SVG thuần (không thư viện), dùng chung token màu và kiểu chữ của hệ thống (Chuẩn UI).

export const PALETTE = {
  light: {
    bg: "#ffffff",
    panel: "#f8fafc",
    border: "#e2e8f0",
    grid: "#e2e8f0",
    ink: "#0f172a",
    muted: "#475569",
    // Màu đạt tương phản WCAG AA trên nền trắng, giữ nguyên ngữ nghĩa tầng
    edge: "#0891b2",
    stream: "#2563eb",
    batch: "#d97706",
    ml: "#7c3aed",
    allow: "#059669",
    flag: "#d97706",
    block: "#e11d48",
    central: "#64748b",
  },
  dark: {
    bg: "#0b1220",
    panel: "#111a2e",
    border: "#1e293b",
    grid: "#1e293b",
    ink: "#f1f5f9",
    muted: "#94a3b8",
    // Đúng token trong dashboard.html
    edge: "#22d3ee",
    stream: "#3ba0ff",
    batch: "#f5a524",
    ml: "#a78bfa",
    allow: "#34d399",
    flag: "#fbbf24",
    block: "#fb7185",
    central: "#94a3b8",
  },
};

const FONT_SANS = "'Be Vietnam Pro', 'Space Grotesk', system-ui, -apple-system, sans-serif";
const FONT_MONO = "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace";

export function esc(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function fmtMsShort(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  if (ms < 1) return "≤1 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${(ms / 60_000).toFixed(1)} phút`;
}

function svgShell({ width, height, theme, title, subtitle, footer, body }) {
  const c = PALETTE[theme];
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(title)}">
  <style>
    .t-title { font: 700 20px ${FONT_SANS}; fill: ${c.ink}; }
    .t-sub { font: 400 13px ${FONT_SANS}; fill: ${c.muted}; }
    .t-label { font: 600 13px ${FONT_SANS}; fill: ${c.ink}; }
    .t-axis { font: 500 12px ${FONT_MONO}; fill: ${c.muted}; }
    .t-val { font: 600 12px ${FONT_MONO}; fill: ${c.ink}; }
    .t-muted { font: 500 11px ${FONT_MONO}; fill: ${c.muted}; }
    .t-foot { font: 400 11px ${FONT_SANS}; fill: ${c.muted}; }
  </style>
  <rect x="0" y="0" width="${width}" height="${height}" rx="14" fill="${c.bg}" stroke="${c.border}" stroke-width="1"/>
  <text x="32" y="42" class="t-title">${esc(title)}</text>
  <text x="32" y="64" class="t-sub">${esc(subtitle)}</text>
  ${body}
  <text x="32" y="${height - 18}" class="t-foot">${esc(footer)}</text>
</svg>
`;
}

// 1. Biểu đồ TTD theo tầng (thang log10): so sánh TTD theo giao dịch và TTD theo vụ, kèm CI 95% và p95.
export function renderTtdChart(agg, theme = "light") {
  const c = PALETTE[theme];
  const width = 920;
  const height = 420;
  const tiers = [
    { key: "edge", label: "Edge (DO)", color: c.edge },
    { key: "stream", label: "Stream (Queue)", color: c.stream },
    { key: "batch", label: "Batch (Cron)", color: c.batch },
  ];

  const eTx = agg.tiers.edge.ttdTx.median ?? 0;
  const sTx = agg.tiers.stream.ttdTx.median ?? 0;
  const ratio = sTx > 0 ? Math.round(sTx / Math.max(1, eTx)) : null;
  const title = ratio && ratio >= 2
    ? `Edge phát hiện nhanh hơn stream ~${ratio.toLocaleString("vi-VN")} lần (theo giao dịch)`
    : "Độ trễ phát hiện (TTD) giữa 3 tầng xử lý";
  const subtitle = "Thang log₁₀ (ms) · Thanh = trung vị (median), thanh sai số = CI 95% (bootstrap 1 000 lần), chấm tròn = p95";
  const seeds = (agg.runs ?? []).map((r) => r.seed).join(", ");
  const date = (agg.generatedAt ?? new Date().toISOString()).slice(0, 10);
  const footer = `Nguồn: ${agg.runs?.length ?? 1} lượt chạy (seed ${seeds || "—"}) · ${agg.counts?.eligibleTotal ?? 0} giao dịch · ngày ${date}`;

  const panels = [
    { title: "TTD theo giao dịch (detected − received)", field: "ttdTx", x0: 32, w: 416 },
    { title: "TTD theo vụ (từ giao dịch đầu vụ)", field: "ttdCase", x0: 472, w: 416 },
  ];

  const ticks = [1, 10, 100, 1_000, 10_000, 100_000, 1_000_000];
  const tickLabels = ["1ms", "10ms", "100ms", "1s", "10s", "100s", "1000s"];
  const minLog = 0; // log10(1)
  const maxLog = 6; // log10(1_000_000)

  const parts = [];
  for (const p of panels) {
    const plotX = p.x0 + 112;
    const plotW = p.w - 136;
    const plotY = 112;
    const plotH = 236;
    const mapX = (ms) => {
      const clamped = Math.max(1, Math.min(1_000_000, ms));
      return plotX + ((Math.log10(clamped) - minLog) / (maxLog - minLog)) * plotW;
    };

    parts.push(`<rect x="${p.x0}" y="84" width="${p.w}" height="292" rx="8" fill="${c.panel}" stroke="${c.border}"/>`);
    parts.push(`<text x="${p.x0 + 16}" y="106" class="t-label">${esc(p.title)}</text>`);

    // Lưới log10
    ticks.forEach((tv, idx) => {
      const gx = mapX(tv);
      parts.push(`<line x1="${gx.toFixed(1)}" y1="${plotY + 12}" x2="${gx.toFixed(1)}" y2="${plotY + plotH}" stroke="${c.grid}" stroke-dasharray="${idx === 0 ? "" : "3,3"}"/>`);
      if (idx % 2 === 0 || idx === ticks.length - 1) {
        parts.push(`<text x="${gx.toFixed(1)}" y="${plotY + plotH + 18}" text-anchor="middle" class="t-axis">${tickLabels[idx]}</text>`);
      }
    });

    tiers.forEach((t, i) => {
      const stat = agg.tiers[t.key]?.[p.field];
      const cy = plotY + 48 + i * 72;
      parts.push(`<text x="${plotX - 10}" y="${cy + 4}" text-anchor="end" class="t-label">${esc(t.label)}</text>`);
      if (!stat || stat.median === null) {
        parts.push(`<text x="${plotX + 8}" y="${cy + 4}" class="t-muted">Chưa có dữ liệu</text>`);
        return;
      }
      const xMed = mapX(stat.median);
      const barW = Math.max(4, xMed - plotX);
      parts.push(`<rect x="${plotX}" y="${cy - 12}" width="${barW.toFixed(1)}" height="24" rx="4" fill="${t.color}" opacity="0.88"/>`);

      // Thanh sai số CI 95%
      if (stat.medianCi?.[0] != null && stat.medianCi?.[1] != null) {
        const xLo = mapX(stat.medianCi[0]);
        const xHi = mapX(stat.medianCi[1]);
        parts.push(`<line x1="${xLo.toFixed(1)}" y1="${cy}" x2="${xHi.toFixed(1)}" y2="${cy}" stroke="${c.ink}" stroke-width="2"/>`);
        parts.push(`<line x1="${xLo.toFixed(1)}" y1="${cy - 6}" x2="${xLo.toFixed(1)}" y2="${cy + 6}" stroke="${c.ink}" stroke-width="2"/>`);
        parts.push(`<line x1="${xHi.toFixed(1)}" y1="${cy - 6}" x2="${xHi.toFixed(1)}" y2="${cy + 6}" stroke="${c.ink}" stroke-width="2"/>`);
      }

      // Chấm p95
      let labelX = xMed;
      if (stat.p95 !== null) {
        const xP95 = mapX(stat.p95);
        parts.push(`<circle cx="${xP95.toFixed(1)}" cy="${cy}" r="4.5" fill="${c.bg}" stroke="${c.ink}" stroke-width="2"/>`);
        labelX = Math.max(xMed, xP95);
      }

      // Nhãn trực tiếp
      const textStr = `${fmtMsShort(stat.median)} · p95 ${fmtMsShort(stat.p95)}`;
      const txPos = Math.min(plotX + plotW - 4, labelX + 10);
      const anchor = labelX > plotX + plotW - 110 ? "end" : "start";
      const finalX = anchor === "end" ? plotX + plotW - 4 : txPos;
      const finalY = anchor === "end" ? cy - 17 : cy + 4;
      parts.push(`<text x="${finalX.toFixed(1)}" y="${finalY}" text-anchor="${anchor}" class="t-val">${esc(textStr)}</text>`);
    });
  }

  return svgShell({ width, height, theme, title, subtitle, footer, body: parts.join("\n  ") });
}

// 2. Biểu đồ Precision / Recall theo tầng (nhãn trực tiếp, 0–100%).
export function renderPrChart(agg, theme = "light") {
  const c = PALETTE[theme];
  const width = 880;
  const height = 400;
  const tiers = [
    { key: "edge", label: "Edge", color: c.edge },
    { key: "stream", label: "Stream", color: c.stream },
    { key: "batch", label: "Batch", color: c.batch },
  ];
  const metrics = [
    { key: "precision", label: "Precision (giao dịch)" },
    { key: "recall", label: "Recall (giao dịch)" },
    { key: "caseRecall", label: "Recall (theo vụ)" },
  ];

  const eCaseR = agg.tiers.edge.caseRecall;
  const title = eCaseR !== null
    ? `Chất lượng phát hiện tương đồng cả 3 tầng — Recall theo vụ đạt ${(eCaseR * 100).toFixed(1)}%`
    : "Precision và Recall theo từng tầng xử lý";
  const subtitle = "Đơn vị: % · Cùng bộ luật và mô hình chạy độc lập ở edge, stream và batch (loại warmup và via=direct)";
  const seeds = (agg.runs ?? []).map((r) => r.seed).join(", ");
  const date = (agg.generatedAt ?? new Date().toISOString()).slice(0, 10);
  const footer = `Nguồn: ${agg.runs?.length ?? 1} lượt chạy (seed ${seeds || "—"}) · ${agg.counts?.fraudCases ?? 0} vụ gian lận · ngày ${date}`;

  const plotX = 76;
  const plotY = 112;
  const plotW = width - 116;
  const plotH = 212;
  const parts = [];

  // Lưới ngang 0..100%
  for (let pct = 0; pct <= 100; pct += 25) {
    const y = plotY + plotH - (pct / 100) * plotH;
    parts.push(`<line x1="${plotX}" y1="${y.toFixed(1)}" x2="${plotX + plotW}" y2="${y.toFixed(1)}" stroke="${c.grid}" stroke-dasharray="${pct === 0 ? "" : "3,3"}"/>`);
    parts.push(`<text x="${plotX - 10}" y="${y + 4}" text-anchor="end" class="t-axis">${pct}%</text>`);
  }

  const groupW = plotW / metrics.length;
  const barW = 46;
  const gap = 14;

  metrics.forEach((m, gi) => {
    const gx = plotX + gi * groupW + groupW / 2;
    const totalBarsW = tiers.length * barW + (tiers.length - 1) * gap;
    const startX = gx - totalBarsW / 2;

    tiers.forEach((t, ti) => {
      const val = agg.tiers[t.key]?.[m.key];
      const bx = startX + ti * (barW + gap);
      const pct = val === null || val === undefined ? 0 : val * 100;
      const bh = (pct / 100) * plotH;
      const by = plotY + plotH - bh;
      parts.push(`<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW}" height="${Math.max(2, bh).toFixed(1)}" rx="5" fill="${t.color}" opacity="0.9"/>`);
      const labelTxt = val === null || val === undefined ? "—" : `${pct.toFixed(1)}%`;
      parts.push(`<text x="${(bx + barW / 2).toFixed(1)}" y="${Math.max(plotY - 6, by - 7).toFixed(1)}" text-anchor="middle" class="t-val">${labelTxt}</text>`);
      parts.push(`<text x="${(bx + barW / 2).toFixed(1)}" y="${plotY + plotH + 18}" text-anchor="middle" class="t-muted">${t.label}</text>`);
    });

    parts.push(`<text x="${gx.toFixed(1)}" y="${plotY + plotH + 38}" text-anchor="middle" class="t-label">${esc(m.label)}</text>`);
  });

  return svgShell({ width, height, theme, title, subtitle, footer, body: parts.join("\n  ") });
}

// 3. Biểu đồ chi phí inline (RTT client inline=1 vs inline=0)
export function renderInlineChart(inlineData, theme = "light") {
  const c = PALETTE[theme];
  const width = 820;
  const height = 360;
  const on = inlineData.inlineOn;
  const off = inlineData.inlineOff;
  const deltaP50 = on.median !== null && off.median !== null ? Math.round((on.median - off.median) * 10) / 10 : null;
  const title = deltaP50 !== null
    ? `Chi phí kiểm tra inline tại edge: ${deltaP50 >= 0 ? "+" : ""}${deltaP50} ms ở trung vị (p50)`
    : "So sánh RTT phía client khi bật và tắt kiểm tra inline";
  const subtitle = `Đơn vị: ms · ${inlineData.totalRequests ?? (on.n + off.n)} request tuần tự xen kẽ inline=1 / inline=0 · Thanh sai số = CI 95%`;
  const date = (inlineData.generatedAt ?? new Date().toISOString()).slice(0, 10);
  const footer = `Nguồn: eval/inline_cost.js · ${inlineData.target ?? "deploy"} · ngày ${date}`;

  const rows = [
    { label: "inline = 1 (p50)", val: on.median, ci: on.medianCi, color: c.edge },
    { label: "inline = 0 (p50)", val: off.median, ci: off.medianCi, color: c.central },
    { label: "inline = 1 (p95)", val: on.p95, ci: on.p95Ci, color: c.stream },
    { label: "inline = 0 (p95)", val: off.p95, ci: off.p95Ci, color: c.central },
  ];

  const maxVal = Math.max(50, ...rows.flatMap((r) => [r.val ?? 0, r.ci?.[1] ?? 0])) * 1.18;
  const plotX = 164;
  const plotY = 104;
  const plotW = width - 224;
  const plotH = 200;
  const mapX = (v) => plotX + (Math.max(0, v) / maxVal) * plotW;

  const parts = [];
  for (let i = 0; i <= 4; i++) {
    const v = (maxVal * i) / 4;
    const gx = mapX(v);
    parts.push(`<line x1="${gx.toFixed(1)}" y1="${plotY}" x2="${gx.toFixed(1)}" y2="${plotY + plotH}" stroke="${c.grid}" stroke-dasharray="${i === 0 ? "" : "3,3"}"/>`);
    parts.push(`<text x="${gx.toFixed(1)}" y="${plotY + plotH + 18}" text-anchor="middle" class="t-axis">${Math.round(v)} ms</text>`);
  }

  rows.forEach((r, idx) => {
    const cy = plotY + 28 + idx * 48;
    parts.push(`<text x="${plotX - 12}" y="${cy + 4}" text-anchor="end" class="t-label">${esc(r.label)}</text>`);
    if (r.val === null) return;
    const xEnd = mapX(r.val);
    parts.push(`<rect x="${plotX}" y="${cy - 12}" width="${Math.max(3, xEnd - plotX).toFixed(1)}" height="24" rx="4" fill="${r.color}" opacity="0.88"/>`);
    let labelX = xEnd;
    if (r.ci?.[0] != null && r.ci?.[1] != null) {
      const xLo = mapX(r.ci[0]);
      const xHi = mapX(r.ci[1]);
      parts.push(`<line x1="${xLo.toFixed(1)}" y1="${cy}" x2="${xHi.toFixed(1)}" y2="${cy}" stroke="${c.ink}" stroke-width="2"/>`);
      parts.push(`<line x1="${xLo.toFixed(1)}" y1="${cy - 5}" x2="${xLo.toFixed(1)}" y2="${cy + 5}" stroke="${c.ink}" stroke-width="2"/>`);
      parts.push(`<line x1="${xHi.toFixed(1)}" y1="${cy - 5}" x2="${xHi.toFixed(1)}" y2="${cy + 5}" stroke="${c.ink}" stroke-width="2"/>`);
      labelX = Math.max(xEnd, xHi);
    }
    const ciTxt = r.ci?.[0] != null ? ` [${Math.round(r.ci[0])}–${Math.round(r.ci[1])}]` : "";
    parts.push(`<text x="${(labelX + 8).toFixed(1)}" y="${cy + 4}" class="t-val">${Math.round(r.val)} ms${ciTxt}</text>`);
  });

  return svgShell({ width, height, theme, title, subtitle, footer, body: parts.join("\n  ") });
}

// 4. Biểu đồ Edge vs Central theo vùng địa lý (Globalping)
export function renderEdgeVsCentralChart(gpData, theme = "light") {
  const c = PALETTE[theme];
  const width = 900;
  const height = 420;
  const regions = gpData.regions ?? [];

  const title = "Độ trễ đầu-cuối (TTFB / Total) theo 6 vùng: Edge DO so với Central (APAC)";
  const subtitle = "Đơn vị: ms · Cột đặc = p50 (trung vị), chấm tròn = p95 · Central = DO ghim vùng APAC (mô phỏng tập trung)";
  const date = (gpData.generatedAt ?? new Date().toISOString()).slice(0, 10);
  const footer = `Nguồn: Globalping API (${gpData.totalMeasurements ?? 0} phép đo, bỏ vòng 1 khởi tạo DO) · ngày ${date}`;

  const maxVal = Math.max(
    100,
    ...regions.flatMap((r) => [r.edge?.total?.p95 ?? 0, r.central?.total?.p95 ?? 0, r.edge?.total?.median ?? 0, r.central?.total?.median ?? 0]),
  ) * 1.15;

  const plotX = 72;
  const plotY = 114;
  const plotW = width - 104;
  const plotH = 224;
  const mapY = (v) => plotY + plotH - (Math.max(0, v) / maxVal) * plotH;

  const parts = [];
  // Chú thích inline ngay đầu vùng vẽ
  parts.push(`<rect x="${plotX}" y="84" width="12" height="12" rx="3" fill="${c.edge}"/><text x="${plotX + 18}" y="94" class="t-label">Edge (DO gần vùng)</text>`);
  parts.push(`<rect x="${plotX + 180}" y="84" width="12" height="12" rx="3" fill="${c.batch}"/><text x="${plotX + 198}" y="94" class="t-label">Central (DO ghim APAC)</text>`);
  parts.push(`<circle cx="${plotX + 400}" cy="90" r="4.5" fill="${c.bg}" stroke="${c.ink}" stroke-width="2"/><text x="${plotX + 412}" y="94" class="t-muted">p95</text>`);

  for (let i = 0; i <= 4; i++) {
    const v = (maxVal * i) / 4;
    const gy = mapY(v);
    parts.push(`<line x1="${plotX}" y1="${gy.toFixed(1)}" x2="${plotX + plotW}" y2="${gy.toFixed(1)}" stroke="${c.grid}" stroke-dasharray="${i === 0 ? "" : "3,3"}"/>`);
    parts.push(`<text x="${plotX - 10}" y="${gy + 4}" text-anchor="end" class="t-axis">${Math.round(v)}</text>`);
  }

  const groupW = plotW / Math.max(1, regions.length);
  const barW = 34;
  const gap = 8;

  regions.forEach((r, idx) => {
    const gx = plotX + idx * groupW + groupW / 2;
    const items = [
      { stat: r.edge?.total, color: c.edge, x: gx - barW - gap / 2 },
      { stat: r.central?.total, color: c.batch, x: gx + gap / 2 },
    ];
    for (const it of items) {
      if (!it.stat || it.stat.median === null) continue;
      const yMed = mapY(it.stat.median);
      const bh = Math.max(2, plotY + plotH - yMed);
      parts.push(`<rect x="${it.x.toFixed(1)}" y="${yMed.toFixed(1)}" width="${barW}" height="${bh.toFixed(1)}" rx="4" fill="${it.color}" opacity="0.88"/>`);
      if (it.stat.p95 !== null) {
        const yP95 = mapY(it.stat.p95);
        parts.push(`<line x1="${(it.x + barW / 2).toFixed(1)}" y1="${yMed.toFixed(1)}" x2="${(it.x + barW / 2).toFixed(1)}" y2="${yP95.toFixed(1)}" stroke="${c.ink}" stroke-width="1.5" stroke-dasharray="2,2"/>`);
        parts.push(`<circle cx="${(it.x + barW / 2).toFixed(1)}" cy="${yP95.toFixed(1)}" r="4" fill="${c.bg}" stroke="${c.ink}" stroke-width="2"/>`);
      }
      parts.push(`<text x="${(it.x + barW / 2).toFixed(1)}" y="${Math.max(plotY - 4, yMed - 6).toFixed(1)}" text-anchor="middle" class="t-val">${Math.round(it.stat.median)}</text>`);
    }
    parts.push(`<text x="${gx.toFixed(1)}" y="${plotY + plotH + 22}" text-anchor="middle" class="t-label">${esc(r.region)}</text>`);
  });

  return svgShell({ width, height, theme, title, subtitle, footer, body: parts.join("\n  ") });
}
