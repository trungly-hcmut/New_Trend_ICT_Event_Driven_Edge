// Durable Object: một object cho mỗi tài khoản, giữ lịch sử để chạy luật ngay trong request /tx.
import { DurableObject } from "cloudflare:workers";
import { parseConfig } from "../shared/rules/index.js";
import { loadModel } from "../shared/model/index.js";
import { checkTx } from "./core.js";

export class AccountState extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.cfg = parseConfig(env);
    this.model = loadModel(env);
  }

  async check(tx) {
    const storage = {
      get: (k) => this.ctx.storage.get(k),
      put: (entries) => this.ctx.storage.put(entries),
    };
    return checkTx(storage, tx, this.cfg, this.model);
  }

  async getState() {
    return { state: (await this.ctx.storage.get("state")) ?? null, seen: ((await this.ctx.storage.get("seen")) ?? []).length };
  }
}

// site = "edge": object nằm gần nơi tài khoản giao dịch lần đầu (mặc định của Cloudflare).
// site = "central": mọi tài khoản dồn về object ghim một vùng → mô phỏng máy chủ tập trung.
export function accountStub(env, accountId, site = "edge") {
  if (site === "central") {
    const id = env.ACCOUNT.idFromName("central:" + accountId);
    return env.ACCOUNT.get(id, { locationHint: env.CENTRAL_LOCATION || "apac" });
  }
  return env.ACCOUNT.get(env.ACCOUNT.idFromName(accountId));
}
