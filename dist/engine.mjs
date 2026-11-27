export const metrics = {
  pe: { label: '市盈率', short: '市盈率', unit: '倍', definition: '交易所公布的本益比。无有效正值时，不参与该指标比较。' },
  vol: { label: '20 日年化波动率', short: '波动率', unit: '%', definition: '最近 21 个共同交易日收盘价计算 20 个简单收益率，取样本标准差 × √252 × 100%。使用未复权收盘价。' }
};
export const operators = {
  lte: { symbol: '≤', name: '不高于', test: (a,b) => a <= b },
  lt: { symbol: '<', name: '低于', test: (a,b) => a < b },
  gte: { symbol: '≥', name: '不低于', test: (a,b) => a >= b },
  gt: { symbol: '>', name: '高于', test: (a,b) => a > b },
  eq: { symbol: '=', name: '等于', test: (a,b) => a === b }
};
export function validate(conditions) {
  if (!conditions.length) return '请至少保留一个条件。';
  for (const c of conditions) {
    if (!Object.hasOwn(metrics, c.metric) || !Object.hasOwn(operators, c.op)) return '条件包含未支持的指标或比较方式。';
    if (!Number.isFinite(c.value) || c.value < 0) return '阈值需要填写一个大于或等于零的有限数字。';
  }
  for (const key of Object.keys(metrics)) {
    const rules = conditions.filter(x => x.metric === key);
    // Intersect all constraint intervals, including the domain of the metric.
    let low = 0, openLow = key === 'pe', high = Infinity, openHigh = false;
    for (const { op, value } of rules) {
      if (['gte','gt','eq'].includes(op)) {
        if (value > low) { low = value; openLow = op === 'gt'; }
        else if (value === low && op === 'gt') openLow = true;
      }
      if (['lte','lt','eq'].includes(op)) {
        if (value < high) { high = value; openHigh = op === 'lt'; }
        else if (value === high && op === 'lt') openHigh = true;
      }
    }
    if (low > high || (low === high && (openLow || openHigh))) return metrics[key].label + '的条件没有交集，请调整边界后再筛选。';
  }
  return '';
}
export function screen(stocks, conditions) {
  const error = conditions.length && validate(conditions);
  if (error) throw Error(error);
  return stocks.map(stock => {
    const checks = conditions.map(c => {
      const actual = stock[c.metric];
      const missing = !Number.isFinite(actual) || (c.metric === 'pe' ? actual <= 0 : actual < 0);
      return { ...c, actual, state: missing ? 'unknown' : operators[c.op].test(actual, c.value) ? 'pass' : 'fail' };
    });
    // A definite failure suffices to exclude, even if another input is missing.
    const state = checks.some(c => c.state === 'fail') ? 'fail' : checks.some(c => c.state === 'unknown') ? 'unknown' : 'pass';
    return {stock, checks, state};
  });
}
export function difference(previous, next) {
  const before = new Map(previous.map(r => [r.stock.code,r]));
  return next.flatMap(row => {
    const past = before.get(row.stock.code);
    if (!past || (row.state === 'pass') === (past.state === 'pass')) return [];
    return [{code:row.stock.code, kind:row.state === 'pass' ? 'added' : 'removed', past, current:row}];
  });
}
export function checkSnapshot(data) {
  if (!data || !/^\d{4}-\d{2}-\d{2}$/.test(data.asOf) || !Array.isArray(data.stocks) || !data.stocks.length) throw Error('快照结构不完整');
  const seen = new Set();
  for (const s of data.stocks) {
    if (!s || !s.code || !s.name || seen.has(s.code)) throw Error('样本标识重复或缺失');
    seen.add(s.code);
    for (const k of Object.keys(metrics)) if (s[k] !== null && !Number.isFinite(s[k])) throw Error('指标字段缺失或格式不正确');
  }
  return data;
}
