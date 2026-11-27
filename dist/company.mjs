import {parseIntent} from './nlp.mjs';

// A named-company question must never become a market-wide screen.
export function companyQuestion(text,stocks) {
  const phrase=text.trim().replace(/^(请问|帮我查一下|查一下)\s*/,'');
  const named=stocks.flatMap(stock=>[...new Set([stock.name,stock.officialName,stock.code].filter(Boolean))].map(alias=>({stock,alias})))
    .sort((a,b)=>b.alias.length-a.alias.length).find(({alias})=>phrase.startsWith(alias));
  if(!named)return null;
  const {stock,alias}=named;
  const question=phrase.slice(alias.length).replace(/^\s*的?/,'').replace(/[吗么呢？?。\s]+$/,'').replace(/是否|是不是/,'');
  if(/^(?:股息率|市净率|基本每股盈余|每股收益|EPS|20日涨跌幅|营收同比|单月营收同比|市盈率|本益比|近20日年化波动率|年化波动率|波动率|收盘价)(?:是多少|多少|如何)?$/.test(question)) return {stock,rules:[]};
  if(/^(股息率|市净率|基本每股盈余|每股收益|EPS|20日涨跌幅|营收同比|单月营收同比|市盈率|本益比|年化波动率|波动率)/.test(question)) {
    const p=parseIntent(question);
    if(p.status==='ready'&&p.conditions.length&&p.conditions.every(c=>c.source==='explicit'))return {stock,rules:p.conditions};
  }
  return {stock,error:'请给出单只股票的指标和数值，例如“台积电的市盈率低于25倍吗”。'};
}
