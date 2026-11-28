import {priceReturn} from './price-return.mjs';
import {parseIntent,parseFollowUp} from './nlp.mjs';
import {metrics} from './engine.mjs';
export const archiveSource='https://doi.org/10.5281/zenodo.22234132';
export const aMetrics=['close','periodReturn','vol','dayReturn'];
const positive=x=>Number.isFinite(x)&&x>0;

export function readAShare(raw){
  const dates=raw?.dates;
  if(raw?.schema!==1||raw.doi!=='10.5281/zenodo.22234132'||!Array.isArray(dates)||dates.length!==21||
     raw.asOf!=='2026-08-14'||dates[0]!=='2026-07-17'||dates.at(-1)!==raw.asOf||dates.some((v,i)=>!/^\d{4}-\d{2}-\d{2}$/.test(v)||(i&&v<=dates[i-1]))||
     !Array.isArray(raw.rows)||raw.archiveCount!==5385||raw.rows.length!==5384)throw Error('A 股归档的来源、窗口或行数异常');
  const seen=new Set();
  const stocks=raw.rows.map(r=>{
    if(!/^\d{6}$/.test(r.code)||!['SH','SZ','BJ'].includes(r.exchange)||r.sourceCode!==r.exchange.toLowerCase()+r.code||seen.has(r.code)||!Array.isArray(r.closes)||
       r.closes.length!==21||r.closes.some(x=>x!==null&&!positive(x))||(r.previousClose!==null&&!positive(r.previousClose)))throw Error('A 股行情字段异常 '+r.code);
    seen.add(r.code);
    const close=r.closes.at(-1),first=r.closes[0];
    let vol=null;
    if(r.closes.every(positive)){
      const daily=r.closes.slice(1).map((v,i)=>v/r.closes[i]-1);
      const mean=daily.reduce((s,v)=>s+v,0)/daily.length;
      vol=Math.sqrt(daily.reduce((s,v)=>s+(v-mean)**2,0)/(daily.length-1)*252)*100;
    }
    return {...r,name:r.name||r.code,officialName:r.name,close,vol,
      dayReturn:priceReturn(close,r.previousClose),
      periodReturn:priceReturn(close,first),
      closes:r.closes.map((value,i)=>({date:dates[i],close:value}))};
  });
  return {stocks,asOf:raw.asOf,researchAsOf:raw.asOf,namesRetrieved:raw.namesRetrieved,market:'A 股历史行情',
    timeframe:{start:dates[0],dates}};
}

export function parseAShare(text,applied=[]){
  // Normalize an affirmative market prefix only. Never erase market exclusions.
  const query=text.trim().replace(/^(?:(?:请|帮我|我想)?(?:找出|找|筛选|看看|选出|看))?\s*(?:沪深京A股|A股)(?:市场)?(?:里面|中|里)?(?:的|，|,|：|:)?\s*/i,'')
    .replace(/^(?:筛选|找出|帮我找|我想找)\s*/,'')
    .replace(/(?:的(?:A股|股票|公司)|的票)$/,'')
    .replace(/(?:近|过去|最近)\s*20\s*(?:个交易日|天|日)(?:的)?(?:价格)?(?:涨幅|涨跌幅)/g,'20日涨跌幅')
    .replace(/收盘价([^，,且；;。]{0,15})元以内/g,'收盘价不超过$1元');
  const p=parseFollowUp(query,applied,'CNY')??parseIntent(query,undefined,undefined,'CNY');
  const adaptMessage=m=>m
    .replace('可检查的估值或波动条件','可检查的价格、涨跌幅或波动条件')
    .replace('无法用交易所行业完整核验','当前 A 股行情归档不含行业分类字段，无法核验')
    .replace('请分别写明行业和指标；银行、消费、新能源等细分或主题范围需有对应数据。','请移除行业或主题限制，改用价格、涨跌幅或波动率条件。')
    .replace('可写营收同比、每股盈余、历史涨跌、估值、股息率或行业，并说明方向。','当前 A 股档案可写收盘价、当日涨跌幅、20 日涨跌幅或波动率，并说明方向。')
    .replace(/（例如“股息率大于3%”[^）]*）/g,'。当前 A 股行情归档不含估值、股息或财报字段，可改查收盘价、涨跌幅或波动率')
    .replace('请描述市盈率、历史波动或营收同比的筛选条件。','请描述收盘价、当日涨跌幅、20 日涨跌幅或波动率的筛选条件。');
  if(p.status==='blocked')return {...p,messages:p.messages.map(adaptMessage)};
  let ambiguousFollowUp=p.ambiguousFollowUp??null;
  let sourceConditions=p.conditions;
  const messages=p.messages.map(adaptMessage);
  if(ambiguousFollowUp){
    const ambAll=[...ambiguousFollowUp.keepAndAdd,...ambiguousFollowUp.replaceOnly];
    const ambUnsupported=ambAll.filter(c=>!aMetrics.includes(c.metric));
    if(ambUnsupported.length){
      sourceConditions=ambiguousFollowUp.keepAndAdd;
      ambiguousFollowUp=null;
      for(let i=messages.length-1;i>=0;i--)if(messages[i].includes('请确认是在原策略上修改'))messages.splice(i,1);
    }
  }
  const missing=sourceConditions.filter(c=>!aMetrics.includes(c.metric));
  const filtered=sourceConditions.filter(c=>aMetrics.includes(c.metric));
  const unavailableSort=p.order&&!aMetrics.includes(p.order.metric);
  if(unavailableSort)messages.push('A 股档案没有'+metrics[p.order.metric].short+'排序字段。');
  if(ambiguousFollowUp?.order&&!aMetrics.includes(ambiguousFollowUp.order.metric)){
    if(!unavailableSort)messages.push('A 股档案没有'+metrics[ambiguousFollowUp.order.metric].short+'排序字段。');
    ambiguousFollowUp={...ambiguousFollowUp,order:null,orderRejected:true};
  }
  const unavailableRetain=(p.retainMissing??[]).filter(m=>!aMetrics.includes(m));
  if(unavailableRetain.length)messages.push('这份 A 股行情归档不含'+unavailableRetain.map(m=>metrics[m].short).join('、')+'字段。');
  const retainMissing=(p.retainMissing??[]).filter(m=>aMetrics.includes(m));
  const missingConflicts=(p.missingConflicts??[]).filter(m=>aMetrics.includes(m));

  if(missing.length||p.proposal)messages.push('这份 A 股行情归档缺少'+[...new Set([...missing.map(c=>metrics[c.metric].short),...(p.proposal?['财务披露']:[])])].join('、')+'字段。');
  const choices=(p.choices??[]).map(q=>({...q,options:q.options.filter(([,m])=>aMetrics.includes(m))})).filter(q=>q.options.length);
  const droppedChoices=(p.choices?.length??0)>choices.length;
  if(droppedChoices)messages.push('这项要求需要财报或估值证据。可改查收盘价、历史涨跌或波动率。');
  const financialPrompt=p.messages.some(m=>m.includes('股息率大于3%'));
  const hadOtherMessages=p.messages.some(m=>!m.includes('请确认是在原策略上修改')&&!m.includes('股息率大于3%'));
  const canReviewFinancials=(missing.length>0||unavailableRetain.length>0||!!p.proposal||droppedChoices||financialPrompt)&&!/(?:[AB]\s*股|沪|深|京|台股|港股|美股|\d{6})/i.test(text)&&!hadOtherMessages;
  return {...p,ambiguousFollowUp,order:unavailableSort?null:p.order,retainMissing,missingConflicts,canReviewFinancials,conditions:filtered,proposal:null,choices,messages,status:unavailableSort||unavailableRetain.length||missing.length||p.proposal||p.choices?.length||missingConflicts.length||ambiguousFollowUp?'clarify':p.status};
}
