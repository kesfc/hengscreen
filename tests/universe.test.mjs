import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {prepareUniverse,priceLine} from '../dist/universe.mjs';
import {attachRevenues} from '../dist/revenue.mjs';
import {industries} from '../dist/industries.mjs';
import {screen,validate} from '../dist/engine.mjs';
import {parseIntent,parseFollowUp} from '../dist/nlp.mjs';
const file=async name=>JSON.parse(await readFile(new URL('../dist/data/'+name+'.json',import.meta.url),'utf8'));
const snapshot=prepareUniverse(await file('listed'));
const rows=attachRevenues(snapshot,await file('listed-revenue'));
test('名录完整；按独立的一遍方差算法复算全部窗口、端点和缺失值',()=>{
  assert.equal(rows.length,1098);
  assert.equal(new Set(rows.map(s=>s.code)).size,1098);
  for(const s of rows){
    assert.ok(industries[s.industry],s.code);
    const prices=s.closes.map(p=>p.close);
    assert.equal(s.pe,Number(String(s.rawPe).replaceAll(',',''))>0?Number(s.rawPe.replaceAll(',','')):null,s.code);
    if(s.eps!==null)assert.equal(Number(s.rawEps),s.eps,s.code);
    if(prices[0]>0&&prices.at(-1)>0){
      const startCents=Math.round(prices[0]*100),endCents=Math.round(prices.at(-1)*100);
      assert.equal(s.periodReturn,100*(endCents-startCents)/startCents,s.code);
    }else assert.equal(s.periodReturn,null);
    if(prices.some(p=>p===null)){assert.equal(s.vol,null);continue;}
    let mean=0,sum=0;
    for(let i=1;i<prices.length;i++){const r=(prices[i]-prices[i-1])/prices[i-1];const delta=r-mean;mean+=delta/i;sum+=delta*(r-mean);}
    assert.ok(Math.abs(s.vol-Math.sqrt(sum/19*252)*100)<1e-8,s.code);
  }
  assert.deepEqual(['pe','vol','growth','eps'].map(k=>rows.filter(s=>Number.isFinite(s[k])).length),[876,1080,1085,1085]);
});
test('题干原句必须确认经营口径；全池 76 到 54 的每一只都可定位',()=>{
 const parsed=parseIntent('经营改善，估值合理，走势相对稳定');
 assert.equal(parsed.status,'clarify');const rules=[...parsed.conditions,parsed.proposal];
 const before=screen(rows,rules);
 const after=screen(rows,parseFollowUp('营收同比收紧到7%，其他条件不变',rules).conditions);
 assert.equal(before.filter(r=>r.state==='pass').length,76);
 assert.equal(after.filter(r=>r.state==='pass').length,54);
 const moved=before.filter((r,i)=>r.state==='pass'&&after[i].state!=='pass');
 assert.equal(moved.length,22);assert.ok(moved.every(r=>r.stock.growth>0&&r.stock.growth<=7));
 assert.ok(moved.some(r=>r.stock.code==='1216'));
});
test('赚钱需消歧；历史盈利、历史价格涨跌以及混合意图保留原语义',()=>{
 const p=parseIntent('能赚钱的，市盈率小于20');assert.equal(p.profitQuestion,true);assert.equal(p.status,'clarify');assert.equal(p.conditions[0].value,20);
 for(const [q,metric] of [['基本每股盈余大于0元','eps'],['过去20日涨跌幅大于-3%','periodReturn']]){
   const a=parseIntent(q);assert.equal(a.status,'ready');assert.equal(a.conditions[0].metric,metric);assert.equal(validate(a.conditions),'');
 }
 assert.equal(parseIntent('未来能赚钱的').status,'blocked');
 assert.equal(parseIntent('EPS高于5%').status,'clarify');
 const earnings=screen(rows,parseIntent('EPS大于0元').conditions);
 assert.deepEqual(['pass','fail','unknown'].map(status=>earnings.filter(s=>s.state===status).length),[867,218,13]);
});
test('异常数据停止工作台；价格图在缺失日期断开',()=>{
 const s=snapshot.stocks[0];
 assert.throws(()=>prepareUniverse({...snapshot,stocks:[s]}));
 assert.throws(()=>prepareUniverse({...snapshot,stocks:[{...s,close:-1},...snapshot.stocks.slice(1)]}));
 assert.throws(()=>prepareUniverse({...snapshot,researchAsOf:'2026-11-27'}));
 assert.equal((priceLine([{close:4},{close:null},{close:3}],80,25).match(/M/g)||[]).length,2);
});