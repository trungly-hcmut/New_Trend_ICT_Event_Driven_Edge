# Hợp đồng chung

Mọi chỗ ba người chạm nhau đều được định nghĩa ở đây. Code phải theo đúng file này; muốn đổi thì mở PR sửa file này trước (cần 2 người còn lại approve).

Quy ước: thời gian là **mili-giây epoch** (số nguyên), tiền là **VND số nguyên**, JSON dùng `camelCase`, cột D1 dùng `snake_case`.

## 1. Endpoint

| Route | Chủ | Key | Mô tả |
|---|---|---|---|
| `GET /` | B | – | Trang ví điện tử mô phỏng NovaPay (`wallet.html`); nếu chưa có phiên trong `sessionStorage` thì chuyển hướng sang `/login` |
| `GET /login` | B | – | Màn hình đăng nhập giả lập (`login.html`, không gửi hay lưu mật khẩu); tạo phiên trong `sessionStorage` và gắn `deviceId` bền theo trình duyệt |
| `POST /tx` | A | – | Nhận một giao dịch (§2), trả quyết định (§3). `?inline=0` bỏ qua tầng edge (đo chi phí); `?site=central` dùng DO ghim vùng `CENTRAL_LOCATION` (mặc định `site=edge`). Sai method trả `405 {"ok":false,"error":"method_not_allowed"}` |
| `GET /tx/probe?accountId=&amount=&deviceId=&site=` | A | – | Như `POST /tx` nhưng nhận qua GET (cho probe Globalping); hỗ trợ `?site=central` (mặc định `edge`) và `?inline=0`. Mặc định `accountId="probe"`, `amount=100000`, `deviceId="probe-device"`, `toAccount="probe-merchant"`; server tự tạo `txId`, `runId = "probe-<YYYYMMDD>"`. Baseline tập trung có route tương ứng |
| `GET /health` | A | – | `{"ok":true}` |
| `GET /account/:id/state` | A | có | State hiện tại trong Durable Object (debug): `{"state":...,"seen":<n>}`. Hỗ trợ `?site=central` (mặc định `edge`) |
| `GET /stats?windowMin=&hideBg=` | B | – | Số liệu tổng hợp cho dashboard (loại `probe-*`); hỗ trợ `windowMin` (`15`\|`60`\|`1440`, mặc định `15`), `hideBg=1` (ẩn traffic nền simulator), trả thêm `transactions` và `series` theo 12 khoảng thời gian |
| `GET /alerts?runId=&since=&limit=` | B | – | Cảnh báo mới nhất (`detected_at > since`), `limit` mặc định 50, tối đa 200 |
| `GET /export?table=&runId=&after=&limit=` | B | có | Xuất `transactions`, `alerts` hoặc `batch_runs` theo trang, `limit` ≤ 1000; trả `{"rows":[...],"next":<con trỏ|null>}` (`transactions` dùng `<received_at>|<tx_id>`, `alerts`/`batch_runs` dùng `<id>`) |
| `GET /dashboard` | B | – | Trang dashboard (`dashboard.html`) |
| `POST /reset` | B | có | Xoá toàn bộ dữ liệu 4 bảng D1, trả `{"ok":true}` |
| `POST /batch?windowMin=` | C | có | Chạy batch ngay (`trigger = manual`), trả `{"ok":true, trigger, windowStart, windowEnd, txScanned, historyRows, alertsNew, ms}` |

"Key": truyền qua `?key=<ADMIN_KEY>` hoặc header `x-admin-key`; thiếu hoặc sai trả `403 {"ok":false,"error":"forbidden"}`. Route không tồn tại trả `404 {"ok":false,"error":"not_found"}`; lỗi không bắt được trả `500 {"ok":false,"error":"internal"}`; `OPTIONS` trả header CORS (`Access-Control-Allow-Origin: *`).

## 2. Giao dịch gửi vào `POST /tx`

```json
{
  "txId": "r-20261110-0930-42:000123",
  "runId": "r-20261110-0930-42",
  "accountId": "acc-007",
  "toAccount": "acc-031",
  "amount": 250000,
  "deviceId": "dev-acc-007-1",
  "sentAt": 1794283800123
}
```

| Trường | Bắt buộc | Ràng buộc |
|---|---|---|
| `txId` | có | 1–80 ký tự `[A-Za-z0-9:_-]`, duy nhất. Simulator tạo dạng `<runId>:<số thứ tự 6 chữ số>` |
| `runId` | không | 1–40 ký tự `[A-Za-z0-9_-]` |
| `accountId`, `toAccount` | có | 1–40 ký tự `[A-Za-z0-9_-]`, khác nhau |
| `amount` | có | số nguyên, 1 000 ≤ amount ≤ 500 000 000 |
| `deviceId` | có | 1–64 ký tự `[A-Za-z0-9_-]` |
| `sentAt` | không | số nguyên ms (giờ phía client, chỉ để đo RTT, **không dùng cho luật**) |

Body tối đa 4 KB. Lỗi trả `400 {"ok":false,"error":"invalid_field:<tên trường>"}` hoặc `"error":"invalid_json"` / `"body_too_large"`.

## 3. Response của `POST /tx`

```json
{
  "ok": true,
  "txId": "r-20261110-0930-42:000123",
  "decision": "flag",
  "hits": [{ "rule": "velocity", "detail": { "count": 6, "windowMs": 60000 } }],
  "score": 0.41,
  "via": "queue",
  "colo": "SIN",
  "site": "edge"
}
```

- `decision`: `allow` | `flag` | `block` | `skipped` (tắt inline) | `degraded` (Durable Object lỗi hoặc quá `DO_TIMEOUT_MS`, cho qua).
- `score`: điểm ML (làm tròn 4 chữ số thập phân), `null` khi chưa có mô hình (`version: "none"`), `ML_ENABLED="0"`, hoặc khi `skipped`/`degraded`.
- `via`:
  - `queue`: đẩy thành công sang Queue `tx-events`;
  - `direct`: gửi Queue lỗi → edge **chờ** ghi thẳng dòng `transactions` và alert tầng `edge` vào D1 xong mới trả lời (và gọi `notifyAlerts` qua `ctx.waitUntil`);
  - `duplicate`: `txId` trùng giao dịch đã nhận (trong bộ nhớ chống trùng 50 giao dịch gần nhất của DO) → trả lại đúng kết quả cũ, **không** đếm lại và không đẩy Queue lần nữa.
- `colo`: mã PoP Cloudflare từ `request.cf.colo` (`null` khi chạy local).
- `site`: `edge` (mặc định; DO tạo gần nơi tài khoản giao dịch lần đầu) hoặc `central` (`?site=central`; DO `central:<accountId>` ghim `locationHint = CENTRAL_LOCATION`, mặc định `apac`).
- Header `Server-Timing: do;dur=<ms>`: có mặt khi `inline=1` (đo thời gian RPC từ Worker tới Durable Object bằng `Date.now()` sau trừ trước I/O, loại nhiễu mạng client/probe).
- Khi cả gửi Queue lẫn ghi thẳng D1 đều lỗi → trả `503 {"ok":false,"error":"unavailable","txId":"..."}`.

## 4. Sự kiện trên Queue `tx-events` (A gửi, B nhận)

```json
{
  "v": 1,
  "txId": "r-20261110-0930-42:000123",
  "runId": "r-20261110-0930-42",
  "accountId": "acc-007",
  "toAccount": "acc-031",
  "amount": 250000,
  "deviceId": "dev-acc-007-1",
  "sentAt": 1794283800123,
  "receivedAt": 1794283800180,
  "country": "VN",
  "colo": "SIN",
  "asn": 45899,
  "site": "edge",
  "inline": {
    "decision": "flag",
    "hits": [{ "rule": "velocity", "detail": { "count": 6, "windowMs": 60000 } }],
    "score": 0.41,
    "decidedAt": 1794283800195
  },
  "inlineDecision": "flag",
  "via": "queue"
}
```

- `receivedAt` = `Date.now()` khi Worker nhận request. **Mọi luật ở mọi tầng dùng `receivedAt` làm thời điểm giao dịch.**
- `country`, `colo`, `asn` lấy từ `request.cf`; chạy local thì `null`.
- `site`: `edge` | `central`.
- `inline` = `null` khi `skipped`/`degraded`; `inlineDecision` luôn có mặt (`allow|flag|block|skipped|degraded`) để B không phải suy ra.
- `via`: `"queue"` trên sự kiện đi qua Queue (khi fallback ghi thẳng D1 thì ghi `"direct"`).
- Queue giao **ít nhất một lần**: B phải chịu được sự kiện trùng.

## 5. Bộ luật dùng chung (`worker/src/shared/rules/`)

Ba tầng gọi **cùng** các hàm thuần dưới đây, chỉ khác cách dựng `state`. Đây là điều kiện để so sánh công bằng.

```js
export const DEFAULT_CONFIG = {
  velocityMax: 5,          // hit khi số giao dịch trong cửa sổ (tính cả giao dịch hiện tại) > 5
  velocityWindowMs: 60000,
  spikeRatio: 5,           // hit khi amount >= 5 × trung vị lịch sử
  spikeMinHistory: 5,      // cần >= 5 giao dịch trước đó
  spikeMinAmount: 2000000, // và amount >= 2 triệu
  newDeviceMinHistory: 3,  // tài khoản có >= 3 giao dịch trước đó mới xét thiết bị lạ
  historySize: 20,
  maxDevices: 10,
};

export function parseConfig(env)              // đọc env (§11), thiếu thì lấy DEFAULT_CONFIG
export function emptyState()                  // { v:1, recent:[], devices:[], txCount:0 }
export function evaluate(state, tx, cfg)      // -> Hit[]; state là lịch sử TRƯỚC tx
export function update(state, tx, cfg)        // -> state mới; không sửa object đầu vào
export function decide(hits)                  // -> 'allow' | 'flag' | 'block'
export function compareTx(a, b)               // so sánh theo (ts, txId) tăng dần
// Điểm vào chung (worker/src/shared/assess.js):
export function assess(state, tx, cfg, model) // -> { hits, score, decision }
```

`tx` truyền vào luật: `{ txId, amount, deviceId, ts }` với `ts = receivedAt`.

**State**

```js
{
  v: 1,
  recent: [{ ts, amount, deviceId }], // tối đa historySize giao dịch gần nhất, cũ → mới
  devices: ["dev-acc-007-1"],         // tối đa maxDevices, giữ thiết bị dùng gần nhất
  txCount: 12                         // tổng số giao dịch đã thấy
}
```

**Luật**

| `rule` | Điều kiện | `detail` |
|---|---|---|
| `velocity` | `1 + count(recent có ts > tx.ts − velocityWindowMs) > velocityMax` | `{ count, windowMs }` |
| `amount_spike` | `recent.length >= spikeMinHistory` và `amount >= spikeMinAmount` và `amount >= spikeRatio × median(recent.amount)` | `{ amount, median, ratio }` |
| `new_device` | `txCount >= newDeviceMinHistory` và `deviceId ∉ devices` | `{ deviceId, knownDevices }` |
| `ml_score` (P4) | `score >= model.threshold` | `{ score, threshold }` |

**Quyết định:** 0 hit → `allow`; 1 luật → `flag`; ≥ 2 luật khác nhau → `block`.

**Thứ tự:** giao dịch xếp theo `(receivedAt, txId)` tăng dần. Với mỗi giao dịch: `evaluate` trước, `update` sau. Edge theo thứ tự đến Durable Object; stream và batch sắp lại theo thứ tự trên nên có thể lệch ở vài ca hai giao dịch cách nhau vài ms. Ghi nhận trong báo cáo, không cần xử lý.

## 6. Cảnh báo (Alert), thông báo và cửa sổ Batch

```json
{
  "txId": "r-20261110-0930-42:000123",
  "runId": "r-20261110-0930-42",
  "accountId": "acc-007",
  "tier": "stream",
  "rule": "velocity",
  "detail": { "count": 6, "windowMs": 60000 },
  "amount": 250000,
  "txReceivedAt": 1794283800180,
  "detectedAt": 1794283802310,
  "notifiedAt": 1794283802790
}
```

- Khoá duy nhất: `(txId, tier, rule)`. Ghi bằng `INSERT OR IGNORE`; chỉ gửi Telegram khi thật sự chèn được dòng mới (`meta.changes === 1`).
- `detectedAt`: `edge` = `inline.decidedAt`; `stream` = `Date.now()` sau khi đọc lịch sử từ D1; `batch` = `Date.now()` sau khi chạy `replay` (trước khi ghi D1).
- `notifiedAt`: lúc Telegram trả 200; `null` nếu bị gom, chưa cấu hình Telegram, hoặc không gửi.
- **Thông báo Telegram (`pipeline/notify.js`):**
  - Chỉ gửi cho các tầng nằm trong `NOTIFY_TIERS`; bỏ qua cảnh báo có `runId` bắt đầu bằng `probe-`.
  - Gom theo cặp **(tài khoản, tầng)**: mỗi cặp `(accountId, tier)` tối đa 1 tin trong `NOTIFY_GROUP_MS` (lưu trong `notify_state` với khoá `account_id = "<accountId>:<tier>"`). Nếu gửi lỗi thì trả lại quyền (`last_sent_at = 0`) để lần sau thử lại; alert vẫn nằm trong D1.
  - Khi batch kết thúc: gửi thêm tin tóm tắt (`notifySummary`) nếu `trigger === "cron"` hoặc `alertsNew > 0`.
- **Cửa sổ Batch (`batch/run.js`):**
  - Cạnh phải lùi `BATCH_LAG_MS` (watermark): `windowEnd = startedAt - BATCH_LAG_MS` để chờ giao dịch đang nằm trong Queue kịp ghi vào D1.
  - Độ rộng mặc định `winMs = (windowMin ?? BATCH_WINDOW_MIN) * 60000`, `windowStart = windowEnd - winMs`.
  - Khi không truyền `windowMin` (cron): nếu có lần chạy trước trong `batch_runs` và `windowEnd - MAX(window_end) < 3 * winMs` thì nối tiếp cửa sổ bằng `windowStart = Math.min(windowStart, MAX(window_end))` để không hở khi cron trễ.
  - Truy vấn lịch sử từ `windowStart - 24 giờ` tới `< windowEnd` theo `(received_at, tx_id)`, nhưng chỉ phát alert cho giao dịch có `received_at ∈ [windowStart, windowEnd)`.

## 7. Schema D1 (`worker/schema.sql`, chủ: B)

```sql
CREATE TABLE transactions (
  tx_id            TEXT PRIMARY KEY,
  run_id           TEXT,
  account_id       TEXT    NOT NULL,
  to_account       TEXT    NOT NULL,
  amount           INTEGER NOT NULL,
  device_id        TEXT    NOT NULL,
  sent_at          INTEGER,
  received_at      INTEGER NOT NULL,
  country          TEXT,
  colo             TEXT,
  asn              INTEGER,
  site             TEXT    NOT NULL DEFAULT 'edge', -- edge|central
  inline_decision  TEXT    NOT NULL,  -- allow|flag|block|skipped|degraded
  inline_score     REAL,
  via              TEXT    NOT NULL,  -- queue|direct
  stored_at        INTEGER NOT NULL
);
CREATE INDEX idx_tx_account_time ON transactions(account_id, received_at, tx_id);
CREATE INDEX idx_tx_run          ON transactions(run_id, received_at);
CREATE INDEX idx_tx_time         ON transactions(received_at);

CREATE TABLE alerts (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  tx_id           TEXT    NOT NULL,
  run_id          TEXT,
  account_id      TEXT    NOT NULL,
  tier            TEXT    NOT NULL,   -- edge|stream|batch
  rule            TEXT    NOT NULL,
  detail          TEXT,               -- JSON
  amount          INTEGER,
  tx_received_at  INTEGER NOT NULL,
  detected_at     INTEGER NOT NULL,
  notified_at     INTEGER,
  UNIQUE (tx_id, tier, rule)
);
CREATE INDEX idx_alerts_run  ON alerts(run_id, tier);
CREATE INDEX idx_alerts_time ON alerts(detected_at);
CREATE INDEX idx_alerts_tx   ON alerts(tx_id);

CREATE TABLE notify_state (
  account_id    TEXT PRIMARY KEY,     -- lưu dạng "<accountId>:<tier>"
  last_sent_at  INTEGER NOT NULL
);

CREATE TABLE batch_runs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  trigger       TEXT    NOT NULL,     -- cron|manual
  window_start  INTEGER NOT NULL,
  window_end    INTEGER NOT NULL,
  started_at    INTEGER NOT NULL,
  finished_at   INTEGER,
  tx_scanned    INTEGER,
  alerts_new    INTEGER
);
```

Giao dịch `via = direct` không đi qua Queue nên tầng `stream` không thấy. Khi gửi Queue lỗi, edge **chờ** ghi thẳng cả dòng `transactions` lẫn alert tầng `edge` vào D1 xong mới trả lời (và gửi thông báo qua `ctx.waitUntil`); nếu cả Queue lẫn D1 đều lỗi thì trả `503 {"ok":false,"error":"unavailable","txId":"..."}`. Eval loại các giao dịch `via = direct` khỏi phép so sánh giữa các tầng, nhưng vẫn tính chúng trong thí nghiệm chịu lỗi.

## 8. Đặc trưng và mô hình (P4)

Đặc trưng tính từ **state trước giao dịch** (giống `evaluate`), định nghĩa tại `worker/src/shared/features.js`:

| # | Tên | Công thức |
|---|---|---|
| 0 | `log_amount` | `log10(amount)` |
| 1 | `amount_ratio` | `amount / median(recent.amount)`; không có lịch sử → `1` |
| 2 | `count_60s` | số giao dịch trong 60 s, tính cả giao dịch hiện tại |
| 3 | `is_new_device` | `1` nếu `txCount >= 3` và thiết bị chưa biết, ngược lại `0` |
| 4 | `log_gap` | `log10(1 + min(max(0, giây từ giao dịch trước), 86400))`; chưa có → `log10(86401)` |
| 5 | `log_tx_count` | `log10(1 + txCount)` |

File mô hình `worker/src/shared/model/model.json` (xuất bởi `ml/train.js`; khi chưa huấn luyện thì `"version": "none"` và `loadModel()` trả `null`):

```json
{
  "version": "lr-2026-11-20",
  "features": ["log_amount", "amount_ratio", "count_60s", "is_new_device", "log_gap", "log_tx_count"],
  "mean": [5.3, 1.2, 1.4, 0.03, 2.9, 1.1],
  "std":  [0.6, 1.8, 1.1, 0.17, 1.0, 0.4],
  "weights": [0.4, 1.9, 1.2, 1.5, -0.6, -0.2],
  "bias": -4.1,
  "threshold": 0.7
}
```

`score = 1 / (1 + exp(-(bias + Σ weights[i] × (x[i] − mean[i]) / std[i])))` (làm tròn 4 chữ số thập phân trong `assess()`; khi `ML_ENABLED = "0"` thì không chấm điểm). Số trên chỉ là ví dụ.

## 9. File kết quả của simulator (`runs/<runId>/`, không commit)

| File | Nội dung mỗi dòng |
|---|---|
| `meta.json` | `{ runId, seed, scenario, target, inlineEnabled, accounts, startedAt, finishedAt }` |
| `accounts.json` | hồ sơ tài khoản: `{ accountId, medianAmount, ratePerMin, devices, ... }` |
| `truth.jsonl` | `{ txId, accountId, label: "fraud"|"normal", scenario, caseId }`; `caseId` gom các giao dịch của một vụ gian lận, `null` nếu bình thường |
| `client.jsonl` | `{ txId, sentAt, respAt, status, decision, via }` (giờ phía client) |
| `txs.jsonl` | chỉ có khi `--dry-run`: các giao dịch §2 kèm `ts` giả lập, dùng để huấn luyện offline |

**Nhãn không bao giờ được gửi lên Worker.**

## 10. Công thức đo

- **TTD theo vụ** (số chính của báo cáo): với mỗi `caseId` và mỗi tầng, `min(detected_at của alert tầng đó trên giao dịch thuộc vụ) − received_at của giao dịch đầu tiên trong vụ`. Không có alert → vụ bị bỏ sót.
- **TTD theo giao dịch:** `detected_at − tx_received_at` của từng alert.
- **Độ trễ đến người nhận:** `notified_at − tx_received_at`.
- **Precision / recall theo giao dịch**, mỗi tầng (và mỗi luật): giao dịch "bị báo" = có ít nhất một alert ở tầng đó.
- **Recall theo vụ:** số vụ phát hiện được / tổng số vụ.
- **Chi phí inline:** p50, p95 của `respAt − sentAt` khi `?inline=1` so với `?inline=0`, cùng tải.
- Báo median và p95; mỗi thí nghiệm chạy 3 seed.

Lưu ý: trong Workers, `Date.now()` chỉ nhảy sau mỗi lần I/O, nên **không** đo thời gian chạy CPU bên trong Worker bằng `Date.now()`. Độ trễ inline đo từ phía client.

## 11. Cấu hình

`[vars]` trong `wrangler.toml`:

| Biến | Mặc định | Dùng bởi |
|---|---|---|
| `VELOCITY_MAX`, `VELOCITY_WINDOW_MS`, `SPIKE_RATIO`, `SPIKE_MIN_HISTORY`, `SPIKE_MIN_AMOUNT`, `NEW_DEVICE_MIN_HISTORY` | theo §5 | cả 3 tầng qua `parseConfig` |
| `INLINE_ENABLED` | `"1"` | A: bật/tắt kiểm tra inline tại edge |
| `DO_TIMEOUT_MS` | `"2000"` | A: giới hạn thời gian gọi Durable Object (ms); đặt 2000 ms để không cắt nhầm cold start khởi tạo SQLite DO (~400–600 ms) nhưng vẫn fail-open khi DO treo |
| `CENTRAL_LOCATION` | `"apac"` | A: `locationHint` cho DO khi `?site=central` |
| `NOTIFY_TIERS` | `"edge,stream,batch"` | B: danh sách tầng được gửi Telegram |
| `NOTIFY_GROUP_MS` | `"60000"` (tối đa 1 tin / `(tài khoản, tầng)` / 60 s) | B |
| `BATCH_WINDOW_MIN` | `"5"` khi demo (khớp cron `*/5 * * * *`), `"60"` khi chạy theo giờ | C |
| `BATCH_LAG_MS` | `"10000"` | C: watermark lùi cạnh phải cửa sổ batch (ms) |
| `ML_ENABLED` | `"1"` | cả 3 tầng qua `loadModel`: `"0"` để tắt chấm điểm ML |
| `FAULT_QUEUE_SEND_RATE` | `"0"` | A: coi `TX_QUEUE.send()` là lỗi theo tỉ lệ |
| `FAULT_CONSUMER_FAIL_RATE` | `"0"` | B: consumer ném lỗi sau khi ghi `transactions` để kiểm tra giao lại & chống trùng |
| `FAULT_NOTIFY_FAIL_RATE` | `"0"` | B: lệnh gửi Telegram bị coi là lỗi theo tỉ lệ |
| `FAULT_DO_FAIL_RATE` | `"0"` | A: coi lời gọi Durable Object là lỗi theo tỉ lệ (fail-open → `degraded`) |

Các biến `FAULT_*` chỉ bật trong thí nghiệm chịu lỗi; khi demo và khi đo chính phải để `"0"`.

Secret (`wrangler secret put`): `ADMIN_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`.

Binding: `DB` (D1 `tx-alert-db`), `TX_QUEUE` (Queue `tx-events`, consumer `max_batch_size = 20`, `max_batch_timeout = 1`, `max_retries = 5`), `ACCOUNT` (Durable Object `AccountState`, migration `new_sqlite_classes`). Trigger: cron `*/5 * * * *`.

## 12. Hàm export dùng chéo

| Hàm | File | Chủ | Ai gọi |
|---|---|---|---|
| `evaluate`, `update`, `decide`, `emptyState`, `parseConfig`, `compareTx`, `median`, `DEFAULT_CONFIG` | `shared/rules/index.js` | A | A, B, C |
| `assess(state, tx, cfg, model)` | `shared/assess.js` | A | A, B, C, baseline |
| `computeFeatures(state, tx)`, `FEATURE_NAMES` | `shared/features.js` | A | `assess`, `ml/` |
| `score(model, features)`, `loadModel(env)` | `shared/model/score.js`, `shared/model/index.js` | A | `assess`, A, B, C |
| `checkTx(storage, tx, cfg, model)`, `accountStub(env, accountId, site)` | `durable/core.js`, `durable/account.js` | A | A, test |
| `buildStateFromRows(recentRows, deviceRows, txCount, cfg)`, `historyStmts(db, accountId, receivedAt, txId, cfg)` | `pipeline/state.js` | B | B, test |
| `insertTxStmt`, `insertAlertStmt`, `edgeAlerts`, `insertAlerts` | `pipeline/store.js` | B | A (fallback `direct`), B, C |
| `replay(rows, cfg, { windowStart, windowEnd }, model)` | `batch/replay.js` | C | C, test |
| `notifyAlerts(env, alerts)`, `notifySummary(env, text)`, `notifyConfigured(env)`, `formatMessage(accountId, alerts)` | `pipeline/notify.js` | B | A (fallback `direct`), B, C |
