import {difference, usableValue, matchesRule, screen, validate} from './engine.mjs';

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
      entries.push({...raw,key});
    }catch(error){if(!(error instanceof SyntaxError||error instanceof TypeError))throw error;}
  }
  return entries.sort((a,b)=>b.savedAt.localeCompare(a.savedAt));
}
export function storeStrategy(storage,name,snapshot,rules,id=crypto.randomUUID(),market='tw') {
  const cleanName=name.trim().slice(0,60);
  if(!cleanName||rules.length>8||validate(rules)) throw Error('请填写名称并保存一组有效条件。');
  const card={name:cleanName,market,snapshot,savedAt:new Date().toISOString(),rules:rules.map(({metric,op,value})=>({metric,op,value}))};
  storage.setItem(prefix+id,JSON.stringify(card));
  return card;
}
export function removeStrategy(storage,key) {
  if(typeof key!=='string'||!key.startsWith(prefix))return false;
  storage.removeItem(key);
  return true;
}
