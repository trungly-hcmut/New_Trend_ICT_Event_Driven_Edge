# Hướng dẫn đọc kết quả thực nghiệm (dành cho báo cáo và slide)

Toàn bộ số liệu trong thư mục này được sinh tự động từ các script đo đạc (không gõ tay). Mỗi biểu đồ SVG có hai biến thể dùng chung token màu:
- `charts/<tên>.svg`: nền trắng — chèn trực tiếp vào **báo cáo (.docx / .pdf)**.
- `charts/<tên>-dark.svg`: nền tối — chèn trực tiếp vào **slide thuyết trình**.

## 1. Bản đồ file kết quả ↔ Câu hỏi nghiên cứu (RQ)

| RQ | Câu hỏi | File số liệu | Biểu đồ | Cách diễn giải ngắn |
|---|---|---|---|---|
| **RQ1** | Mỗi tầng phát hiện gian lận mất bao lâu? | `metrics.md` (§1, §4), `metrics.json` | `charts/ttd.svg` | So sánh `TTD tx` (`detected_at − tx_received_at`) và `TTD vụ` (từ giao dịch đầu vụ) giữa `edge`, `stream` và `batch` (cron 5 phút). Edge phát hiện trong vài đến vài chục ms (ngay trong request); stream cỡ 1–3 s; batch cỡ hàng phút (phụ thuộc chu kỳ cron + watermark 10 s). |
| **RQ2** | Kiểm tra inline bằng Durable Object tốn thêm bao nhiêu độ trễ? Có bị race condition không? | `metrics.md` (§5), `inline.json`, `concurrency.md` | `charts/inline.svg` | `inline.json` so sánh RTT phía client giữa 150 request `inline=1` và 150 request `inline=0` xen kẽ (`deltaP50Ms`, `deltaP95Ms`, CI 95%). `concurrency.md` chứng minh 20 request song song trên cùng tài khoản được DO xử lý tuần tự nguyên tử (`txCount = 20`, 15 `flag/block`, gửi lại 5 `txId` cũ trả `via = duplicate`). |
| **RQ3** | Edge nhanh hơn xử lý tập trung tới đâu và ở khu vực nào? | `edge_vs_central.md`, `edge_vs_central.json`, `equivalence.md` | `charts/edge_vs_central.svg` | `equivalence.md` xác nhận baseline Node thuần và Worker Edge cho quyết định giống hệt 100% trên 543 giao dịch. `edge_vs_central.md` đo 6 vùng (VN, SG, JP, DE, US, BR) qua Globalping: vùng gần APAC (VN, SG, JP) chênh ít, vùng xa (DE, US, BR) đặt state tại biên giảm rõ độ trễ. |
| **RQ4** | Ba tầng có nhất quán về Precision/Recall không? ML bắt thêm được gì? | `metrics.md` (§1, §2, §3), `metrics.json` | `charts/pr.svg` | Vì ba tầng dùng chung `assess()`, Precision/Recall theo giao dịch và Recall theo vụ khớp nhau. Riêng kịch bản `card_testing` (4 giao dịch nhỏ + 1 giao dịch 3–4× trung vị, thiết bị quen) được thiết kế để 3 luật cố định bỏ sót nhưng `ml_score` bắt được (xem cột `Chỉ ml_score bắt được`). |
| **RQ5** | Khi Queue, consumer hoặc DO lỗi/timeout, hệ thống có mất hay trùng cảnh báo không? | `faults.md`, `faults.json` | — | Chạy local 4 cấu hình tiêm lỗi (`FAULT_QUEUE_SEND_RATE=0.3`, `FAULT_CONSUMER_FAIL_RATE=0.3`, `FAULT_DO_FAIL_RATE=0.3`, `DO_TIMEOUT_MS=1`). Cả 4 cấu hình đạt: không mất giao dịch (`D1 = HTTP 200`), không trùng cảnh báo `(tx_id, tier, rule)`, tỉ lệ `direct`/`degraded` khớp tỉ lệ tiêm. |

## 2. Lưu ý khi đọc số liệu

- **Loại trừ công bằng giữa 3 tầng:** giao dịch giai đoạn `warmup` và giao dịch đi đường fallback `via = direct` (do Queue lỗi, tầng stream không nhận) bị loại khỏi phép so sánh 3 tầng theo `CONTRACTS.md §10`, nhưng vẫn được kiểm tra đầy đủ trong `faults.md`.
- **Khoảng tin cậy:** mọi CI 95% được tính bằng bootstrap 1 000 lần với seed cố định (`20261206`) trên tập mẫu gộp của 3 seed độc lập (`42`, `43`, `44`).
- **TTD vụ vs TTD giao dịch:** với `velocity_burst` (8 giao dịch rải trong ~28 s), luật `velocity` chỉ kích hoạt ở giao dịch thứ 6 (~18 s sau giao dịch đầu). Vì vậy **TTD theo vụ** ở tầng edge có thể ở mức vài giây dù **TTD theo giao dịch** chỉ vài mili-giây. Cần giải thích rõ hai chỉ số này khi viết báo cáo.

## 3. Hạn chế cần nêu rõ trong báo cáo (Threats to Validity)

1. **Dữ liệu mô phỏng:** toàn bộ giao dịch được sinh bởi `simulator/` (hồ sơ lognormal, luồng Poisson, 4 mẫu gian lận, 3 mẫu bẫy), không phải dữ liệu ngân hàng thật; do đó Precision/Recall phản ánh hành vi trên phân phối giả lập, không thể suy trực tiếp ra dữ liệu sản xuất.
2. **Mô phỏng máy chủ tập trung (`central`):** trong thí nghiệm Globalping, chế độ `central` ghim Durable Object về vùng `apac` (`CENTRAL_LOCATION=apac`), trong khi kết nối TCP/TLS và Worker entry vẫn đi vào PoP Cloudflare gần probe nhất. Vì vậy chênh lệch đo được là cận dưới của lợi ích edge so với một máy chủ tập trung thuần không dùng mạng Anycast.
3. **Cold start của Durable Object:** ở lần gọi đầu tiên của một tài khoản mới hoàn toàn, khởi tạo SQLite Durable Object có thể vượt `DO_TIMEOUT_MS = 300 ms` dẫn đến trạng thái fail-open (`degraded`) trong warmup (và ảnh hưởng p95 của `inline_cost.js` vì mỗi request dùng một tài khoản mới).
4. **Thông báo Telegram:** hệ thống hỗ trợ gửi cảnh báo Telegram gom theo `(tài khoản, tầng)` trong `pipeline/notify.js`, nhưng các lượt chạy thí nghiệm chính không cấu hình `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` để tránh đụng giới hạn tốc độ Telegram (~20 tin/phút/nhóm), nên `notified_at = null`.
5. **Thí nghiệm chịu lỗi chạy local:** `faults.js` chạy trên `wrangler dev` local để tránh ảnh hưởng dữ liệu và hạn mức ghi D1/Queue của gói Cloudflare Free (10 000 thao tác Queue/ngày).
