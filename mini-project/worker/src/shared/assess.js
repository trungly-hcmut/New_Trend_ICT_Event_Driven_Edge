// Điểm vào duy nhất mà cả 3 tầng (và baseline tập trung) gọi: luật + điểm ML (nếu có mô hình).
import { evaluate, decide } from "./rules/index.js";
import { computeFeatures } from "./features.js";
import { score as lrScore } from "./model/score.js";

export function assess(state, tx, cfg, model = null) {
  const hits = evaluate(state, tx, cfg);
  let score = null;
  if (model) {
    score = Math.round(lrScore(model, computeFeatures(state, tx)) * 1e4) / 1e4;
    if (score >= model.threshold) hits.push({ rule: "ml_score", detail: { score, threshold: model.threshold } });
  }
  return { hits, score, decision: decide(hits) };
}
