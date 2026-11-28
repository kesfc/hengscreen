import {difference, usableValue, matchesRule, screen, validate, metrics, operators} from './engine.mjs';
import {industries} from './industries.mjs';

export function metricContext(stocks, rule) {
  const values=stocks.map(s=>s[rule.metric]).filter(n=>usableValue(rule.metric,n)).sort((a,b)=>a-b);
  const ranks=[25,50,75].map(percent=>{
    const value=values[Math.ceil(values.length*percent/100)-1];
    return {percent,value,displayValue:Number.isFinite(value)?Number(value.toFixed(2)):null};
  });
  return {valid:values.length,total:stocks.length,matched:stocks.filter(s=>matchesRule(s,rule)).length,ranks};
}

// A stock is reachable by changing a single bound only if every other check passes.
export function nextBoundary(rows, rules, i) {
  const rule=rules[i];
  if(rule.metric==='industry'||rule.op==='eq') return null;
  const upper=['lt','lte'].includes(rule.op);
  const near=rows.filter(r=>r.checks[i].state==='fail'&&r.checks.every((c,j)=>i===j||c.state==='pass'))
    .map(r=>r.stock).sort((a,b)=>upper?a[rule.metric]-b[rule.metric]:b[rule.metric]-a[rule.metric])[0];
  if(near===undefined) return null;
  // Select the nearest usable two-decimal input, correcting strict and float boundaries.
  const actual=near[rule.metric];
  let cents=upper?Math.ceil(actual*100-1e-9):Math.floor(actual*100+1e-9);
  const direction=upper?1:-1;
  if(!matchesRule(near,{...rule,value:cents/100})) cents+=direction;
  const value=cents/100;
  const revised=rules.map((c,j)=>j===i?{...c,value}:c);
  if(validate(revised)) return null;
  const diff=difference(rows,screen(rows.map(r=>r.stock),revised));
  return {value,added:diff.filter(d=>d.kind==='added').map(d=>d.current.stock)};
}

function savedRetention(rules, retainMissing) {
  const declared=Array.isArray(retainMissing)?retainMissing:[];
  // Older records can only establish a preference through an explicitly approved card.
  const approved=rules.filter(c=>c.allowMissing===true).map(c=>c.metric);
  return [...new Set([...declared,...approved].filter(m=>typeof m==='string'&&Object.hasOwn(metrics,m)))];
}

const prefix='hengscreen.strategy.v1.';
export function readStrategies(storage) {
  const entries=[];
  for(let i=0;i<storage.length;i++) {
    const key=storage.key(i);
    if(!key?.startsWith(prefix)) continue;
    try {
      const raw=JSON.parse(storage.getItem(key));
      if(!raw||typeof raw.name!=='string'||!Array.isArray(raw.rules)||!raw.rules.length||raw.rules.length>8||validate(raw.rules))continue;
      if(typeof raw.snapshot!=='string'||typeof raw.savedAt!=='string')continue;
      entries.push({...raw,retainMissing:savedRetention(raw.rules,raw.retainMissing),key});
    }catch(error){if(!(error instanceof SyntaxError||error instanceof TypeError))throw error;}
  }
  return entries.sort((a,b)=>b.savedAt.localeCompare(a.savedAt));
}
export function storeStrategy(storage,name,snapshot,rules,id=crypto.randomUUID(),market='tw',order=null,retainMissing=[]) {
  const cleanName=name.trim().slice(0,60);
  if(!cleanName||rules.length>8||validate(rules)) throw Error('请填写名称并保存一组有效条件。');
  const card={name:cleanName,market,snapshot,savedAt:new Date().toISOString(),retainMissing:savedRetention(rules,retainMissing),rules:rules.map(({metric,op,value,allowMissing})=>allowMissing?{metric,op,value,allowMissing:true}:{metric,op,value})};
  if(order&&Object.hasOwn(metrics,order.metric)&&[1,-1].includes(order.dir))card.order={metric:order.metric,dir:order.dir};
  storage.setItem(prefix+id,JSON.stringify(card));
  return card;
}
export function removeStrategy(storage,key) {
  if(typeof key!=='string'||!key.startsWith(prefix))return false;
  storage.removeItem(key);
  return true;
}

const monitorPrefix='hengscreen.monitor.v1.';
const monitorTriggers=new Set(['membership','entered','exited']);
export function readMonitors(storage) {
  const entries=[];
  for(let i=0;i<storage.length;i++) {
    const key=storage.key(i);
    if(!key?.startsWith(monitorPrefix)) continue;
    try {
      const raw=JSON.parse(storage.getItem(key));
      if(!raw||typeof raw.name!=='string'||!Array.isArray(raw.rules)||!raw.rules.length||raw.rules.length>8||validate(raw.rules))continue;
      if(typeof raw.snapshot!=='string'||typeof raw.savedAt!=='string'||!monitorTriggers.has(raw.trigger))continue;
      if(!Array.isArray(raw.baselineCodes)||raw.baselineCodes.some(c=>typeof c!=='string'))continue;
      entries.push({...raw,retainMissing:savedRetention(raw.rules,raw.retainMissing),baselineCount:raw.baselineCodes.length,key});
    }catch(error){if(!(error instanceof SyntaxError||error instanceof TypeError))throw error;}
  }
  return entries.sort((a,b)=>b.savedAt.localeCompare(a.savedAt));
}
export function storeMonitor(storage,name,snapshot,rules,baselineCodes,{id=crypto.randomUUID(),market='tw',trigger='membership',retainMissing=[]}={}) {
  const cleanName=String(name??'').trim().slice(0,60);
  if(!cleanName||!Array.isArray(rules)||!rules.length||rules.length>8||validate(rules)||!monitorTriggers.has(trigger)||!Array.isArray(baselineCodes))
    throw Error('请填写监控名称并基于一组有效条件创建任务。');
  const codes=[...new Set(baselineCodes.filter(c=>typeof c==='string'&&c.trim()))].sort();
  const task={name:cleanName,market,snapshot,trigger,savedAt:new Date().toISOString(),retainMissing:savedRetention(rules,retainMissing),rules:rules.map(({metric,op,value,allowMissing})=>allowMissing?{metric,op,value,allowMissing:true}:{metric,op,value}),baselineCodes:codes,baselineCount:codes.length};
  storage.setItem(monitorPrefix+id,JSON.stringify(task));
  return {...task,key:monitorPrefix+id};
}
export function removeMonitor(storage,key) {
  if(typeof key!=='string'||!key.startsWith(monitorPrefix))return false;
  storage.removeItem(key);
  return true;
}
export function checkMonitor(task,stocks,currentSnapshot) {
  const evaluated=screen(stocks,task.rules);
  const byCode=new Map(evaluated.map(r=>[r.stock.code,r]));
  const passRows=evaluated.filter(r=>r.state==='pass');
  const baselineSet=new Set(task.baselineCodes);
  const passSet=new Set(passRows.map(r=>r.stock.code));
  const entered=passRows.filter(r=>!baselineSet.has(r.stock.code)).map(r=>({code:r.stock.code,name:r.stock.name}));
  const exited=task.baselineCodes.filter(code=>!passSet.has(code)).map(code=>{
    const row=byCode.get(code);
    return {code,name:row?.stock?.name??code,state:row?.state??'missing'};
  });
  const unchangedCount=passRows.length-entered.length;
  const triggered=task.trigger==='entered'?entered.length>0:task.trigger==='exited'?exited.length>0:(entered.length>0||exited.length>0);
  return {currentSnapshot,snapshotChanged:currentSnapshot!==task.snapshot,baselineCount:task.baselineCodes.length,currentCount:passRows.length,unchangedCount,entered,exited,triggered};
}

const csvStates={pass:'符合',fail:'未通过',unknown:'缺数据'};
function csvCell(value) {
  let text=String(value??'');
  if(/^[=+\-@\t\r]/.test(text)&&!Number.isFinite(Number(text)))text="'"+text;
  return /[",\r\n]/.test(text)?'"'+text.replaceAll('"','""')+'"':text;
}
function csvNum(value, metric = '', checks = null) {
  if(!Number.isFinite(value))return '';
  const base=value.toFixed(2);
  if(!metric||!Array.isArray(checks)||!checks.length)return base;
  const relevant=checks.filter(c=>c.metric===metric&&!c.missing&&Number.isFinite(c.value)&&Object.hasOwn(operators,c.op));
  if(!relevant.length)return base;
  const agrees=n=>relevant.every(c=>operators[c.op].test(n,c.value)===(c.state==='pass'));
  if(agrees(Number(base)))return base;
  for(let digits=3;digits<=8;digits++){
    const display=value.toFixed(digits);
    if(agrees(Number(display)))return display;
  }
  return String(value);
}
function csvChecks(checks) {
  if(!Array.isArray(checks)||!checks.length)return '';
  const union=checks.filter(c=>c.unionValues?.length>1);
  return checks.map(c=>{
    if(c.unionValues?.length>1){
      if(c!==union[0])return '';
      const state=union.find(item=>item.state!=='pass')?.state??'pass';
      const names=c.unionValues.map(v=>industries[v]).join('或');
      const hit=c.missing?(state==='pass'?'行业缺数放行':'行业缺数据'):(state==='pass'?'命中':'实际行业为')+industries[c.actual];
      return csvStates[state]+':保留'+names+'（'+hit+'）';
    }
    const label=c.metric==='industry'
      ?(c.op==='eq'?'保留':'排除')+(industries[c.value]??c.value)
      :(metrics[c.metric]?.short??c.metric)+(operators[c.op]?.symbol??c.op)+c.value+(metrics[c.metric]?.unit??'');
    return (csvStates[c.state]??c.state)+':'+label+(c.allowMissing&&c.missing?'(缺数放行)':'');
  }).filter(Boolean).join('；');
}
export function buildCsv(rows,{market='tw',asOf='',researchAsOf=''}={}) {
  const isCN=market==='cn';
  const header=isCN
    ?['代码','交易所','股票名称','行情日期','筛选结论','收盘价(CNY)','当日涨跌幅(%)','20日涨跌幅(%)','20日年化波动率(%)','逐项核验']
    :['代码','股票名称','交易所行业','行情日期','研究快照','筛选结论','收盘价(TWD)','市盈率(倍)','20日年化波动率(%)','单月营收同比(%)','基本每股盈余(TWD)','市净率(倍)','历史股息率(%)','20日涨跌幅(%)','逐项核验'];
  const lines=[header];
  for(const r of rows){
    const s=r.stock;
    const verdict=csvStates[r.state]??r.state;
    lines.push(isCN
      ?[s.code,s.exchange??'',s.name??'',asOf,verdict,csvNum(s.close,'close',r.checks),csvNum(s.dayReturn,'dayReturn',r.checks),csvNum(s.periodReturn,'periodReturn',r.checks),csvNum(s.vol,'vol',r.checks),csvChecks(r.checks)]
      :[s.code,s.name??'',industries[s.industry]??'',asOf,researchAsOf||asOf,verdict,csvNum(s.close,'close',r.checks),csvNum(s.pe,'pe',r.checks),csvNum(s.vol,'vol',r.checks),csvNum(s.growth,'growth',r.checks),csvNum(s.eps,'eps',r.checks),csvNum(s.pb,'pb',r.checks),csvNum(s.divYield,'divYield',r.checks),csvNum(s.periodReturn,'periodReturn',r.checks),csvChecks(r.checks)]);
  }
  return '\uFEFF'+lines.map(cols=>cols.map(csvCell).join(',')).join('\r\n')+'\r\n';
}
