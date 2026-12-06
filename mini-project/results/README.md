# Hướng dẫn đọc kết quả thực nghiệm (dành cho báo cáo và slide)

Toàn bộ số liệu trong thư mục này được sinh tự động từ các script đo đạc (không gõ tay). Mỗi biểu đồ SVG có hai biến thể dùng chung token màu:
- `charts/<tên>.svg`: nền trắng — chèn trực tiếp vào **báo cáo (.docx / .pdf)**.
- `charts/<tên>-dark.svg`: nền tối — chèn trực tiếp vào **slide thuyết trình**.

## 1. Bản đồ file kết quả ↔ Câu hỏi nghiên cứu (RQ)

| RQ | Câu hỏi | File số liệu | Biểu đồ | Cách diễn giải ngắn |
|---|---|---|---|---|
| **RQ1** | Mỗi tầng phát hiện gian lận mất bao lâu? | `metrics.md` (§1, §4), `metrics.json` | `charts/ttd.svg` | So sánh `TTD tx` (`detected_at − tx_received_at`) và `TTD vụ` (từ giao dịch đầu vụ) giữa `edge`, `stream` và `batch` (cron 5 phút). Edge phát hiện trong vài đến vài chục ms (ngay trong request); stream cỡ 1–3 s; batch cỡ hàng phút (phụ thuộc chu kỳ cron + watermark 10 s). |
| **RQ2** | Kiểm tra inline bằng Durable Object tốn thêm bao nhiêu độ trễ? Có bị race condition không? | `metrics.md` (§5), `inline.json`, `concurrency.md` | `charts/inline.svg` | `inline.json` tách riêng hai phép đo: (a) **DO ấm** (300 request xen kẽ `inline=1`/`inline=0` trên 30 tài khoản đã khởi tạo + header `Server-Timing: do`) và (b) **Cold start** (`n = 30` tài khoản mới hoàn toàn). `concurrency.md` chứng minh 20 request song song trên cùng tài khoản được DO xử lý tuần tự nguyên tử (`txCount = 20`, 15 `flag/block`, 5/5 `via = duplicate`). |
| **RQ3** | Edge nhanh hơn xử lý tập trung tới đâu và ở khu vực nào? | `edge_vs_central.md`, `edge_vs_central.json`, `equivalence.md` | `charts/edge_vs_central.svg` | `equivalence.md` xác nhận baseline Node thuần và Worker Edge cho quyết định giống hệt 100% trên 543 giao dịch. `edge_vs_central.md` đo **ghép cặp cùng probe** trên 6 vùng (VN, SG, JP, DE, US, BR) qua Globalping, dùng chênh lệch ghép cặp `Δ = central − edge` của header `Server-Timing: do` (loại nhiễu mạng probe) làm chỉ số chính và `firstByte` (TTFB) làm chỉ số bổ trợ. |
| **RQ4** | Ba tầng có nhất quán về Precision/Recall không? ML bắt thêm được gì? | `metrics.md` (§1, §2, §3), `metrics.json` | `charts/pr.svg` | Vì ba tầng dùng chung `assess()`, Precision/Recall theo giao dịch và Recall theo vụ khớp nhau (kèm cột `Degraded (edge)` kiểm chứng không cắt cold start). Riêng `card_testing` được thiết kế để 3 luật cố định bỏ sót nhưng `ml_score` bắt được (cần nêu rõ hạn chế khái quát ở mục 3). |
| **RQ5** | Khi Queue, consumer hoặc DO lỗi/timeout, hệ thống có mất hay trùng cảnh báo không? | `faults.md`, `faults.json` | — | Chạy local 4 cấu hình tiêm lỗi (`FAULT_QUEUE_SEND_RATE=0.3`, `FAULT_CONSUMER_FAIL_RATE=0.3`, `FAULT_DO_FAIL_RATE=0.3`, `DO_TIMEOUT_MS=1`). Ba cấu hình đầu PASS đủ cả 3 tiêu chí; riêng `DO_TIMEOUT_MS=1` ghi nhận **Không áp dụng local** do DO nội tiến trình < 1 ms (xem số liệu cold start thực tế ở `inline.json`). |

## 2. Lưu ý khi đọc số liệu

- **Loại trừ công bằng giữa 3 tầng:** giao dịch giai đoạn `warmup` và giao dịch đi đường fallback `via = direct` (do Queue lỗi, tầng stream không nhận) bị loại khỏi phép so sánh 3 tầng theo `CONTRACTS.md §10`, nhưng vẫn được kiểm tra đầy đủ trong `faults.md`.
- **Khoảng tin cậy:** mọi CI 95% được tính bằng bootstrap 1 000 lần với seed cố định (`20261206`) trên tập mẫu gộp của 3 seed độc lập (`42`, `43`, `44`).
- **TTD vụ vs TTD giao dịch:** với `velocity_burst` (8 giao dịch rải trong ~28 s), luật `velocity` chỉ kích hoạt ở giao dịch thứ 6 (~18 s sau giao dịch đầu). Vì vậy **TTD theo vụ** ở tầng edge có thể ở mức vài giây dù **TTD theo giao dịch** chỉ vài mili-giây. Cần giải thích rõ hai chỉ số này khi viết báo cáo.

## 3. Hạn chế cần nêu rõ trong báo cáo (Threats to Validity)

1. **Dữ liệu mô phỏng và tính khái quát của mô hình ML:** toàn bộ giao dịch được sinh bởi `simulator/` (hồ sơ lognormal, luồng Poisson, 4 mẫu gian lận, 3 mẫu bẫy), không phải dữ liệu ngân hàng thật. Đặc biệt, phân phối số tiền thường và kích thước giao dịch thăm dò của `card_testing` đã được hiệu chỉnh (`09d68bf`), và tập huấn luyện (seed 1000) cùng tập đánh giá (seed 42, 43, 44) dùng **chung một bộ sinh dữ liệu** (chỉ khác seed). Do đó tỉ lệ `card_testing` chỉ `ml_score` bắt được là kết quả trong điều kiện thuận lợi có kiểm soát, không thể suy trực tiếp ra dữ liệu sản xuất.
2. **Mô phỏng máy chủ tập trung (`central`):** trong thí nghiệm Globalping, chế độ `central` ghim Durable Object về vùng `apac` (`CENTRAL_LOCATION=apac`), trong khi kết nối TCP/TLS và Worker entry vẫn đi vào PoP Cloudflare gần probe nhất. Vì vậy chênh lệch đo được là cận dưới của lợi ích edge so với một máy chủ tập trung thuần không dùng mạng Anycast. Bảng TTFB trong `edge_vs_central.md` §2 thiên lệch bất lợi cho edge do thứ tự đo (edge luôn đo trước); chỉ dùng chênh lệch `Server-Timing: do` (§1) để kết luận.
3. **Cold start của Durable Object:** lần gọi đầu tiên khởi tạo một SQLite Durable Object mới hoàn toàn mất vài trăm mili-giây (được đo riêng trong `inline.json`, mục `coldStart`); cấu hình `DO_TIMEOUT_MS = 2000` tránh cắt nhầm cold start trong khi vẫn bảo vệ fail-open khi DO treo.
4. **Thông báo Telegram:** hệ thống hỗ trợ gửi cảnh báo Telegram gom theo `(tài khoản, tầng)` trong `pipeline/notify.js`, nhưng các lượt chạy thí nghiệm chính không cấu hình `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` để tránh đụng giới hạn tốc độ Telegram (~20 tin/phút/nhóm), nên `notified_at = null`.
5. **Thí nghiệm chịu lỗi chạy local:** `faults.js` chạy trên `wrangler dev` local để tránh ảnh hưởng dữ liệu và hạn mức gói Cloudflare Free (10 000 thao tác Queue/ngày). Cấu hình `DO_TIMEOUT_MS=1` không áp dụng được trên local `workerd` vì DO nội tiến trình chạy < 1 ms.
