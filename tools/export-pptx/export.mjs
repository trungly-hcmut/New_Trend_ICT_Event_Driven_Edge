// Xuất slide HTML ra PowerPoint (.pptx) và PDF.
// Mỗi slide PowerPoint là ảnh chụp Full HD từ chính trang web (giữ nguyên thiết kế), kèm:
//   - ghi chú thuyết trình ("Ý để nói") trong phần Notes của PowerPoint,
//   - link bấm được (tài liệu tham khảo, mã nguồn demo),
//   - video demo nhúng sẵn ở slide video để chiếu offline (nếu file video có thật),
//   - section theo chương để dễ di chuyển trong PowerPoint.
// PDF in từ chính trang web (mỗi slide một trang 16:9, chữ chọn/tìm được, link bấm được).
//
// Cách dùng (trong thư mục này):
//   npm install
//   npm run export                         # deck seminar ở gốc repo: PPTX VI + EN → assets/pptx/
//   npm run export:mini                    # deck mini project: PPTX + PDF VI + EN → mini-project/slides/assets/
//   npm run export -- --deck <thư mục>     # deck bất kỳ có index.html (+ deck.json tuỳ chọn)
//   npm run export -- --lang vi            # chỉ một ngôn ngữ
//   npm run export -- --pdf / --no-pdf     # bật / tắt xuất PDF (mặc định theo deck.json)
//   npm run export -- --no-pptx            # chỉ xuất PDF
//   npm run export -- --demo <URL Worker>  # truyền ?demo=<URL> cho trang khi chụp (mã QR demo)
//   npm run export -- --no-video           # không nhúng video
// Cần Google Chrome đã cài trên máy (hoặc đặt CHROME_PATH).
//
// deck.json (đặt cạnh index.html của deck, mọi trường đều tuỳ chọn):
//   { "file": "Ten-File", "title": { "vi": "…", "en": "…" }, "subject": { "vi": "…", "en": "…" },
//     "author": "…", "pptxDir": "assets/pptx", "pdfDir": "assets/pdf", "pdf": true, "background": "060A13" }

import { chromium } from "playwright-core";
import PptxGenJS from "pptxgenjs";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "../..");
const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

// deck seminar gốc — giữ nguyên hành vi cũ khi không truyền --deck
const SEMINAR = {
  file: "Batch-to-Realtime",
  title: {
    vi: "Từ Batch đến Real-time — Data pipeline hướng sự kiện với Serverless & Edge Computing",
    en: "From Batch to Real-time — Event-driven data pipelines with Serverless & Edge Computing",
  },
  subject: { vi: "Seminar Những xu hướng mới trong CNTT", en: "Seminar · New Trends in IT" },
  author: "Bùi Minh Hiếu, Ngô Lê Khoa, Lý Minh Trung",
  pptxDir: "assets/pptx",
  pdfDir: "assets/pdf",
  pdf: false,
  background: "060A13",
};

const DECK_DIR = arg("--deck") ? path.resolve(process.cwd(), arg("--deck")) : ROOT;
if (!fs.existsSync(path.join(DECK_DIR, "index.html"))) {
  console.error(`Không thấy ${path.join(DECK_DIR, "index.html")}`);
  process.exit(1);
}
const cfgFile = path.join(DECK_DIR, "deck.json");
const CFG = { ...SEMINAR, ...(fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, "utf8")) : {}) };

const langs = arg("--lang") ? [arg("--lang")] : ["vi", "en"];
const demoUrl = arg("--demo");
const withVideo = !args.includes("--no-video");
const withPptx = !args.includes("--no-pptx");
const withPdf = args.includes("--pdf") || (CFG.pdf && !args.includes("--no-pdf"));

const W = 1280, H = 720;           // kích thước slide trên web
const SCALE = 1.5;                 // ảnh 1920×1080
const SLIDE_W = 13.333, SLIDE_H = 7.5;
const inch = (px) => +(px * SLIDE_W / W).toFixed(3);
const rel = (p) => path.relative(ROOT, p) || ".";

async function launch() {
  const opts = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" };
  try {
    return await chromium.launch(opts);
  } catch (err) {
    console.error("Không mở được Google Chrome. Cài Chrome hoặc đặt CHROME_PATH=/đường/dẫn/tới/chrome.");
    throw err;
  }
}

function deckUrl(lang) {
  const q = new URLSearchParams({ lang });
  if (demoUrl) q.set("demo", demoUrl);
  return `${pathToFileURL(path.join(DECK_DIR, "index.html")).href}?export&${q}#/1`;
}

async function openDeck(page, lang) {
  await page.goto(deckUrl(lang));
  await page.waitForFunction(() => window.Deck && window.Deck.slides.length > 0);
  await page.evaluate(() => document.fonts.ready);
}

async function exportPptx(browser, lang) {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: SCALE });
  await openDeck(page, lang);

  // ảnh PNG trong suốt 1×1 làm "vùng bấm" cho link
  const clickArea = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    return c.toDataURL("image/png").replace(/^data:/, "");
  });

  const pres = new PptxGenJS();
  pres.layout = "LAYOUT_WIDE";
  pres.title = CFG.title[lang];
  pres.subject = CFG.subject[lang];
  pres.author = CFG.author;

  const count = await page.evaluate(() => window.Deck.slides.length);
  let section = null;

  for (let i = 0; i < count; i++) {
    await page.evaluate((n) => window.Deck.go(n), i);
    await page.waitForTimeout(120);
    // chờ ảnh trong slide (mã QR, ảnh chụp màn hình) tải xong
    await page.evaluate((n) => Promise.all(
      [...window.Deck.slides[n].querySelectorAll("img")].map((img) => img.complete || new Promise((r) => { img.onload = img.onerror = r; }))
    ), i);

    const info = await page.evaluate(({ n, lang }) => {
      const s = window.Deck.slides[n];
      const base = s.getBoundingClientRect();
      const rel = (r) => ({ x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height });
      const h = s.querySelector("h2, h1");
      const toc = s.dataset[lang === "vi" ? "tocVi" : "tocEn"];
      const ch = s.dataset.ch || "0";
      const chapter = (window.Deck.chapters[ch] || window.Deck.chapters["0"])[lang];
      const links = [...s.querySelectorAll("a[href]")]
        .filter((a) => /^https?:/.test(a.href) && a.getClientRects().length && getComputedStyle(a).visibility !== "hidden")
        .map((a) => ({ url: a.href, text: a.textContent.replace(/\s+/g, " ").trim(), ...rel(a.getBoundingClientRect()) }));
      const box = s.querySelector(".video-box:not(.missing)");
      return {
        chapter,
        title: (toc || (h ? h.innerText : "") || "").replace(/\s+/g, " ").trim(),
        notes: [...s.querySelectorAll(`.notes .${lang}`)].map((p) => p.textContent.replace(/\s+/g, " ").trim()).join("\n\n"),
        links,
        video: box ? { src: box.querySelector("source").getAttribute("src"), ...rel(box.getBoundingClientRect()) } : null,
      };
    }, { n: i, lang });

    // video: chỉ nhúng khi file có thật; lấy một khung hình làm ảnh bìa rồi ẩn video khỏi ảnh chụp slide
    let cover = null;
    const videoPath = info.video ? path.resolve(DECK_DIR, info.video.src) : null;
    if (info.video && withVideo && fs.existsSync(videoPath)) {
      await page.evaluate(async () => {
        const v = document.querySelector(".slide.active .video-box video");
        v.controls = false;
        v.muted = true;
        if (v.readyState < 2) await new Promise((r) => v.addEventListener("loadeddata", r, { once: true }));
        v.currentTime = 1.5;
        await new Promise((r) => v.addEventListener("seeked", r, { once: true }));
      });
      cover = "image/png;base64," + (await page.locator(".slide.active .video-box video").screenshot({ type: "png" })).toString("base64");
      await page.evaluate(() => { document.querySelector(".slide.active .video-box video").style.visibility = "hidden"; });
    }

    const shot = await page.screenshot({ type: "jpeg", quality: 88 });

    if (info.chapter !== section) {
      section = info.chapter;
      pres.addSection({ title: section });
    }
    const slide = pres.addSlide({ sectionTitle: section });
    slide.background = { color: CFG.background };
    slide.addImage({
      data: "image/jpeg;base64," + shot.toString("base64"),
      x: 0, y: 0, w: SLIDE_W, h: SLIDE_H,
      altText: info.title,
      objectName: `Slide ${i + 1}`,
    });
    for (const l of info.links) {
      slide.addImage({
        data: clickArea,
        x: inch(l.x), y: inch(l.y), w: inch(l.w), h: inch(l.h),
        hyperlink: { url: l.url, tooltip: l.url },
        altText: `Link: ${l.text}`,
        objectName: `Link ${l.text}`.slice(0, 60),
      });
    }
    if (cover) {
      slide.addMedia({
        type: "video",
        path: videoPath,
        cover,
        x: inch(info.video.x), y: inch(info.video.y), w: inch(info.video.w), h: inch(info.video.h),
        objectName: "Demo video",
      });
    }
    if (info.notes) slide.addNotes(info.notes);
    process.stdout.write(`\r[${lang} pptx] ${i + 1}/${count} ${info.title.slice(0, 56).padEnd(56)}`);
  }

  await page.close();
  const outDir = path.join(DECK_DIR, CFG.pptxDir);
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `${CFG.file}_${lang.toUpperCase()}.pptx`);
  await pres.writeFile({ fileName: file });
  const mb = (fs.statSync(file).size / 1024 / 1024).toFixed(1);
  console.log(`\n✓ ${rel(file)} (${mb} MB)`);
}

// PDF: in trang bằng CSS @media print của deck (mỗi slide một trang 1280×720)
async function exportPdf(browser, lang) {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  await openDeck(page, lang);
  await page.evaluate(() => Promise.all(
    [...document.images].map((img) => img.complete || new Promise((r) => { img.onload = img.onerror = r; }))
  ));
  // PDF không phát được video: tắt thanh điều khiển (kèm vòng xoay đang tải) để chỉ còn ảnh bìa
  await page.evaluate(() => document.querySelectorAll("video").forEach((v) => { v.controls = false; v.preload = "none"; }));
  await page.waitForTimeout(300);
  const outDir = path.join(DECK_DIR, CFG.pdfDir);
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `${CFG.file}_${lang.toUpperCase()}.pdf`);
  await page.pdf({ path: file, width: `${W}px`, height: `${H}px`, printBackground: true, preferCSSPageSize: true });
  await page.close();
  const mb = (fs.statSync(file).size / 1024 / 1024).toFixed(1);
  console.log(`✓ ${rel(file)} (${mb} MB)`);
}

const browser = await launch();
try {
  for (const lang of langs) {
    if (withPptx) await exportPptx(browser, lang);
    if (withPdf) await exportPdf(browser, lang);
  }
} finally {
  await browser.close();
}
