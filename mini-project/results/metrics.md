# Kết quả đánh giá tổng hợp (Edge · Stream · Batch)

- **Số lượt chạy:** 3 (seed: `42, 43, 44`) · **Ngày tổng hợp:** 2026-12-06
- **Tổng giao dịch so sánh:** 975 (111 fraud trong 27 vụ, 864 normal).
- **Loại trừ:** 720 warmup, 0 `via=direct`, 0 thiếu trong D1.

## 1. So sánh 3 tầng (gộp các seed)

| Tầng | Precision (tx) | Recall (tx) | F1 (tx) | Recall (vụ) | Degraded (edge) | TTD vụ median (CI 95%) | TTD vụ p95 | TTD tx median (CI 95%) | TTD tx p95 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| edge | 46.4% | 57.7% | 51.4% | 26/27 (96.3%) | 0 (0.0%) | 67 ms [15 ms, 13.95 s] | 46.56 s | 13 ms [12 ms, 13 ms] | 41 ms |
| stream | 46.7% | 57.7% | 51.6% | 26/27 (96.3%) | — | 1.77 s [1.58 s, 15.63 s] | 47.65 s | 1.58 s [1.54 s, 1.61 s] | 5.52 s |
| batch | 46.4% | 57.7% | 51.4% | 26/27 (96.3%) | — | 3.92 phút [2.28 phút, 4.96 phút] | 6.96 phút | 3.74 phút [3.44 phút, 4.02 phút] | 6.70 phút |

## 2. Theo từng luật (tầng edge)

| Luật | Cảnh báo | TP | FP | Precision (tx) | Recall (tx) | Vụ bắt được |
|---|---:|---:|---:|---:|---:|---:|
| `velocity` | 90 | 26 | 64 | 28.9% | 23.4% | 6/27 |
| `amount_spike` | 39 | 33 | 6 | 84.6% | 29.7% | 15/27 |
| `new_device` | 12 | 6 | 6 | 50.0% | 5.4% | 6/27 |
| `ml_score` | 48 | 38 | 10 | 79.2% | 34.2% | 20/27 |

## 3. Kịch bản `card_testing` (ML vs luật)

| Tầng | Tổng số vụ | Bắt được | Chỉ `ml_score` bắt được |
|---|---:|---:|---:|
| edge | 6 | 5 | 5 |
| stream | 6 | 5 | 5 |
| batch | 6 | 5 | 5 |

> **Lưu ý về tính khái quát của ML:** simulator đã được hiệu chỉnh phân phối số tiền (`09d68bf`) cho kịch bản `card_testing`, và tập huấn luyện (seed 1000) cùng tập đánh giá (seed 42–44) dùng chung bộ sinh dữ liệu (khác seed). Kết quả `ml_score` bắt được `card_testing` thể hiện năng lực phân tách trong điều kiện có kiểm soát, không suy trực tiếp ra dữ liệu ngân hàng thật.

## 4. Chi tiết từng seed

| Run ID | Seed | Giao dịch | Vụ fraud | Edge TTD tx (med) | Stream TTD tx (med) | Batch TTD tx (med) |
|---|---:|---:|---:|---:|---:|---:|
| `r-20261206-0806-42` | 42 | 303 | 9 | 13 ms | 1.50 s | 5.96 phút |
| `r-20261206-0815-43` | 43 | 319 | 9 | 12 ms | 1.49 s | 3.80 phút |
| `r-20261206-0825-44` | 44 | 353 | 9 | 13 ms | 2.47 s | 2.15 phút |

## 5. Chi phí kiểm tra inline (tài khoản ấm và cold start DO)

| Chế độ | n | p50 (CI 95%) | p95 (CI 95%) |
|---|---:|---:|---:|
| Warm `inline=1` (RTT client) | 150 | 186 ms [184 ms, 187 ms] | 260 ms [206 ms, 274 ms] |
| Warm `inline=0` (RTT client) | 150 | 172 ms [171 ms, 173 ms] | 253 ms [196 ms, 280 ms] |
| **Chênh lệch Warm (on − off)** | — | **14.0 ms** | **6.3 ms** |
| Warm `Server-Timing: do` (Worker→DO) | 150 | 13 ms [13 ms, 14 ms] | 18 ms [17 ms, 19 ms] |
| Cold start DO (`Server-Timing: do`) | 30 | 306 ms [294 ms, 324 ms] | 369 ms [351 ms, 383 ms] |
| Cold start DO (RTT client) | 30 | 507 ms [492 ms, 533 ms] | 752 ms [587 ms, 1.22 s] |

## Biểu đồ

- `charts/ttd.svg` (nền sáng) · `charts/ttd-dark.svg` (nền tối)
- `charts/pr.svg` (nền sáng) · `charts/pr-dark.svg` (nền tối)
- `charts/inline.svg` (nền sáng) · `charts/inline-dark.svg` (nền tối)
