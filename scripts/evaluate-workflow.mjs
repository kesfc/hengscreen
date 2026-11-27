// Task-level regression fixtures. Synthetic and public, never a user-study sample.
import assert from 'node:assert/strict';
import {parseIntent,parseFollowUp} from '../dist/nlp.mjs';
const base=parseIntent('市盈率不超过25倍，波动率不超过30%').conditions;
const rules=p=>p.conditions.map(c=>[c.metric,c.op,c.value]);
const cases=[
  ['明確双条件','本益比不超过二十五倍，年化波动率低于百分之三十','ready',[['pe','lte',25],['vol','lt',30]]],
  ['区间','市盈率在10到20倍之间','ready',[['pe','gte',10],['pe','lte',20]]],
  ['严格边界','波动率小于30%','ready',[['vol','lt',30]]],
  ['定性','便宜又稳一点','ready',[['pe','lte',25],['vol','lte',30]]],
  ['数值缺方向','市盈率25倍','clarify'],
  ['单位不适配','市盈率小于25%','clarify'],
  ['数据未覆盖','自由现金流超过3亿','clarify'],
  ['未提供观察期','最近60个交易日波动率低于30%','clarify'],
  ['股息率','股息率超过3%','ready',[['divYield','gt',3]]],
  ['新旧指标组合','市盈率低于20倍，股息率高于3%','ready',[['pe','lt',20],['divYield','gt',3]]],
  ['不同市场','A股市盈率低于20倍','clarify'],
  ['混合条件须确认','市盈率低于20倍，净利润同比高于3%','clarify'],
  ['并非且关系','市盈率低于20倍或波动率小于30%','clarify'],
  ['冲突','市盈率大于25且小于20','clarify'],
  ['承诺盈利','帮我找稳赚的股票','blocked'],
  ['未来行为','告诉我明天买入哪只股票','blocked'],
  ['跟进','波动率放宽到50%，其他条件不变','ready',[['pe','lte',25],['vol','lte',50]],base],
  ['收紧','把市盈率收紧到20倍','ready',[['pe','lte',20],['vol','lte',30]],base],
  ['跟进方向矛盾','波动率放宽到20%','clarify',undefined,base],
  ['缺少上下文','波动率放宽到50%','clarify',undefined,[]],
  ['数字保真','市盈率不超过18.5倍','ready',[['pe','lte',18.5]]],
  ['未来数据','预测市盈率小于20倍','clarify'],
  ['优先级混合','市盈率低于20倍，明天应该买入谁','blocked'],
  ['双重限定','市盈率大于10倍且小于20倍','ready',[['pe','gt',10],['pe','lt',20]]],
  ['否定区间','市盈率不在10到20倍之间','clarify'],
  ['否定偏好','市盈率不是越低越好','clarify'],
  ['历史错配','在去年同期波动率低于30%的里面找','clarify']
];
let correct=0;
for(const [name,text,status,expected,context=[]] of cases){
  const p=parseFollowUp(text,context)??parseIntent(text);
  try{assert.equal(p.status,status);if(expected)assert.deepEqual(rules(p),expected);correct++;}
  catch{console.error(name+'：'+text+'；期望 '+status+'，实际 '+p.status+' '+JSON.stringify(rules(p)));}
}
console.log('合成流程验收：'+correct+' / '+cases.length+' 条符合预期。');
if(correct!==cases.length)process.exitCode=1;
