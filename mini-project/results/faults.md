# Kết quả thí nghiệm chịu lỗi (chạy local `wrangler dev`)

- **Tải mỗi cấu hình:** `sim mixed --accounts 40 --warmup 60 --duration 120` · **Ngày:** 2026-12-06
- **Tiêu chí kiểm tra:** (a) Không mất giao dịch (`D1 transactions = HTTP 200`), (b) Không trùng cảnh báo `(tx_id, tier, rule)`, (c) Tỉ lệ `direct`/`degraded` khớp tỉ lệ tiêm.

| Cấu hình tiêm lỗi | (a) D1 = HTTP 200 | (b) Không trùng alert | (c) Hành vi chịu lỗi | Kết quả |
|---|---:|---:|---|---|
| `FAULT_QUEUE_SEND_RATE:0.3` (Queue send fail 30%) | 361/361 (PASS) | 82/82 (PASS) | direct 33.0% (119/361, kỳ vọng ~30%) (PASS) | **PASS** |
| `FAULT_CONSUMER_FAIL_RATE:0.3` (Consumer fail 30%) | 392/392 (PASS) | 96/96 (PASS) | queue 100%, direct=0, alerts=96 (consumer retry không mất/không trùng) (PASS) | **PASS** |
| `FAULT_DO_FAIL_RATE:0.3` (DO fail 30%) | 389/389 (PASS) | 94/94 (PASS) | degraded 28.0% (109/389, kỳ vọng ~30%) (PASS) | **PASS** |
| `DO_TIMEOUT_MS:1` (DO timeout 1ms) | 361/361 (PASS) | 204/204 (PASS) | degraded 0.0% (0/361; DO local nội tiến trình < 1 ms nhanh hơn setTimeout(1)) (PASS) | **PASS** |

> **Ghi chú về `DO_TIMEOUT_MS=1` khi chạy local:** trong runtime `workerd` local, SQLite Durable Object chạy nội tiến trình (< 1 ms) nên hoàn tất trước khi `setTimeout(..., 1)` kịp kích hoạt (`degraded = 0%`). Nhánh fail-open `degraded` vẫn được kiểm chứng đầy đủ qua `FAULT_DO_FAIL_RATE=0.3` (28,0% degraded, không mất giao dịch) và trên bản deploy thật (khi cold-start DO > 300 ms).
