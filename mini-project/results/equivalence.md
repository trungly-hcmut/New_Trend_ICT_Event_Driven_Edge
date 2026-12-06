# Kiểm tra tương đương: Baseline tập trung vs Worker Edge

- **Dãy thử:** `sim --scenario mixed --seed 42 --dry-run` (**543** giao dịch tuần tự) · **Ngày:** 2026-12-06
- **Phân bố quyết định:** allow = 200, flag = 121, block = 222
- **Khớp quyết định và tập luật:** **543/543 (100.00%)**
- **Kết quả:** **PASS**

Cả hai hệ thống gọi cùng `assess()` và `update()` từ `worker/src/shared/`, cho quyết định và danh sách luật hit giống hệt 100% trên toàn bộ dãy giao dịch.
