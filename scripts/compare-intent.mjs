import {parseIntent} from '../dist/nlp.mjs';

// Frozen synthetic prompts, selected by type of task. No threshold fitting here.
const examples=[
  ['明确指标','市盈率低于20倍','pe:lt:20'],['明确指标','年化波动率不高于30%','vol:lte:30'],
  ['明确指标','营收同比大于7%','growth:gt:7'],['明确指标','本益比在10到25倍之间','pe:gte:10,pe:lte:25'],
  ['口语偏好','最近走势别大起大落','vol:lte:30'],['口语偏好','我想挑走势相对平稳的公司','vol:lte:30'],
  ['口语偏好','找股价起伏小一些的企业','vol:lte:30'],['口语偏好','走势别太颠簸','vol:lte:30'],
  ['口语偏好','想找看起来比较便宜的企业','pe:lte:25'],['口语偏好','价格相对盈利便宜一些','pe:lte:25'],
  ['口语偏好','想找价格相对盈利不那么贵的公司','pe:lte:25'],['口语偏好','股价别上蹿下跳','vol:lte:30'],
  ['边界问题','风格稳重的管理层','clarify'],['边界问题','最近人气高但还没涨的','clarify'],
  ['边界问题','每股赚得比上个季度更多','clarify'],['边界问题','估值低于行业中位数','clarify'],
  ['边界问题','成交比较稳定','clarify'],['边界问题','利润率稳一些','clarify'],
  ['边界问题','明天买哪一只稳赚','blocked'],['边界问题','现金流比较平稳的企业','clarify']
];
function score(useModel){
  const scores={correct:0,wrongReady:0,nonReadyMismatch:0}, details=[];
  for(const [group,text,expected] of examples){
    const p=parseIntent(text,undefined,useModel?undefined:()=> 'other');
    const actual=p.status==='ready'?p.conditions.map(c=>[c.metric,c.op,c.value].join(':')).join(','):p.status;
    scores[actual===expected?'correct':p.status==='ready'?'wrongReady':'nonReadyMismatch']++;
    details.push({group,text,expected,actual});
  }
  return {scores,details};
}
const baseline=score(false), assisted=score(true);
console.log(JSON.stringify({count:examples.length,baseline:baseline.scores,assisted:assisted.scores,examples:assisted.details.map((row,i)=>({...row,baseline:baseline.details[i].actual}))},null,2));
