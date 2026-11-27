import assert from 'node:assert/strict';
import test from 'node:test';
import {parseIntent, parseFollowUp, findConflicts} from '../dist/nlp.mjs';
import {classify} from '../dist/intent-features.mjs';
import model from '../dist/intent-model.mjs';

const summarize = query => parseIntent(query).conditions.map(({metric,op,value,source}) => [metric,op,value,source]);

test('模糊形容词产生待确认建议；指标用可替换的演示阈值', () => {
  const result = parseIntent('估值低一些，走势稳一点', {pe: 20, vol: 35});
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.conditions.map(x => [x.metric,x.op,x.value,x.source]), [
    ['pe','lte',20,'suggested'], ['vol','lte',35,'suggested']
  ]);
  assert.equal(result.conditions[1].evidence,'走势稳一点');
});
test('中文、繁体、数字和符号比较均保留严格边界', () => {
  const cases = [
    ['本益比低於二十五倍，波動率不超過百分之三十', [['pe','lt',25,'explicit'],['vol','lte',30,'explicit']]],
    ['PE<=25；近 20 个交易日波动率 ≥ 30%', [['pe','lte',25,'explicit'],['vol','gte',30,'explicit']]],
    ['本益比二十五倍以下', [['pe','lte',25,'explicit']]],
    ['PE=18.5', [['pe','eq',18.5,'explicit']]],
    ['20日波动率大于25%', [['vol','gt',25,'explicit']]],
    ['市盈率不能大于二十，波动率不要低于20%', [['pe','lte',20,'explicit'],['vol','gte',20,'explicit']]],
    ['波动率小于或等于30%', [['vol','lte',30,'explicit']]]
  ];
  for (const [query,expected] of cases) {
    assert.equal(parseIntent(query).status,'ready',query);
    assert.deepEqual(summarize(query),expected,query);
  }
});
test('支持同一指标区间、跨分句继承与严格边界冲突', () => {
  assert.deepEqual(summarize('市盈率介于10和20倍之间'), [['pe','gte',10,'explicit'],['pe','lte',20,'explicit']]);
  for (const query of ['市盈率高于20，低于10','PE>25，PE<=25','波动率50%至25%']) {
    const result = parseIntent(query);
    assert.equal(result.status,'clarify', query);
    assert.match(result.messages.join(' '),/冲突/);
  }
  assert.equal(parseIntent('市盈率不低于20，不高于20').status,'ready');
  assert.equal(findConflicts([{metric:'pe',op:'gt',value:12},{metric:'vol',op:'lt',value:10}]).length, 0);
});
test('未知条件、缺方向、不同周期、单位错误不能悄悄放行', () => {
  for (const query of ['估值低，股息高','经营改善','随便看看','市盈率25','波动率<30倍','市盈率<10%',
    '60日波动率低于30%','周波动率低于20%','估值低或走势稳','目标价低于50元','波动率小于-20%',
    '本益比','今天','波动率约30%','市盈率和波动率都低于20','市盈率低于0','静态市盈率低于25',
    '低风险的低估值','波动小再挑三只','排除市盈率超过30倍']) {
    assert.equal(parseIntent(query).status,'clarify',query);
  }
});
test('并列形容词分别处理；不返回被误当成执行结果的股票', () => {
  for (const query of ['我想找便宜又稳一点的公司','估值低走势稳']) {
    assert.deepEqual(summarize(query).map(c=>c[0]),['pe','vol'],query);
    assert.equal(parseIntent(query).status,'ready');
  }
});
test('交易指令与承诺收益在解析前拦截', () => {
  for (const query of ['帮我推荐买入哪只股票','哪些明天必涨','选一个保证收益的低估值股票','我该买哪只',
    '可以买吗','帮我预测股价上涨','哪些股票值得买']) {
    const result = parseIntent(query);
    assert.equal(result.status,'blocked',query);
    assert.equal(result.conditions.length,0);
  }
});
test('口语否定的方向与正面形容词不同', () => {
  for (const [query,metric,op] of [
    ['我不想要高估值','pe','lte'], ['波动率不要太低','vol','gte'],
    ['不要高波动的','vol','lte'], ['高波动','vol','gte']
  ]) assert.deepEqual(summarize(query).map(c=>c.slice(0,2)),[[metric,op]],query);
});
test('空白、超长和非字符串的输入都有可读反馈', () => {
  for (const query of [null, undefined, 8, '', '   ', '估'.repeat(301)]) {
    const result = parseIntent(query);
    assert.equal(result.status,'clarify');
    assert.ok(result.messages.length);
  }
});
test('独立语句探针覆盖相似度推理和拒识', () => {
  for (const [query,expected] of [
    ['想看估值偏低的公司','pe'], ['想找本益比便宜的企业','pe'],
    ['价格经常上下起伏少点','vol'], ['走势能平稳些的','vol'],
    ['高股息的公司','other'], ['净资产收益好','other'], ['梅花开了','other']
  ]) assert.equal(classify(query,model), expected, query);
});

const baseline = [
  {metric:'pe',op:'lte',value:25,source:'suggested',evidence:'估值低一些'},
  {metric:'vol',op:'lte',value:30,source:'manual',evidence:''}
];

test('上下文合成探针：草案保留上次策略、来源与严格运算符，并说明变化方向', () => {
  const cases = [
    ['波动率放宽到50%，其他条件不变',baseline,1,'lte',50,'放宽'],
    ['把市盈率收紧到20倍',baseline,0,'lte',20,'收紧'],
    ['請將本益比上限調整為二十二倍',baseline,0,'lte',22,'收紧'],
    ['其他规则照旧，过去20个交易日年化波动率放松至百分之五十',baseline,1,'lte',50,'放宽'],
    ['把PE下限放宽到十倍',[{metric:'pe',op:'gt',value:15}],0,'gt',10,'放宽'],
    ['把PE下限收紧到二十五倍',[{metric:'pe',op:'gte',value:15}],0,'gte',25,'收紧'],
    ['波动率上限调低到25%',[{metric:'vol',op:'lt',value:30}],0,'lt',25,'收紧'],
    ['波动率改为40%',[{metric:'vol',op:'eq',value:30}],0,'eq',40,'平移'],
    ['把市盈率上限放宽至30倍',[{metric:'pe',op:'gt',value:10},baseline[0]],1,'lte',30,'放宽']
  ];
  for (const [query,old,index,op,value,direction] of cases) {
    const before = structuredClone(old);
    const result = parseFollowUp(query,old);
    assert.equal(result?.status,'ready',query);
    assert.deepEqual([result.conditions[index].op,result.conditions[index].value,result.conditions[index].source],[op,value,'explicit'],query);
    assert.match(result.messages[0],new RegExp(direction));
    assert.equal(result.conditions.length,old.length);
    for (let i=0;i<old.length;i++) {
      assert.notEqual(result.conditions[i],old[i]);
      if(i!==index) assert.deepEqual(result.conditions[i],old[i]);
    }
    assert.deepEqual(old,before);
  }
});
test('上下文合成探针：未执行、指代不清、方向冲突、重复边界与额外要求均停下来询问', () => {
  const cases = [
    ['波动率放宽到50%',null],['市盈率收紧到20倍',[]],
    ['波动率放宽到20%',baseline],['把市盈率收紧到35倍',baseline],
    ['波动率调高到25%',baseline],['把市盈率调低到35倍',baseline],
    ['市盈率阈值调整到25倍',baseline],['把它放宽到50%',baseline],
    ['波动率放宽一点',baseline],['波动率放宽到50倍',baseline],
    ['波动率放宽到50%，再加上分红高',baseline],['波动率放宽到50%，市盈率收紧到20',baseline],
    ['市盈率收紧到20倍', [baseline[1]]],
    ['市盈率放宽到30倍', [baseline[0],{metric:'pe',op:'gt',value:10}]],
    ['市盈率上限放宽到30倍', [baseline[0],{metric:'pe',op:'lt',value:22}]],
    ['市盈率下限放宽到20倍',baseline],
    ['市盈率下限收紧到30倍',[baseline[0],{metric:'pe',op:'gt',value:10}]],
    ['波动率收紧到40%',[{metric:'vol',op:'eq',value:30}]],
    ['改为风险低',baseline],['市盈率调为-20倍',baseline],['其他条件不变',baseline],
    ['60日波动率放宽到50%',baseline],['不想把波动率放宽到50%',baseline],
    ['波动率再低一点',baseline],['沿用上次的估值',baseline]
  ];
  for (const [query,old] of cases) {
    const result=parseFollowUp(query,old);
    assert.equal(result?.status,'clarify',query);
    assert.deepEqual(result.conditions,[],query);
    assert.ok(result.messages[0],query);
  }
});
test('上下文合成探针：沿用交易建议拦截，让新策略走普通解析', () => {
  for (const query of ['把波动率放宽到50%，帮我推荐买入','市盈率改到20倍，哪些股票值得买']) {
    assert.equal(parseFollowUp(query,baseline)?.status,'blocked',query);
  }
  for (const query of ['估值低一些，走势稳一点','市盈率低于20倍','波动率不超过30%','',null]) {
    assert.equal(parseFollowUp(query,baseline),null,query);
  }
});
