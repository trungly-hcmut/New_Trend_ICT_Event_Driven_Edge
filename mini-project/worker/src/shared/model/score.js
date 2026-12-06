// Logistic regression: score = sigmoid(bias + Σ w_i · (x_i − mean_i) / std_i)  (CONTRACTS §8)
export function score(model, features) {
  let z = model.bias;
  for (let i = 0; i < features.length; i++) {
    z += model.weights[i] * ((features[i] - model.mean[i]) / (model.std[i] || 1));
  }
  return 1 / (1 + Math.exp(-z));
}
