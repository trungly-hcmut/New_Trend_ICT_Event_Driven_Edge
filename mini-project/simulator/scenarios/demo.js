// Kịch bản demo cho video: chạy liên tục cho tới khi bị dừng (SIGINT/SIGTERM).
// Chu kỳ: 40 s bình thường (10 tài khoản) → velocity_burst → account_takeover → card_testing.
import { setTimeout as sleep } from "node:timers/promises";
import { createRng } from "../lib/rng.js";
import { clampAmount } from "../lib/accounts.js";
import { buildTxUrl, sendOne, formatTxLine } from "../lib/sender.js";

const CYAN = "\x1b[36m";
const BOLD = "\x1b[1m";
const RESET = "\x1b[0m";

function banner(text) {
  console.log(`\n${BOLD}${CYAN}=== ${text} ===${RESET}`);
}

export async function runDemoLoop(cfg) {
  const url = buildTxUrl(cfg.target, { inlineEnabled: cfg.inlineEnabled, site: cfg.site });
  const rng = createRng(cfg.seed);
  const stamp = Date.now().toString(36);
  const runId = `demo-${stamp}`;
  let seq = 0;
  let stopped = false;

  const stop = () => { stopped = true; };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  async function emit(acc, { toAccount, amount, deviceId }) {
    if (stopped) return;
    const txId = `${runId}:${String(++seq).padStart(6, "0")}`;
    const e = { txId, accountId: acc.accountId, toAccount, amount, deviceId };
    if (cfg.dryRun) {
      console.log(`[dry-run] ${acc.accountId}  ${amount.toLocaleString("vi-VN")}₫  ${deviceId}`);
      return;
    }
    const rec = await sendOne(url, runId, e);
    console.log(formatTxLine(e, rec));
  }

  let cycle = 0;
  while (!stopped) {
    cycle++;
    const accounts = Array.from({ length: 10 }, (_, i) => {
      const accountId = `dm${stamp}-c${cycle}-a${String(i + 1).padStart(2, "0")}`;
      const medianAmount = Math.round(rng.float(150_000, 600_000) / 1000) * 1000;
      return {
        accountId,
        medianAmount,
        device: `dev-${accountId}-1`,
        peers: [`peer-${accountId}-1`, `peer-${accountId}-2`, `peer-${accountId}-3`],
      };
    });

    // Bước 1: 40 s bình thường (10 tài khoản × 5 giao dịch = 50 tx, ~0.8 s/tx → đủ lịch sử 5 tx, không chạm velocity)
    banner(`[Chu kỳ ${cycle}] Bước 1/4: Giao dịch bình thường (40 s, 10 tài khoản)`);
    for (let round = 0; round < 5 && !stopped; round++) {
      for (const acc of accounts) {
        if (stopped) break;
        await emit(acc, {
          toAccount: rng.choice(acc.peers),
          amount: clampAmount(acc.medianAmount * rng.float(0.75, 1.3)),
          deviceId: acc.device,
        });
        if (!cfg.dryRun) await sleep(800);
      }
    }
    if (stopped) break;

    // Bước 2: velocity_burst (tài khoản 0: 8 giao dịch dồn dập trong ~12 s)
    banner(`[Chu kỳ ${cycle}] Bước 2/4: Tấn công velocity_burst (giao dịch dồn dập)`);
    const vbAcc = accounts[0];
    for (let i = 0; i < 8 && !stopped; i++) {
      await emit(vbAcc, {
        toAccount: `stranger-vb-${cycle}-${i + 1}`,
        amount: clampAmount(vbAcc.medianAmount * rng.float(0.9, 1.2)),
        deviceId: vbAcc.device,
      });
      if (!cfg.dryRun) await sleep(1500);
    }
    if (stopped) break;

    // Bước 3: account_takeover (tài khoản 1: thiết bị lạ + 4 giao dịch lớn 8-12x trung vị)
    banner(`[Chu kỳ ${cycle}] Bước 3/4: Tấn công account_takeover (chiếm tài khoản)`);
    const atoAcc = accounts[1];
    const atoDev = `dev-ato-${stamp}-${cycle}`;
    for (let i = 0; i < 4 && !stopped; i++) {
      await emit(atoAcc, {
        toAccount: `stranger-ato-${cycle}-${i + 1}`,
        amount: clampAmount(Math.max(2_500_000, atoAcc.medianAmount * rng.float(8, 12))),
        deviceId: atoDev,
      });
      if (!cfg.dryRun) await sleep(2500);
    }
    if (stopped) break;

    // Bước 4: card_testing (tài khoản 2: 4 giao dịch nhỏ + 1 giao dịch 3.5x trung vị, thiết bị quen)
    banner(`[Chu kỳ ${cycle}] Bước 4/4: Tấn công card_testing (thử thẻ → mô hình ML)`);
    const ctAcc = accounts[2];
    for (let i = 0; i < 4 && !stopped; i++) {
      await emit(ctAcc, {
        toAccount: `stranger-ct-${cycle}-${i + 1}`,
        amount: clampAmount(Math.max(15_000, Math.min(40_000, ctAcc.medianAmount * 0.12))),
        deviceId: ctAcc.device,
      });
      if (!cfg.dryRun) await sleep(2000);
    }
    if (!stopped) {
      await emit(ctAcc, {
        toAccount: `stranger-ct-${cycle}-5`,
        amount: clampAmount(ctAcc.medianAmount * 3.6),
        deviceId: ctAcc.device,
      });
    }

    if (cfg.dryRun) break;
    if (!stopped) await sleep(5000);
  }
}
