#!/usr/bin/env node
// Tự động quay video demo (1920×1080, 30 fps, H.264, +faststart) trên bản deploy thật (Phase D).
// Xuất SONG SONG trong cùng một lần quay với cùng mốc thời gian (lệch <= ±0.5 s):
//   1. video/out/demo.mp4                 (không tiếng)
//   2. video/out/demo_voiced_gemini.mp4   (1 model duy nhất gemini-3.8-flash-tts / Charon, 48 kHz AAC 128k)
//   3. video/out/demo_voiced_google.mp4   (giọng nam cố định vi-VN-Neural2-D, 48 kHz AAC 128k)
//   4. video/out/transcript.md (ghi rõ provider/model/voice từng câu), demo.srt, chapters.json, poster.jpg
// Cách chạy: node video/record.js --target https://tx-alert.<subdomain>.workers.dev --key <ADMIN_KEY>
import { parseArgs } from "node:util";
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { buildScenes } from "./scenes.js";

const DIR = import.meta.dirname;
const ROOT = path.resolve(DIR, "..");
const REPO = path.resolve(ROOT, "..");
const OUT = path.join(DIR, "out");
const TTS_DIR = path.join(DIR, "tts");
const RESULTS_DIR = path.join(ROOT, "results");

// Tự nạp video/.env nếu tồn tại (trước khi import tts.js)
const envPath = path.join(DIR, ".env");
if (fs.existsSync(envPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envPath);
}

const ttsMod = await import("./tts.js");

function loadDep(name) {
  const candidates = [
    path.join(DIR, "package.json"),
    path.join(REPO, "demo", "video", "package.json"),
  ];
  for (const pkg of candidates) {
    if (!fs.existsSync(pkg)) continue;
    try { return createRequire(pkg)(name); } catch {}
  }
  throw new Error(`Cannot resolve "${name}". Install it in mini-project/video/ or demo/video/.`);
}

const { chromium } = loadDep("playwright");
const ffmpeg = loadDep("ffmpeg-static");

const { values: args } = parseArgs({
  options: {
    target: { type: "string" },
    key: { type: "string" },
    port: { type: "string", default: "9012" },
    "skip-warmup": { type: "boolean", default: false },
    "skip-reset": { type: "boolean", default: false },
    "tts-only": { type: "boolean", default: false },
    providers: { type: "string", default: "gemini,google" },
  },
  strict: true,
});

const TARGET = args.target?.replace(/\/+$/, "");
const ADMIN_KEY = args.key;
if (!args["tts-only"] && (!TARGET || !ADMIN_KEY)) {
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

function readJsonIfExists(p) {
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null;
}

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(TTS_DIR, { recursive: true });

// Nạp số liệu thật từ results/ để lời thoại cảnh 8 khớp 100%
const metrics = readJsonIfExists(path.join(RESULTS_DIR, "metrics.json"));
const inline = readJsonIfExists(path.join(RESULTS_DIR, "inline.json"));
const gp = readJsonIfExists(path.join(RESULTS_DIR, "edge_vs_central.json"));
const SCENES = buildScenes({ metrics, inline, gp });
const ALL_LINES = SCENES.flatMap((s) => s.lines);

// ---------- 1. Tổng hợp trước audio (1 model duy nhất mỗi provider, không tự fallback) ----------
function audioDuration(file) {
  const out = execFileSync("afinfo", [file]).toString();
  const m = /estimated duration:\s*([\d.]+)/.exec(out);
  if (!m) throw new Error(`Cannot parse duration from afinfo for ${file}`);
  return Number(m[1]);
}

function probeMedia(file) {
  let stderr = "";
  try {
    execFileSync(ffmpeg, ["-i", file], { stdio: ["ignore", "pipe", "pipe"] });
  } catch (err) {
    stderr = String(err.stderr ?? "");
  }
  const dm = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(stderr);
  const durationSec = dm ? Number(dm[1]) * 3600 + Number(dm[2]) * 60 + Number(dm[3]) : null;
  const am = /Audio:\s*[^\n]*?(\d+)\s*Hz/.exec(stderr);
  const sampleRateHz = am ? Number(am[1]) : null;
  return { durationSec, sampleRateHz };
}

const requestedProviders = args.providers.split(",").map((s) => s.trim()).filter(Boolean);
const activeProviders = [];
for (const pk of requestedProviders) {
  const meta = ttsMod.getProviderMeta(pk);
  if (!meta.hasKey) {
    throw new Error(`Thiếu API key cho provider "${pk}" trong video/.env`);
  }
  activeProviders.push(meta);
}

// clipsByProvider[provider][lineId] = { file, audioDur, provider, model, voice }
const clipsByProvider = {};

async function synthBatch(meta, concurrency) {
  console.log(`Synthesizing ${ALL_LINES.length} lines with ${meta.label} (concurrency=${concurrency})...`);
  const map = {};
  let cursor = 0;
  async function worker() {
    while (cursor < ALL_LINES.length) {
      const idx = cursor++;
      const l = ALL_LINES[idx];
      const res = await ttsMod.synthesizeFor(meta.provider, { id: l.id, text: l.ttsText });
      const dur = audioDuration(res.file);
      map[l.id] = { ...res, audioDur: dur };
      console.log(`  [${idx + 1}/${ALL_LINES.length}] ${l.id} (${meta.label}): ${dur.toFixed(2)}s`);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return map;
}

for (const meta of activeProviders) {
  // Google TTS gọi tối đa 4 request song song; Gemini tuần tự để tránh chạm RPM
  const conc = meta.provider === "google" ? 4 : 1;
  clipsByProvider[meta.provider] = await synthBatch(meta, conc);
}

// Tính slot chung cho mỗi câu = max(audioDur của các provider) + LINE_GAP để mọi bản khớp mốc ±0s
const slots = {};
for (const l of ALL_LINES) {
  const durs = activeProviders.map((m) => clipsByProvider[m.provider][l.id].audioDur);
  const maxDur = Math.max(...durs);
  slots[l.id] = { maxDur, slotDur: maxDur + LINE_GAP };
}
const estTotal = Object.values(slots).reduce((a, s) => a + s.slotDur, 0) + ALL_LINES.reduce((a, l) => a + (l.after ?? 0), 0);
console.log(`Prepared ${ALL_LINES.length} lines across [${activeProviders.map((m) => m.label).join(", ")}], estimated ~${Math.round(estTotal)}s.`);

if (args["tts-only"]) {
  console.log("--tts-only completed successfully.");
  process.exit(0);
}

// ---------- 2. Dọn D1 (POST /reset) + Warmup tài khoản Bình và CT ----------
if (!args["skip-reset"]) {
  console.log("Resetting remote D1 via POST /reset for a clean dashboard...");
  const r = await fetch(`${TARGET}/reset`, {
    method: "POST",
    headers: { "x-admin-key": ADMIN_KEY },
  });
  if (!r.ok) throw new Error(`POST /reset failed: HTTP ${r.status}`);
  console.log("  D1 reset OK.");
}

const stamp = Date.now().toString(36).slice(-6);
const accPrefix = `v${stamp}`;
const anAcc = `${accPrefix}-an`;
const binhAcc = `${accPrefix}-binh`;
const ctAcc = `${accPrefix}-ct`;
const anDev = `dev-${anAcc}-1`;
const binhKnownDev = `dev-${binhAcc}-1`;
const ctDev = `dev-${ctAcc}-1`;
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
  for (let i = 1; i <= 6; i++) {
    const [rb, rc] = await Promise.all([
      postTx({
        txId: `${runId}:binh-w${i}`,
        runId,
        accountId: binhAcc,
        toAccount: `${binhAcc}-me`,
        amount: 250_000 + i * 20_000,
        deviceId: binhKnownDev,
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
    console.log(`  warmup ${i}/6 done (binh=${rb?.decision}, ct=${rc?.decision})`);
    if (i < 6) await sleep(15_000);
  }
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
    res.writeHead(404); res.end("Not found"); return;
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
await page.evaluate((cfg) => window.stage.init(cfg), { target: TARGET, accPrefix, anDev, runId });

async function findFrameById(frameId) {
  for (let i = 0; i < 120; i++) {
    const handle = await page.$(`#${frameId}`);
    if (handle) {
      const fr = await handle.contentFrame();
      if (fr && fr.url() && fr.url() !== "about:blank") {
        await fr.waitForLoadState("domcontentloaded").catch(() => {});
        return fr;
      }
    }
    await sleep(100);
  }
  throw new Error(`Frame not found: #${frameId}`);
}

const walletAn = await findFrameById("wallet-an");
const walletBinh = await findFrameById("wallet-binh");
const dashFull = await findFrameById("dash-full");
await findFrameById("dash-split");

// Gắn sẵn thiết bị quen cho An trong localStorage để cảnh 3 đăng nhập là thiết bị quen (không hiện banner mới)
await walletAn.evaluate(({ anAcc, anDev }) => {
  sessionStorage.clear();
  localStorage.setItem("novapay_browser_device_id", anDev);
  localStorage.setItem("novapay_known_devices", JSON.stringify({ [anAcc]: [anDev] }));
}, { anAcc, anDev });
await sleep(1200);

const st = (fn, ...a) => page.evaluate(([fn, a]) => window.stage[fn](...a), [fn, a]);

// ---------- 5. Ghi hình video không tiếng (1920×1080, 30 fps, H.264, +faststart) ----------
const outSilent = path.join(OUT, "demo.mp4");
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
  outSilent,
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

  // Cảnh 3a: An đăng nhập trên thiết bị quen
  async anLogin() {
    await walletAn.locator('button[data-demo="an"]').click();
    await sleep(350);
    await walletAn.locator("#pin").fill("123456");
    await sleep(300);
    await walletAn.locator("#submit-btn").click();
    await walletAn.waitForSelector("#act-transfer", { timeout: 10_000 });
  },

  // Cảnh 3b: An chuyển 200.000 ₫ cho Mẹ (luồng 3 bước thật) → ALLOW
  async anNormalTx() {
    await walletAn.locator("#act-transfer").click();
    await sleep(450);
    await walletAn.locator('.recipient-btn[data-to="me"]').click();
    await sleep(250);
    await walletAn.locator("#to-step-amount").click();
    await sleep(400);
    await walletAn.locator('.quick-chip[data-amt="200000"]').click();
    await sleep(300);
    await walletAn.locator("#to-step-confirm").click();
    await sleep(600);
    await walletAn.locator("#confirm-send").click();
    await walletAn.waitForSelector("#view-success.active", { timeout: 10_000 });
  },

  // Cảnh 4: An chuyển tiền dồn dập → giao dịch thứ 6 bật bottom sheet OTP 6 ô
  async anBurst() {
    await walletAn.locator('#view-success [data-go="home"]').click().catch(() => {});
    await sleep(300);
    await walletAn.locator("#act-transfer").click();
    await sleep(250);
    await walletAn.locator('.recipient-btn[data-to="stranger"]').click();
    await walletAn.locator("#to-step-amount").click();
    await sleep(200);
    await walletAn.locator('.quick-chip[data-amt="50000"]').click();
    await walletAn.locator("#to-step-confirm").click();
    await sleep(250);
    // Gửi 5 lần liên tiếp (tính cả giao dịch 200k trước đó là giao dịch 2..6 trong 60s → giao dịch 6 kích hoạt FLAG + OTP)
    for (let i = 0; i < 6; i++) {
      const otpOpen = await walletAn.locator("#otp-sheet.open").isVisible().catch(() => false);
      if (otpOpen) break;
      const inSuccess = await walletAn.locator("#view-success.active").isVisible().catch(() => false);
      if (inSuccess) {
        await walletAn.locator('#view-success [data-go="amount"]').click();
        await sleep(120);
        await walletAn.locator("#to-step-confirm").click();
        await sleep(120);
      }
      await walletAn.locator("#confirm-send").click();
      await sleep(750);
    }
  },

  // Cảnh 5a: Đăng xuất khỏi An, kẻ gian chuyển thiết bị mới và đăng nhập tài khoản Bình → hiện banner thiết bị mới
  async binhLoginNewDevice() {
    await walletBinh.evaluate(() => sessionStorage.clear());
    await walletBinh.locator("#new-device-btn").click();
    await sleep(500);
    await walletBinh.locator('button[data-demo="binh"]').click();
    await sleep(350);
    await walletBinh.locator("#pin").fill("999999");
    await sleep(300);
    await walletBinh.locator("#submit-btn").click();
    await walletBinh.waitForSelector("#new-device-banner.show", { timeout: 10_000 });
  },

  // Cảnh 5b: Kẻ gian chuyển 20.000.000 ₫ cho Người lạ → BLOCK thật bởi new_device + amount_spike
  async binhTakeoverTx() {
    await walletBinh.locator("#act-transfer").click();
    await sleep(350);
    await walletBinh.locator('.recipient-btn[data-to="stranger"]').click();
    await sleep(250);
    await walletBinh.locator("#to-step-amount").click();
    await sleep(350);
    await walletBinh.locator('.quick-chip[data-amt="20000000"]').click();
    await sleep(350);
    await walletBinh.locator("#to-step-confirm").click();
    await sleep(600);
    await walletBinh.locator("#confirm-send").click();
    await walletBinh.waitForSelector("#view-block.active", { timeout: 10_000 });
  },

  // Cảnh 6: Mở panel chi tiết bên phải trên giao dịch 20 triệu của Bình (dashboard ?demo=1 đã ẩn traffic nền)
  async openBinhDetail() {
    for (let i = 0; i < 20; i++) {
      const row = dashFull.locator(`#alerts-tbody tr.clickable`, { hasText: binhAcc }).first();
      if (await row.isVisible().catch(() => false)) {
        await row.click();
        break;
      }
      await sleep(400);
    }
  },

  async triggerBatch() {
    await fetch(`${TARGET}/batch?windowMin=10`, {
      method: "POST",
      headers: { "x-admin-key": ADMIN_KEY },
    }).catch(() => {});
  },

  async sendCardTesting() {
    // Đóng panel chi tiết cũ để thấy bảng cảnh báo rõ ràng
    await dashFull.locator("#dt-close").click().catch(() => {});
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
      await sleep(450);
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

  async openCtDetail() {
    for (let i = 0; i < 20; i++) {
      const row = dashFull.locator(`#alerts-tbody tr.clickable`, { hasText: ctAcc }).first();
      if (await row.isVisible().catch(() => false)) {
        await row.click();
        break;
      }
      await sleep(400);
    }
  },

  async loadResults() {
    await st("loadResults");
  },
};

// ---------- 7. Chạy 9 cảnh theo đúng thời lượng slot chung ----------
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

      const slot = slots[line.id];
      const durSec = slot.slotDur + (line.after ?? 0);
      await Promise.all([actionPromise, sleep(Math.round(durSec * 1000))]);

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
        slotSec: endSec - startSec,
        text: line.text,
        ttsText: line.ttsText,
        clips: Object.fromEntries(activeProviders.map((m) => [m.provider, clipsByProvider[m.provider][line.id]])),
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

const totalSec = recSec();

// ---------- 8. Ghép bản CÓ TIẾNG cho từng provider (đúng 48 kHz AAC 128k) ----------
const voicedOutputs = [];
for (const meta of activeProviders) {
  const outVoiced = path.join(OUT, `demo_voiced_${meta.provider}.mp4`);
  const inputs = ["-i", outSilent];
  const filters = [];
  const mixInputs = [];

  transcriptEntries.forEach((e, idx) => {
    const c = e.clips[meta.provider];
    inputs.push("-i", c.file);
    const inputIdx = idx + 1;
    const delayMs = Math.max(0, Math.round(e.startSec * 1000));
    const fadeOutSt = Math.max(0, c.audioDur - 0.3).toFixed(3);
    filters.push(
      `[${inputIdx}:a]aresample=48000,aformat=channel_layouts=mono,afade=t=in:st=0:d=0.3,afade=t=out:st=${fadeOutSt}:d=0.3,adelay=${delayMs}|${delayMs}[a${idx}]`,
    );
    mixInputs.push(`[a${idx}]`);
  });

  // loudnorm có thể tự nội suy lên 96 kHz → ép aresample=48000 và -ar 48000 để xuất đúng 48 kHz
  filters.push(
    `${mixInputs.join("")}amix=inputs=${transcriptEntries.length}:duration=longest:dropout_transition=0:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,apad[aout]`,
  );

  console.log(`Muxing voiced video -> ${outVoiced} (${meta.label})...`);
  execFileSync(
    ffmpeg,
    [
      "-y",
      "-loglevel", "error",
      ...inputs,
      "-filter_complex", filters.join(";"),
      "-map", "0:v:0",
      "-map", "[aout]",
      "-c:v", "copy",
      "-c:a", "aac",
      "-ar", "48000",
      "-ac", "1",
      "-b:a", "128k",
      "-shortest",
      "-movflags", "+faststart",
      outVoiced,
    ],
    { stdio: "inherit" },
  );
  voicedOutputs.push({ meta, path: outVoiced });
}

// ---------- 9. Xuất transcript.md (ghi rõ provider/model/voice từng câu), demo.srt, chapters.json ----------
const transcriptMd = [
  "# Transcript video demo (khớp mốc bản không tiếng và các bản lồng tiếng)",
  "",
  `- **Target:** \`${TARGET}\` · **Thời lượng:** ${fmtClock(totalSec)} (${totalSec.toFixed(2)} s) · **Ngày quay:** ${new Date().toISOString().slice(0, 10)}`,
  `- **Bản không tiếng:** \`video/out/demo.mp4\` (1920×1080, 30 fps, H.264, \`+faststart\`)`,
  ...voicedOutputs.map((v) => `- **Bản có tiếng (${v.meta.label}):** \`video/out/${path.basename(v.path)}\` (AAC 128 kbps, 48 kHz mono, loudnorm -16 LUFS)`),
  "",
  ...SCENES.flatMap((scene) => {
    const items = transcriptEntries.filter((e) => e.sceneId === scene.id);
    const chap = chapters.find((c) => c.id === scene.id);
    return [
      `## ${chap?.timecode ?? "00:00"} — ${scene.title}`,
      "",
      ...items.map((e) => {
        const metaCols = activeProviders
          .map((m) => {
            const c = e.clips[m.provider];
            return `${c.provider}/${c.model}/${c.voice} ${c.audioDur.toFixed(2)}s`;
          })
          .join(" · ");
        return `- **\`${fmtClock(e.startSec)} – ${fmtClock(e.endSec)}\`** (${e.id}, slot ${e.slotSec.toFixed(2)}s · ${metaCols}): ${e.text}`;
      }),
      "",
    ];
  }),
].filter((l, i, arr) => !(l === "" && arr[i - 1] === "")).join("\n");
fs.writeFileSync(path.join(OUT, "transcript.md"), transcriptMd);

const srt = transcriptEntries
  .map((e, idx) => `${idx + 1}\n${fmtSrt(e.startSec)} --> ${fmtSrt(e.endSec)}\n${e.text}\n`)
  .join("\n");
fs.writeFileSync(path.join(OUT, "demo.srt"), srt);

fs.writeFileSync(path.join(OUT, "chapters.json"), JSON.stringify({ durationSec: Math.round(totalSec), chapters }, null, 2) + "\n");

// ---------- 10. Tự kiểm D2/D3 (thời lượng <= 4 phút, 1 model/giọng duy nhất, 48 kHz, |Δ| <= 0.5s, 0 cắt/chồng) ----------
const silentInfo = probeMedia(outSilent);
const silentMb = (fs.statSync(outSilent).size / (1024 * 1024)).toFixed(2);

console.log("\n=== Video self-check (Phase D) ===");
console.log(`Silent : ${outSilent} (${silentMb} MB, ${silentInfo.durationSec?.toFixed(2)}s)`);

let failed = false;
if (silentInfo.durationSec != null && silentInfo.durationSec > 240) {
  console.error(`FAIL: video duration ${silentInfo.durationSec.toFixed(2)}s > 240s (4 min limit)`);
  failed = true;
}

for (const v of voicedOutputs) {
  const info = probeMedia(v.path);
  const mb = (fs.statSync(v.path).size / (1024 * 1024)).toFixed(2);
  const diff = silentInfo.durationSec != null && info.durationSec != null ? Math.abs(silentInfo.durationSec - info.durationSec) : null;
  const modelsUsed = new Set(transcriptEntries.map((e) => `${e.clips[v.meta.provider].model}/${e.clips[v.meta.provider].voice}`));
  let clipped = 0;
  let overlaps = 0;
  for (let i = 0; i < transcriptEntries.length; i++) {
    const e = transcriptEntries[i];
    const next = transcriptEntries[i + 1];
    const dur = e.clips[v.meta.provider].audioDur;
    if (dur > e.slotSec) clipped++;
    if (next && e.startSec + dur > next.startSec) overlaps++;
  }
  console.log(
    `Voiced : ${v.path} (${mb} MB, ${info.durationSec?.toFixed(2)}s, |Δ|=${diff?.toFixed(2)}s, sr=${info.sampleRateHz}Hz, uniqueVoice=${modelsUsed.size} [${[...modelsUsed].join(",")}], clipped=${clipped}, overlaps=${overlaps})`,
  );
  if (modelsUsed.size !== 1 || info.sampleRateHz !== 48000 || (diff != null && diff > 0.5) || clipped > 0 || overlaps > 0) {
    failed = true;
  }
}

if (failed) {
  console.error("Video self-check FAILED!");
  process.exit(1);
}
console.log("Video self-check PASS!");
