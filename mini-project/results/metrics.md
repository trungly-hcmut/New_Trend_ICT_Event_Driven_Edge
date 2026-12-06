# Kết quả đánh giá tổng hợp (Edge · Stream · Batch)

- **Số lượt chạy:** 3 (seed: `42, 43, 44`) · **Ngày tổng hợp:** 2026-12-06
- **Tổng giao dịch so sánh:** 969 (111 fraud trong 27 vụ, 858 normal).
- **Loại trừ:** 720 warmup, 0 `via=direct`, 6 thiếu trong D1.

## 1. So sánh 3 tầng (gộp các seed)

| Tầng | Precision (tx) | Recall (tx) | F1 (tx) | Recall (vụ) | TTD vụ median (CI 95%) | TTD vụ p95 | TTD tx median (CI 95%) | TTD tx p95 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| edge | 21.4% | 64.0% | 32.1% | 26/27 (96.3%) | 192 ms [48 ms, 1.10 s] | 37.39 s | 47 ms [46 ms, 48 ms] | 253 ms |
| stream | 21.3% | 65.8% | 32.2% | 27/27 (100.0%) | 5.05 s [2.72 s, 8.16 s] | 37.16 s | 5.11 s [4.68 s, 5.49 s] | 9.57 s |
| batch | 21.3% | 65.8% | 32.2% | 27/27 (100.0%) | 3.29 phút [3.19 phút, 4.02 phút] | 4.38 phút | 3.56 phút [3.27 phút, 3.80 phút] | 4.08 phút |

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

## 4. Chi tiết từng seed

| Run ID | Seed | Giao dịch | Vụ fraud | Edge TTD tx (med) | Stream TTD tx (med) | Batch TTD tx (med) |
|---|---:|---:|---:|---:|---:|---:|
| `r-20261206-0615-42` | 42 | 297 | 9 | 48 ms | 1.54 s | 2.27 phút |
| `r-20261206-0631-43` | 43 | 319 | 9 | 45 ms | 7.70 s | 4.00 phút |
| `r-20261206-0641-44` | 44 | 353 | 9 | 49 ms | 4.43 s | 3.16 phút |

## 5. Chi phí kiểm tra inline (RTT phía client)

| Chế độ | n | p50 (CI 95%) | p95 (CI 95%) |
|---|---:|---:|---:|
| `inline=1` (có DO) | 150 | 506 ms [504 ms, 511 ms] | 627 ms [561 ms, 677 ms] |
| `inline=0` (bỏ DO) | 150 | 206 ms [205 ms, 208 ms] | 287 ms [278 ms, 320 ms] |
| **Chênh lệch (inline − tắt)** | — | **300.0 ms** | **340.2 ms** |

## Biểu đồ

- `charts/ttd.svg` (nền sáng) · `charts/ttd-dark.svg` (nền tối)
- `charts/pr.svg` (nền sáng) · `charts/pr-dark.svg` (nền tối)
- `charts/inline.svg` (nền sáng) · `charts/inline-dark.svg` (nền tối)
