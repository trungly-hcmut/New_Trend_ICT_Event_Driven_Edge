// Điều phối phân bổ các kịch bản gian lận và bẫy theo --scenario và --seed.
import { velocityBurst } from "./velocity_burst.js";
import { amountSpike } from "./amount_spike.js";
import { accountTakeover } from "./account_takeover.js";
import { cardTesting } from "./card_testing.js";
import { trapPhoneChange, trapBigPurchase, trapGroupSplit } from "./traps.js";

const MIXED_BASE_40 = [
  { kind: "velocity_burst", fn: velocityBurst, count: 2, fraud: true },
  { kind: "amount_spike", fn: amountSpike, count: 3, fraud: true },
  { kind: "account_takeover", fn: accountTakeover, count: 2, fraud: true },
  { kind: "card_testing", fn: cardTesting, count: 2, fraud: true },
  { kind: "trap_phone_change", fn: trapPhoneChange, count: 2, fraud: false },
  { kind: "trap_big_purchase", fn: trapBigPurchase, count: 2, fraud: false },
  { kind: "trap_group_split", fn: trapGroupSplit, count: 1, fraud: false },
];

const SINGLE_MAP = {
  velocity_burst: velocityBurst,
  amount_spike: amountSpike,
  account_takeover: accountTakeover,
  card_testing: cardTesting,
};

function buildPlan(scenario, accountCount) {
  if (scenario === "mixed") {
    const scale = accountCount / 40;
    const plan = [];
    for (const item of MIXED_BASE_40) {
      const n = accountCount === 40 ? item.count : Math.max(1, Math.round(item.count * scale));
      for (let i = 0; i < n; i++) plan.push(item);
    }
    return plan.slice(0, accountCount);
  }
  const fn = SINGLE_MAP[scenario];
  if (!fn) return [];
  const count = Math.min(accountCount, Math.max(2, Math.round(accountCount * 0.1)));
  return Array.from({ length: count }, () => ({ kind: scenario, fn, fraud: true }));
}

export function generateScenarios(rng, accounts, { scenario, warmupSec, durationSec, lastWarmupByAcc }) {
  const plan = buildPlan(scenario, accounts.length);
  const pickedAccounts = rng.shuffle(accounts).slice(0, plan.length);
  const warmupMs = warmupSec * 1000;
  const durationMs = durationSec * 1000;
  const events = [];
  const quietWindows = new Map();
  let caseSeq = 0;

  for (let i = 0; i < plan.length; i++) {
    const item = plan[i];
    const acc = pickedAccounts[i];
    const lastWarmup = lastWarmupByAcc.get(acc.accountId) ?? 0;
    // Bắt đầu sau warmup + khoảng đệm (đặc biệt card_testing cần 65s sau warmup để tránh overlap velocity)
    const minStart = Math.max(warmupMs + (item.kind === "card_testing" ? 30_000 : 10_000), lastWarmup + 20_000);
    const maxStart = Math.max(minStart + 1_000, warmupMs + durationMs - (item.kind === "account_takeover" ? 125_000 : 60_000));
    const startMs = maxStart > minStart ? rng.int(minStart, maxStart) : minStart;
    const caseId = item.fraud ? `case-${String(++caseSeq).padStart(3, "0")}` : null;

    const { events: caseEvents, quietWindow } = item.fn(rng, acc, { startMs, caseId });
    events.push(...caseEvents);
    if (quietWindow) {
      if (!quietWindows.has(acc.accountId)) quietWindows.set(acc.accountId, []);
      quietWindows.get(acc.accountId).push(quietWindow);
    }
  }

  return { events, quietWindows };
}

export function summarizeSchedule(scheduled) {
  const byScenario = {};
  const fraudCases = new Set();
  let fraudTxs = 0;
  let trapTxs = 0;
  let warmupTxs = 0;
  for (const e of scheduled) {
    byScenario[e.scenario] = (byScenario[e.scenario] ?? 0) + 1;
    if (e.label === "fraud") {
      fraudTxs++;
      if (e.caseId) fraudCases.add(e.caseId);
    } else if (e.scenario.startsWith("trap_")) {
      trapTxs++;
    } else if (e.scenario === "warmup") {
      warmupTxs++;
    }
  }
  return { total: scheduled.length, warmupTxs, fraudCases: fraudCases.size, fraudTxs, trapTxs, byScenario };
}
