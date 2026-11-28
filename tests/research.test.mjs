import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {screen} from '../dist/engine.mjs';
import {metricContext,nextBoundary,readStrategies,storeStrategy,removeStrategy,readMonitors,storeMonitor,removeMonitor,checkMonitor,buildCsv} from '../dist/research.mjs';
import {companyQuestion} from '../dist/company.mjs';

const {stocks}=JSON.parse(await readFile(new URL('../dist/data/snapshot.json',import.meta.url)));
const rule=(metric,op,value)=>({metric,op,value});
const base=[rule('pe','lte',25),rule('vol','lte',30)];
test('单股问题绑定样本，按同一快照核验明确的条件',()=>{
  const q=companyQuestion('台积电的市盈率低于25吗',stocks);
  assert.equal(q.stock.code,'2330');assert.equal(screen([q.stock],q.rules)[0].state,'pass');
  assert.equal(companyQuestion('统一超的市盈率是多少',stocks).stock.code,'2912');
  assert.ok(companyQuestion('台积电的市盈率低于去年同期吗',stocks).error);
  assert.equal(companyQuestion('想找低估值的股票',stocks),null);
  const casual=companyQuestion('帮我看看台积电怎么样',stocks);
  assert.equal(casual.stock.code,'2330');assert.equal(casual.generalInquiry,true);assert.equal(casual.error,undefined);
  const cnRel=companyQuestion('帮我看看贵州茅台现在估值贵不贵',[{code:'600519',name:'贵州茅台',officialName:'贵州茅台'}],'CNY');
  assert.equal(cnRel.stock.code,'600519');assert.equal(cnRel.generalInquiry,true);assert.equal(cnRel.hasRelative,true);assert.equal(cnRel.asksMissingValuation,true);
});
test('单项覆盖使用有效样本，最近秩分位数来自实际数据',()=>{
  const ctx=metricContext(stocks,base[0]);
  assert.equal(ctx.total,18);assert.equal(ctx.valid,17);
  assert.equal(ctx.matched,stocks.filter(s=>s.pe>0&&s.pe<=25).length);
  assert.deepEqual(ctx.ranks.map(r=>r.value),[5,9,13].map(k=>stocks.filter(s=>s.pe>0).map(s=>s.pe).sort((a,b)=>a-b)[k-1]));
});
test('反事实分析仅改一个阈值，向外取整，实际复算所得名单',()=>{
  const exact=screen(stocks,base), next=nextBoundary(exact,base,1);
  assert.equal(next.value,45.29);assert.deepEqual(next.added.map(s=>s.code),['2801']);
  const tighter=screen(stocks,[base[0],rule('vol','lte',next.value-0.01)]);
  assert.equal(tighter.filter(r=>r.state==='pass').length,3);
  assert.deepEqual(nextBoundary(exact,base,0).added.map(s=>s.code),['2412']);
});
test('严格边界、重复阈值与缺失项不能产生虚假新增',()=>{
  const sample=[{code:'a',vol:25,pe:10},{code:'b',vol:25,pe:10},{code:'missing',vol:24,pe:null}];
  const rs=[rule('vol','lt',21),rule('pe','gte',1)];
  assert.equal(nextBoundary(screen(sample,rs),rs,0).value,25.01);
  assert.deepEqual(nextBoundary(screen(sample,rs),rs,0).added.map(s=>s.code),['a','b']);
  const strict=[rule('pe','gt',12)];
  assert.equal(nextBoundary(screen(sample,strict),strict,0).value,9.99);
  const equals=[rule('pe','eq',12)];assert.equal(nextBoundary(screen(sample,equals),equals,0),null);
});
test('保存的是条件快照，读取时略过损坏条目，各次保存互不覆盖且可删除',()=>{
  const values=new Map();
  const storage={get length(){return values.size;},key:i=>Array.from(values.keys())[i],getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  const rules=[{...base[0],evidence:'私有输入片段'}];
  storeStrategy(storage,'初始条件','2026-11-27',rules,'one');
  rules[0].value=30;
  storeStrategy(storage,'调整后','2026-11-27',rules,'two');
  values.set('hengscreen.strategy.v1.broken','{');
  assert.equal(readStrategies(storage).length,2);
  assert.deepEqual(readStrategies(storage).find(x=>x.name==='初始条件').rules,[base[0]]);
  assert.ok(![...values.values()].some(v=>v.includes('私有输入片段')));
  assert.equal(removeStrategy(storage,'other.key'),false);
  assert.equal(removeStrategy(storage,'hengscreen.strategy.v1.one'),true);
  assert.equal(readStrategies(storage).length,1);
  storeStrategy(storage,'带排序策略','2026-11-27',[base[0]],'sorted','tw',{metric:'pe',dir:1});
  storeStrategy(storage,'默认顺序策略','2026-11-27',[base[0]],'default','tw',null);
  const loaded=readStrategies(storage);
  assert.deepEqual(loaded.find(x=>x.name==='带排序策略').order,{metric:'pe',dir:1});
  assert.equal(loaded.find(x=>x.name==='默认顺序策略').order,undefined);
});
test('监控任务持久化基线名单并按规则复核新进与移出',()=>{
  const values=new Map();
  const storage={get length(){return values.size;},key:i=>Array.from(values.keys())[i],getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  const rules=[rule('vol','lte',30)];
  const saved=storeMonitor(storage,'低波动监控','2026-08-14',rules,['600001','600000','600000'],{id:'m1',market:'cn',trigger:'membership'});
  assert.deepEqual(saved.baselineCodes,['600000','600001']);
  values.set('hengscreen.monitor.v1.broken','{');
  const list=readMonitors(storage);
  assert.equal(list.length,1);
  const diff=checkMonitor(list[0],[
    {code:'600000',name:'甲',vol:20},
    {code:'600001',name:'乙',vol:45},
    {code:'600002',name:'丙',vol:18}
  ],'2026-08-15');
  assert.equal(diff.snapshotChanged,true);
  assert.equal(diff.triggered,true);
  assert.equal(diff.unchangedCount,1);
  assert.deepEqual(diff.entered,[{code:'600002',name:'丙'}]);
  assert.deepEqual(diff.exited,[{code:'600001',name:'乙',state:'fail'}]);
  const enteredOnly=checkMonitor({...list[0],trigger:'entered'},[{code:'600000',name:'甲',vol:20},{code:'600001',name:'乙',vol:45}],'2026-08-15');
  assert.equal(enteredOnly.triggered,false);
  assert.equal(removeMonitor(storage,'other.key'),false);
  assert.equal(removeMonitor(storage,'hengscreen.monitor.v1.m1'),true);
  assert.equal(readMonitors(storage).length,0);
});
test('CSV 导出附带 BOM、安全转义、边界自适应小数位与完整字段',()=>{
  const cnRows=screen([
    {code:'600519',exchange:'SH',name:'=注入,测试',close:1500,dayReturn:-2.5,periodReturn:7.1,vol:22.345},
    {code:'600559',exchange:'SH',name:'老白干酒',close:18.5,dayReturn:0.1,periodReturn:1.2,vol:30.002203}
  ],[rule('vol','lte',30)]);
  const csv=buildCsv(cnRows,{market:'cn',asOf:'2026-08-14'});
  assert.ok(csv.startsWith('\uFEFF'));
  const lines=csv.slice(1).trim().split('\r\n');
  assert.equal(lines.length,3);
  assert.match(lines[0],/^代码,交易所,股票名称,行情日期,筛选结论/);
  assert.match(lines[1],/600519,SH,"'=注入,测试",2026-08-14,符合,1500\.00,-2\.50,7\.10,22\.34,符合:波动率≤30%/);
  assert.match(lines[2],/600559,SH,老白干酒,2026-08-14,未通过,18\.50,0\.10,1\.20,30\.002,未通过:波动率≤30%/);
});
