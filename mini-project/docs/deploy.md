# Deploy lên Cloudflare

`worker/wrangler.toml` khai báo Worker `tx-alert` cùng các binding D1 (`tx-alert-db`), Queue (`tx-events`), Durable Object (`AccountState`, SQLite-backed) và cron `*/5 * * * *`. Các tài nguyên phải được tạo sẵn trên tài khoản Cloudflare; các secret (`ADMIN_KEY`, tuỳ chọn `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`) đặt riêng bằng `wrangler secret put` và **không** commit vào repo.

- **URL bản deploy hiện tại:** `https://tx-alert.edge-clickstream-demo.workers.dev`
  - Ví mô phỏng: `https://tx-alert.edge-clickstream-demo.workers.dev/`
  - Dashboard: `https://tx-alert.edge-clickstream-demo.workers.dev/dashboard`
  - Health check: `https://tx-alert.edge-clickstream-demo.workers.dev/health`

## 1. Triển khai lần đầu (tài khoản mới)

| Tài nguyên / bước | Lệnh | Ghi chú |
|---|---|---|
| Đăng nhập | `npx wrangler login` | Yêu cầu quyền Workers, D1, Queues |
| D1 `tx-alert-db` | `npx wrangler d1 create tx-alert-db` | Điền `database_id` vào `worker/wrangler.toml` |
| Queue `tx-events` | `npx wrangler queues create tx-events` | Đệm giữa tầng edge và tầng stream |
| Khởi tạo bảng D1 | `npm run db:reset:remote` | Chạy `schema.sql` (`DROP TABLE` dữ liệu cũ) |
| Secret `ADMIN_KEY` | `npx wrangler secret put ADMIN_KEY` | Chuỗi ngẫu nhiên ≥ 24 ký tự cho `/reset`, `/batch`, `/export`, `/account/:id/state` |
| Secret Telegram (tuỳ chọn) | `npx wrangler secret put TELEGRAM_BOT_TOKEN` và `TELEGRAM_CHAT_ID` | Thiếu thì hệ thống bỏ qua gửi tin, vẫn lưu cảnh báo trong D1 |
| Deploy Worker + DO + cron | `npm run deploy` | In ra URL `https://tx-alert.<subdomain>.workers.dev` |

Chạy tuần tự trong thư mục `mini-project/worker`:

```bash
cd mini-project/worker
npm install
npx wrangler login
npx wrangler d1 create tx-alert-db          # dán database_id vào wrangler.toml
npx wrangler queues create tx-events
npm run db:reset:remote
npx wrangler secret put ADMIN_KEY
npm run deploy
```

> `database_id` đang có trong `worker/wrangler.toml` thuộc tài khoản triển khai của nhóm. Khi triển khai lên tài khoản Cloudflare khác, cần tạo D1 mới và thay `database_id`.

## 2. Cập nhật code

Khi tài nguyên và secret đã tồn tại, chỉ cần deploy lại:

```bash
cd mini-project/worker && npm run deploy
```

Chỉ chạy lại `npm run db:reset:remote` khi `schema.sql` thay đổi (lệnh này xoá toàn bộ dữ liệu hiện có trong D1).

## 3. Kiểm tra sau deploy

```bash
cd mini-project/worker
npx wrangler deployments list
npx wrangler queues info tx-events          # xác nhận producer + consumer là tx-alert
curl -s https://tx-alert.edge-clickstream-demo.workers.dev/health
curl -s https://tx-alert.edge-clickstream-demo.workers.dev/stats
```

Chạy smoke test kiểm tra cả 3 tầng (`edge`, `stream`, `batch`):

```bash
cd mini-project
node eval/smoke.js --target https://tx-alert.edge-clickstream-demo.workers.dev --key <ADMIN_KEY>
```

## 4. Hạn mức gói Free liên quan

Tra cứu từ tài liệu Cloudflare Workers / D1 / Durable Objects / Queues ngày **2026-12-06** (các hạn mức theo ngày đặt lại lúc `00:00 UTC`):

| Dịch vụ | Hạn mức gói Free | Ảnh hưởng đến thí nghiệm |
|---|---|---|
| **Workers** | 100 000 request/ngày; 10 ms CPU/lần gọi; 50 subrequest/request | Dư cho toàn bộ thí nghiệm (`mixed` 3 seed + probe + smoke ≈ vài nghìn request) |
| **Durable Objects (SQLite)** | 100 000 request/ngày; 13 000 GB-s/ngày; 5 GB lưu trữ; 5 triệu dòng đọc/ngày; 100 000 dòng ghi/ngày | Mỗi `POST /tx` (khi `inline=1`) tốn 1 request DO và ghi 2 khoá (`state`, `seen`) |
| **D1** | 100 000 dòng ghi/ngày; 5 triệu dòng đọc/ngày; 5 GB tổng lưu trữ; tối đa 10 DB | Vượt hạn mức ngày sẽ bị chặn cứng tới 00:00 UTC; nên chạy thí nghiệm chịu lỗi ở local (`wrangler dev`) |
| **Queues** | 10 000 thao tác chuẩn/ngày (mỗi message thường tốn 3 thao tác: ghi + đọc + xoá, tính theo khối 64 KB); lưu tối đa 24 giờ | **Điểm nghẽn chính trên gói Free**: 10 000 thao tác ≈ ~3 300 giao dịch/ngày đi qua Queue. Nên chạy toàn bộ 3 seed chính (`reproduce.sh`) và kiểm tra số lượng giao dịch trước khi chạy lặp nhiều lần trong cùng ngày |
