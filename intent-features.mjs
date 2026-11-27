// Character n-grams preserve Chinese phrases without a tokenizer or network service.
export function features(text) {
  const clean = text.toLowerCase().replace(/(?:的)?(?:公司|股票|企业|标的)|我想找|想看|帮我找|我想/g, '')
    .replace(/[^a-z\u3400-\u9fff]/gu, '');
  const counts = new Map();
  for (const size of [1, 2, 3]) {
    for (let i = 0; i + size <= clean.length; i++) {
      const part = clean.slice(i, i + size);
      counts.set(part, (counts.get(part) ?? 0) + 1);
    }
  }
  return counts;
}

export function vector(text, idf) {
  const result = {};
  let squaredLength = 0;
  for (const [key, count] of features(text)) {
    if (!Object.hasOwn(idf, key)) continue;
    const weight = (1 + Math.log(count)) * idf[key] * Math.sqrt(key.length);
    result[key] = weight;
    squaredLength += weight * weight;
  }
  if (squaredLength) {
    const length = Math.sqrt(squaredLength);
    for (const key of Object.keys(result)) result[key] /= length;
  }
  return result;
}

export function rank(text, model) {
  const query = Object.entries(vector(text, model.idf));
  const scores = Object.entries(model.prototypes).map(([label, training]) => {
    const neighbors = training.map(prototype =>
      query.reduce((sum, [key, weight]) => sum + weight * (prototype[key] ?? 0), 0)
    ).sort((a, b) => b - a);
    return {label, score: 0.7 * neighbors[0] + 0.3 * neighbors[1]};
  });
  return scores.sort((a, b) => b.score - a.score);
}

export function classify(text, model) {
  const [best, next] = rank(text, model);
  const accepted = best.label !== 'other' && best.score >= model.threshold &&
    best.score - next.score >= model.margin;
  return accepted ? best.label : 'other';
}
