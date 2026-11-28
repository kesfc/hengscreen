import {comparePriceReturn} from './price-return.mjs';
import {industries} from './industries.mjs';
export const metrics = {
  lastPrice:{label:'最新成交价',short:'最新成交价',unit:'元',definition:'扶摇快照 last_price，币种为人民币。'},
  close:{label:'收盘价',short:'收盘价',unit:'元',definition:'数据源在指定研究日记录的收盘价，币种随市场标明。'},
  dayReturn:{label:'当日涨跌幅',short:'当日涨跌幅',unit:'%',definition:'当日收盘价除以来源提供的同日前收盘价，减一后换算为百分数。'},
  industry:{label:'交易所行业',short:'行业',unit:'',definition:'台湾证交所上市公司基本资料的产业别代码。'},
  pb:{label:'市净率',short:'市净率',unit:'倍',definition:'同日交易所股价净值比，有效正值，单位为倍。'},
  divYield:{label:'历史股息率',short:'股息率',unit:'%',definition:'交易所当日公布的殖利率，采用原报表股利年度，以百分数计。'},
  eps: {label:'基本每股盈余（EPS）',short:'基本每股盈余',unit:'元',definition:'2026 年第三季财报汇总表的基本每股盈余，单位为新台币／股。研究使用 11 月 28 日出表版本。'},
  periodReturn: {label:'20 日价格涨跌幅',short:'20 日涨跌幅',unit:'%',definition:'期末收盘价除以 20 个交易日前的收盘价，减一后以百分数表示。未复权，不含分红或费用。'},
  growth: { label:'单月营收同比', short:'营收同比', unit:'%', definition:'已披露单月营业收入相对上年同月的增减幅度。负值代表下降，增长不代表利润或现金流改善。' },
  pe: { label: '市盈率', short: '市盈率', unit: '倍', definition: '交易所公布的本益比。无有效正值时，不参与该指标比较。' },
  vol: { label: '20 日年化波动率', short: '波动率', unit: '%', definition: '最近 21 个共同交易日收盘价计算 20 个简单收益率，取样本标准差 × √252 × 100%。使用未复权收盘价。' }
};
export const operators = {
  neq: {symbol:'≠',name:'排除',test:(a,b)=>a!==b},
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
    if(c.metric==='industry' && (!['eq','neq'].includes(c.op)||!Object.hasOwn(industries,c.value)))return '请选择交易所行业与包含或排除。';
    if(c.metric!=='industry'&&c.op==='neq')return '该比较方式只用于排除行业。';
    if (!Number.isFinite(c.value) || (['lastPrice','close','pe','vol','pb','divYield'].includes(c.metric) && c.value<0)) return '请输入有效阈值。市盈率和波动率阈值需为非负数。';
  }
  for (const key of Object.keys(metrics)) {
    const rules = conditions.filter(x => x.metric === key);
    if(key==='industry'){
      const included=rules.filter(r=>r.op==='eq').map(r=>r.value);
      if(rules.some(r=>r.op==='neq'&&included.includes(r.value)))return '同一行业不能同时保留和排除，请调整行业条件。';
      continue;
    }
    const suggestions=rules.filter(r=>r.source==='suggested');
    if(suggestions.some(r=>r.op==='gte')&&suggestions.some(r=>r.op==='lte'))return metrics[key].short+'同时要求偏高和偏低，请删除一边或手动明确数值范围。';
    // Intersect all constraint intervals, including the domain of the metric.
    let low = ['lastPrice','close','pe','vol','pb','divYield'].includes(key)?0:-Infinity, openLow = ['lastPrice','close','pe','pb'].includes(key), high = Infinity, openHigh = false;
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
export function matchesRule(stock,rule) {
  const actual=stock[rule.metric];
  if(!usableValue(rule.metric,actual))return !!rule.allowMissing;
  if(actual===rule.value&&(rule.metric==='dayReturn'||rule.metric==='periodReturn')){
    const start=rule.metric==='dayReturn'?stock.previousClose:stock.closes?.[0]?.close;
    if(start>0&&stock.close>0)return operators[rule.op].test(comparePriceReturn(stock.close,start,rule.value),0);
  }
  return operators[rule.op].test(actual,rule.value);
}

export function screen(stocks, conditions) {
  const error = conditions.length && validate(conditions);
  if (error) throw Error(error);
  const includedIndustries = [...new Set(conditions.filter(c => c.metric === 'industry' && c.op === 'eq').map(c => c.value))];
  return stocks.map(stock => {
    const checks = conditions.map(c => {
      const actual = stock[c.metric];
      const missing = !usableValue(c.metric,actual);
      if (c.metric === 'industry' && c.op === 'eq' && includedIndustries.length > 1) {
        const hit = !missing && includedIndustries.includes(actual);
        return { ...c, actual, missing, unionValues: includedIndustries, state: missing ? (c.allowMissing ? 'pass' : 'unknown') : hit ? 'pass' : 'fail' };
      }
      return { ...c, actual, missing, state: missing ? (c.allowMissing ? 'pass' : 'unknown') : matchesRule(stock,c) ? 'pass' : 'fail' };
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
    for (const k of ['pe','vol']) if (s[k] !== null && !Number.isFinite(s[k])) throw Error('指标字段缺失或格式不正确');
  }
  return data;
}
export function usableValue(metric,value) {
  return Number.isFinite(value) && (!['lastPrice','close','pe','vol','pb','divYield'].includes(metric)||(['lastPrice','close','pe','pb'].includes(metric)?value>0:value>=0));
}
