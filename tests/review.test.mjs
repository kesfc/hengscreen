import {industries} from '../dist/industries.mjs';
import {parseAShare} from '../dist/ashare.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {describeRule,parseIntent,parseFollowUp} from '../dist/nlp.mjs';
import {metrics,screen,usableValue} from '../dist/engine.mjs';
import {prepareUniverse} from '../dist/universe.mjs';
import {verifyValuation} from '../dist/exchange.mjs';
import {fetchFuyaoQuote} from '../scripts/fuyao-quote.mjs';
test('审查原句中的相反偏好与跨分句营收上下限均不能执行',()=>{
  for(const q of ['越便宜越好同时要求估值高','低估值、高估值','便宜又贵','既要低波动又要高波动','营收同比大于20%且小于10%','收盘价大于50且小于20','市净率大于2且小于1','股息率大于5%且小于2%']){
    const p=parseIntent(q);assert.equal(p.status,'clarify',q);assert.match(p.messages.join(''),/冲突|同时要求/);
  }
  assert.equal(parseIntent('市盈率不低于25且不高于25').status,'ready');
  assert.equal(parseIntent('收盘价20元以内，波动率小于30%').status,'ready');
  assert.equal(parseIntent('收盘价在10到20元之间').conditions.length,2);
  assert.deepEqual(parseIntent('20日涨跌幅大于5%，20日波动率小于30%').conditions.map(c=>c.metric),['periodReturn','vol']);
});
test('合规问法与已披露事实分流',()=>{
 for(const q of ['台积电现在能买吗','哪只股票能翻倍','买哪只最安全','满仓买哪只','今年肯定赚钱的股票','能让我发财的股票','会不会涨','未来一年涨最多的','推荐一只好股票','我想买点好股票','下周大涨的股票','下个月暴涨的'])assert.equal(parseIntent(q).status,'blocked',q);
 assert.equal(parseIntent('能赚钱的').profitQuestion,true);
 assert.equal(parseIntent('挣钱的股票').profitQuestion,true);
});
test('常用同义词、混合条件和行业排除不丢失意图',()=>{
 for(const q of ['营收增长','收入增长','营收增加','经营好转','10月营收正增长'])assert.equal(parseIntent(q).proposal.metric,'growth',q);
 assert.equal(parseIntent('高股息、低市净率').choices.length,2);
 assert.equal(parseIntent('分红高一点').choices.length,1);
 const p=parseIntent('高成长低估值但波动极小');assert.equal(p.proposal.metric,'growth');assert.deepEqual(p.conditions.map(c=>c.metric),['pe','vol']);
 const mixed=parseIntent('便宜点能分红、稳一点的股票');assert.equal(mixed.status,'clarify');assert.deepEqual(mixed.conditions.map(c=>c.metric),['pe','vol']);
 const a=parseIntent('不要金融股，股息率大于3%');assert.equal(a.status,'ready');assert.equal(a.conditions[0].op,'neq');
 assert.equal(parseIntent('盈利能力强').choices.length,1);
 const add=parseFollowUp('加上营收同比大于5%',a.conditions);assert.equal(add.conditions.length,3);assert.equal(parseFollowUp('去掉波动率条件',add.conditions).status,'clarify');
 assert.equal(parseFollowUp('删除股息率条件',add.conditions).conditions.length,2);
 const cnBase=parseIntent('收盘价低于20元，当日涨跌幅大于1%，波动率小于30%').conditions;
 assert.equal(parseFollowUp('去掉收盘价条件',cnBase).conditions.length,2);
 assert.equal(parseFollowUp('删除当日涨跌幅条件',cnBase).conditions.length,2);
});
test('交易所原表核对，能区分一致、冲突、错期、缺行及服务异常',async()=>{
 const stock={code:'TEST',rawPe:'12.0',rawPb:'1.3',rawYield:'0.00',fiscalQuarter:'115/3'};
 const doc={stat:'OK',date:'20261127',fields:['證券代號','本益比','股價淨值比','殖利率(%)','財報年/季'],data:[['TEST','12.0','1.3','0.00','115/3']]};
 const run=(s,body)=>verifyValuation(s,'2026-11-27',async()=>Response.json(body));
 assert.deepEqual((await run(stock,doc)).differences,[]);
 assert.deepEqual((await run({...stock,rawPe:'-'},doc)).differences,['本益比']);
 await assert.rejects(run(stock,{...doc,date:'20261126'}));await assert.rejects(run(stock,{...doc,data:[]}));
 await assert.rejects(verifyValuation(stock,'2026-11-27',async()=>new Response('',{status:503})));
});
test('扶摇适配器合约测试使用构造响应，业务错误、缺时间与缺字段失败',async()=>{
 const code='600519.SH';
 const stub=(body)=>async()=>Response.json(body);
 await assert.rejects(fetchFuyaoQuote(code,''),/未配置/);
 await assert.rejects(fetchFuyaoQuote(code,'test-fixture',stub({code:2003})),/2003/);
 await assert.rejects(fetchFuyaoQuote(code,'test-fixture',stub({code:0,data:{item:[]}})));
 const d={timestamp:1720000000000,item:[{thscode:code,last_price:12}]};
 assert.equal((await fetchFuyaoQuote(code,'test-fixture',stub({code:0,data:d}),()=>d.timestamp)).currency,'CNY');
});
test('行业与走势在同一分句仍需同时满足，细分行业和 ST 缺字段需澄清',()=>{
  for(const q of ['只要半导体里走势稳一点的','走势稳一点的半导体股票','只看半导体的低波动股票']){
    const p=parseIntent(q);assert.equal(p.status,'ready',q);
    assert.deepEqual(p.conditions.map(c=>[c.metric,c.op,c.value]).sort(),[['industry','eq',24],['vol','lte',30]]);
  }
  for(const q of ['只看银行里估值便宜的','只要新能源里走势稳一点的'])assert.equal(parseIntent(q).status,'clarify');
  for(const q of ['低波动非ST','不含*ST的低波动股'])assert.match(parseIntent(q).messages.join(''),/ST/);
});
test('否定低波动、保证不亏与低波动偏好分别处理',()=>{
 assert.equal(parseIntent('不是低波动的').status,'clarify');
 assert.equal(parseIntent('并非高估值的').conditions.length,0);
 assert.equal(parseIntent('闭眼买了肯定不亏的低波动股票').status,'blocked');
 const p=parseIntent('波动越小越好');assert.equal(p.status,'clarify');
 assert.ok(p.choices[0].options.every(o=>o[1]==='vol'&&o[2]==='lte'));
});
test('口语20日涨跌、区间动量澄清与未覆盖消费股等主题拆分',()=>{
 const up=parseIntent('帮我找股价20元以内、最近20天涨了的');
 assert.equal(up.status,'ready');
 assert.deepEqual(up.conditions.map(c=>[c.metric,c.op,c.value]),[['close','lte',20],['periodReturn','gt',0]]);
 assert.deepEqual(parseIntent('最近20天跌了的').conditions.map(c=>[c.metric,c.op,c.value]),[['periodReturn','lt',0]]);
 assert.deepEqual(parseIntent('最近20天没跌的').conditions.map(c=>[c.metric,c.op,c.value]),[['periodReturn','gte',0]]);
 assert.deepEqual(parseIntent('最近20天涨超5%').conditions.map(c=>[c.metric,c.op,c.value]),[['periodReturn','gt',5]]);
 assert.deepEqual(parseIntent('最近20天跌超5%').conditions.map(c=>[c.metric,c.op,c.value]),[['periodReturn','lt',-5]]);
 assert.deepEqual(parseIntent('股价在10到20元之间').conditions.map(c=>[c.metric,c.op,c.value]),[['close','gte',10],['close','lte',20]]);
 const drop=parseIntent('最近跌得比较多但走势稳一点的');
 assert.equal(drop.status,'clarify');
 assert.deepEqual(drop.conditions.map(c=>[c.metric,c.op,c.value]),[['vol','lte',30]]);
 assert.equal(drop.choices.length,1);
 assert.ok(drop.choices[0].options.every(o=>o[1]==='periodReturn'&&o[2]==='lt'));
 assert.equal(parseIntent('最近涨得比较多').choices.length,1);
 assert.equal(parseIntent('连续上涨的股票').choices.length,1);
 assert.equal(parseIntent('抗跌一点的股票').choices.length,1);
 assert.equal(parseIntent('业绩好的公司').choices.length,1);
 const consumer=parseIntent('便宜又稳的消费股');
 assert.equal(consumer.status,'clarify');
 assert.deepEqual(consumer.conditions.map(c=>c.metric),['pe','vol']);
 assert.match(consumer.messages.join(''),/消费股/);
});

test('排序与过滤分开表达，百分数澄清前不执行',()=>{
 const ignore=parseIntent('不需要考虑市盈率，只要收盘价低于30元');
 assert.equal(ignore.status,'ready');assert.deepEqual(ignore.conditions.map(c=>c.metric),['close']);
 const a=parseIntent('收盘价低于30元，同时市盈率从低到高排列');
 assert.equal(a.status,'ready');assert.deepEqual(a.order,{metric:'pe',dir:-1});
 assert.deepEqual(a.conditions.map(c=>[c.metric,c.op,c.value]),[['close','lt',30]]);
 assert.equal(parseIntent('收盘价低于30元，按未知指标从高到低').status,'clarify');
 assert.equal(parseIntent('收盘价严格小于10元').conditions[0].op,'lt');
 const vol=parseIntent('年化波动率低于0.3');
 assert.equal(vol.status,'clarify');assert.deepEqual(vol.choices[0].options.map(o=>o[3]),[0.3,30]);
 assert.equal(parseIntent('年化波动率低于0.3%').status,'ready');
 const base=parseIntent('市盈率不超过20倍，收盘价低于30元');
 assert.deepEqual(parseFollowUp('把市盈率上限改为15倍，其他条件保持',base.conditions).conditions.map(c=>c.value),[15,30]);
});
test('多轮撤销旧条件不残留，纯改排序保留原过滤，保留缺失与专筛缺失分流',async()=>{
 const tw=prepareUniverse(JSON.parse(await readFile(new URL('../dist/data/listed.json',import.meta.url),'utf8'))).stocks;
 const peOnly=parseIntent('市盈率低于15倍').conditions;
 const revokeAll=parseFollowUp('不需要考虑市盈率，收盘价从低到高排列',peOnly);
 assert.equal(revokeAll.status,'ready');
 assert.deepEqual(revokeAll.conditions,[]);
 assert.deepEqual(revokeAll.order,{metric:'close',dir:-1});
 const allRows=screen(tw,revokeAll.conditions);
 assert.equal(allRows.filter(r=>r.state==='pass').length,1098);
 assert.equal(allRows.filter(r=>r.state==='fail').length,0);
 assert.equal(allRows.filter(r=>r.state==='unknown').length,0);

 const peAndPrice=parseIntent('市盈率低于15倍，收盘价低于30元').conditions;
 const revokePe=parseFollowUp('不需要考虑市盈率，收盘价从低到高排列',peAndPrice);
 assert.equal(revokePe.status,'ready');
 assert.deepEqual(revokePe.conditions.map(c=>[c.metric,c.op,c.value]),[['close','lt',30]]);
 assert.deepEqual(revokePe.order,{metric:'close',dir:-1});
 const priceRows=screen(tw,revokePe.conditions);
 const pricePassCodes=new Set(priceRows.filter(r=>r.state==='pass').map(r=>r.stock.code));
 assert.equal(pricePassCodes.size,466);
 assert.equal(priceRows.filter(r=>r.state==='fail').length,631);
 assert.equal(priceRows.filter(r=>r.state==='unknown').length,1);
 assert.ok(pricePassCodes.has('1101'));
 assert.ok(pricePassCodes.has('1218'));

 // Positive control: sort-only follow-up keeps prior filters intact.
 const sortOnly=parseFollowUp('收盘价从低到高排列',peAndPrice);
 assert.equal(sortOnly.status,'ready');
 assert.deepEqual(sortOnly.conditions.map(c=>[c.metric,c.op,c.value]),[['pe','lt',15],['close','lt',30]]);
 assert.deepEqual(sortOnly.order,{metric:'close',dir:-1});
 assert.equal(screen(tw,sortOnly.conditions).filter(r=>r.state==='pass').length,136);

 // Revocation without sort keeps remaining condition, or clarifies when nothing remains.
 const revokeNoSort=parseFollowUp('不需要考虑市盈率',peAndPrice);
 assert.equal(revokeNoSort.status,'ready');
 assert.deepEqual(revokeNoSort.conditions.map(c=>c.metric),['close']);
 assert.equal(parseFollowUp('不需要考虑市盈率',peOnly).status,'clarify');

 // Inclusive missing retention vs exclusive missing-only filter.
 const retain=parseIntent('挑收盘价低于30元的，市盈率缺失的也要保留');
 assert.equal(retain.status,'ready');
 assert.deepEqual(retain.conditions.map(c=>[c.metric,c.op,c.value]),[['close','lt',30]]);
 assert.deepEqual(retain.retainMissing,['pe']);
 const retainRows=screen(tw,retain.conditions).filter(r=>r.state==='pass');
 assert.equal(retainRows.length,466);
 assert.equal(retainRows.filter(r=>!usableValue('pe',r.stock.pe)).length,171);

 for(const q of ['我只要PE缺失的','只要市盈率缺失的股票','只保留市盈率缺失的','市盈率低于15倍，市盈率缺失的也要保留']){
   assert.equal(parseIntent(q).status,'clarify',q);
 }
});
test('同句组合增删条件、继承缺数冲突、多指标撤销与取消排序准确判定',async()=>{
 const tw=prepareUniverse(JSON.parse(await readFile(new URL('../dist/data/listed.json',import.meta.url),'utf8'))).stocks;
 const twoRules=parseIntent('市盈率低于15倍，收盘价低于30元').conditions;
 const expected179=new Set(screen(tw,[{metric:'close',op:'lt',value:30},{metric:'divYield',op:'gt',value:3}]).filter(r=>r.state==='pass').map(r=>r.stock.code));
 assert.equal(expected179.size,179);
 assert.ok(expected179.has('1101'));
 assert.ok(expected179.has('1218'));

 // Add + remove in all phrasings must produce exact 179/909/10.
 for(const q of [
   '再加上股息率大于3%，同时去掉市盈率条件',
   '增加股息率大于3%，不需要考虑市盈率',
   '去掉市盈率条件，再加上股息率大于3%',
   '不用考虑市盈率，股息率大于3%，其他条件不变'
 ]){
   const p=parseFollowUp(q,twoRules);
   assert.equal(p?.status,'ready',q);
   assert.deepEqual(p.conditions.map(c=>[c.metric,c.op,c.value]),[['close','lt',30],['divYield','gt',3]],q);
   const rows=screen(tw,p.conditions);
   assert.deepEqual(['pass','fail','unknown'].map(s=>rows.filter(r=>r.state===s).length),[179,909,10],q);
   assert.deepEqual(new Set(rows.filter(r=>r.state==='pass').map(r=>r.stock.code)),expected179,q);
 }

 // Positive control: add only keeps both PE and price -> 94/980/24.
 const addOnly=parseFollowUp('再加上股息率大于3%，其他条件不变',twoRules);
 assert.equal(addOnly.status,'ready');
 const rows94=screen(tw,addOnly.conditions);
 assert.deepEqual(['pass','fail','unknown'].map(s=>rows94.filter(r=>r.state===s).length),[94,980,24]);

 // Ambiguous revoke + new metric without "再加上/其他条件不变" or "只要" must clarify instead of silently dropping price.
 const amb=parseFollowUp('不需要考虑市盈率，股息率大于3%',twoRules);
 assert.equal(amb?.status,'clarify');
 assert.ok(amb.ambiguousFollowUp);
 assert.deepEqual(amb.ambiguousFollowUp.keepAndAdd.map(c=>c.metric),['close','divYield']);
 assert.deepEqual(amb.ambiguousFollowUp.replaceOnly.map(c=>c.metric),['divYield']);

 // Inherited missing-value conflict MUST clarify regardless of clause order, and both user-chosen resolutions produce exact sets.
 for(const q of [
   '市盈率缺失的也要保留，按收盘价从低到高排列',
   '按收盘价从低到高排列，市盈率缺失的也要保留',
   '市盈率缺失的也要保留'
 ]){
   const p=parseFollowUp(q,twoRules);
   assert.equal(p?.status,'clarify',q);
   assert.deepEqual(p.missingConflicts,['pe'],q);
 }
 // Resolution A: allow missing PE -> 307/791/0 (includes 1218 and all 170 other missing-PE stocks under close<30).
 const allowRules=twoRules.map(c=>c.metric==='pe'?{...c,allowMissing:true}:c);
 const rows307=screen(tw,allowRules);
 assert.deepEqual(['pass','fail','unknown'].map(s=>rows307.filter(r=>r.state===s).length),[307,791,0]);
 const pass307=rows307.filter(r=>r.state==='pass');
 assert.equal(pass307.filter(r=>!usableValue('pe',r.stock.pe)).length,171);
 assert.ok(pass307.some(r=>r.stock.code==='1218'));
 assert.ok(!pass307.some(r=>r.stock.code==='1101'));

 // Same-turn contradiction, multi-metric removal, and clear-order follow-ups.
 assert.equal(parseIntent('市盈率低于15倍，不需要考虑市盈率，只要收盘价低于30元').status,'clarify');
 for(const q of ['去掉市盈率和收盘价条件，按股息率降序','不看市盈率，也不看收盘价，按股息率降序']){
   const p=parseFollowUp(q,twoRules);
   assert.equal(p?.status,'ready',q);
   assert.deepEqual(p.conditions,[],q);
   assert.deepEqual(p.order,{metric:'divYield',dir:1},q);
 }
 const clearOrd=parseFollowUp('取消市盈率排序，其他条件不变',[{metric:'close',op:'lt',value:30}]);
 assert.equal(clearOrd?.status,'ready');
 assert.equal(clearOrd.order,null);
 assert.equal(clearOrd.keepOrder,false);
 assert.deepEqual(clearOrd.conditions.map(c=>c.metric),['close']);

 // Ambiguous revoke + new condition + retainMissing preserves retainMissing for post-selection conflict check (357 vs 375).
 const ambRetain=parseFollowUp('不需要考虑收盘价，股息率大于3%，市盈率缺失的也要保留',twoRules);
 assert.equal(ambRetain?.status,'clarify');
 assert.ok(ambRetain.ambiguousFollowUp);
 assert.deepEqual(ambRetain.ambiguousFollowUp.keepAndAdd.map(c=>c.metric),['pe','divYield']);
 assert.deepEqual(ambRetain.ambiguousFollowUp.retainMissing,['pe']);
 const strict357=screen(tw,ambRetain.ambiguousFollowUp.keepAndAdd);
 assert.deepEqual(['pass','fail','unknown'].map(s=>strict357.filter(r=>r.state===s).length),[357,713,28]);
 const allow375=screen(tw,ambRetain.ambiguousFollowUp.keepAndAdd.map(c=>c.metric==='pe'?{...c,allowMissing:true}:c));
 assert.deepEqual(['pass','fail','unknown'].map(s=>allow375.filter(r=>r.state===s).length),[375,713,10]);
 const pass375Codes=new Set(allow375.filter(r=>r.state==='pass').map(r=>r.stock.code));
 for(const code of ['1218','1219','1235','1445'])assert.ok(pass375Codes.has(code),code);

 // Dual clarification: both growth/choice AND missingConflicts stay present until both are resolved.
 const dualGrowth=parseIntent('市盈率低于15倍，市盈率缺失的也要保留，经营改善');
 assert.equal(dualGrowth.status,'clarify');
 assert.equal(dualGrowth.proposal.metric,'growth');
 assert.deepEqual(dualGrowth.missingConflicts,['pe']);
 const dualVol=parseIntent('市盈率低于15倍，市盈率缺失的也要保留，年化波动率低于0.3');
 assert.equal(dualVol.status,'clarify');
 assert.equal(dualVol.choices.length,1);
 assert.deepEqual(dualVol.missingConflicts,['pe']);
});

test('编辑器回填条件重解析保留指标、边界、行业和逐卡缺数口径',()=>{
  function roundTrip(rule){
    const query=describeRule(rule);
    const result=parseIntent(query);
    assert.equal(result.status,'ready',query);
    assert.equal(result.conditions.length,1,query);
    const {source,evidence,...parsed}=result.conditions[0];
    assert.deepEqual(parsed,rule,query);
  }
  for(const metric of Object.keys(metrics).filter(m=>!['industry','lastPrice'].includes(m))){
    for(const op of ['lt','lte','eq','gte','gt']){
      for(const policy of [{},{allowMissing:true}])roundTrip({metric,op,value:2.75,...policy});
    }
  }
  for(const code of Object.keys(industries)){
    for(const op of ['eq','neq'])roundTrip({metric:'industry',op,value:Number(code)});
  }
  for(const [comparison,op] of [['≤','lte'],['<=','lte'],['不超过','lte'],['小于或等于','lte'],
    ['>=','gte'],['至少','gte'],['严格小于','lt'],['严格大于','gt'],['==','eq'],['等于','eq']]){
    for(const marker of ['','（缺数放行）']){
      const query='收盘价 < 30元，市盈率 '+comparison+' 25倍'+marker;
      const result=parseIntent(query);
      assert.equal(result.status,'ready',query);
      assert.deepEqual(result.conditions.map(c=>[c.metric,c.op,c.value,!!c.allowMissing]),
        [['close','lt',30,false],['pe',op,25,!!marker]],query);
      assert.equal(parseIntent(query.replace('25倍','25%')).status,'clarify',query);
    }
  }
  for(const bound of ['PE 25倍以内','本益比25倍及以下','市盈率不超过二十五倍']){
    const result=parseIntent('收盘价 < 30元，'+bound+'（缺数放行）');
    assert.equal(result.status,'ready',bound);
    assert.deepEqual(result.conditions.map(c=>[c.metric,c.op,c.value,!!c.allowMissing]),
      [['close','lt',30,false],['pe','lte',25,true]],bound);
  }
  for(const bound of ['PE 25%以内','低估值','只要市盈率缺失的','PE ≤ 25倍（缺数放行）']){
    assert.equal(parseIntent(bound+'（缺数放行）').status,'clarify',bound);
  }
  const ordered=parseIntent('营收同比 ≥ -2.5%，市盈率 ≤ 25倍（缺数放行），市盈率升序');
  assert.equal(ordered.status,'ready');
  assert.deepEqual(ordered.order,{metric:'pe',dir:-1});
  assert.deepEqual(ordered.conditions.map(c=>[c.metric,c.value,!!c.allowMissing]),[['growth',-2.5,false],['pe',25,true]]);
  for(const q of ['只要市盈率缺失的','市盈率 ≤ 25%（缺数放行）','市盈率 ≤ 25倍（缺数放行），市盈率大于50倍']){
    assert.equal(parseIntent(q).status,'clarify',q);
  }
  assert.equal(parseAShare('收盘价 < 30元，市盈率 ≤ 25倍（缺数放行）').status,'clarify');
});

test('定语修饰数值短语保留可核验阈值并明示标签，非定语残余引用完整未生效原句',()=>{
  const pb=parseIntent('市净率低于1的破净股，波动率低于30%');
  assert.equal(pb.status,'clarify');
  assert.deepEqual(pb.conditions.map(c=>[c.metric,c.op,c.value]),[['pb','lt',1],['vol','lt',30]]);
  assert.match(pb.messages.join(''),/破净股.*市净率 < 1倍/);

  const pe=parseIntent('市盈率低于15的白马股，波动率低于30%');
  assert.equal(pe.status,'clarify');
  assert.deepEqual(pe.conditions.map(c=>[c.metric,c.op,c.value]),[['pe','lt',15],['vol','lt',30]]);
  assert.match(pe.messages.join(''),/白马股.*市盈率 < 15倍/);

  const t12=parseIntent('想要市净率低于1的破净股，但同时要求过去一年涨了100%以上且波动极小');
  assert.equal(t12.status,'clarify');
  assert.deepEqual(t12.conditions.map(c=>[c.metric,c.op,c.value]),[['pb','lt',1],['vol','lte',30]]);
  assert.match(t12.messages.join(''),/破净股/);
  assert.match(t12.messages.join(''),/过去1年/);

  const tech=parseIntent('市净率低于1的科技股，波动率低于30%');
  assert.equal(tech.status,'clarify');
  assert.deepEqual(tech.conditions.map(c=>c.metric),['vol']);
  assert.match(tech.messages.join(''),/市净率低于1的科技股/);

  const leftover=parseIntent('市净率低于1连续上涨，波动率低于30%');
  assert.equal(leftover.status,'clarify');
  assert.deepEqual(leftover.conditions.map(c=>c.metric),['vol']);
  assert.match(leftover.messages.join(''),/市净率低于1连续上涨.*连续上涨.*整句数值条件未纳入筛选/);
});

test('已支持字段口语走澄清不误报未提供，亏损股给出EPS引导，同向显式数值不被建议收紧',async()=>{
  const tw=prepareUniverse(JSON.parse(await readFile(new URL('../dist/data/listed.json',import.meta.url),'utf8'))).stocks;
  for(const q of ['分红还行','股息不错','分红不错']){
    const p=parseIntent(q);
    assert.equal(p.status,'clarify',q);
    assert.equal(p.choices.length,1,q);
    assert.ok(p.choices[0].options.every(o=>o[1]==='divYield'),q);
    assert.doesNotMatch(p.messages.join(''),/快照未提供/,q);
    const cn=parseAShare(q);
    assert.equal(cn.status,'clarify',q);
    assert.equal(cn.canReviewFinancials,true,q);
  }
  const earn=parseIntent('赚钱能力不错');
  assert.equal(earn.choices.length,1);
  assert.deepEqual(earn.choices[0].options.map(o=>o[1]),['eps','growth']);

  const noLoss=parseIntent('不要亏损股');
  assert.equal(noLoss.status,'clarify');
  assert.equal(noLoss.choices.length,1);
  assert.deepEqual(noLoss.choices[0].options[0].slice(1),['eps','gt',0]);

  const dedup=parseIntent('不要高估值，PE不超过30');
  assert.equal(dedup.status,'ready');
  assert.deepEqual(dedup.conditions.map(c=>[c.metric,c.op,c.value,c.source]),[['pe','lte',30,'explicit']]);
  assert.equal(screen(tw,dedup.conditions).filter(r=>r.state==='pass').length,720);

  const t04=parseIntent('不要亏损股，也不要高估值，PE不超过30，但别选白酒');
  assert.equal(t04.status,'clarify');
  assert.deepEqual(t04.conditions.map(c=>[c.metric,c.op,c.value]),[['pe','lte',30]]);
  assert.equal(t04.choices.length,1);
  assert.match(t04.messages.join(''),/别选白酒/);

  const opposite=parseIntent('不要高估值，PE大于30');
  assert.equal(opposite.status,'clarify');
  assert.match(opposite.messages.join(''),/冲突/);
});

test('多轮追问支持以下/以内/以上口语后缀，解析失败时标记保留当前草案',()=>{
  const applied=parseIntent('市盈率小于25，股息率大于3%，营收同比大于0%').conditions;
  const relaxed=parseFollowUp('把市盈率放宽到35以下，其他不变',applied);
  assert.equal(relaxed?.status,'ready');
  assert.deepEqual(relaxed.conditions.map(c=>[c.metric,c.op,c.value]),[['pe','lte',35],['divYield','gt',3],['growth','gt',0]]);

  const baseVol=parseIntent('市盈率不超过25倍，波动率不超过30%').conditions;
  const tightened=parseFollowUp('把波动率收紧到25%以内，其他不变',baseVol);
  assert.equal(tightened?.status,'ready');
  assert.deepEqual(tightened.conditions.map(c=>[c.metric,c.op,c.value]),[['pe','lte',25],['vol','lte',25]]);

  const wrongDir=parseFollowUp('把市盈率放宽到35以上，其他不变',applied);
  assert.equal(wrongDir?.status,'clarify');
  assert.equal(wrongDir.preserveDraft,true);

  const failed=parseFollowUp('把它放宽到50%',applied);
  assert.equal(failed?.status,'clarify');
  assert.deepEqual(failed.conditions,[]);
  assert.equal(failed.preserveDraft,true);
});

test('行业支持非前缀、等于写法与多行业并集，同行业保留且排除仍判冲突',async()=>{
  const tw=prepareUniverse(JSON.parse(await readFile(new URL('../dist/data/listed.json',import.meta.url),'utf8'))).stocks;
  const nonSemi=parseIntent('非半导体，本益比低于20');
  assert.equal(nonSemi.status,'ready');
  assert.deepEqual(nonSemi.conditions.map(c=>[c.metric,c.op,c.value]),[['industry','neq',24],['pe','lt',20]]);

  const eqFin=parseIntent('行业等于金融保险业且PE小于10');
  assert.equal(eqFin.status,'ready');
  assert.deepEqual(eqFin.conditions.map(c=>[c.metric,c.op,c.value]),[['industry','eq',17],['pe','lt',10]]);

  const nonBank=parseIntent('非银行、非房地产行业，PE低于25');
  assert.equal(nonBank.status,'clarify');
  assert.deepEqual(nonBank.conditions.map(c=>[c.metric,c.op,c.value]),[['pe','lt',25]]);
  assert.match(nonBank.messages.join(''),/非银行/);

  const multi=parseIntent('半导体或光电，市盈率低于25');
  assert.equal(multi.status,'ready');
  assert.deepEqual(multi.conditions.map(c=>[c.metric,c.op,c.value]),[['industry','eq',24],['industry','eq',26],['pe','lt',25]]);
  const rows=screen(tw,multi.conditions);
  const expected=tw.filter(s=>(s.industry===24||s.industry===26)&&usableValue('pe',s.pe)&&s.pe<25).map(s=>s.code);
  assert.deepEqual(rows.filter(r=>r.state==='pass').map(r=>r.stock.code),expected);
  assert.ok(expected.length>0);

  assert.equal(parseIntent('保留半导体业，排除半导体业').status,'clarify');
  assert.equal(parseIntent('市盈率低于20倍或波动率小于30%').status,'clarify');
});

test('并列行业继承排除范围；显式保留和非行业条件结束继承',()=>{
  for(const join of ['和','、','与','以及','及']){
    for(const [left,right,ids] of [['金融','半导体',[17,24]],['半导体','金融',[24,17]]]){
      const p=parseIntent('排除'+left+join+right+'，收盘价低于30元');
      assert.equal(p.status,'ready');
      assert.deepEqual(p.conditions.map(c=>[c.metric,c.op,c.value]),
        [['industry','neq',ids[0]],['industry','neq',ids[1]],['close','lt',30]]);
    }
  }
  assert.deepEqual(parseIntent('排除金融和半导体和保留光电').conditions.map(c=>c.op),['neq','neq','eq']);
  assert.deepEqual(parseIntent('排除电脑及周边设备业和半导体').conditions.map(c=>c.value),[25,24]);
  assert.equal(parseIntent('排除金融和半导体或波动率低于30%').status,'clarify');
});
test('追问显式包含端点，未指定端点时保持原有严格口径',()=>{
  for(const [start,edit,expected] of [
    ['市盈率低于25倍','市盈率改为25倍及以下','lte'],
    ['市盈率低于20倍','把市盈率上限改为不超过25倍','lte'],
    ['市盈率不超过25倍','市盈率上限收紧到严格低于25倍','lt'],
    ['收盘价高于10元','收盘价改为10元及以上','gte'],
    ['市盈率低于20倍','市盈率上限改为25倍','lt'],
    ['收盘价高于8元','收盘价下限改为10元','gt'],
  ]){
    const first=parseIntent(start);
    const p=parseFollowUp(edit+'，其他条件不变',first.conditions);
    assert.equal(p.status,'ready',edit);assert.equal(p.conditions[0].op,expected);
  }
});

test('局部行业排除须列明排除对象并停止，不能生成正向条件',()=>{
  const sector='收盘价低于30元的半导体股';
  for(const join of ['和','、']){
    for(const terms of [['金融股',sector],[sector,'金融股'],[sector]]){
      const p=parseIntent('排除'+terms.join(join));
      assert.equal(p.status,'blocked');
      assert.deepEqual(p.conditions,[]);
      assert.deepEqual(p.choices,[]);
      for(const term of terms)assert.ok(p.messages.join('').includes('「'+term+'」'));
    }
  }
});
test('台股归档的行业名可直接用于并列排除',async()=>{
  const {stocks}=JSON.parse(await readFile(new URL('../dist/data/listed.json',import.meta.url)));
  for(const [code,sector] of new Map(stocks.map(s=>[s.industry,s.sector]))){
    if(!industries[code]||sector.startsWith('交易所行业代码'))continue;
    const other=code===2?17:2;
    const otherLabel=other===2?'食品工業':'金融保險業';
    const p=parseIntent('排除'+sector+'和'+otherLabel+'，市盈率不超過25倍');
    assert.equal(p.status,'ready',sector);
    assert.deepEqual(p.conditions.map(c=>[c.metric,c.op,c.value]),[['industry','neq',code],['industry','neq',other],['pe','lte',25]],sector);
  }
});
