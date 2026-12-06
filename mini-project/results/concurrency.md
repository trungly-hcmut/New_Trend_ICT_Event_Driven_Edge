# Kết quả kiểm thử đồng thời và chống trùng (Durable Object)

- **Target:** `https://tx-alert.edge-clickstream-demo.workers.dev` · **Tài khoản thử:** `cc-1796540904919` · **Ngày:** 2026-12-06
- **Phân bố quyết định trong 20 request song song:** `{"allow":5,"block":13,"flag":2}`
- **Bộ nhớ chống trùng (`seen`) sau lượt thử:** 20 giao dịch

| Kiểm tra | Kỳ vọng | Thực tế | Kết quả |
|---|---:|---:|---|
| 20 request song song đều trả HTTP 200 | 20/20 | 20/20 | **PASS** |
| txCount trong DO sau 20 request song song | 20 | 20 | **PASS** |
| Số giao dịch bị flag/block (giao dịch 6..20) | 15 | 15 | **PASS** |
| Gửi lại 5 txId cũ trả via=duplicate | 5/5 | 5/5 | **PASS** |
| txCount giữ nguyên sau khi gửi lại 5 txId cũ | 20 | 20 | **PASS** |

Kết luận: **PASS** — input gate của Durable Object xử lý tuần tự nguyên tử 20 yêu cầu song song trên cùng tài khoản, không bị race condition hay đếm trùng khi gửi lại `txId`.
