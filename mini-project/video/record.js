#!/usr/bin/env node
// Tự động quay video demo KHÔNG TIẾNG (1920×1080, H.264, +faststart) trên bản deploy thật.
// Thời lượng mỗi câu = thời lượng `say -v Linh` đọc câu đó + 0,35 s (chỉ để căn giờ, không ghép tiếng).
// Đầu ra (trong video/out/, không commit): demo.mp4, transcript.md, demo.srt, chapters.json, poster.jpg.
// Cách chạy: node video/record.js --target https://tx-alert.<subdomain>.workers.dev --key <ADMIN_KEY>
import { parseArgs } from "node:util";
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { SCENES, ALL_LINES } from "./scenes.js";

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, "..");
const REPO = path.resolve(ROOT, "..");
const OUT = path.join(DIR, "out");
const TTS_DIR = path.join(DIR, "tts");
const RESULTS_DIR = path.join(ROOT, "results");

// Tái dùng playwright & ffmpeg-static từ mini-project/video/node_modules hoặc demo/video/node_modules
function loadDep(name) {
  const candidates = [
    path.join(DIR, "package.json"),
    path.join(REPO, "demo", "video", "package.json"),
  ];
  for (const pkg of candidates) {
    if (!fs.existsSync(pkg)) continue;
    try {
      const req = createRequire(pkg);
      return req(name);
    } catch {}
  }
  throw new Error(`Cannot resolve "${name}". Install it in mini-project/video/ or demo/video/.`);
}

const { chromium } = loadDep("playwright");
const ffmpeg = loadDep("ffmpeg-static");

const { values: args } = parseArgs({
  options: {
    target: { type: "string" },
    key: { type: "string" },
    voice: { type: "string", default: "Linh" },
    rate: { type: "string", default: "185" },
    port: { type: "string", default: "9012" },
    "skip-warmup": { type: "boolean", default: false },
  },
  strict: true,
});

const TARGET = args.target?.replace(/\/+$/, "");
const ADMIN_KEY = args.key;
if (!TARGET || !ADMIN_KEY) {
  console.error("Usage: node video/record.js --target <URL> --key <ADMIN_KEY>");
  process.exit(2);
}

const W = 1600;
const H = 900;
const DPR = 1.2; // 1600×900 × 1.2 = 1920×1080
const FPS = 30;
const LINE_GAP = 0.35;
const STAGE_PORT = Number(args.port);

const stripAnsi = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
const fmtClock = (sec) => {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
};
const fmtSrt = (sec) => {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.round((sec - Math.floor(sec)) * 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
};

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(TTS_DIR, { recursive: true });

// ---------- 1. Đo thời lượng từng câu bằng `say -v Linh` (chỉ để căn giờ) ----------
function aiffDuration(file) {
  const out = execFileSync("afinfo", [file]).toString();
  const m = /estimated duration:\s*([\d.]+)/.exec(out);
  if (!m) throw new Error(`Cannot parse duration from afinfo for ${file}`);
  return Number(m[1]);
}

const lineDurations = {};
for (const l of ALL_LINES) {
  const f = path.join(TTS_DIR, `${l.id}.aiff`);
  const tf = `${f}.txt`;
  if (!fs.existsSync(f) || !fs.existsSync(tf) || fs.readFileSync(tf, "utf8") !== l.text) {
    execFileSync("say", ["-v", args.voice, "-r", args.rate, "-o", f, l.text]);
    fs.writeFileSync(tf, l.text);
  }
  lineDurations[l.id] = aiffDuration(f) + LINE_GAP;
}
const estTotal = Object.values(lineDurations).reduce((a, b) => a + b, 0);
console.log(`Timed ${ALL_LINES.length} lines with say -v ${args.voice} (estimated ~${Math.round(estTotal)}s).`);

// ---------- 2. Warmup tài khoản Bình + tài khoản card_testing trước khi quay ----------
const stamp = Date.now().toString(36).slice(-6);
const anAcc = `v${stamp}-an`;
const binhAcc = `v${stamp}-binh`;
const ctAcc = `v${stamp}-ct`;
const runId = `vid-${stamp}`;

async function postTx(payload) {
  const res = await fetch(`${TARGET}/tx`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.json().catch(() => null);
}

if (!args["skip-warmup"]) {
  console.log(`Warming up ${binhAcc} and ${ctAcc} (6 txs spaced 15s apart)...`);
  const binhDev = `dev-${binhAcc}-1`;
  const ctDev = `dev-${ctAcc}-1`;
  for (let i = 1; i <= 6; i++) {
    await Promise.all([
      postTx({
        txId: `${runId}:binh-w${i}`,
        runId,
        accountId: binhAcc,
        toAccount: `${binhAcc}-me`,
        amount: 250_000 + i * 20_000,
        deviceId: binhDev,
        sentAt: Date.now(),
      }),
      postTx({
        txId: `${runId}:ct-w${i}`,
        runId,
        accountId: ctAcc,
        toAccount: `${ctAcc}-shop`,
        amount: 280_000 + (i % 3) * 20_000,
        deviceId: ctDev,
        sentAt: Date.now(),
      }),
    ]);
    console.log(`  warmup ${i}/6 done`);
    if (i < 6) await sleep(15_000);
  }
  console.log("Warmup completed. Cảnh 1–4 kéo dài > 60 s nên Bình và CT sẽ sạch cửa sổ 60 s trước khi tấn công.");
}

// ---------- 3. Máy chủ cục bộ phục vụ stage.html và results/*.json ----------
const server = http.createServer((req, res) => {
  const urlPath = new URL(req.url, `http://127.0.0.1:${STAGE_PORT}`).pathname;
  if (urlPath.startsWith("/results/")) {
    const rel = path.basename(urlPath);
    const fp = path.join(RESULTS_DIR, rel);
    if (fs.existsSync(fp)) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(fs.readFileSync(fp));
      return;
    }
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  res.end(fs.readFileSync(path.join(DIR, "stage.html")));
});
await new Promise((r) => server.listen(STAGE_PORT, "127.0.0.1", r));

// ---------- 4. Mở Chrome headless & khởi tạo sân khấu ----------
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({
  viewport: { width: W, height: H },
  deviceScaleFactor: DPR,
  locale: "vi-VN",
});
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${STAGE_PORT}/`, { waitUntil: "domcontentloaded" });
await page.evaluate((cfg) => window.stage.init(cfg), { target: TARGET, anAcc, binhAcc, runId });

async function findFrame(substr) {
  for (let i = 0; i < 120; i++) {
    const f = page.frames().find((fr) => fr.url().includes(substr));
    if (f) {
      await f.waitForLoadState("domcontentloaded").catch(() => {});
      return f;
    }
    await sleep(100);
  }
  throw new Error(`Frame not found: ${substr}`);
}

const walletAn = await findFrame(`acc=${encodeURIComponent(anAcc)}`);
const walletBinh = await findFrame(`acc=${encodeURIComponent(binhAcc)}`);
await findFrame("/dashboard");
await sleep(1500);

const st = (fn, ...a) => page.evaluate(([fn, a]) => window.stage[fn](...a), [fn, a]);

// ---------- 5. Khởi tạo bộ mã hoá ffmpeg (video không tiếng, H.264, +faststart) ----------
const outMp4 = path.join(OUT, "demo.mp4");
const enc = spawn(ffmpeg, [
  "-y",
  "-loglevel", "error",
  "-f", "image2pipe",
  "-framerate", String(FPS),
  "-c:v", "mjpeg",
  "-i", "-",
  "-an",
  "-vf", "scale=1920:1080:flags=lanczos,format=yuv420p",
  "-c:v", "libx264",
  "-preset", "medium",
  "-crf", "20",
  "-movflags", "+faststart",
  outMp4,
]);
const encDone = new Promise((res, rej) => {
  enc.on("close", (code) => (code === 0 ? res() : rej(new Error(`ffmpeg exited ${code}`))));
});

let t0 = null;
let lastFrame = null;
let written = 0;
function writeUntil(tsSec) {
  if (t0 === null || !lastFrame) return;
  const target = Math.round((tsSec - t0) * FPS);
  while (written < target) {
    enc.stdin.write(lastFrame);
    written++;
  }
}

const cdp = await context.newCDPSession(page);
cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
  cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  const ts = metadata.timestamp ?? Date.now() / 1000;
  if (t0 === null) t0 = ts;
  writeUntil(ts);
  lastFrame = Buffer.from(data, "base64");
});
await cdp.send("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: 1920, maxHeight: 1080 });
while (t0 === null) await sleep(50);

const recStartWall = Date.now();
const recSec = () => (Date.now() - recStartWall) / 1000;

// ---------- 6. Hành động tương tác cho từng cảnh ----------
let simProc = null;
let posterTaken = false;

const actions = {
  async startDemoSim() {
    if (simProc) return;
    simProc = spawn(
      process.execPath,
      [path.join(ROOT, "simulator", "sim.js"), "--target", TARGET, "--scenario", "demo", "--seed", "777"],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    readline.createInterface({ input: simProc.stdout }).on("line", (raw) => {
      const clean = stripAnsi(raw).trim();
      if (clean) st("log", clean).catch(() => {});
    });
  },

  async anNormalTx() {
    await walletAn.locator('button[data-to="me"]').click();
    await walletAn.locator('button[data-a="200000"]').click();
    await walletAn.locator("#send").click();
  },

  async anBurst() {
    await walletAn.locator('button[data-to="stranger"]').click();
    await walletAn.locator('button[data-a="50000"]').click();
    for (let i = 0; i < 6; i++) {
      await walletAn.locator("#send").click();
      await sleep(750);
    }
  },

  async binhTakeover() {
    await walletBinh.locator("#newdev").click();
    await sleep(300);
    await walletBinh.locator('button[data-to="stranger"]').click();
    await walletBinh.locator('button[data-a="20000000"]').click();
    await sleep(250);
    await walletBinh.locator("#send").click();
  },

  async triggerBatch() {
    // Chờ đủ vượt watermark 10 s rồi gọi batch thủ công để cột Batch có số ngay trong cảnh 6
    await fetch(`${TARGET}/batch?windowMin=10`, {
      method: "POST",
      headers: { "x-admin-key": ADMIN_KEY },
    }).catch(() => {});
  },

  async sendCardTesting() {
    const ctDev = `dev-${ctAcc}-1`;
    // 4 giao dịch nhỏ nhanh + 1 giao dịch 3.7x trung vị (~1.1 triệu) trên thiết bị quen -> chỉ ml_score bắt
    for (let i = 1; i <= 4; i++) {
      await postTx({
        txId: `${runId}:ct-p${i}`,
        runId,
        accountId: ctAcc,
        toAccount: `stranger-ct-${i}`,
        amount: 95_000,
        deviceId: ctDev,
        sentAt: Date.now(),
      });
      await sleep(500);
    }
    await postTx({
      txId: `${runId}:ct-cashout`,
      runId,
      accountId: ctAcc,
      toAccount: "stranger-ct-5",
      amount: 1_120_000,
      deviceId: ctDev,
      sentAt: Date.now(),
    });
  },

  async loadResults() {
    await st("loadResults");
  },
};

// ---------- 7. Chạy 9 cảnh theo đúng timing ----------
const chapters = [];
const transcriptEntries = [];

try {
  for (let si = 0; si < SCENES.length; si++) {
    const scene = SCENES[si];
    const chapSec = recSec();
    chapters.push({ id: scene.id, title: scene.title, startSec: Math.round(chapSec * 100) / 100, timecode: fmtClock(chapSec) });
    await st("setStep", si + 1, SCENES.length, scene.title);
    console.log(`[${fmtClock(chapSec)}] Scene ${si + 1}/${SCENES.length}: ${scene.title}`);

    for (const line of scene.lines) {
      const startSec = recSec();
      if (line.do?.mode) await st("setMode", line.do.mode);
      if (line.do?.title) await st("setTitle", line.do.title);
      if (line.do?.spotlight !== undefined) await st("spotlight", line.do.spotlight);

      const actionPromise = line.do?.action
        ? Promise.resolve().then(() => actions[line.do.action]()).catch((e) => console.warn(`Action ${line.do.action} warn:`, e.message))
        : Promise.resolve();

      const durSec = lineDurations[line.id] + (line.after ?? 0);
      await Promise.all([actionPromise, sleep(Math.round(durSec * 1000))]);

      // Chụp poster.jpg tại cảnh 6 (dashboard 3 tầng có số liệu đẹp)
      if (!posterTaken && scene.id === "06-tiers" && line.id === "s06-3") {
        await page.screenshot({ path: path.join(OUT, "poster.jpg"), type: "jpeg", quality: 90 });
        posterTaken = true;
      }

      const endSec = recSec();
      transcriptEntries.push({
        sceneId: scene.id,
        sceneTitle: scene.title,
        id: line.id,
        startSec,
        endSec,
        text: line.text,
      });
    }
  }
  await sleep(600);
} finally {
  if (simProc) simProc.kill("SIGTERM");
  writeUntil(Date.now() / 1000);
  await cdp.send("Page.stopScreencast").catch(() => {});
  enc.stdin.end();
  await encDone;
  await browser.close();
  server.close();
}

// ---------- 8. Xuất transcript.md, demo.srt, chapters.json ----------
const transcriptMd = [
  "# Transcript video demo (không tiếng — dùng để lồng tiếng)",
  "",
  `- **Target:** \`${TARGET}\` · **Thời lượng:** ${fmtClock(recSec())} · **Ngày quay:** ${new Date().toISOString().slice(0, 10)}`,
  `- **File video:** \`video/out/demo.mp4\` (1920×1080, 30 fps, H.264, \`+faststart\`, không âm thanh)`,
  "",
  ...SCENES.flatMap((scene) => {
    const items = transcriptEntries.filter((e) => e.sceneId === scene.id);
    const chap = chapters.find((c) => c.id === scene.id);
    return [
      `## ${chap?.timecode ?? "00:00"} — ${scene.title}`,
      "",
      ...items.map((e) => `- **\`${fmtClock(e.startSec)} – ${fmtClock(e.endSec)}\`** (${e.id}): ${e.text}`),
      "",
    ];
  }),
].join("\n");
fs.writeFileSync(path.join(OUT, "transcript.md"), transcriptMd);

const srt = transcriptEntries
  .map((e, idx) => `${idx + 1}\n${fmtSrt(e.startSec)} --> ${fmtSrt(e.endSec)}\n${e.text}\n`)
  .join("\n");
fs.writeFileSync(path.join(OUT, "demo.srt"), srt);

fs.writeFileSync(path.join(OUT, "chapters.json"), JSON.stringify({ durationSec: Math.round(recSec()), chapters }, null, 2) + "\n");

const sizeMb = (fs.statSync(outMp4).size / (1024 * 1024)).toFixed(2);
console.log(`\nDone! Video: ${outMp4} (${sizeMb} MB, ${fmtClock(recSec())})`);
console.log(`Outputs: transcript.md, demo.srt, chapters.json, poster.jpg`);
