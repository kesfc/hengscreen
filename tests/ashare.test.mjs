import {metricContext} from '../dist/research.mjs';
import {priceReturn} from '../dist/price-return.mjs';
import {companyQuestion} from '../dist/company.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parseAShare,readAShare} from '../dist/ashare.mjs';
import {parseIntent} from '../dist/nlp.mjs';
import {screen} from '../dist/engine.mjs';
const raw=JSON.parse(await readFile(new URL('../dist/data/ashare.json',import.meta.url),'utf8'));
const {stocks,asOf}=readAShare(raw);
test('实时要求、板块限制和跨市场核验均保留原意',()=>{
  for(const q of ['今天波动率小于30%','最新波动率低于30%','只要主板低波动','沪深A股20日涨跌幅大于0%']){
    const result=parseAShare(q);assert.equal(result.status,'clarify',q);assert.equal(result.conditions.length,0,q);
  }
  assert.equal(parseAShare('沪深京A股20日涨跌幅大于0%').status,'ready');
  assert.equal(parseAShare('今天肯定赚钱的股票').status,'blocked');
  assert.equal(parseAShare('经营改善、估值合理、走势相对稳定').canReviewFinancials,true);
  assert.equal(parseAShare('盈利能力强').canReviewFinancials,true);
  assert.equal(parseAShare('A股市盈率低于20倍').canReviewFinancials,false);
  const blocked=parseAShare('贵州茅台现在能买吗');assert.equal(blocked.status,'blocked');assert.doesNotMatch(blocked.messages.join(''),/估值/);
  const unknown=parseAShare('A股半导体龙头');assert.equal(unknown.status,'clarify');assert.doesNotMatch(unknown.messages.join(''),/营收同比|每股盈余|股息率|估值/);
});
test('A 股档案来源、交易窗口、名称及逐股价格复算',()=>{
  assert.equal(asOf,'2026-08-14');assert.equal(stocks.length,5384);
  assert.equal(stocks.find(s=>s.code==='600519').name,'贵州茅台');
  for(const s of stocks){
    const prices=s.closes.map(q=>q.close);
    assert.equal(s.close,prices.at(-1));
    if(prices.every(Number.isFinite)){
      let mean=0,m2=0;
      for(let i=1;i<prices.length;i++){const r=(prices[i]-prices[i-1])/prices[i-1],change=r-mean;mean+=change/i;m2+=change*(r-mean);}
      assert.ok(Math.abs(s.vol-Math.sqrt(m2/19*252)*100)<1e-7,s.code);
    }else assert.equal(s.vol,null);
    if(s.close===null||s.previousClose===null)assert.equal(s.dayReturn,null);
    else assert.ok(Math.abs(s.dayReturn-(s.close-s.previousClose)/s.previousClose*100)<1e-7);
  }
});
test('A 股复合查询和追问，价格和百分数用不同单位',()=>{
  const p=parseAShare('帮我找A股里过去20天涨幅超过0%，波动率不超过30%的股票');
  assert.equal(p.status,'ready');assert.deepEqual(p.conditions.map(r=>r.metric),['periodReturn','vol']);
  const rows=screen(stocks,p.conditions);assert.equal(rows.filter(r=>r.state==='pass').length,stocks.filter(s=>s.periodReturn>0&&s.vol!==null&&s.vol<=30).length);
  const changed=parseAShare('波动率放宽到40%，其他条件不变',p.conditions);assert.equal(changed.status,'ready');assert.deepEqual(changed.conditions.map(c=>c.value),[0,40]);
  assert.equal(parseAShare('股价低于50元').conditions[0].metric,'close');
  assert.equal(parseAShare('当日涨跌幅大于2%').conditions[0].metric,'dayReturn');
  assert.equal(parseAShare('收盘价低于20%').status,'clarify');
});
test('无财报时不制造估值或盈利，缺价格不补零，错期或残缺档案报错',()=>{
  const p=parseAShare('市盈率低于20倍，波动率低于30%');assert.equal(p.status,'clarify');assert.deepEqual(p.conditions.map(c=>c.metric),['vol']);assert.match(p.messages.join(''),/缺少市盈率/);
  assert.equal(parseAShare('贵州茅台现在能买吗').status,'blocked');
  const copy={...raw,rows:raw.rows.slice()};copy.rows[0]={...copy.rows[0],closes:copy.rows[0].closes.map(()=>null)};
  const empty=readAShare(copy).stocks[0];assert.equal(screen([empty],[{metric:'vol',op:'lt',value:30}])[0].state,'unknown');
  assert.throws(()=>readAShare({...raw,asOf:'2026-08-13'}));assert.throws(()=>readAShare({...raw,rows:raw.rows.slice(1)}));
});
test('区间外、外币和未消费的限定词不能执行成部分条件',()=>{
  for(const [query,reason] of [
    ['收盘价在10到20元以外','区间外'],['收盘价低于20美元','美元'],
    ['收盘价低于20元的银行股','银行股'],['收盘价低于20元排除ST','排除ST'],
    ['20日涨跌幅超过5%连续上涨','连续上涨'],['波动率低于30%剔除ST','剔除ST']
  ]){
    const result=parseAShare(query);
    assert.equal(result.status,'clarify',query);
    assert.equal(result.conditions.length,0,query);
    assert.ok(result.messages.join('').includes(reason),query);
  }
  const range=parseAShare('收盘价介于10元和20元之间');
  assert.equal(range.status,'ready');
  assert.deepEqual(range.conditions.map(c=>[c.op,c.value]),[['gte',10],['lte',20]]);
});

test('口语指标、交易窗口和引导词保留阈值与未核验限制',()=>{
  for(const query of ['波动不超过30%','找波动率不超过30%的股票','近20个交易日的年化波动率不超过30%','过去20天的波动率不超过30%']){
    for(const parse of [parseAShare,parseIntent]){
      const p=parse(query);assert.equal(p.status,'ready',query);
      assert.deepEqual(p.conditions.map(c=>[c.metric,c.op,c.value]),[['vol','lte',30]]);
    }
  }
  for(const query of ['想找市盈率低于20倍的股票','挑市盈率低于20倍的公司','寻找PE低于20，波动低于30%']){
    const p=parseIntent(query);assert.equal(p.status,'ready',query);
    assert.deepEqual([p.conditions[0].metric,p.conditions[0].op,p.conditions[0].value],['pe','lt',20]);
  }
  for(const query of ['近60个交易日的年化波动率低于30%','波动低于30%排除ST','想找收盘价低于20元的银行股']){
    assert.equal(parseAShare(query).status,'clarify',query);
  }
});
test('货币金额按所属市场解析，跨币种与附加约束保留澄清',()=>{
  for(const [query,local,other] of [
    ['想找收盘价低于20元人民币的股票',parseAShare,parseIntent],
    ['收盘价低于CNY20元',parseAShare,parseIntent],
    ['收盘价低于20新台币',parseIntent,parseAShare],
    ['收盘价低于TWD20元',parseIntent,parseAShare]
  ]){
    const p=local(query);assert.equal(p.status,'ready',query);
    assert.deepEqual(p.conditions.map(c=>[c.metric,c.op,c.value]),[['close','lt',20]]);
    assert.equal(other(query).status,'clarify',query);
  }
  assert.equal(parseAShare('收盘价低于20元人民币排除ST').status,'clarify');
  assert.equal(parseIntent('市净率低于2新台币').status,'clarify');
});

test('A 股逐只核对日涨幅的严格边界、相等与缺失，以及侧栏覆盖数',()=>{
  for(const [op,limit,count] of [['eq',10,8],['gt',10,47],['eq',-10,3],['gte',10,55]]){
    const rule={metric:'dayReturn',op,value:limit};
    const expected=raw.rows.filter(r=>{
      if(!r.previousClose||!r.closes.at(-1))return false;
      const begin=Math.round(r.previousClose*100),end=Math.round(r.closes.at(-1)*100);
      const diff=(end-begin)*100-limit*begin;
      return op==='eq'?diff===0:op==='gt'?diff>0:diff>=0;
    }).map(r=>r.code);
    const result=screen(stocks,[rule]);
    assert.equal(expected.length,count);
    assert.deepEqual(result.filter(r=>r.state==='pass').map(r=>r.stock.code),expected);
    assert.equal(result.filter(r=>r.state==='unknown').length,281);
    assert.equal(metricContext(stocks,rule).matched,count);
  }
  const s={close:4,closes:[{close:3}],periodReturn:priceReturn(4,3)};
  // 100/3 is strictly less than the finite decimal 33.333333333333336.
  assert.equal(screen([s],[{metric:'periodReturn',op:'lt',value:33.333333333333336}])[0].state,'pass');
});
test('指名单股沿用当前市场币种',()=>{
 const c=companyQuestion('贵州茅台收盘价低于1400元人民币',stocks,'CNY');
 assert.equal(c.rules[0].value,1400);
 assert.match(companyQuestion('贵州茅台收盘价低于1400新台币',stocks,'CNY').error,/新台币/);
});
test('A 股口语涨跌、动量澄清与未覆盖行业提示保持一致',()=>{
 const p=parseAShare('帮我找股价20元以内、最近20天涨了的');
 assert.equal(p.status,'ready');
 assert.deepEqual(p.conditions.map(c=>[c.metric,c.op,c.value]),[['close','lte',20],['periodReturn','gt',0]]);
 assert.deepEqual(parseAShare('当日上涨').conditions.map(c=>[c.metric,c.op,c.value]),[['dayReturn','gt',0]]);
 const drop=parseAShare('最近跌得比较多但走势稳一点的');
 assert.equal(drop.status,'clarify');
 assert.deepEqual(drop.conditions.map(c=>[c.metric,c.op,c.value]),[['vol','lte',30]]);
 assert.equal(drop.choices.length,1);
 assert.equal(drop.choices[0].options.length,3);
 const consumer=parseAShare('便宜又稳的消费股');
 assert.equal(consumer.status,'clarify');
 assert.deepEqual(consumer.conditions.map(c=>c.metric),['vol']);
 assert.match(consumer.messages.join(''),/不含行业分类字段.*消费股/);
 assert.match(consumer.messages.join(''),/缺少市盈率/);
 const prevCN=parseAShare('收盘价低于10元，波动率低于30%').conditions;
 const ambCN=parseAShare('不需要考虑波动率，市盈率低于15倍',prevCN);
 assert.equal(ambCN.status,'clarify');
 assert.equal(ambCN.ambiguousFollowUp,null);
 assert.deepEqual(ambCN.conditions.map(c=>c.metric),['close']);
 assert.match(ambCN.messages.join(''),/缺少市盈率/);
 assert.equal(ambCN.canReviewFinancials,true);
 const ambSort=parseAShare('不需要考虑波动率，当日涨跌幅大于3%，按市盈率从低到高排列',prevCN);
 assert.equal(ambSort.status,'clarify');
 assert.equal(ambSort.order,null);
 assert.equal(ambSort.ambiguousFollowUp.order,null);
 assert.equal(ambSort.ambiguousFollowUp.orderRejected,true);
 assert.match(ambSort.messages.join(''),/没有市盈率排序字段/);
});
