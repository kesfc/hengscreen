import {parseIntent} from './nlp.mjs';

// A named-company question must never become a market-wide screen.
export function companyQuestion(text,stocks,currency='TWD') {
  const phrase=text.trim().replace(/^(请问|帮我查一下|查一下)\s*/,'');
  let named;
  for(const stock of stocks){
    for(const alias of [stock.name,stock.officialName,stock.code]){
      if(alias&&alias.length>(named?.alias.length??0)&&phrase.startsWith(alias))named={stock,alias};
    }
  }
  if(!named)return null;
  const {stock,alias}=named;
  const question=phrase.slice(alias.length).replace(/^\s*的?/,'').replace(/[吗么呢？?。\s]+$/,'').replace(/是否|是不是/,'');
  if(/^(?:当日涨跌幅|股息率|市净率|基本每股盈余|每股收益|EPS|20日涨跌幅|营收同比|单月营收同比|市盈率|本益比|近20日年化波动率|年化波动率|波动率|收盘价)(?:是多少|多少|如何)?$/.test(question)) return {stock,rules:[]};
  if(/^(收盘价|当日涨跌幅|股息率|市净率|基本每股盈余|每股收益|EPS|20日涨跌幅|营收同比|单月营收同比|市盈率|本益比|年化波动率|波动率)/.test(question)) {
    const p=parseIntent(question,undefined,undefined,currency);
    if(p.status==='ready'&&p.conditions.length&&p.conditions.every(c=>c.source==='explicit'))return {stock,rules:p.conditions};
    if(p.messages.length)return {stock,error:p.messages.join(" ")};
  }
  return {stock,error:'请给出单只股票的指标和数值，例如“'+stock.name+'的收盘价是多少”。'};
}
