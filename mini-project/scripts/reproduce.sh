#!/usr/bin/env bash
# Tái lập thí nghiệm chính trên bản deploy với 3 seed (42, 43, 44).
# Không gọi POST /batch thủ công: chờ cron (*/5 * * * *) quét xong để TTD batch phản ánh đúng chu kỳ cron.
# Cách chạy: bash scripts/reproduce.sh --target https://tx-alert.<subdomain>.workers.dev --key <ADMIN_KEY>
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

TARGET="${TARGET:-}"
ADMIN_KEY="${ADMIN_KEY:-}"
SEEDS="${SEEDS:-42 43 44}"
ACCOUNTS="${ACCOUNTS:-40}"
DURATION="${DURATION:-300}"
WARMUP="${WARMUP:-120}"
ACC_PREFIX="${ACC_PREFIX:-}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target) TARGET="$2"; shift 2 ;;
    --key) ADMIN_KEY="$2"; shift 2 ;;
    --seeds) SEEDS="$2"; shift 2 ;;
    --accounts) ACCOUNTS="$2"; shift 2 ;;
    --duration) DURATION="$2"; shift 2 ;;
    --warmup) WARMUP="$2"; shift 2 ;;
    --acc-prefix) ACC_PREFIX="$2"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [[ -z "$TARGET" || -z "$ADMIN_KEY" ]]; then
  echo "Usage: bash scripts/reproduce.sh --target <URL> --key <ADMIN_KEY>" >&2
  exit 2
fi
TARGET="${TARGET%/}"

mkdir -p eval/out runs results
LOG_FILE="eval/out/reproduce-$(date -u +%Y%m%d-%H%M%S).log"
exec > >(tee -a "$LOG_FILE") 2>&1

echo "=== Reproduce main experiment ==="
echo "Target: $TARGET | Seeds: $SEEDS | Accounts: $ACCOUNTS | Warmup: ${WARMUP}s | Duration: ${DURATION}s"
echo "Log: $LOG_FILE"

wait_for_cron() {
  local after_ms="$1"
  local max_wait=420
  local elapsed=0
  echo "[cron] Waiting for cron batch_run with window_end >= ${after_ms} (max ${max_wait}s)..."
  while (( elapsed <= max_wait )); do
    local matched
    matched="$(node -e '
      const target = process.argv[1];
      const key = process.env.REPRO_KEY;
      const afterMs = Number(process.argv[2]);
      let after = null, found = null;
      while (true) {
        const u = new URL(target + "/export");
        u.searchParams.set("table", "batch_runs");
        u.searchParams.set("limit", "1000");
        if (after) u.searchParams.set("after", after);
        const r = await fetch(u, { headers: { "x-admin-key": key } });
        if (!r.ok) throw new Error("HTTP " + r.status);
        const b = await r.json();
        for (const row of b.rows) {
          if (row.trigger === "cron" && row.window_end >= afterMs) found = row;
        }
        if (!b.next) break;
        after = b.next;
      }
      if (found) console.log(JSON.stringify(found));
    ' "$TARGET" "$after_ms" 2>/dev/null || true)"
    if [[ -n "$matched" ]]; then
      echo "[cron] Cron completed (${elapsed}s): $matched"
      return 0
    fi
    sleep 15
    elapsed=$((elapsed + 15))
  done
  echo "[cron] Timed out after ${max_wait}s waiting for cron batch_run" >&2
  return 1
}

export REPRO_KEY="$ADMIN_KEY"
METRIC_DIRS=()

for SEED in $SEEDS; do
  echo ""
  echo "============================================================"
  echo ">>> Seed $SEED: starting simulator (mixed)"
  echo "============================================================"
  SIM_LOG="eval/out/sim-seed-${SEED}.log"
  SIM_ARGS=(
    --target "$TARGET"
    --scenario mixed
    --seed "$SEED"
    --accounts "$ACCOUNTS"
    --duration "$DURATION"
    --warmup "$WARMUP"
    --out runs
  )
  if [[ -n "$ACC_PREFIX" ]]; then
    SIM_ARGS+=(--acc-prefix "$ACC_PREFIX")
  fi
  node simulator/sim.js "${SIM_ARGS[@]}" | tee "$SIM_LOG"

  RUN_DIR="$(grep -oE 'runs/r-[0-9]{8}-[0-9]{4}-'"$SEED" "$SIM_LOG" | tail -n 1)"
  if [[ -z "$RUN_DIR" || ! -d "$RUN_DIR" ]]; then
    echo "Failed to locate run directory for seed $SEED" >&2
    exit 1
  fi
  RUN_ID="$(basename "$RUN_DIR")"

  # Kiểm tra tính hợp lệ của lượt chạy: không được có khoảng trống > 30 s giữa hai sentAt liên tiếp (tránh lỗi máy ngủ).
  node -e '
    const fs = require("fs");
    const rows = fs.readFileSync(process.argv[1], "utf8").trim().split("\n").filter(Boolean).map(JSON.parse);
    rows.sort((a, b) => a.sentAt - b.sentAt);
    let maxGap = 0;
    for (let i = 1; i < rows.length; i++) {
      const gap = rows[i].sentAt - rows[i - 1].sentAt;
      if (gap > maxGap) maxGap = gap;
    }
    const direct = rows.filter(r => r.via === "direct").length;
    const degraded = rows.filter(r => r.decision === "degraded").length;
    const errs = rows.filter(r => r.status !== 200).length;
    console.log(`[validate] n=${rows.length} maxGapMs=${maxGap} degraded=${degraded} direct=${direct} errors=${errs}`);
    if (maxGap > 30000) {
      console.error(`INVALID RUN: consecutive sentAt gap ${(maxGap / 1000).toFixed(1)}s > 30s (possible sleep/stall)`);
      process.exit(1);
    }
    if (direct > 0) {
      console.error(`INVALID RUN: ${direct} transactions fell back to via=direct (Queue quota exceeded or error)`);
      process.exit(1);
    }
  ' "$RUN_DIR/client.jsonl"

  SIM_END_MS="$(node -e 'const fs=require("fs"); console.log(JSON.parse(fs.readFileSync(process.argv[1],"utf8")).finishedAt);' "$RUN_DIR/meta.json")"
  echo ">>> Seed $SEED finished: runId=$RUN_ID finishedAt=$SIM_END_MS"

  wait_for_cron "$SIM_END_MS"

  echo ">>> Seed $SEED: computing metrics"
  node eval/metrics.js --run "$RUN_DIR" --target "$TARGET" --key "$ADMIN_KEY" --out eval/out
  METRIC_DIRS+=("eval/out/${RUN_ID}")
done

echo ""
echo "============================================================"
echo ">>> Aggregating ${#METRIC_DIRS[@]} runs -> results/"
echo "============================================================"
node eval/aggregate.js "${METRIC_DIRS[@]}" --out results
echo "=== Done! See results/metrics.md and results/charts/ ==="
