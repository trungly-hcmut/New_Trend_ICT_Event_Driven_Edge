# Mini project: Cảnh báo giao dịch đáng ngờ tại edge

Giả lập giao dịch ví điện tử, phát hiện giao dịch đáng ngờ bằng bộ luật và mô hình hồi quy logistic nhẹ, rồi gửi cảnh báo (dashboard trực tiếp và tuỳ chọn Telegram). Cùng một bộ luật (`worker/src/shared/assess.js`) được chạy ở **ba tầng** để so sánh công bằng độ trễ phát hiện và độ chính xác:

| Tầng | Chạy ở đâu | Khi nào phát hiện |
|---|---|---|
| `edge` | Cloudflare Worker + Durable Object (`AccountState`), ngay trong request `/tx` | Trước khi trả response (mili-giây, có thể chặn ngay) |
| `stream` | Cloudflare Queue consumer (`tx-events`) đọc lịch sử từ D1 | Sau ~1–3 giây |
| `batch` | Cron (`*/5 * * * *`) replay D1 có watermark lùi 10 s | Theo chu kỳ (hàng phút) |

Bản deploy hiện tại:
- **Dashboard vận hành (NovaPay Radar):** https://tx-alert.buiminhhien001.workers.dev/dashboard (thêm `?demo=1` để bật sẵn "Ẩn traffic nền")
- **Ví điện tử mô phỏng (NovaPay):** https://tx-alert.buiminhhien001.workers.dev/login (truy cập `/` khi chưa đăng nhập sẽ tự chuyển tới `/login`)
- **Landing page:** [index.html](index.html)
- **Slide thuyết trình (VI/EN, tải PowerPoint/PDF):** [slides/index.html](slides/index.html) — trên GitHub Pages: `…/mini-project/slides/`

## Câu hỏi nghiên cứu

| RQ | Câu hỏi | File kết quả |
|---|---|---|
| **RQ1** | Mỗi tầng phát hiện một vụ gian lận mất bao lâu? | `results/metrics.md`, `results/charts/ttd.svg` |
| **RQ2** | Kiểm tra inline tại edge (Durable Object) làm người dùng chờ thêm bao nhiêu? | `results/metrics.md`, `results/charts/inline.svg`, `results/concurrency.md` |
| **RQ3** | Edge nhanh hơn xử lý tập trung tới đâu, với người dùng ở các vùng nào? | `results/edge_vs_central.md`, `results/charts/edge_vs_central.svg`, `results/equivalence.md` |
| **RQ4** | Ba tầng có bắt giống nhau không? Mô hình ML có bắt thêm ca `card_testing` luật bỏ sót không? | `results/metrics.md`, `results/charts/pr.svg`, `ml/train.js` |
| **RQ5** | Khi Queue, consumer hay Durable Object lỗi/chậm, hệ thống có mất hay trùng cảnh báo không? | `results/faults.md` |

## Kiến trúc

```text
 Simulator / Ví                Edge: Worker fetch                      Sau edge (Stream + Batch)
┌───────────────┐  POST /tx  ┌──────────────────────────────┐  send  ┌──────────┐   ┌──────────────────┐   ┌──────────┐
│ giao dịch giả ├───────────►│ validate → enrich (request.cf)├──────►│ Queue    ├──►│ consumer         ├──►│ D1       │
│ + nhãn thật   │◄───────────┤ → Durable Object / tài khoản │        │ tx-events│   │ lưu + chạy luật  │   │ txs      │
│ (truth.jsonl) │  allow /   │   assess() (luật + ml_score) │        └──────────┘   │ tier=stream      │   │ alerts   │
└───────────────┘  flag/block└──────────────────────────────┘                       └────────┬─────────┘   └────┬─────┘
                                                                                             ▼                  │
 Đánh giá                     Batch: cron replay D1 qua cùng assess() ── tier=batch ───────► Telegram (tuỳ chọn)│
 eval/ ◄── /export ─────────────────────────────────────────────── /stats, /alerts, /dashboard ◄────────────────┘
```

Toàn bộ là **một Worker** (`worker/`): `fetch` (edge + API + giao diện), `queue` (stream), `scheduled` (batch), cùng Durable Object `AccountState`.

## Vai trò (phân vai ngày 6/12/2026)

| Thành viên | Phụ trách |
|---|---|
| **Bùi Minh Hiếu** | Toàn bộ mã nguồn (Worker 3 tầng, simulator, ML, bộ công cụ đo đạc, baseline, landing page), triển khai Cloudflare, chạy thực nghiệm và quay video demo |
| **Ngô Lê Khoa** | Báo cáo cuối và slide thuyết trình (đọc số liệu từ `results/` và [results/README.md](results/README.md)) |
| **Lý Minh Trung** | Báo cáo cuối và slide thuyết trình (phân tích kết quả, đối chiếu RQ và chuẩn bị nộp) |

## Chạy nhanh

Yêu cầu: **Node.js 24+** (ESM, không TypeScript, không bước build).

### 1. Chạy local và chạy test

```bash
cd mini-project/worker
npm install
npm test                         # 44 unit test (luật, validate, DO, ML, nhất quán 3 tầng)
npm run db:reset:local           # khởi tạo D1 local từ schema.sql
npm run dev                      # chạy local tại http://localhost:8787 (ADMIN_KEY trong .dev.vars)
```

Smoke test 3 tầng (chạy ở terminal khác, dùng cho cả local lẫn bản deploy):

```bash
cd mini-project
node eval/smoke.js --target http://127.0.0.1:8787 --key dev123
```

### 2. Deploy lên Cloudflare

Xem hướng dẫn chi tiết và hạn mức gói Free tại [docs/deploy.md](docs/deploy.md):

```bash
cd mini-project/worker
npx wrangler login
npm run deploy
```

### 3. Huấn luyện lại mô hình ML

```bash
cd mini-project
node ml/build_dataset.js         # sinh dữ liệu offline (seed 1000, khác seed đánh giá 42/43/44)
node ml/train.js                 # xuất worker/src/shared/model/model.json và ml/out/report.md
```

### 4. Tái lập thí nghiệm

```bash
cd mini-project
# Thí nghiệm chính thức 3 seed (42, 43, 44) chờ cron thật trên bản deploy:
bash scripts/reproduce.sh --target https://tx-alert.buiminhhien001.workers.dev --key <ADMIN_KEY>

# Chi phí inline & kiểm thử đồng thời trên bản deploy:
node eval/inline_cost.js --target https://tx-alert.buiminhhien001.workers.dev
node eval/concurrency.js --target https://tx-alert.buiminhhien001.workers.dev --key <ADMIN_KEY>

# So sánh đa vùng Globalping:
node eval/globalping.js --target https://tx-alert.buiminhhien001.workers.dev

# Chịu lỗi & tương đương baseline (chạy local):
node eval/faults.js
node eval/equivalence.js
```

### 5. Quay video demo (macOS)

```bash
cd mini-project
node video/record.js --target https://tx-alert.buiminhhien001.workers.dev --key <ADMIN_KEY>
# Đầu ra tại video/out/: demo.mp4 (không tiếng, 1080p), demo_voiced_*.mp4 (48 kHz AAC 128k, 1 model/giọng nam duy nhất), transcript.md, demo.srt, chapters.json, poster.jpg
```

### 6. Slide thuyết trình

Deck HTML ở [slides/](slides/) dùng cùng engine với slide seminar (phím `←` `→`, `N` ghi chú, `L` VI/EN, `T` sáng/tối, `M` mục lục; nút tải PowerPoint và PDF theo ngôn ngữ đang chọn). Số liệu trên slide lấy từ `results/`. Sửa slide xong thì xuất lại PowerPoint + PDF (cần Google Chrome):

```bash
cd tools/export-pptx      # ở gốc repo
npm install
npm run export:mini       # → mini-project/slides/assets/pptx/*.pptx và assets/pdf/*.pdf (VI + EN)
```

Khi có `site/video/demo.mp4`, slide Video demo tự phát và lần xuất PowerPoint sau sẽ nhúng video. Thêm `?check` vào URL slide để kiểm tra slide nào bị tràn nội dung.

## Cấu trúc thư mục

```text
mini-project/
├── README.md                  tổng quan và hướng dẫn chạy nhanh
├── CONTRACTS.md               đặc tả API, schema D1, luật, mô hình và công thức đo
├── PLAN.md                    kế hoạch gốc (đã cập nhật phân vai ngày 6/12)
├── index.html                 landing page hiển thị kiến trúc, số liệu và video demo
├── slides/                    slide thuyết trình HTML song ngữ + bản PowerPoint/PDF (assets/pptx, assets/pdf)
├── worker/                    Cloudflare Worker 3 tầng (edge, stream, batch) + test
│   ├── wrangler.toml          cấu hình binding D1, Queue, Durable Object, cron, vars
│   ├── schema.sql             schema D1 (transactions, alerts, notify_state, batch_runs)
│   ├── src/
│   │   ├── index.js           router fetch + queue + scheduled
│   │   ├── shared/            bộ luật dùng chung, trích đặc trưng, chấm điểm ML (model.json)
│   │   ├── edge/              POST /tx, GET /tx/probe, validate
│   │   ├── durable/           AccountState Durable Object + logic thuần core.js
│   │   ├── pipeline/          Queue consumer, dựng state D1, lưu trữ, thông báo Telegram
│   │   ├── batch/             cron replay có watermark
│   │   ├── api/               /stats, /alerts, /export, /reset
│   │   └── pages/             design-system.js, login.html, wallet.html, dashboard.html
│   └── test/                  unit test (rules, edge, ml, consistency)
├── baseline/                  máy chủ tập trung Node http thuần dùng cùng bộ luật
├── simulator/                 bộ phát giao dịch có nhãn (warmup, Poisson, 4 gian lận, 3 bẫy, demo)
├── ml/                        build_dataset.js và train.js (logistic regression JS thuần)
├── eval/                      smoke, metrics, aggregate, svg, inline_cost, concurrency, faults, equivalence, globalping
├── scripts/                   reproduce.sh (chạy 3 seed chính thức)
├── results/                   số liệu gộp (.md, .json), biểu đồ SVG sáng/tối và README giải thích
├── video/                     stage.html, scenes.js, record.js (quay video tự động)
├── site/video/                nơi đặt bản video cuối sau lồng tiếng + poster + chapters.json
├── docs/                      deploy.md
└── fixtures/                  rules-cases.json dùng cho unit test luật
```
