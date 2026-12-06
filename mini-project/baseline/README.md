# Baseline tập trung (Node.js thuần)

Máy chủ đối chứng chạy trên Node `http` thuần, sử dụng **cùng** bộ luật và mô hình (`assess()`, `update()`, `emptyState()`) từ `worker/src/shared/`, lưu trạng thái tài khoản trong `Map` (RAM).

## Cách chạy

```bash
cd mini-project
node baseline/server.js --port 8790
```

## Endpoint

- `GET /health` → `{"ok":true,"colo":"baseline"}`
- `POST /tx` → cùng định dạng request/response như Worker (`colo: "baseline"`, `via: "memory"` hoặc `"duplicate"`)
- `GET /tx/probe?accountId=&amount=&deviceId=` → cùng định dạng với Worker

## Kiểm tra tương đương với Worker local

```bash
cd mini-project
node eval/equivalence.js
```
