import {parseIntent} from './nlp.mjs';
import {metrics} from './engine.mjs';

const lookupFields=new Map(Object.entries(metrics).filter(([m])=>!['industry','lastPrice'].includes(m))
  .flatMap(([m,field])=>[field.short,field.label].map(name=>[name.replace(/\s/g,''),m])));
for(const [name,m] of Object.entries({每股收益:'eps',EPS:'eps',年化波动率:'vol',本益比:'pe',殖利率:'divYield'}))lookupFields.set(name,m);

// A named-company question must never become a market-wide screen.
export function companyQuestion(text,stocks,currency='TWD') {
  const phrase=text.trim().replace(/^(?:请问|帮我查一下|帮我看看|帮我看一下|帮我看|查一下|查一查|查下|查询|看一下|看看|只看|查看|了解一下)\s*/,'');
  let named;
  for(const stock of stocks){
    for(const alias of [stock.name,stock.officialName,stock.code]){
      if(alias&&alias.length>(named?.alias.length??0)&&phrase.startsWith(alias))named={stock,alias};
    }
  }
  if(!named){
    const split=phrase.lastIndexOf('的');
    if(split<0)return null;
    const target=phrase.slice(split+1);
    const stock=stocks.find(s=>[s.name,s.officialName,s.code].includes(target));
    if(!stock)return null;
    const p=parseIntent(phrase.slice(0,split),undefined,undefined,currency);
    return p.status==='ready'&&!p.order&&p.conditions.length&&p.conditions.every(c=>c.source==='explicit')
      ?{stock,rules:p.conditions}:{stock,error:p.messages.join(' ')||'请明确要核验的个股条件。'};
  }
  const {stock,alias}=named;
  const rawQuestion=phrase.slice(alias.length).replace(/^\s*的?/,'').replace(/[吗么呢？?。\s]+$/,'');
  const hasRelative=/现在|目前|当前|最新|今天|今日|盘中|实时|即时/.test(rawQuestion);
  const question=rawQuestion.replace(/是否|是不是/,'');
  if(!question)return {stock,rules:[],hasRelative};
  const strippedRel=question.replace(/^(?:现在|目前|当前|最近|近期)(?:的)?/,'');
  const fields=strippedRel.replace(/\s+/g,'').replace(/(?:各自|分别|各)?(?:是多少|为多少|多少)$/,'')
    .split(/以及|和|与|及|、|[，,]/).map(name=>lookupFields.get(name));
  if(fields.length>1&&fields.every(Boolean))return {stock,rules:[],fields:[...new Set(fields)],hasRelative};
  const parts=strippedRel.split(/[，,；;。？?]/).map(part=>part.trim()).filter(Boolean);
  const stabilityQuestion=/^(?:也|还|再)?(?:看看|看下)?(?:符不符合|是否符合|符合|算不算|是否算)(?:我说的)?稳健(?:型)?(?:选股)?(?:的)?(?:条件|标准|要求|标的)?$/;
  const needsStabilityCriteria=parts.length===2&&stabilityQuestion.test(parts[1]);
  const overview=needsStabilityCriteria?parts[0]:strippedRel;
  if(/^(?:怎么样|如何|好不好|行不行|情况(?:怎么样|如何)?|基本情况|概况|行情(?:怎么样|如何)?|表现(?:怎么样|如何)?|(?:的)?(?:估值|市盈率|本益比|市净率|股息率|收盘价|价格|股价|业绩|基本面|分红|波动率?)(?:贵不贵|高不高|低不低|稳不稳|好不好|怎么样|如何|合理不合理|合理|便宜不便宜|便宜|贵))$/.test(overview)){
    const asksMissingValuation=currency==='CNY'&&/市盈率|估值|本益比|市净率|股息率|营收|每股收益|每股盈余|EPS|业绩|基本面|分红/i.test(strippedRel);
    return {stock,rules:[],hasRelative,generalInquiry:true,asksMissingValuation,needsStabilityCriteria};
  }
  if(/^(?:当日涨跌幅|股息率|市净率|基本每股盈余|每股收益|EPS|20日涨跌幅|营收同比|单月营收同比|市盈率|本益比|近20日年化波动率|年化波动率|波动率|收盘价)(?:是多少|多少|如何)?$/.test(strippedRel)) return {stock,rules:[],hasRelative};
  if(/^(收盘价|当日涨跌幅|股息率|市净率|基本每股盈余|每股收益|EPS|20日涨跌幅|营收同比|单月营收同比|市盈率|本益比|年化波动率|波动率)/.test(question)) {
    const p=parseIntent(question,undefined,undefined,currency);
    if(p.status==='ready'&&!p.order&&p.conditions.length&&p.conditions.every(c=>c.source==='explicit'))return {stock,rules:p.conditions};
    if(p.messages.length)return {stock,error:p.messages.join(" ")};
  }
  return {stock,error:'请给出单只股票的指标和数值，例如“'+stock.name+'的收盘价是多少”。'};
}
