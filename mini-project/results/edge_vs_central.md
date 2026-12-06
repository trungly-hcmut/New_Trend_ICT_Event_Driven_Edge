# So sánh độ trễ đa vùng: Edge DO vs Central (Globalping)

- **Target:** `https://tx-alert.edge-clickstream-demo.workers.dev` · **Ngày:** 2026-12-06
- **Thiết kế đo:** 6 vùng (VN, SG, JP, DE, US, BR) × 2 chế độ (`edge`, `central`) × 3 vòng × 5 probe (tổng 179 mẫu thành công); **bỏ vòng 1** (khởi tạo Durable Object), tính thống kê trên vòng 2 và 3.
- **Hạn chế phương pháp (cần nêu rõ trong báo cáo):** chế độ `central` sử dụng Durable Object ghim vùng `apac` (`CENTRAL_LOCATION=apac`), trong khi kết nối TCP/TLS và Worker entry vẫn đi vào PoP Cloudflare gần probe nhất. Do đó chênh lệch đo được phản ánh chi phí định tuyến RPC từ PoP biên tới DO tập trung tại APAC, nhỏ hơn so với một máy chủ tập trung thuần không qua mạng Anycast của Cloudflare.

| Vùng | Edge n | Edge total p50 | Edge total p95 | Edge TTFB p50 | Central n | Central total p50 | Central total p95 | Central TTFB p50 | Chênh lệch p50 (central − edge) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| VN | 10 | 710 ms | 1392 ms | 532 ms | 10 | 516 ms | 939 ms | 433 ms | -194 ms |
| SG | 10 | 1961 ms | 3438 ms | 1914 ms | 10 | 410 ms | 643 ms | 385 ms | -1551 ms |
| JP | 10 | 377 ms | 963 ms | 352 ms | 10 | 263 ms | 318 ms | 145 ms | -114 ms |
| DE | 10 | 266 ms | 436 ms | 235 ms | 10 | 484 ms | 575 ms | 392 ms | +218 ms |
| US | 10 | 333 ms | 600 ms | 239 ms | 10 | 388 ms | 626 ms | 253 ms | +55 ms |
| BR | 10 | 481 ms | 829 ms | 445 ms | 10 | 521 ms | 656 ms | 478 ms | +40.5 ms |

Biểu đồ: `charts/edge_vs_central.svg` (nền sáng) · `charts/edge_vs_central-dark.svg` (nền tối).
