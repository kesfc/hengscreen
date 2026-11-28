import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {attachRevenues} from '../dist/revenue.mjs';
import {parseIntent,parseFollowUp} from '../dist/nlp.mjs';
import {screen} from '../dist/engine.mjs';
import {companyQuestion} from '../dist/company.mjs';

const fixture=async name=>JSON.parse(await readFile(new URL('../dist/data/'+name+'.json',import.meta.url),'utf8'));
const snapshot=await fixture('snapshot'), report=await fixture('revenue');
const stocks=attachRevenues(snapshot,report);
test('18 家公司收入同比与交易所披露的百分数逐项一致',()=>{
  assert.equal(report.rows.length,18);
  for(const s of stocks)assert.ok(Math.abs(s.growth-s.revenue.reported)<0.000001);
  const negative=stocks.find(s=>s.code==='1218');
  assert.ok(negative.growth<0);
  assert.equal(screen([negative],[{metric:'growth',op:'lt',value:-20}])[0].state,'pass');
});
test('缺行、缺去年基数或零分母产生待核验，异期报表不能加入同一快照',()=>{
  const missing=attachRevenues(snapshot,{...report,rows:[]});
  assert.equal(screen(missing,[{metric:'growth',op:'gt',value:0}])[0].state,'unknown');
  for(const raw of ['0','-','']){
    const row={...report.rows[0],'營業收入-去年當月營收':raw};
    assert.equal(attachRevenues(snapshot,{...report,rows:[row]})[0].growth,null);
  }
  assert.throws(()=>attachRevenues(snapshot,{...report,tableDate:'2026-11-30'}));
  assert.throws(()=>attachRevenues(snapshot,{...report,rows:[report.rows[0],report.rows[0]]}));
});
test('经营改善须澄清；接受代理指标后从同一已执行组合继续追问',()=>{
  const p=parseIntent('经营改善，估值合理，走势相对稳定');
  assert.equal(p.status,'clarify');assert.ok(p.conditions.every(c=>c.metric!=='growth'));
  assert.equal(p.proposal.metric,'growth');
  const applied=[...p.conditions,p.proposal];
  const next=parseFollowUp('营收同比收紧到7%，其他条件不变',applied);
  assert.equal(next.status,'ready');
  assert.deepEqual(screen(stocks,next.conditions).filter(r=>r.state==='pass').map(r=>r.stock.code),['2912','3045']);
});
test('明确的营收条件可解析，不能把季度、利润或反向要求解析为正增长',()=>{
  assert.equal(parseIntent('营收同比大于-5%').conditions[0].value,-5);
  assert.equal(parseIntent('营业收入比去年同月至少增长7%').conditions[0].value,7);
  assert.equal(parseIntent('营收同比增长超过7%').conditions[0].op,'gt');
  for(const query of ['季度营收同比超过5%','利润同比超过5%','营收同比不在10到20之间','持续经营改善'])assert.equal(parseIntent(query).status,'clarify');
  const question=companyQuestion('台积电的营收同比超过50%吗',stocks);
  assert.equal(screen([question.stock],question.rules)[0].state,'pass');
});
test('负基期月营收保留两期原值与备注并按缺数处理',async()=>{
  const listed=await fixture('listed'), listedRev=await fixture('listed-revenue');
  const full=attachRevenues(listed,listedRev);
  const diamond=full.find(s=>s.code==='6901');
  assert.equal(diamond.growth,null);
  assert.ok(diamond.revenue.previous<0);
  assert.ok(Number.isFinite(diamond.revenue.current));
  assert.ok(Number.isFinite(diamond.revenue.reported));
  assert.ok(diamond.revenue.note.length>0);
});
