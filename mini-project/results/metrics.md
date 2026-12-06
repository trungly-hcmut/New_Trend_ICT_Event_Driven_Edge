# Kết quả đánh giá tổng hợp (Edge · Stream · Batch)

- **Số lượt chạy:** 3 (seed: `42, 43, 44`) · **Ngày tổng hợp:** 2026-12-06
- **Tổng giao dịch so sánh:** 969 (111 fraud trong 27 vụ, 858 normal).
- **Loại trừ:** 720 warmup, 0 `via=direct`, 6 thiếu trong D1.

## 1. So sánh 3 tầng (gộp các seed)

| Tầng | Precision (tx) | Recall (tx) | F1 (tx) | Recall (vụ) | Degraded (edge) | TTD vụ median (CI 95%) | TTD vụ p95 | TTD tx median (CI 95%) | TTD tx p95 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| edge | 21.4% | 64.0% | 32.1% | 26/27 (96.3%) | 0 (0.0%) | 192 ms [48 ms, 1.10 s] | 37.39 s | 47 ms [46 ms, 48 ms] | 253 ms |
| stream | 21.3% | 65.8% | 32.2% | 27/27 (100.0%) | — | 5.05 s [2.72 s, 8.16 s] | 37.16 s | 5.11 s [4.68 s, 5.49 s] | 9.57 s |
| batch | 21.3% | 65.8% | 32.2% | 27/27 (100.0%) | — | 3.29 phút [3.19 phút, 4.02 phút] | 4.38 phút | 3.56 phút [3.27 phút, 3.80 phút] | 4.08 phút |

## 2. Theo từng luật (tầng edge)

| Luật | Cảnh báo | TP | FP | Precision (tx) | Recall (tx) | Vụ bắt được |
|---|---:|---:|---:|---:|---:|---:|
| `velocity` | 287 | 38 | 249 | 13.2% | 34.2% | 11/27 |
| `amount_spike` | 38 | 32 | 6 | 84.2% | 28.8% | 14/27 |
| `new_device` | 14 | 6 | 8 | 42.9% | 5.4% | 6/27 |
| `ml_score` | 136 | 54 | 82 | 39.7% | 48.6% | 23/27 |

## 3. Kịch bản `card_testing` (ML vs luật)

| Tầng | Tổng số vụ | Bắt được | Chỉ `ml_score` bắt được |
|---|---:|---:|---:|
| edge | 6 | 6 | 4 |
| stream | 6 | 6 | 4 |
| batch | 6 | 6 | 4 |

> **Lưu ý về tính khái quát của ML:** simulator đã được hiệu chỉnh phân phối số tiền (`09d68bf`) cho kịch bản `card_testing`, và tập huấn luyện (seed 1000) cùng tập đánh giá (seed 42–44) dùng chung bộ sinh dữ liệu (khác seed). Kết quả `ml_score` bắt được `card_testing` thể hiện năng lực phân tách trong điều kiện có kiểm soát, không suy trực tiếp ra dữ liệu ngân hàng thật.

## 4. Chi tiết từng seed

| Run ID | Seed | Giao dịch | Vụ fraud | Edge TTD tx (med) | Stream TTD tx (med) | Batch TTD tx (med) |
|---|---:|---:|---:|---:|---:|---:|
| `r-20261206-0615-42` | 42 | 297 | 9 | 48 ms | 1.54 s | 2.27 phút |
| `r-20261206-0631-43` | 43 | 319 | 9 | 45 ms | 7.70 s | 4.00 phút |
| `r-20261206-0641-44` | 44 | 353 | 9 | 49 ms | 4.43 s | 3.16 phút |

## 5. Chi phí kiểm tra inline (tài khoản ấm và cold start DO)

| Chế độ | n | p50 (CI 95%) | p95 (CI 95%) |
|---|---:|---:|---:|
| Warm `inline=1` (RTT client) | 150 | 222 ms [220 ms, 224 ms] | 302 ms [293 ms, 307 ms] |
| Warm `inline=0` (RTT client) | 150 | 214 ms [210 ms, 227 ms] | 360 ms [300 ms, 647 ms] |
| **Chênh lệch Warm (on − off)** | — | **8.0 ms** | **-57.5 ms** |
| Warm `Server-Timing: do` (Worker→DO) | 150 | 14 ms [13 ms, 14 ms] | 19 ms [18 ms, 21 ms] |
| Cold start DO (`Server-Timing: do`) | 30 | 322 ms [310 ms, 329 ms] | 442 ms [364 ms, 536 ms] |
| Cold start DO (RTT client) | 30 | 540 ms [521 ms, 547 ms] | 729 ms [615 ms, 1.07 s] |

## Biểu đồ

- `charts/ttd.svg` (nền sáng) · `charts/ttd-dark.svg` (nền tối)
- `charts/pr.svg` (nền sáng) · `charts/pr-dark.svg` (nền tối)
- `charts/inline.svg` (nền sáng) · `charts/inline-dark.svg` (nền tối)
