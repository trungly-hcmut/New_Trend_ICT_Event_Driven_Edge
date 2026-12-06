# So sánh độ trễ đa vùng ghép cặp: Edge DO vs Central APAC (Globalping)

- **Target:** `https://tx-alert.buiminhhien001.workers.dev` · **Ngày:** 2026-12-06
- **Thiết kế đo ghép cặp:** 6 vùng (VN, SG, JP, DE, US, BR) × 4 vòng × 2 site × 4 probe (tổng 192 lượt probe ≤ 200). Ở mỗi vòng, đo `edge` trước rồi đo `central` trên **đúng cùng tập probe** qua `locations: <edgeMeasurementId>`; bỏ vòng 1 (khởi tạo DO) và loại các cặp có `decision = degraded`.
- **Chỉ số chính (RQ3):** chênh lệch ghép cặp theo từng probe `Δ = central − edge` của header `Server-Timing: do` (thời gian RPC thuần Worker → Durable Object, loại bỏ hoàn toàn nhiễu mạng từ probe tới PoP) và `firstByte` (TTFB).
- **Hạn chế phương pháp:** chế độ `central` ghim Durable Object tại vùng `apac` (`CENTRAL_LOCATION=apac`), trong khi kết nối TCP/TLS và Worker vẫn vào PoP Cloudflare gần probe nhất. Do đó chênh lệch đo được là cận dưới của lợi ích edge so với một máy chủ tập trung thuần không dùng Anycast.
- **Lưu ý khi đọc TTFB (§2):** mỗi vòng luôn đo `edge` trước rồi mới đo `central` trên cùng probe, nên lượt `edge` gánh phần khởi tạo kết nối/isolate của probe; TTFB vì thế thiên lệch bất lợi cho edge (ví dụ JP: thời gian DO gần bằng nhau nhưng TTFB edge cao hơn). Chỉ dùng §1 (`Server-Timing: do`) làm số kết luận cho RQ3. Mỗi vùng dùng chung một tài khoản `edge` cho cả 4 probe, nên DO được đặt gần probe gửi giao dịch đầu tiên; điều này giải thích Edge DO p50 ở VN (301 ms) cao hơn central.

## 1. Thời gian Worker → Durable Object (`Server-Timing: do`) — chỉ số chính RQ3

| Vùng | Cặp hợp lệ | Bỏ (`degraded`) | Edge DO p50 | Central DO p50 | Δ ghép cặp p50 (central − edge) | CI 95% của Δ (ms) | PoP quan sát |
|---|---:|---:|---:|---:|---:|---:|---|
| VN | 12 | 0 | 301 ms | 232 ms | **-9 ms** | [-120, 35] | HKG, SIN |
| SG | 12 | 0 | 99 ms | 113 ms | **+8 ms** | [0, 26] | SIN |
| JP | 12 | 0 | 25 ms | 23 ms | **-1 ms** | [-3, 2] | NRT |
| DE | 12 | 0 | 29 ms | 167 ms | **+137 ms** | [133, 145] | FRA, HAM, CDG |
| US | 12 | 0 | 67 ms | 214 ms | **+156 ms** | [121, 177] | ORD, LAX, IAD, DFW, MCI |
| BR | 12 | 0 | 142 ms | 302 ms | **+161 ms** | [154, 162] | GRU |

## 2. Độ trễ đầu-cuối TTFB (`firstByte`, ghép cặp cùng probe)

| Vùng | Cặp | Edge TTFB p50 | Edge TTFB p95 | Central TTFB p50 | Central TTFB p95 | Δ TTFB ghép cặp p50 (CI 95%) |
|---|---:|---:|---:|---:|---:|---:|
| VN | 12 | 639 ms | 1078 ms | 464 ms | 914 ms | -330 ms [-458, -44] |
| SG | 12 | 259 ms | 766 ms | 272 ms | 709 ms | +0 ms [-166, 61] |
| JP | 12 | 268 ms | 305 ms | 105 ms | 131 ms | -162 ms [-190, -145] |
| DE | 12 | 165 ms | 339 ms | 297 ms | 597 ms | +112 ms [100, 141] |
| US | 12 | 236 ms | 288 ms | 321 ms | 652 ms | +94 ms [68, 125] |
| BR | 12 | 463 ms | 499 ms | 487 ms | 506 ms | +31 ms [-1, 55] |

Biểu đồ: `charts/edge_vs_central.svg` (nền sáng) · `charts/edge_vs_central-dark.svg` (nền tối).
