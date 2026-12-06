// Mô hình hiện hành (xuất bởi ml/train.js). version "none" = chưa có mô hình → không chấm điểm.
import model from "./model.json" with { type: "json" };

export function loadModel(env = {}) {
  if (env.ML_ENABLED === "0") return null;
  return model.version === "none" ? null : model;
}
