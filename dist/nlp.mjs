import model from './intent-model.mjs';
import {classify} from './intent-features.mjs';

export const modelName = '本地中文意图模型 · TF-IDF / KNN';
const metricNames = {pe: '市盈率', vol: '20 日年化波动率'};
const metricAliases = {pe: /市盈率|市盈倍数|本益比|\bp\s*\/?\s*e\b|估值/i, vol: /波动/};
const traditional = Object.fromEntries(Array.from('價穩漲跌動選個於過與買賣獲薦裡處營縮較數業勢風險資產請暫篩為臺萬億').map(
  (char, i) => [char, Array.from('价稳涨跌动选个于过与买卖获荐里处营缩较数业势风险资产请暂筛为台万亿')[i]]
));
const digits = {'零':0,'〇':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
const places = {'十':10,'百':100,'千':1000};
const chineseDigits = /[零〇一二两三四五六七八九十百千]+(?:点[零〇一二三四五六七八九]+)?/g;
const numberPattern = '[-+]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)';
const unit = '(?:\\s*(?:倍|%|％))?';

function chineseNumber(word) {
  const [integer, decimal] = word.split('点');
  let value = 0;
  if (/[十百千]/.test(integer)) {
    let digit = 0;
    for (const char of integer) {
      if (Object.hasOwn(places,char)) {
        value += (digit || 1) * places[char];
        digit = 0;
      } else digit = digits[char];
    }
    value += digit;
  } else value = Number(Array.from(integer, char => digits[char]).join(''));
  return decimal ? String(value) + '.' + Array.from(decimal, char => digits[char]).join('') : String(value);
}

function normalize(text) {
  const value = Array.from(text.normalize('NFKC'), char => traditional[char] ?? char).join('')
    .replace(/百分之([零〇一二两三四五六七八九十百千\d.点]+)/g, '$1%');
  return value.replace(chineseDigits, (word, offset, full) => {
    // “一点”“一些” are qualitative modifiers, not user-entered thresholds.
    if (/^[些点下档般样只家支起]/.test(full.slice(offset + word.length))) return word;
    return chineseNumber(word);
  });
}

const comparatorGroups = {
  gte: ['大于或等于','大于等于','高于等于','不小于','不低于','不能小于','不要小于','不能低于','不要低于','不能少于','不要少于','不少于','至少','最低为','>=','≥'],
  lte: ['小于或等于','小于等于','低于等于','不大于','不能大于','不要大于','不能超过','不要超过','不超过','不要高于','不能高于','不高于','至多','最多','最高为','<=','≤'],
  gt: ['大于','高于','超过','多于','>'],
  lt: ['小于','低于','少于','不足','<'],
  eq: ['等于','恰好是','恰好为','==','=']
};
const comparators = Object.entries(comparatorGroups).flatMap(([op, words]) => words.map(word => [word, op]));
comparators.sort((a, b) => b[0].length - a[0].length);
const comparatorMap = new Map(comparators);
const comparatorPattern = comparators.map(([word]) => word).join('|');
const prefixPattern = new RegExp('(' + comparatorPattern + ')\\s*(' + numberPattern + ')' + unit, 'gi');
const suffixPattern = new RegExp('(' + numberPattern + ')' + unit + '\\s*(及以下|及以上|或以下|或以上|以内|以下|以上|以外)', 'gi');
const rangePattern = new RegExp('(' + numberPattern + ')' + unit + '\\s*(?:至|到|~|–|-|—)\\s*(' + numberPattern + ')' + unit, 'i');

function readThresholds(clause) {
  const range = clause.match(rangePattern);
  if (range) {
    const rest = clause.slice(0, range.index) + clause.slice(range.index + range[0].length);
    if (/\d|[<>≤≥]/.test(rest)) return {error: '请把每个范围单独写成一项条件。'};
    return {pairs: [['gte', Number(range[1])], ['lte', Number(range[2])]]};
  }
  const pairs = [];
  let rest = clause.replace(prefixPattern, (_, op, raw) => {
    pairs.push([comparatorMap.get(op), Number(raw)]);
    return ' ';
  });
  rest = rest.replace(suffixPattern, (_, raw, op) => {
    if (op === '以外') return raw;
    pairs.push([op.endsWith('上') ? 'gte' : 'lte', Number(raw)]);
    return ' ';
  });
  return /\d|\.\d/.test(rest)
    ? {error: '请为每个数值注明方向，例如“市盈率不超过 25 倍”。'}
    : {pairs};
}

function detectMetric(clause, previousMetric) {
  const named = Object.keys(metricAliases).filter(key => metricAliases[key].test(clause));
  if (named.length > 1) return null;
  if (named.length === 1) return named[0];
  if (previousMetric && new RegExp('^(?:且|并)?\\s*(?:' + comparatorPattern + '|[-+]?\\d)').test(clause)) return previousMetric;
  const inferred = classify(clause, model);
  return inferred === 'other' ? null : inferred;
}

export function findConflicts(conditions) {
  const errors = [];
  for (const metric of Object.keys(metricNames)) {
    let min = -Infinity, max = Infinity, minOpen = false, maxOpen = false;
    for (const {metric: key, op, value} of conditions) {
      if (key !== metric) continue;
      if (['gt','gte','eq'].includes(op) && value >= min) {
        minOpen = op === 'gt' || (value === min && minOpen);
        min = value;
      }
      if (['lt','lte','eq'].includes(op) && value <= max) {
        maxOpen = op === 'lt' || (value === max && maxOpen);
        max = value;
      }
    }
    if (min > max || (min === max && (minOpen || maxOpen))) errors.push(metricNames[metric] + '的上下限冲突，请调整其中一项。');
  }
  return errors;
}

const advice = /(?:推荐|建议|告诉我|帮我|替我|应该|该|值得|适合)(?:.{0,8})(?:买入|卖出|买哪|卖哪|买什么|卖什么|抄底|买进|加仓|减仓)|(?:哪[只支个]|什么)(?:.{0,6})(?:值得买|该买|可以买|会涨|会跌)|(?:明天|明日|下周|下月|未来)(?:.{0,10})(?:会涨|会跌|必涨|必跌|涨多少|跌多少|能涨|涨停)|(?:预测|保证|承诺)(?:.{0,8})(?:收益|回报|涨跌|股价|上涨|下跌)|(?:可以|能不能|要不要|是否应该)[买卖].{0,8}(?:吗|呢|股票)|买入|卖出|稳赚|必涨|必跌|买卖建议|给我荐股/;
const unsupported = /股息|分红|市净|净资产|市销率|PEG\b|\bPB\b|ROE|静态市盈率|预期市盈率|远期市盈率|预测市盈率|成交|换手|市值|营收|收入增|利润|经营|基本面|回撤|夏普|量能|K线|资金流|机构|新闻|财报|均线|行业|产业|板块|科技股|银行股|每股收益|现金流|股价(?:[低高小大]于|不超过)|价格(?:[低高小大]于|不超过)|派息|股价便宜|股价低|价格便宜|振幅|股价涨幅|收益率(?:大于|小于|高于|低于)|[元块]|排名|前\s*\d|分位|百分位|倒数|(?:实时|即时)(?:价格|行情|估值)|美股|港股|A股|沪深|科创板|创业板/i;
const high = /高估值|高波动|更高|偏高|较高|高一点|高一些|高点|波动大|起伏大|剧烈|强烈|估值贵|估值高|市盈率高|本益比高/;
const low = /低|便宜|合理|稳|平顺|平滑|幅度小|温和|偏小|起伏[少小]|震荡少|小一点|小一些|别太贵|不要太高|别太高|不高|不大|别太大|不要太大|大起大落|上蹿下跳/;

function suggestedOp(clause) {
  if (/并非|排除|剔除/.test(clause)) return null;
  if (/(?:不想要|不喜欢|不想|不要|别|不能|不)(?:太)?(?:低估值|低波动|低|小)/.test(clause)) return 'gte';
  if (/(?:不想要|不喜欢|不想|不要|别|不能|不)(?:太)?(?:高估值|高波动|高|大|贵|上蹿下跳)/.test(clause)) return 'lte';
  if (/不(?:想要|想|要|喜欢)|不能|别/.test(clause)) return null;
  if (high.test(clause)) return 'gte';
  if (low.test(clause)) return 'lte';
  return null;
}

export function parseIntent(text, defaults = {pe:25, vol:30}) {
  const conditions = [];
  const messages = [];
  const finish = status => ({status, conditions, messages:[...new Set(messages)], model:modelName});
  if (typeof text !== 'string' || !text.trim()) {
    messages.push('请输入想找的股票特征，例如“估值低一些，走势稳一点”。');
    return finish('clarify');
  }
  if (text.length > 300) {
    messages.push('请把本次筛选意图缩短到 300 字以内。');
    return finish('clarify');
  }
  const normalized = normalize(text.trim());
  if (advice.test(normalized) || /值得[买卖]|(?:该不该|应该)[买卖]/.test(normalized)) {
    messages.push('产品只核对历史数据条件。请改写为可检查的估值或波动条件。');
    return finish('blocked');
  }
  if (/(?:或(?!以下|以上|等于)|任选|满足其一|任一)/.test(normalized)) {
    messages.push('当前条件按“同时满足”执行。请拆成两次筛选，或改为同时满足的条件。');
    return finish('clarify');
  }
  let previousMetric = null;
  const segmented = normalized
    .replace(/(?:介于|在)\s*([-+]?\d+(?:\.\d+)?(?:倍|%)?)\s*(?:和|与)\s*([-+]?\d+(?:\.\d+)?(?:倍|%)?)\s*之间/g, '$1至$2')
    .replace(/(便宜|估值合理|估值低|低估值|不贵)(?:又|也)?(?=(?:走势|波动|稳|起伏))/g, '$1，')
    .replace(/(平稳|稳健|走势稳|低波动)(?:又|也)?(?=(?:估值|便宜|便宜点|市盈率))/g, '$1，')
    .replace(/(低市盈率|高市盈率|低本益比|高本益比)\s*(?=高?波动|低波动|走势)/g,'$1，');
  const clauses = segmented.split(/[，,；;、。！？!?\n]|并且|而且|同时|以及|并满足|且|(?<!以)及(?!以)|和|但是|但|又(?=[^\d]*估值|便宜|市盈率|本益比|稳|波动|走势)/u)
    .map(x => x.trim()).filter(Boolean);
  for (const evidence of clauses) {
    // Bounds like “20日” describe the look-back, not a threshold.
    const windows = Array.from(evidence.matchAll(/(\d+)\s*(?:个)?(?:交易)?(?:日|天)/g));
    const durationRemoved = evidence.replace(/\d+\s*(?:个)?(?:交易)?(?:日|天)/g, '');
    const unsupportedWindow = windows.some(match => Number(match[1]) !== 20) ||
      /(?:周|月|季度|年以来|近一年|过去一年|近1年|过去1年|日均|日波动率)/.test(durationRemoved);
    if (unsupportedWindow || unsupported.test(evidence) || /风险|[一二两三四五六七八九十\d]+只|[一二两三四五六七八九十\d]+支/.test(evidence)) {
      messages.push('“' + evidence + '”涉及当前快照未提供的指标、市场或周期，请改写或删去。');
      previousMetric = null;
      continue;
    }
    const clause = durationRemoved;
    if (/(?:排除|剔除|不要|不想要|不考虑|不含)[^，；]{1,16}(?:于|超过|[<>=≤≥])/.test(clause) &&
        !/(?:不要(?:大于|高于|超过|小于|低于|少于))/.test(clause)) {
      messages.push('请将排除条件改写为需要保留的数值范围。');
      continue;
    }
    const metric = detectMetric(clause, previousMetric);
    if (!metric) {
      messages.push('请澄清“' + evidence + '”指市盈率还是历史波动，并把不同指标分开写。');
      previousMetric = null;
      continue;
    }
    previousMetric = metric;
    if ((metric === 'pe' && /%/.test(clause)) || (metric === 'vol' && /倍/.test(clause)) ||
        /万|亿|千分|基点|百分点|bp\b/i.test(clause)) {
      messages.push('请按快照单位改写“' + evidence + '”：市盈率用倍，年化波动率用百分数。');
      continue;
    }
    const parsed = readThresholds(clause);
    if (parsed.error) {
      messages.push(parsed.error);
      continue;
    }
    if (parsed.pairs.length) {
      for (const [op,value] of parsed.pairs) {
        if (!Number.isFinite(value) || value < 0 || (metric === 'pe' && value === 0 && ['eq','lt','lte'].includes(op))) {
          messages.push('快照仅比较正市盈率与非负历史波动率，请检查“' + evidence + '”。');
        } else conditions.push({metric,op,value,source:'explicit',evidence});
      }
    } else {
      const op = suggestedOp(clause);
      if (!op) {
        messages.push('请补充' + metricNames[metric] + '的高低方向或具体上下限。');
        continue;
      }
      const value = defaults?.[metric] ?? (metric === 'pe' ? 25 : 30);
      conditions.push({metric,op,value,source:'suggested',evidence});
    }
  }
  messages.push(...findConflicts(conditions));
  if (!conditions.length && !messages.length) messages.push('请描述市盈率或历史波动的筛选条件。');
  if (messages.length) return finish('clarify');
  return finish('ready');
}
