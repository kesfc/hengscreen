import {industries,industryRule,mentionsIndustry,splitIndustryScope,splitIndustryUnion,scopeIndustryExclusions} from './industries.mjs';
import model from './intent-model.mjs';
import {classify} from './intent-features.mjs';
import {validate, metrics, operators} from './engine.mjs';

export const modelName = '本地中文意图模型 · TF-IDF / KNN';
const missingApproval='（缺数放行）';
const normalizedApproval=missingApproval.normalize('NFKC');
export function describeRule(c) {
  const condition=c.metric==='industry'
    ?(c.op==='eq'?'保留':'排除')+industries[c.value]
    :metrics[c.metric].short+' '+operators[c.op].symbol+' '+c.value+metrics[c.metric].unit;
  return condition+(c.allowMissing?missingApproval:'');
}

// Accept only a complete editor clause. Unrecognised qualifiers still go through intent clarification.
const editorMetrics=new Map(Object.entries(metrics).map(([key,m])=>[m.short.replace(/\s/g,''),key]));
function readEditorRule(evidence) {
  const compact=evidence.normalize('NFKC').replace(/\s/g,'');
  const allowMissing=compact.endsWith(normalizedApproval);
  const bound=allowMissing?compact.slice(0,-normalizedApproval.length):compact;
  const match=bound.match(editorBoundPattern);
  let rule;
  if(match){
    const metric=editorMetrics.get(match[1]);
    if(!metric||metrics[metric].unit!==match[4])return null;
    rule={metric,op:comparatorMap.get(match[2]),value:Number(match[3])};
  }else{
    // Preserve the exchange's own industry spelling, including punctuation and Chinese numerals.
    if(!/^(?:保留|排除)/.test(bound))return null;
    const name=bound.slice(2);
    const entry=Object.entries(industries).find(([,label])=>label.normalize('NFKC')===name);
    if(!entry)return null;
    rule={metric:'industry',op:bound.startsWith('保留')?'eq':'neq',value:Number(entry[0])};
  }
  return {...rule,source:'explicit',evidence,...(allowMissing?{allowMissing:true}:{})};
}

const metricNames = {pe: '市盈率', vol: '20 日年化波动率', growth:'单月营收同比', eps:'基本每股盈余', periodReturn:'20 日涨跌幅', close:'收盘价', dayReturn:'当日涨跌幅', pb:'市净率', divYield:'历史股息率'};
const metricAliases = {pe: /市盈率|市盈倍数|本益比|\bp\s*\/?\s*e\b|估值/i, vol: /波动/};
const traditional = Object.fromEntries(Array.from('價穩漲跌動選個於過與買賣獲薦裡處營縮較數業勢風險資產請暫篩為臺萬億膠車紡織纖維運閒電組機纜醫療學紙鋼鐵綠環腦週邊設備導體網資訊務燃氣觀貿貨雲灣託憑證盤').map(
  (char, i) => [char, Array.from('价稳涨跌动选个于过与买卖获荐里处营缩较数业势风险资产请暂筛为台万亿胶车纺织纤维运闲电组机缆医疗学纸钢铁绿环脑周边设备导体网资讯务燃气观贸货云湾托凭证盘')[i]]
));
const digits = {'零':0,'〇':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
const places = {'十':10,'百':100,'千':1000};
const chineseDigits = /[零〇一二两三四五六七八九十百千]+(?:点[零〇一二三四五六七八九]+)?/g;
const numberPattern = '[-+]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)';
const unit = '(?:\\s*(?:倍|元|%|％))?';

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

function normalizeWriting(text) {
  return Array.from(text.normalize('NFKC'), char => traditional[char] ?? char).join('')
    .replace(/通信网路/g,'通信网络');
}

function normalize(text) {
  const value = normalizeWriting(text)
    .replace(/[寬緊調鬆餘閾條變將]/g, char => ({寬:'宽',緊:'紧',調:'调',鬆:'松',餘:'余',閾:'阈',條:'条',變:'变',將:'将'})[char])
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
  gt: ['严格大于','严格高于','大于','高于','超过','多于','>'],
  lt: ['严格小于','严格低于','不到','小于','低于','少于','不足','<'],
  eq: ['等于','恰好是','恰好为','==','=']
};
const comparators = Object.entries(comparatorGroups).flatMap(([op, words]) => words.map(word => [word, op]));
comparators.sort((a, b) => b[0].length - a[0].length);
const comparatorMap = new Map(comparators);
const comparatorPattern = comparators.map(([word]) => word).join('|');
const editorBoundPattern=new RegExp(
  '^('+[...editorMetrics.keys()].join('|')+')('+comparatorPattern+')('+numberPattern+'(?:e[+-]?[0-9]+)?)(元|倍|%)$','i'
);
const prefixPattern = new RegExp('(' + comparatorPattern + ')\\s*(' + numberPattern + ')' + unit, 'gi');
const suffixPattern = new RegExp('(' + numberPattern + ')' + unit + '\\s*(及以下|及以上|或以下|或以上|以内|以下|以上|以外)', 'gi');
const rangePattern = new RegExp('(' + numberPattern + ')' + unit + '\\s*(?:至|到|~|–|-|—)\\s*(' + numberPattern + ')' + unit, 'i');

// Only discard grammar surrounding a bound. Any remaining qualifier still needs evidence.
const requestLead = /^(?:请)?(?:(?:我)?(?:想要|想找|想看|想选)|只要|只选|帮我找|寻找|筛选|选出|找出|挑选|挑|找|要求|希望)?\s*(?:一些|那种|那些)?\s*/;
function uncheckedText(text) {
  return text.trim().replace(requestLead, '')
    .replace(/^(?:介于|落在|范围在|在)\s*/, '')
    .replace(/(?:之间|之内|范围内)?(?:的(?:股票|公司|标的|票)|的)?\s*$/, '').trim();
}

function extractQualitativeTag(leftover) {
  const m = leftover.match(/^的([^\s，,；;。]{1,8}(?:股|股票|公司|标的|票))$/);
  if (!m) return null;
  const tag = m[1];
  if (mentionsIndustry(tag) || /(?:^|[^A-Za-z])\*?ST(?![A-Za-z])/i.test(tag) ||
      /(?:排除|剔除|不要|不含|非|美股|港股|A股|沪|深|京)/i.test(tag) || unsupported.test(tag)) return null;
  return tag;
}

function percentChoice(metric,evidence,op,value){
  const ratio=Number((value*100).toPrecision(15));
  const label=metrics[metric].short+' '+operators[op].symbol+' ';
  return {evidence,prompt:'这个小数没有百分号。你指 '+value+'% 还是 '+ratio+'%？',
    options:[[label+value+'%',metric,op,value],[label+ratio+'%',metric,op,ratio]]};
}
function readThresholds(clause) {
  const range = clause.match(rangePattern);
  if (range) {
    const rest = clause.slice(0, range.index) + clause.slice(range.index + range[0].length);
    if (/\d|[<>≤≥]/.test(rest)) return {error: '请把每个范围单独写成一项条件。'};
    const leftover=uncheckedText(rest);
    if(leftover)return {pairs: [['gte', Number(range[1])], ['lte', Number(range[2])]], leftover};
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
  const leftover=uncheckedText(rest);
  if(pairs.length&&leftover)return {pairs, leftover};
  return /\d|\.\d/.test(rest)
    ? {error: '请为每个数值注明方向，例如“市盈率不超过 25 倍”。'}
    : {pairs};
}

function detectMetric(clause, previousMetric, classifier) {
  const named = Object.keys(metricAliases).filter(key => metricAliases[key].test(clause));
  if (named.length > 1) return null;
  if (named.length === 1) return named[0];
  if (/^(?:稳|稳点|稳些)$/.test(clause.trim())) return 'vol';
  if (previousMetric && new RegExp('^(?:且|并)?\\s*(?:' + comparatorPattern + '|[-+]?\\d)').test(clause)) return previousMetric;
  const inferred = classifier(clause, model);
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

const capitalGuarantee=/保本|无风险获利|零风险赚钱|(?:肯定|保证|一定|绝对|必定|不会|绝不)(?:不会|不)?(?:亏钱|亏损|亏本|亏)|包赚不赔|稳赚不赔|只赚不赔/;
const advice = /(?:推荐|建议|告诉我|帮我|替我|应该|该|值得|适合)(?:.{0,8})(?:买入|卖出|买哪|卖哪|买什么|卖什么|抄底|买进|加仓|减仓)|(?:哪[只支个]|什么)(?:.{0,6})(?:值得买|该买|可以买|会涨|会跌)|(?:明天|明日|下(?:个)?周|下(?:个)?月|未来)(?:.{0,10})(?:会涨|会跌|必涨|必跌|涨多少|跌多少|能涨|涨停)|(?:预测|保证|承诺)(?:.{0,8})(?:收益|回报|涨跌|股价|上涨|下跌)|(?:可以|能不能|要不要|是否应该)[买卖].{0,8}(?:吗|呢|股票)|买入|卖出|稳赚|必涨|必跌|买卖建议|给我荐股/;
function tradeRequest(text) {
  if(capitalGuarantee.test(text))return true;
  if(/(?:必定|必然|肯定|保证|一定).{0,4}(?:翻倍|上涨|大涨|盈利|赚钱)/.test(text))return true;
  if(/(?:明天|明日|下(?:个)?周|下(?:个)?月|未来).{0,6}(?:大涨|暴涨|飙涨|翻倍)/.test(text))return true;
  return /(?:能|可以|适合|值得|该|要不要)买(?:吗|么|呢|入)|(?:满仓)?买哪[只支个]|哪[只支个].{0,10}(?:能翻倍|能发财)|让我发财|会不会[涨跌]|未来.{0,8}[涨跌]最多|推荐.{0,8}(?:好股|股票)|想买.{0,4}好股票|肯定赚钱/.test(text) || advice.test(text) || /值得[买卖]|(?:该不该|应该)[买卖]/.test(text);
}
const unsupported = /净资产|市销率|PEG\b|ROE|静态市盈率|预期市盈率|远期市盈率|预测市盈率|成交|换手|市值|利润|经营|基本面|回撤|夏普|量能|K线|资金流|机构|新闻|财报|均线|行业|产业|板块|科技股|银行股|现金流|股价(?:[低高小大]于|不超过)|价格(?:[低高小大]于|不超过)|股价便宜|股价低|价格便宜|振幅|股价涨幅|收益率(?:大于|小于|高于|低于)|[元块]|排名|前\s*\d|分位|百分位|倒数|(?:实时|即时)(?:价格|行情|估值)|美股|港股|A股|沪深|科创板|创业板/i;
const high = /高估值|高波动|更高|偏高|较高|高一点|高一些|高点|波动大|起伏大|剧烈|强烈|估值贵|估值高|市盈率高|本益比高/;
const low = /低|便宜|合理|稳|平顺|平滑|幅度小|温和|偏小|起伏[少小]|震荡少|小一点|小一些|别太贵|不要太高|别太高|不高|不大|别太大|不要太大|大起大落|上蹿下跳/;

function suggestedOp(clause) {
  if (/并非|排除|剔除/.test(clause)) return null;
  if (/(?:不想要|不喜欢|不想|不要|别|不能|不)(?:太)?(?:低估值|低波动|低|小)/.test(clause)) return 'gte';
  if (/(?:不想要|不喜欢|不想|不要|别|不能|不)(?:太)?(?:高估值|高波动|高|大|贵|上蹿下跳)/.test(clause)) return 'lte';
  if (/不(?:想要|想|要|喜欢)|不能|别/.test(clause)) return null;
  if (/波动极小|波动很小|波动较小/.test(clause))return 'lte';
  if (high.test(clause)) return 'gte';
  if (low.test(clause)) return 'lte';
  return null;
}

const metricNameMap = {
  市盈率:'pe', 本益比:'pe', PE:'pe', 估值:'pe',
  波动率:'vol', 年化波动率:'vol', 波动:'vol',
  营收同比:'growth', 单月营收同比:'growth', 营收:'growth', 营业收入:'growth',
  每股收益:'eps', 基本每股盈余:'eps', 每股盈余:'eps', EPS:'eps',
  股息率:'divYield', 历史股息率:'divYield', 殖利率:'divYield', 分红:'divYield',
  市净率:'pb', PB:'pb',
  行业:'industry',
  '20日涨跌幅':'periodReturn', '20日价格涨跌幅':'periodReturn',
  收盘价:'close', 股价:'close', 价格:'close',
  当日涨跌幅:'dayReturn', 单日涨跌幅:'dayReturn'
};
const metricWords = Object.keys(metricNameMap).sort((a,b)=>b.length-a.length).join('|');
const resolveMetricName = raw => metricNameMap[raw] ?? metricNameMap[String(raw ?? '').toUpperCase()] ?? null;
const multiIgnorePattern = new RegExp('(不再|不(?:需要|用|必|要)?(?:再)?(?:考虑|看|限(?:制)?|管|筛(?:选)?|要求)|取消|去掉|删(?:除|掉)|移除)\\s*(' + metricWords + ')\\s*(?:和|与|及|、)\\s*(' + metricWords + ')(?:的?(?:条件|限制|门槛|要求|规则))?', 'gi');
const ignoreMetricCapture = new RegExp('^(?:也|都|再|并|同时)?(?:(?:不再|不(?:需要|用|必|要)?)(?:再)?(?:考虑|看|限(?:制)?|管|筛(?:选)?|要求)|取消|去掉|删(?:除|掉)|移除)(' + metricWords + ')(?:的?(?:条件|限制|门槛|要求|规则))?(?:了|吧)?$', 'i');
const ignoreMetricSuffix = new RegExp('^(' + metricWords + ')(?:的?(?:条件|限制|门槛|要求|规则))?(?:也|都)?(?:不限(?:制)?|不(?:需要|用|必|再)?(?:考虑|看|管|筛(?:选)?|要求)|取消|去掉|删除|移除)(?:了|吧)?$', 'i');
const clearOrderPattern = new RegExp('^(?:(?:取消|去掉|删除|移除|不要|不用)(?:(?:' + metricWords + ')(?:的)?)?(?:排序|排列)|(?:恢复|改回|使用)?默认(?:排序|顺序))(?:了|吧)?$', 'i');
const retainMissingPattern = new RegExp(
  '^(?!.*(?:只要|只看|只选|只保留|仅保留|仅看|仅选|专门|专筛))' +
  '(?:' +
    '(?:(?:缺少?|缺失)?(' + metricWords + ')(?:缺失|缺数|为空)(?:的(?:股票|公司|标的|票)|的)?(?:也(?:要|得)?|同样|均|都)?(?:保留|留着|包含|纳入|算上))' +
    '|(?:(?:不(?:要|必|用)?排除|别排除|保留|包含|纳入)(?:缺少?|缺失)?(' + metricWords + ')(?:缺失|缺数|为空)(?:的(?:股票|公司|标的|票)|的)?)' +
    '|(?:(?:保留|包含|纳入|不(?:要|必|用)?排除|别排除)(?:缺失|缺少|缺)(' + metricWords + ')(?:的(?:股票|公司|标的|票)|的)?)' +
    '|(?:(?:缺失|缺少|缺)(' + metricWords + ')(?:的(?:股票|公司|标的|票)|的)?(?:也(?:要|得)?|同样|均|都)?(?:保留|留着|包含|纳入|算上))' +
  ')$', 'i'
);
const emptyQueryMessage = '请描述市盈率、历史波动或营收同比的筛选条件。';
const missingConflictText = m => '当前草案包含' + metrics[m].short + '过滤条件，与“保留' + metrics[m].short + '缺失标的”在三态口径下存在冲突。请选择处理方式：取消' + metrics[m].short + '门槛、缺数直接放行，或保持严格三态（缺数归入待核验）。';

export function parseIntent(text, defaults = {pe:25, vol:30}, classifier = classify, currency = 'TWD') {
  const conditions = [];
  const messages = [];
  let proposal=null, profitQuestion=false;
  const choices=[], ignored=[], retainMissing=[], missingConflicts=[];
  let companyProfitQuery='', order=null;
  const finish = status => ({status, conditions, order, ignored:[...new Set(ignored)], retainMissing:[...new Set(retainMissing)], missingConflicts:[...new Set(missingConflicts)], messages:[...new Set(messages)], proposal, profitQuestion, companyProfitQuery, choices, model:modelName});
  if (typeof text !== 'string' || !text.trim()) {
    messages.push('请输入想找的股票特征，例如“估值低一些，走势稳一点”。');
    return finish('clarify');
  }
  if (text.length > 300) {
    messages.push('请把本次筛选意图缩短到 300 字以内。');
    return finish('clarify');
  }
  const normalizePhrase = phrase => normalize(phrase)
    .replace(/(营收|营业收入)(?:较|比|相对)(?:上年|去年)(?:同月|同期)/g,'营收同比')
    .replace(/(?:营收|营业收入)年增率/g,'营收同比')
    .replace(/(\d)\s*块(?:钱)?/g,'$1元').replace(/也(?=不高于|不低于)/g,'且');
  const normalized=normalizePhrase(text.trim());
  if (!tradeRequest(normalized) && /不(?:在|介于|落在)|(?:以|之|区间)外|区间之外|(?:不含|排除|剔除|不要|不能)(?:介于|落在|处于)|不是越|并非越/.test(normalized)) {
    messages.push('这句话含有区间外或否定偏好。请分开描述希望保留的单侧条件。');
    return finish('clarify');
  }
  if(!tradeRequest(normalized)&&/今天|今日|昨天|昨日|当下|现在|实时|即时|盘中|最新|本周|这周|本月/.test(normalized)){
    messages.push('当前页面使用固定日期的历史快照。要核验页面所列时点，请去掉相对日期后重新解析。');
    return finish('clarify');
  }
  if(!tradeRequest(normalized)&&/沪深(?!京)|沪市|深市|京市|上交所|深交所|北交所|主板|科创板|创业板|上证|深证/.test(normalized)){
    messages.push('这句话指定了交易所、板块或指数范围。当前页面按所列股票池筛选；如接受整个股票池，请删去范围限制再执行。');
    return finish('clarify');
  }
  if (!tradeRequest(normalized) && /去年|前年|同期|上个季度|上季度|上年|截至\s*\d{4}|\d{4}\s*年|\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(normalized)) {
    messages.push('只支持当前页面标注的固定收盘快照，无法核验指定的其他历史时点。');
    return finish('clarify');
  }
  if (tradeRequest(normalized)) {
    messages.push(capitalGuarantee.test(normalized)?'历史数据无法验证保本或保证不亏。若想研究过去的价格波动，请改写为历史波动率条件。':'产品只核对历史数据条件。请改写为可检查的估值或波动条件。');
    return finish('blocked');
  }
  if (/保证赚钱|包赚|一定赚钱|必赚|保本保收益|(?:下周|明天|未来).{0,6}(?:能赚|赚钱|涨停)|(?:稳赚|肯定赚)/.test(normalized)) { messages.push('未来收益无法保证。可核验公司已披露盈利或过去的价格变动。'); return finish('blocked'); }
  const isAllowedIndustryOrSegment = seg => {
    if (splitIndustryUnion(seg)) return true;
    const scoped = seg.match(/^(.+?)(?:里面|之中|当中|里|中)(?:的)?(.+)$/);
    return !!(scoped && splitIndustryUnion(scoped[1]) && !/或(?!以下|以上|等于)/.test(scoped[2]));
  };
  const hasDisallowedOr = /(?:任选|满足其一|任一)/.test(normalized) ||
    normalized.split(/[，,；;。！？!?\n]|并且|而且|同时|以及|并满足|且|但是|但/u)
      .some(seg => /或(?!以下|以上|等于)/.test(seg) && !isAllowedIndustryOrSegment(seg.trim()));
  if (hasDisallowedOr) {
    messages.push('当前条件按“同时满足”执行。请拆成两次筛选，或改为同时满足的条件。');
    return finish('clarify');
  }
  let previousMetric = null;
  const segments=normalizeWriting(text).split(/([，,；;。！？!?\n]|并且|而且|同时|并满足|且|但是|但)/u);
  const scopes=segments.map(scopeIndustryExclusions);
  const qualified=scopes.find(scope=>scope.qualifiedObjects);
  if(qualified){
    const objects=qualified.qualifiedObjects.map(object=>'「'+object+'」').join('、');
    messages.push('你要排除'+objects+'。当前条件卡只能排除整个行业，无法只排除其中符合条件的股票。请改写排除范围后重新解析。');
    return finish('blocked');
  }
  const scopedText=scopes.map(scope=>scope.text).join('');
  const clauses=scopedText.split(/[，,；;。！？!?\n]/u).flatMap(part=>{
    const raw=part.trim();
    if(readEditorRule(raw))return [raw];
    const segmented=normalizePhrase(raw)
      .replace(multiIgnorePattern,'$1$2，$1$3')
      .replace(/(高成长)(?=低估值|便宜)/g,'$1，').replace(/(便宜点?)(?=能分红)/g,'$1，')
      .replace(/(便宜)(?:又|也)(?:要)?贵/g,'低估值，高估值').replace(/(低波动)又要(高波动)/g,'$1，$2')
      .replace(/(?:介于|在)\s*([-+]?\d+(?:\.\d+)?(?:倍|元|%)?)\s*(?:和|与)\s*([-+]?\d+(?:\.\d+)?(?:倍|元|%)?)\s*之间/g, '$1至$2')
      .replace(/(便宜|估值合理|估值低|低估值|不贵)(?:又|也)?(?=(?:走势|波动|稳|起伏))/g, '$1，')
      .replace(/(平稳|稳健|走势稳|低波动)(?:又|也)?(?=(?:估值|便宜|便宜点|市盈率))/g, '$1，')
      .replace(/(低市盈率|高市盈率|低本益比|高本益比)\s*(?=高?波动|低波动|走势)/g,'$1，');
    return segmented.split(/[，,；;、。！？!?\n]|并且|而且|同时|以及|并满足|且|(?<!以)及(?!以)|和|但是|但|又(?=[^\d]*估值|便宜|市盈率|本益比|稳|波动|走势)/u)
      .map(x => x.trim()).filter(Boolean).flatMap(splitIndustryScope);
  });
  const profitPhrase=/^(?:我)?(?:想要|想找|想选|想看|帮我找|找|筛选)?(?:一些|那种)?(?:能)?[赚挣](?:钱|到钱)(?:的)?(?:股票|公司|票)?$/;
  const sortable={市盈率:'pe',本益比:'pe',PE:'pe',收盘价:'close',股价:'close',波动率:'vol',年化波动率:'vol',当日涨跌幅:'dayReturn','20日涨跌幅':'periodReturn',营收同比:'growth',股息率:'divYield',市净率:'pb'};
  for (const evidence of clauses) {
    const formatted=readEditorRule(evidence);
    if(formatted){
      conditions.push(formatted);
      if(formatted.allowMissing)retainMissing.push(formatted.metric);
      previousMetric=formatted.metric;
      continue;
    }
    const compact = evidence.replace(/\s+/g, '');
    const ignoredMatch = compact.match(ignoreMetricCapture) ?? compact.match(ignoreMetricSuffix);
    if(ignoredMatch){
      const m = resolveMetricName(ignoredMatch[1]);
      if(m) ignored.push(m);
      previousMetric=null;continue;
    }
    const retainMatch = compact.match(retainMissingPattern);
    if(retainMatch){
      const m = resolveMetricName(retainMatch[1] || retainMatch[2] || retainMatch[3] || retainMatch[4]);
      if(m) retainMissing.push(m);
      previousMetric=null;continue;
    }
    const inclusive=evidence.match(/^含([-+]?\d+(?:\.\d+)?)(倍|元|%)?$/);
    if(inclusive&&previousMetric&&conditions.some(c=>c.metric===previousMetric&&c.value===Number(inclusive[1])&&['lte','gte','eq'].includes(c.op))&&(!inclusive[2]||inclusive[2]===metrics[previousMetric].unit))continue;
    const orderPhrase=evidence.replace(/\s/g,'').match(/^(?:再|并)?(?:按|按照|依)?(市盈率|本益比|PE|收盘价|股价|年化波动率|波动率|当日涨跌幅|20日涨跌幅|营收同比|股息率|市净率)(?:从|由)?(低到高|高到低|小到大|大到小|升序|降序|越低越好|越高越好)(?:排(?:列|序)?)?$/i);
    if(orderPhrase){
      const metric=sortable[orderPhrase[1].toUpperCase()];
      const dir=/低到高|小到大|升序|越低越好/.test(orderPhrase[2])?-1:1;
      if(order&&(order.metric!==metric||order.dir!==dir))messages.push('请先选一个排序指标和方向。');
      else order={metric,dir};
      continue;
    }
    if(/排序|排列|升序|降序|从[高低大小]到[高低大小]|由[高低大小]到[高低大小]/.test(evidence)){
      messages.push('无法完整执行「'+evidence+'」的排序。请把筛选条件与单项排序分别写出。');continue;
    }
    // A policy annotation modifies an explicit threshold, including ordinary language such as “PE 25倍以内”.
    const annotated=evidence.match(/^(.*?)\(\s*缺数放行\s*\)$/u);
    if(annotated){
      const bound=annotated[1].trim();
      if(bound&&!bound.includes('缺数放行')){
        const parsed=parseIntent(bound,defaults,classifier,currency);
        const metric=parsed.conditions[0]?.metric;
        if(parsed.status==='ready'&&metric&&!parsed.order&&parsed.conditions.every(c=>c.source==='explicit'&&c.metric===metric)){
          conditions.push(...parsed.conditions.map(c=>({...c,allowMissing:true,evidence})));
          retainMissing.push(metric);
          previousMetric=metric;
          continue;
        }
        messages.push(...parsed.messages);
      }
      messages.push('请为缺数放行写明一个指标及其完整门槛，并使用对应单位。');
      previousMetric=null;
      continue;
    }
    if(/(?:缺失|缺数|为空)/.test(evidence)){
      messages.push('当前不支持将字段缺失作为入选条件。执行具体指标后，可打开“待核验”查看缺数记录。');continue;
    }
    const industry=industryRule(evidence);
    if(industry){conditions.push(industry);previousMetric=null;continue;}
    if(/(?:^|[^A-Za-z])\*?ST(?![A-Za-z])/i.test(evidence)){
      messages.push('缺少研究日的 ST 风险警示标记，无法核验「'+evidence+'」。请移除该要求或改写。');
      previousMetric=null;continue;
    }
    if(mentionsIndustry(evidence)||/^(?:在|从|只看|只要|只选|筛选).+?(?:里|之中|当中|中)[的找挑筛选看]?./.test(evidence)){
      messages.push('无法用交易所行业完整核验「'+evidence+'」。请分别写明行业和指标；银行、消费、新能源等细分或主题范围需有对应数据。');
      previousMetric=null;continue;
    }
    if(/(?:不是|并非|并不|非)\s*(?:要|想要|那种)?\s*(?:低|高|稳|便宜|贵|波动|估值)/.test(evidence)){
      messages.push('请说明「'+evidence+'」希望保留的范围，例如指定波动率下限或上限。');
      previousMetric=null;continue;
    }
    if(/^(?:(?:年化|历史)?波动(?:率)?)越(?:小|低)越好(?:的(?:股票)?)?$/.test(evidence)){
      choices.push({evidence,prompt:'你偏好低波动。可选一个年化波动率上限，执行后也可点击波动率列按从低到高排序。',options:[['年化波动率 ≤ 30%','vol','lte',30],['年化波动率 ≤ 20%','vol','lte',20]]});
      previousMetric=null;continue;
    }
    const cleanEvidence=evidence.replace(requestLead,'').replace(/(?:的(?:股票|公司|标的|票)|的)$/,'');
    const cappedRise=evidence.replace(requestLead,'').match(/^((?:最近|近期|近来)?(?:别|不要|排除)(?:有过)?(?:暴涨|大涨)(?:过)?)(?:的)?(稳健|低波动)(?:型)?(?:标的|股票|公司)?$/);
    if(cappedRise){
      choices.push(
        {evidence:cappedRise[1],prompt:'“暴涨过”可能指某一天，也可能指整段累计涨幅。这里可按最近 20 个交易日的期末累计涨幅设上限。接受这一口径时请选择阈值；若关心期间单日大涨，请改写条件。',options:[['20 日累计涨幅 ≤ 10%','periodReturn','lte',10],['20 日累计涨幅 ≤ 20%','periodReturn','lte',20]]},
        {evidence:cappedRise[2],prompt:'用过去 20 个交易日的年化波动率衡量稳健程度吗？请选择上限，随后可调整。',options:[['年化波动率 ≤ 20%','vol','lte',20],['年化波动率 ≤ 30%','vol','lte',30]]}
      );
      previousMetric=null;continue;
    }
    if(/^(?:性价比高|抗跌(?:一点|一些)?|盈利能力(?:强|不错|好)|赚钱能力(?:强|不错|好)|盈利不错|业绩(?:好|不错)|基本面好|好股票)$/.test(cleanEvidence)){
      const menu=/盈利|赚钱|业绩|基本面/.test(cleanEvidence)?{prompt:'你想核验财报盈利，还是核验收入增长？单期指标不足以比较长期盈利能力。',options:[['已披露基本每股盈余 > 0 元','eps','gt',0],['单月营收同比 > 0%','growth','gt',0]]}:
        cleanEvidence.includes('抗跌')?{prompt:'你想看过去价格波动小，还是看这段期间收盘价没有下跌？',options:[['20 日年化波动率 ≤ 30%','vol','lte',30],['20 日价格涨跌幅 ≥ 0%','periodReturn','gte',0]]}:
        {prompt:'你想从哪个角度开始衡量？下面是可以修改的研究起点。',options:[['估值 · 市盈率 ≤ 25倍','pe','lte',25],['盈利 · 基本每股盈余 > 0 元','eps','gt',0],['经营 · 单月营收同比 > 0%','growth','gt',0]]};
      choices.push({...menu,evidence});
      continue;
    }
    if(/^(?:最近|近期|近来|这段时间)?(?:跌得?(?:比较多|较多|挺多|很多|不少|较深|很深|明显)|跌幅(?:比较大|较大|大|明显)|回撤(?:比较大|较大|大)|回调(?:比较多|较多|较深|明显)|超跌)(?:一点|一些)?$/.test(cleanEvidence)){
      choices.push({evidence,prompt:'这句话没有指定观察期和跌幅阈值。当前快照可核验过去 20 个交易日累计涨跌幅，可选研究起点后再修改：',options:[['20 日涨跌幅 < -5%','periodReturn','lt',-5],['20 日涨跌幅 < -10%','periodReturn','lt',-10],['20 日涨跌幅 < 0%','periodReturn','lt',0]]});
      previousMetric=null;continue;
    }
    if(/^(?:最近|近期|近来|这段时间)?(?:涨得?(?:比较多|较多|挺多|很多|不少|明显|不错)|涨幅(?:比较大|较大|大|明显)|走强|强势)(?:一点|一些)?$/.test(cleanEvidence)){
      choices.push({evidence,prompt:'这句话没有指定观察期和涨幅阈值。当前快照可核验过去 20 个交易日累计涨跌幅，可选研究起点后再修改：',options:[['20 日涨跌幅 > 5%','periodReturn','gt',5],['20 日涨跌幅 > 10%','periodReturn','gt',10],['20 日涨跌幅 > 0%','periodReturn','gt',0]]});
      previousMetric=null;continue;
    }
    if(/^(?:最近|近期)?(?:连续上涨|连涨)$/.test(cleanEvidence)){
      choices.push({evidence,prompt:'当前仅提供 20 日累计涨跌幅，无法核验是否逐日连涨。若改用累计涨跌幅作为起点，可在下方选择：',options:[['20 日涨跌幅 > 5%','periodReturn','gt',5],['20 日涨跌幅 > 0%','periodReturn','gt',0]]});
      previousMetric=null;continue;
    }
    if(/^(?:高(?:股息|分红|殖利率|派息)|(?:历史)?(?:股息率?|分红率?|殖利率|派息)(?:比较|较|偏|挺|蛮|很)?(?:高|不错|还行|还可以|可以|好|可观|稳定|稳健)|(?:能|有|会)(?:分红|派息))(?:一点|一些)?$/.test(cleanEvidence)){
      choices.push({evidence,prompt:'历史股息率需要明确下限。可选择下方研究起点，再自行修改阈值。',options:[['历史股息率 > 3%','divYield','gt',3],['历史股息率 > 5%','divYield','gt',5]]});
      previousMetric=null;continue;
    }
    if(/^(?:低市净率|市净率低|低PB|PB低)(?:一点|一些)?$/i.test(cleanEvidence)){
      choices.push({evidence,prompt:'市净率需要明确上限。可选择下方研究起点，再自行修改阈值。',options:[['市净率 ≤ 1.5 倍','pb','lte',1.5],['市净率 ≤ 2 倍','pb','lte',2]]});
      previousMetric=null;continue;
    }
    if(/^(?:不要|排除|剔除|不选|不看|别选|非)(?:亏损|亏钱)(?:的)?(?:股票|公司|标的|股)?$/.test(cleanEvidence)){
      choices.push({evidence,prompt:'当前快照可按最新已披露三季报基本每股盈余核验盈利状态（单期盈利不代表全年或长期不亏损）。是否采用以下起点？',options:[['基本每股盈余（EPS） > 0 元','eps','gt',0]]});
      previousMetric=null;continue;
    }
    if (profitPhrase.test(evidence)) {
      profitQuestion=true;
      companyProfitQuery=clauses.map(part=>profitPhrase.test(part)?'基本每股盈余大于0元':part).join('，');
      continue;
    }
    if (/^(?:公司|企业)(?:本身)?(?:有盈利|在盈利|盈利|赚钱)(?:的股票)?$/.test(evidence)){
      conditions.push({metric:'eps',op:'gt',value:0,source:'suggested',evidence});
      continue;
    }
    const requested=evidence.replace(requestLead,'');
    const periodDir=cleanEvidence.match(/^(?:(?:近|过去|最近)\s*20\s*(?:个)?(?:交易)?[日天](?:内|来|里)?(?:的)?(?:价格|股价)?)(上涨|涨了|收涨|走高|为正|正收益|录得上涨|没(?:有)?跌|未下跌|不跌|下跌|跌了|收跌|走低|为负|负收益|录得下跌)$/);
    if(periodDir){
      const op=/没(?:有)?跌|未下跌|不跌/.test(periodDir[1])?'gte':/跌|走低|负/.test(periodDir[1])?'lt':'gt';
      conditions.push({metric:'periodReturn',op,value:0,source:'explicit',evidence});
      previousMetric='periodReturn';continue;
    }
    const periodDrop=cleanEvidence.match(/^(?:(?:近|过去|最近)\s*20\s*(?:个)?(?:交易)?[日天](?:内|来|里)?(?:的)?(?:价格|股价)?)(?:跌幅|跌|下跌)(?:超过|大于|高于|超)\s*(\d+(?:\.\d+)?)\s*%?$/);
    if(periodDrop){
      const dropVal=Number(periodDrop[1]);
      if(Number.isFinite(dropVal)&&dropVal>=0){
        conditions.push({metric:'periodReturn',op:'lt',value:-dropVal,source:'explicit',evidence});
        previousMetric='periodReturn';continue;
      }
    }
    const dayDir=cleanEvidence.match(/^(?:当日|单日)(?:价格|股价)?(上涨|涨了|收涨|为正|没(?:有)?跌|未下跌|下跌|跌了|收跌|为负)$/);
    if(dayDir){
      const op=/没(?:有)?跌|未下跌/.test(dayDir[1])?'gte':/跌|负/.test(dayDir[1])?'lt':'gt';
      conditions.push({metric:'dayReturn',op,value:0,source:'explicit',evidence});
      previousMetric='dayReturn';continue;
    }
    const directMetricMatch =
      (m => m && ['pb', m[1].trim()])(requested.match(/^(?:市净率|PB)\s*(.*)$/i)) ??
      (m => m && ['divYield', m[1].trim()])(requested.match(/^(?:股息率|历史股息率|殖利率)\s*(.*)$/i)) ??
      (m => m && ['eps', m[1].trim()])(requested.match(/^(?:(?:基本)?每股(?:盈余|收益)|EPS)\s*(.*)$/i)) ??
      (m => m && ['periodReturn', m[1].trim().replace(/^超(?!过)/,'超过')])(requested.match(/^(?:近|过去|最近)?\s*20\s*(?:个)?(?:交易)?[日天](?:内|来)?(?:的)?(?:价格|股价)?(?:涨跌幅|涨幅)\s*(.*)$/) ?? requested.match(/^(?:近|过去|最近)\s*20\s*(?:个)?(?:交易)?[日天](?:内|来)?(?:的)?(?:价格|股价)?(?:上涨|涨)(超(?:过)?\s*[-+\d].*)$/)) ??
      (m => m && ['close', m[1].trim()])(requested.match(/^收盘价\s*(.*)$/) ?? requested.match(new RegExp('^(?:股价|价格)\\s*((?:' + comparatorPattern + '|[-+\\d]|(?:介于|落在|范围在|在)\\s*[-+\\d]).*)$', 'i'))) ??
      (m => m && ['dayReturn', m[1].trim()])(requested.match(/^(?:当日|单日)涨跌幅\s*(.*)$/)) ??
      (['pb','divYield','eps','periodReturn','close','dayReturn'].includes(previousMetric) &&
        !metricAliases.pe.test(evidence) && !metricAliases.vol.test(evidence) && !/营收|营业收入|行业|板块/.test(evidence) &&
        !/^\d+\s*(?:个)?(?:交易)?[日天]/.test(evidence) &&
        new RegExp('^(?:' + comparatorPattern + '|[-+]?\\d)', 'i').test(evidence) ? [previousMetric, evidence] : null);
    if(directMetricMatch){
      const [metric, rawTail] = directMetricMatch;
      const expectedUnit = metrics[metric].unit;
      // Express an explicit local denomination in 元 only when attached to a number.
      const localName=currency==='CNY'?'人民币|人民幣|CNY':'新台币|新台幣|台币|台幣|TWD';
      const localSuffix=new RegExp('(\\d)\\s*元?\\s*(?:'+localName+')\\s*元?', 'gi');
      const localPrefix=new RegExp('(?:'+localName+')\\s*('+numberPattern+')\\s*元?', 'gi');
      const tail=expectedUnit==='元'?rawTail.replace(localSuffix,'$1元').replace(localPrefix,'$1元'):rawTail;
      const namedCurrency=tail.match(/美元|美金|港元|港币|欧元|日元|英镑|人民币|人民幣|新台币|新台幣|台币|台幣|USD|HKD|EUR|JPY|GBP|CNY|TWD|[$€£¥￥]/i);
      if(namedCurrency){
        messages.push('原句指定了「'+namedCurrency[0]+'」。当前价格和每股盈利按页面所示本币计算，不提供汇率换算。请核对币种后用页面单位重新输入。');
        previousMetric=metric;continue;
      }
      const wrongUnit = (expectedUnit==='元' && /[%％倍]/.test(tail)) || (expectedUnit==='倍' && /[%％元块]/.test(tail)) || (expectedUnit==='%' && /[倍元块]/.test(tail)) || /万|亿|千分|基点|百分点|bp\b/i.test(tail);
      if(wrongUnit){
        messages.push('请按快照单位改写“' + evidence + '”：' + metrics[metric].label + '请使用单位“' + expectedUnit + '”。');
        previousMetric=metric;continue;
      }
      if(/^为正$/.test(tail)){
        conditions.push({metric,op:'gt',value:0,source:'explicit',evidence});
        previousMetric=metric;continue;
      }
      const parsed = readThresholds(tail);
      if(parsed.error){messages.push(parsed.error);previousMetric=metric;continue;}
      if(!parsed.pairs.length){
        messages.push('请写明' + metrics[metric].label + '的方向、数值及单位，例如“大于 0' + expectedUnit + '”。');
        previousMetric=metric;continue;
      }
      let qualTag='';
      if(parsed.leftover){
        qualTag=extractQualitativeTag(parsed.leftover)??'';
        if(!qualTag){
          messages.push('无法核验「'+evidence+'」中的「'+parsed.leftover.replace(/^的/,'')+'」，整句数值条件未纳入筛选。请单独描述这项要求。');
          previousMetric=metric;continue;
        }
      }
      const added=[];
      for(const [op,value] of parsed.pairs){
        if(metrics[metric].unit==='%'&&Math.abs(value)>0&&Math.abs(value)<1&&!/%/.test(evidence)){
          choices.push(percentChoice(metric,evidence,op,value));continue;
        }
        if(!Number.isFinite(value) || (['close','pb','divYield'].includes(metric) && value < 0) || (['close','pb'].includes(metric) && value === 0 && ['eq','lt','lte'].includes(op))){
          messages.push('请检查“' + evidence + '”的数值范围。');
        }else{
          const rule={metric,op,value,source:'explicit',evidence};
          conditions.push(rule);added.push(rule);
        }
      }
      if(qualTag){
        messages.push(added.length
          ?'无法核验「'+qualTag+'」标签，已保留其中的「'+added.map(describeRule).join('、')+'」供核对；如仅按数值筛选请确认。'
          :'无法核验「'+qualTag+'」标签，请确认数值条件后再筛选。');
      }
      previousMetric=metric;
      continue;
    }
    if (/^(?:希望|要求|寻找|想找|找)?(?:经营(?:正在|有所|持续)?(?:改善|好转)|基本面(?:改善|好转)|(?:10月)?(?:营收|收入)(?:正增长|增长|增加|上升)|高成长)(?:的(?:股票|公司))?$/.test(evidence) && !evidence.includes('持续')) {
      proposal={metric:'growth',op:'gt',value:0,source:'suggested',evidence};
      continue;
    }
    if (/(?:营收|营业收入)同比/.test(evidence) || (previousMetric==='growth'&&new RegExp('^(?:'+comparatorPattern+')').test(evidence))) {
      const normalizedGrowth=evidence.replace(/^(?:请筛选|筛选|寻找|找|要求)?(?:最新已披露|最近|最新)?(?:单月|月度|当月)?(?:营收|营业收入)同比(?:增长率|增速|增幅)?/,'')
        .replace(/^增长(?=超过|高于|至少|不低于)/,'').replace(/^(至少|不低于)(?:多|增长)/,'$1');
      const positive=/^(?:增长|为正|正增长)$/.test(normalizedGrowth);
      const simple=new RegExp('^(?:'+comparatorPattern+')\\s*'+numberPattern+'\\s*%?$','i');
      const bounds=positive?[['gt',0]]:simple.test(normalizedGrowth)?readThresholds(normalizedGrowth).pairs:[];
      if(!bounds?.length)messages.push('营收支持已披露单月同比；请明确条件，例如“营收同比大于5%”。');
      else for(const [op,value] of bounds){
        if(Math.abs(value)>0&&Math.abs(value)<1&&!/%/.test(evidence))choices.push(percentChoice('growth',evidence,op,value));
        else conditions.push({metric:'growth',op,value,source:'explicit',evidence});
      }
      previousMetric=bounds?.length?'growth':null;
      continue;
    }
    // Bounds like “20日” describe the look-back, not a threshold.
    const windows = Array.from(evidence.matchAll(/(\d+)\s*(?:个)?(?:交易)?(?:日|天)/g));
    const durationRemoved = evidence.replace(/(?:最近|过去|近)?\s*\d+\s*(?:个)?(?:交易)?(?:日|天)\s*(?:的)?/g, '');
    const unsupportedWindow = windows.some(match => Number(match[1]) !== 20) ||
      /(?:周|月|季度|年以来|(?:\d+|[一二两三四五六七八九十])\s*年|日均|日波动率)/.test(durationRemoved);
    if (unsupportedWindow || unsupported.test(evidence) || /风险|[一二两三四五六七八九十\d]+只|[一二两三四五六七八九十\d]+支/.test(evidence)) {
      messages.push('“' + evidence + '”涉及当前快照未提供的指标、市场或周期，请改写或删去。');
      previousMetric = null;
      continue;
    }
    const clause = durationRemoved;
    if (/(?:股息|分红|派息|殖利率|市净|\bPB\b|每股盈余|每股收益|\bEPS\b|营收|营业收入)/i.test(clause)) {
      messages.push('请为“' + evidence + '”写明具体方向和数值阈值（例如“股息率大于3%”“市净率低于1.5倍”“营收同比大于0%”或“基本每股盈余大于0元”）。');
      previousMetric = null;
      continue;
    }
    if (/(?:排除|剔除|不要|不想要|不考虑|不含)[^，；]{1,16}(?:于|超过|[<>=≤≥])/.test(clause) &&
        !/(?:不要(?:大于|高于|超过|小于|低于|少于))/.test(clause)) {
      messages.push('请将排除条件改写为需要保留的数值范围。');
      continue;
    }
    const metric = detectMetric(clause, previousMetric, classifier);
    if (!metric) {
      messages.push('请澄清“' + evidence + '”希望用哪个可核验的指标。可写营收同比、每股盈余、历史涨跌、估值、股息率或行业，并说明方向。');
      previousMetric = null;
      continue;
    }
    previousMetric = metric;
    if ((metric === 'pe' && /[%％元块]/.test(clause)) || (metric === 'vol' && /[倍元块]/.test(clause)) ||
        /万|亿|千分|基点|百分点|bp\b/i.test(clause)) {
      messages.push('请按快照单位改写“' + evidence + '”：市盈率用倍，年化波动率用百分数。');
      continue;
    }
    const numericClause=clause.replace(/(?:年化|历史)?波动(?:率)?|市盈率|市盈倍数|本益比|估值|\bp\s*\/?\s*e\b/i,'');
    const parsed = readThresholds(numericClause);
    if (parsed.error) {
      messages.push(parsed.error);
      continue;
    }
    if (parsed.pairs.length) {
      let qualTag='';
      if (parsed.leftover) {
        qualTag = extractQualitativeTag(parsed.leftover) ?? '';
        if (!qualTag) {
          messages.push('无法核验「' + evidence + '」中的「' + parsed.leftover.replace(/^的/, '') + '」，整句数值条件未纳入筛选。请单独描述这项要求。');
          continue;
        }
      }
      const added=[];
      for (const [op,value] of parsed.pairs) {
        if(metrics[metric].unit==='%'&&Math.abs(value)>0&&Math.abs(value)<1&&!/%/.test(evidence)){
          choices.push(percentChoice(metric,evidence,op,value));continue;
        }
        if (!Number.isFinite(value) || value < 0 || (metric === 'pe' && value === 0 && ['eq','lt','lte'].includes(op))) {
          messages.push('快照仅比较正市盈率与非负历史波动率，请检查“' + evidence + '”。');
        } else {
          const rule={metric,op,value,source:'explicit',evidence};
          conditions.push(rule);added.push(rule);
        }
      }
      if (qualTag) {
        messages.push(added.length
          ?'无法核验「'+qualTag+'」标签，已保留其中的「'+added.map(describeRule).join('、')+'」供核对；如仅按数值筛选请确认。'
          :'无法核验「'+qualTag+'」标签，请确认数值条件后再筛选。');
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
  // Drop redundant qualitative suggestions when an explicit numeric bound already exists in the same direction.
  const hasExplicitBound = (metric, dir) => conditions.some(c =>
    c.metric === metric && c.source === 'explicit' &&
    (c.op === 'eq' || (dir === 'upper' ? ['lt', 'lte'].includes(c.op) : ['gt', 'gte'].includes(c.op)))
  );
  for (let i = conditions.length - 1; i >= 0; i--) {
    const c = conditions[i];
    if (c.source !== 'suggested') continue;
    const dir = ['lt', 'lte'].includes(c.op) ? 'upper' : ['gt', 'gte'].includes(c.op) ? 'lower' : null;
    if (dir && hasExplicitBound(c.metric, dir)) conditions.splice(i, 1);
  }
  for (const m of new Set(ignored)) {
    if (conditions.some(c => c.metric === m)) {
      messages.push('同一句同时要求筛选' + metrics[m].short + '和忽略' + metrics[m].short + '，请明确是否保留该条件。');
    }
  }
  for (const m of new Set(retainMissing)) {
    if (conditions.some(c => c.metric === m && !c.allowMissing)) {
      missingConflicts.push(m);
      messages.push(missingConflictText(m));
    }
  }
  messages.push(...findConflicts(conditions));
  const conflict=conditions.length?validate(conditions):'';
  if(conflict&&!messages.length)messages.push(conflict);
  if (!conditions.length && !messages.length && !proposal && !profitQuestion && !choices.length && !order) messages.push(emptyQueryMessage);
  if (messages.length || proposal || profitQuestion || choices.length || missingConflicts.length) return finish('clarify');
  return finish('ready');
}

// A follow-up changes one existing boundary. Fully match the instruction so an
// extra request, negation, unsupported unit or time window cannot be discarded.
const editVerbs = '放宽|放松|收紧|收窄|调高|提高|上调|调低|降低|下调|调整|修改|调|改|换';
const contextMarker = /放宽|放松|收紧|收窄|调高|调低|上调|下调|提高到|提高至|降低到|降低至|(?:调整|修改|改|调|换)(?:到|至|成|为|高|低|大|小)|(?:其他|其余|其它|别的|剩下)(?:的)?(?:条件|规则|阈值)?(?:都|均)?(?:保持|维持)?(?:不变|不动|照旧)|上次的|沿用|比(?:上次|刚才|原来)|再(?:低|高|稳|便宜|松|紧)(?:一)?(?:点|些)/;
const keepClause = /^(?:保持|维持)?(?:其他|其余|其它|别的|剩下)(?:的)?(?:条件|规则|阈值)?(?:都|均)?(?:(?:保持|维持)(?:不变|不动|照旧)?|不变|不动|照旧)$/;
const commandPattern = new RegExp(
  '^(?:麻烦|请|再|帮我|只|仅|把|将)*' +
  '(收盘价|当日涨跌幅|市净率|股息率|基本每股盈余|每股收益|EPS|20日涨跌幅|营收同比|单月营收同比|市盈率|本益比|估值|P\\/?E|(?:(?:近|过去|最近)?20(?:个)?(?:交易)?[日天])?(?:年化|历史)?波动率|波动)' +
  '(?:的)?(上限|下限|阈值|门槛|条件)?(?:再)?(' + editVerbs + ')(?:到|至|为|成)' +
  '(' + comparatorPattern + ')?(' + numberPattern + ')(元|倍|%)?(及以下|或以下|以下|以内|及以上|或以上|以上)?(?:吧)?$', 'i'
);
const boundMatches = {
  上限: ['lt','lte'],
  下限: ['gt','gte']
};

const followUpHint = /(?:不(?:需要|用|必|再|要)?(?:考虑|看|限|管|筛|要求)|取消|去掉|删|移除|不限|加上|添加|增加|补充|新增|缺失|缺数|为空|排序|排列|默认顺序|升序|降序|从[高低大小]到[高低大小]|由[高低大小]到[高低大小]|越[高低]越好)/;
const addClauseLead = /^(?:再|并|同时|另外)?(?:加上|添加|增加|补充|新增)(.+)$/;
const exclusiveLead = /^(?:只要|只看|只选|仅保留|仅看|仅选)/;

function resolveCompoundFollowUp(text, applied, currency) {
  const prepped = normalize(text.trim())
    .replace(multiIgnorePattern, '$1$2，$1$3');
  const rawClauses = prepped.split(/[，,；;。！？!?\n]|并且|而且|同时|以及|并将|并把/)
    .map(x => x.trim()).filter(Boolean);
  let hasKeep = false, clearOrder = false, hasExplicitAdd = false, hasExclusiveOnly = false;
  const contentClauses = [];
  for (const raw of rawClauses) {
    const compact = raw.replace(/\s+/g, '');
    if (keepClause.test(compact)) { hasKeep = true; continue; }
    if (clearOrderPattern.test(compact)) { clearOrder = true; continue; }
    const addMatch = compact.match(addClauseLead);
    if (addMatch) {
      hasExplicitAdd = true;
      contentClauses.push(addMatch[1]);
      continue;
    }
    if (exclusiveLead.test(compact)) hasExclusiveOnly = true;
    contentClauses.push(raw);
  }
  const hasExplicitEdit = hasExplicitAdd || hasKeep || clearOrder;
  if (!contentClauses.length) {
    if (clearOrder) {
      const kept = applied.map(c => ({...c}));
      return {status:'ready', conditions:kept, order:null, keepOrder:false, ignored:[], retainMissing:[], missingConflicts:[], messages:['已取消排序，沿用 ' + kept.length + ' 条已执行条件并恢复默认顺序。请核对后执行。'], model:modelName};
    }
    return null;
  }
  const p = parseIntent(contentClauses.join('，'), undefined, undefined, currency);
  if (p.status === 'blocked') return p;
  if (p.proposal || p.profitQuestion || p.choices.length) {
    if (hasExplicitEdit) return {status:'clarify', conditions:[], order:null, ignored:[], retainMissing:[], missingConflicts:[], messages:['新增或修改条件需要明确指标和阈值，请补充完整后再执行。'], model:modelName};
    return null;
  }
  const realErrors = p.messages.filter(m => m !== emptyQueryMessage && !m.includes('三态口径下存在冲突'));

  // Explicit follow-up edit: add/keep/clearOrder combined with optional revocations, sorting, and missing retention.
  if (hasExplicitEdit) {
    const base = applied.filter(c => !p.ignored.includes(c.metric)).map(c => ({...c}));
    const merged = [...base, ...p.conditions];
    const errors = [...realErrors];
    if (hasExplicitAdd && !p.conditions.length && !errors.length) errors.push('新增条件需要一个明确指标和阈值。请先写出完整条件。');
    if (merged.length > 8) errors.push('最多同时检查 8 项条件。');
    if (merged.length) {
      const vErr = validate(merged);
      if (vErr) errors.push(vErr);
    }
    const missingConflicts = p.retainMissing.filter(m => merged.some(c => c.metric === m && !c.allowMissing));
    for (const m of missingConflicts) errors.push(missingConflictText(m));
    const finalOrder = clearOrder ? null : p.order;
    const keepOrder = !clearOrder && !finalOrder;
    if (errors.length) {
      return {...p, status:'clarify', conditions:realErrors.length && !merged.length ? [] : merged, order:finalOrder, keepOrder, missingConflicts, messages:[...new Set(errors)]};
    }
    if (!merged.length && !finalOrder) {
      return {...p, status:'clarify', conditions:[], order:null, keepOrder:false, missingConflicts:[], messages:['移除条件后没有剩余筛选或排序条件。请补充新条件或排序方式。']};
    }
    const parts = [];
    if (p.ignored.length) parts.push('已移除' + p.ignored.map(m => metrics[m]?.short ?? m).join('、') + '条件');
    if (p.conditions.length) parts.push('已新增 ' + p.conditions.length + ' 条条件');
    if (clearOrder) parts.push('已恢复默认顺序');
    if (base.length) parts.push('沿用其余 ' + base.length + ' 条已执行条件');
    else if (finalOrder && !merged.length) parts.push('将按' + metrics[finalOrder.metric].short + (finalOrder.dir === -1 ? '升序' : '降序') + '展示全池');
    return {...p, status:'ready', conditions:merged, order:finalOrder, keepOrder, missingConflicts:[], messages:[(parts.join('，') || '草案已更新') + '。请核对后执行。']};
  }

  // Implicit follow-up with NO new filter conditions: revoke metrics, retain missing, or change sort.
  if (!p.conditions.length && (p.ignored.length || p.retainMissing.length || p.order)) {
    const remaining = applied.filter(c => !p.ignored.includes(c.metric)).map(c => ({...c}));
    const errors = [...realErrors];
    const missingConflicts = p.retainMissing.filter(m => remaining.some(c => c.metric === m && !c.allowMissing));
    for (const m of missingConflicts) errors.push(missingConflictText(m));
    if (errors.length) {
      return {...p, status:'clarify', conditions:remaining, keepOrder:!p.order, missingConflicts, messages:[...new Set(errors)]};
    }
    if (p.ignored.length) {
      const removedNames = p.ignored.map(m => metrics[m]?.short ?? m).join('、');
      if (!remaining.length && !p.order) {
        return {...p, status:'clarify', conditions:[], order:null, missingConflicts:[], messages:['已移除' + removedNames + '条件，当前没有剩余筛选或排序条件。请补充新条件或排序方式。']};
      }
      const removedAny = remaining.length < applied.length;
      const summary = remaining.length
        ? (removedAny ? '已移除' + removedNames + '条件，' : '上次条件不含' + removedNames + '；') + '沿用其余 ' + remaining.length + ' 条已执行条件。请核对后执行。'
        : '已移除' + removedNames + '条件，将按' + metrics[p.order.metric].short + (p.order.dir === -1 ? '升序' : '降序') + '展示全池。请核对后执行。';
      return {...p, status:'ready', conditions:remaining, keepOrder:!p.order, missingConflicts:[], messages:[summary]};
    }
    if (p.order || p.retainMissing.length) {
      const summary = p.order
        ? '已沿用上次 ' + remaining.length + ' 条已执行条件，调整排序。请核对后执行。'
        : '已沿用上次 ' + remaining.length + ' 条已执行条件并保留缺数标的。请核对后执行。';
      return {...p, status:'ready', conditions:remaining, keepOrder:!p.order, missingConflicts:[], messages:[summary]};
    }
  }

  // Ambiguous revoke + new condition without explicit "再加上/其他条件不变" or "只要" when other old rules remain.
  if (p.ignored.length && p.conditions.length && !hasExclusiveOnly && !realErrors.length) {
    const remaining = applied.filter(c => !p.ignored.includes(c.metric)).map(c => ({...c}));
    const unmentioned = remaining.filter(r => !p.conditions.some(n => n.metric === r.metric));
    if (unmentioned.length) {
      const keepAndAdd = [...remaining, ...p.conditions];
      const replaceOnly = p.conditions.map(c => ({...c}));
      const unmentionedNames = unmentioned.map(c => metrics[c.metric].short).join('、');
      return {
        ...p,
        status:'clarify',
        conditions:[],
        missingConflicts:[],
        ambiguousFollowUp:{keepAndAdd, replaceOnly, unmentionedNames, order:p.order, retainMissing:p.retainMissing},
        messages:['上次已执行策略还包含' + unmentionedNames + '条件。请确认是在原策略上修改，还是新建仅含本轮条件的策略。']
      };
    }
  }
  return null;
}

export function parseFollowUp(text, applied, currency = 'TWD') {
  if (typeof text !== 'string' || !text.trim()) return null;
  const normalized = normalize(text.trim()).replace(/\s+/g,'');
  const singleRemove = normalized.match(/^(?:去掉|删除|移除)(.+?)(?:的)?条件$/);
  const hasAddVerb = /^(?:再)?(?:加上|添加|增加)/.test(normalized);
  const hasApplied = Array.isArray(applied) && applied.length > 0 && !applied.some(c => !c || typeof c !== 'object') && !validate(applied);
  const explain = (message, status = 'clarify') => ({status, conditions:[], messages:[message], model:modelName, ...(status==='clarify'&&hasApplied?{preserveDraft:true}:{})});

  if (singleRemove && !/[，,；;。]|和|与|及|、/.test(singleRemove[1])) {
    if (text.length > 300) return explain('请把本次调整缩短到 300 字以内。');
    if (tradeRequest(normalized)) return explain('产品只核对历史条件。请移除买卖建议或收益预测，再调整阈值。','blocked');
    if (!hasApplied) return explain('先确认并执行一组完整条件，再说明想调整的指标和新阈值。');
    const target = resolveMetricName(singleRemove[1]);
    if (!target || applied.filter(c => c.metric === target).length !== 1) return explain('无法唯一确定要移除的规则，请在条件卡上选择。');
    const conditions = applied.filter(c => c.metric !== target);
    const error = validate(conditions); if (error) return explain(error);
    return {status:'ready', order:null, ignored:[target], keepOrder:true, conditions:conditions.map(c => ({...c})), messages:['草案已更新，其他已执行条件沿用。请核对后执行。'], model:modelName};
  }

  if (!contextMarker.test(normalized) && !hasAddVerb) {
    if (!hasApplied || !followUpHint.test(normalized)) return null;
    return resolveCompoundFollowUp(text, applied, currency);
  }
  if (text.length > 300) return explain('请把本次调整缩短到 300 字以内。');
  if (tradeRequest(normalized)) return explain('产品只核对历史条件。请移除买卖建议或收益预测，再调整阈值。','blocked');
  if (!hasApplied) {
    return explain('先确认并执行一组完整条件，再说明想调整的指标和新阈值。');
  }

  const clauses = normalized.split(/[，,。；;！!？?]|并且|同时|并将|并把/)
    .filter(clause => clause && !keepClause.test(clause));
  if (clauses.length === 1 && commandPattern.test(clauses[0])) {
    const parsed = clauses[0].match(commandPattern);
    const [, name, boundary, verb, prefix, numeric, specifiedUnit, dirSuffix] = parsed;
    const metric = name==='收盘价'?'close':name==='当日涨跌幅'?'dayReturn':name==='市净率'?'pb':name==='股息率'?'divYield':/盈余|每股收益|EPS/i.test(name)?'eps':name.includes('涨跌幅')?'periodReturn':name.includes('营收')?'growth':name.includes('波动')?'vol':'pe';
    const target = metrics[metric];
    if (specifiedUnit && specifiedUnit !== target.unit) return explain(target.label + '请使用单位“' + target.unit + '”。');
    const suffixBoundary = dirSuffix ? (dirSuffix.endsWith('上') ? '下限' : '上限') : null;
    const suffixOp=dirSuffix?(suffixBoundary==='上限'?'lte':'gte'):null;
    const prefixOp=comparatorMap.get(prefix);
    if(prefixOp&&suffixOp&&prefixOp!==suffixOp)return explain('前后两个比较词不一致，请明确是否包含端点以及比较方向。');
    const explicitOp=prefixOp||suffixOp;
    const side=Object.keys(boundMatches).find(key=>boundMatches[key].includes(explicitOp));
    if (boundMatches[boundary] && explicitOp && boundary!==side) {
      return explain('调整描述中的「' + boundary + '」与「' + (prefix||dirSuffix) + '」方向不一致，请核对。');
    }
    const effectiveBoundary = boundMatches[boundary] ? boundary : side;
    const indexes = applied.map((rule, i) => ({rule, i})).filter(({rule}) => rule.metric === metric);
    if (!indexes.length) return explain('上次已执行条件里没有' + target.short + '。请新增该条件，或重新输入完整策略。');
    const matches = effectiveBoundary
      ? indexes.filter(({rule}) => boundMatches[effectiveBoundary].includes(rule.op))
      : indexes;
    if (!matches.length) return explain('没有找到指定的' + target.short + effectiveBoundary + '，请核对已执行条件的比较方向。');
    if (matches.length > 1) return explain('上次策略有多条' + target.short + '条件。请明确上限或下限；同侧有多条时请在条件编辑器中选择。');
    const {rule, i} = matches[0];
    const value = Number(numeric);
    if(target.unit==='%'&&!specifiedUnit&&value!==0&&Math.abs(value)<1)return explain('目标值未写百分号。请明确写为 '+value+'% 或 '+Number((value*100).toPrecision(15))+'%。');
    const nextOp=explicitOp||rule.op;
    if(nextOp==='eq'&&rule.op!=='eq')return explain('要将范围改为精确值，请在条件编辑器中改为等于。');
    if (value === rule.value && nextOp===rule.op) return explain(target.short + '已经是这个阈值，请给出不同的目标值。');
    const upperBound = boundMatches.上限.includes(rule.op);
    const direction = value===rule.value?(nextOp==='lte'||nextOp==='gte'?'放宽':'收紧'):rule.op === 'eq' ? '平移' : (value > rule.value) === upperBound ? '放宽' : '收紧';
    const intent = /放宽|放松/.test(verb) ? '放宽' : /收紧|收窄/.test(verb) ? '收紧' : null;
    const previous = operators[rule.op].symbol + ' ' + rule.value + target.unit;
    if (intent && intent !== direction) {
      return explain('当前' + target.short + '条件为 ' + previous + '，改为 ' + value + target.unit +
        ' 会' + direction + '条件。请核对调整方向和目标值。');
    }
    if ((/调高|提高|上调/.test(verb) && value < rule.value) || (/调低|降低|下调/.test(verb) && value > rule.value)) {
      return explain('当前阈值为 ' + rule.value + target.unit + '，目标值与所述调整方向相反，请核对。');
    }

    const conditions = applied.map(c => ({...c}));
    conditions[i] = {...rule, op:nextOp, value, source:'explicit', evidence:text.trim()};
    const error = validate(conditions);
    if (error) return explain(error);
    const summary = target.short + ' ' + previous + ' 调整为 ' + operators[nextOp].symbol + ' ' +
      value + target.unit + '（' + direction + '）。' + (conditions.length > 1 ? '其余 ' + (conditions.length - 1) + ' 条沿用上次执行条件。' : '') + '请核对后执行。';
    return {status:'ready', conditions, keepOrder:true, messages:[summary], model:modelName};
  }

  if (hasAddVerb || followUpHint.test(normalized)) {
    const resolved = resolveCompoundFollowUp(text, applied, currency);
    if (resolved) return resolved;
  }
  if (clauses.length !== 1) return explain('请一次调整一条已有条件，例如“把波动率上限放宽到50%，其他条件不变”。');
  return explain('请明确指标、调整动作和目标值，例如“把市盈率上限收紧到20倍”。');
}
