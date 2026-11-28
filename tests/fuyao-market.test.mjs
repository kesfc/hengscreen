import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchFuyaoMarket} from '../scripts/fuyao-market.mjs';
import {parseLive} from '../dist/fuyao-view.mjs';
import {screen} from '../dist/engine.mjs';
const sample=Array.from({length:101},(_,i)=>({thscode:String(600000+i)+'.SH',last_price:i===100?null:10,price_change_ratio_pct:2}));
const source=(mutate=()=>{})=>async url=>{
  const offset=Number(new URL(url).searchParams.get('offset'));
  const data={total:sample.length,timestamp:1700000000000+offset,item:sample.slice(offset,offset+100).map(row=>({...row}))};mutate(data,offset);
  return Response.json({code:0,data});
};
test('扶摇完整分页取数，并按用户确认的最新价和涨跌幅筛选',async()=>{
 const pool=await fetchFuyaoMarket('fixture',source(),()=>1700000000100);
 const parsed=parseLive('最新成交价低于20元，当日涨跌幅大于1%');assert.equal(parsed.status,'ready');
 const rows=screen(pool.rows,parsed.conditions);assert.equal(rows.filter(r=>r.state==='pass').length,100);assert.equal(rows.at(-1).state,'unknown');
 assert.equal(parseLive('收盘价低于20元').status,'clarify');assert.equal(parseLive('20日涨跌幅大于3%').status,'clarify');
 assert.equal(parseLive('哪只股票能翻倍').status,'blocked');
});
test('扶摇分页缺失、重复、跨日及无权访问均不发布部分结果',async()=>{
 await assert.rejects(fetchFuyaoMarket('',source()));
 await assert.rejects(fetchFuyaoMarket('fixture',source((d,i)=>{if(i)d.item=[];})));
 await assert.rejects(fetchFuyaoMarket('fixture',source((d,i)=>{if(i)d.item[0].thscode=sample[0].thscode;})));
 await assert.rejects(fetchFuyaoMarket('fixture',source((d,i)=>{if(i)d.timestamp+=86400000;})));
 await assert.rejects(fetchFuyaoMarket('fixture',async()=>Response.json({code:2003})));
});
test('扶摇休市沿用有效收盘，盘中延迟或多年陈旧拒绝使用',async()=>{
 const {sourceExpiry}=await import('../scripts/fuyao-freshness.mjs');
 const t=x=>Date.parse(x+'+08:00');
 const fri=t('2026-11-27T15:00:00');
 assert.ok(sourceExpiry(fri,t('2026-11-28T12:00:00'))>fri);
 assert.throws(()=>sourceExpiry(fri,t('2026-11-30T09:30:00')),/过期/);
 assert.ok(sourceExpiry(fri,t('2026-11-30T12:00:00'),{closures:['2026-11-30']})>fri);
 assert.throws(()=>sourceExpiry(t('2026-11-27T10:00:00'),t('2026-11-27T10:30:00')),/过期/);
 await assert.rejects(fetchFuyaoMarket('fixture',source(d=>{d.timestamp=t('2020-05-08T15:00:00');}),()=>fri),/过期/);
});
