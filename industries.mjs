// TWSE company master industry codes, simplified labels for the condition editor.
export const industries={1:'水泥工业',2:'食品工业',3:'塑胶工业',4:'纺织纤维',5:'电机机械',6:'电器电缆',8:'玻璃陶瓷',9:'造纸工业',10:'钢铁工业',11:'橡胶工业',12:'汽车工业',14:'建材营造',15:'航运业',16:'观光餐旅',17:'金融保险业',18:'贸易百货',20:'其他',21:'化学工业',22:'生技医疗业',23:'油电燃气业',24:'半导体业',25:'电脑及周边设备业',26:'光电业',27:'通信网络业',28:'电子零组件业',29:'电子通路业',30:'资讯服务业',31:'其他电子业',35:'绿能环保',36:'数位云端',37:'运动休闲',38:'居家生活',91:'台湾存托凭证（TDR）'};
const aliases={金融:17,金融保险:17,半导体:24,航运:15,汽车:12,食品:2,钢铁:10};
const industryNames=Object.values(industries).map(name=>name.replace(/工业$|业$/,''));
const extraScopes=['银行','保险','证券','消费','医药','医疗','军工','地产','房地产','新能源','科技','白酒','电力','煤炭','有色','传媒','家电','芯片','光伏','锂电','人工智能'];
const scopeWords=[...Object.keys(aliases),...industryNames.filter(n=>n!=='其他'),...extraScopes];
const unverifiedSectorTail=new RegExp('^(?:'+extraScopes.join('|')+')(?:行业|板块|概念|股票|股)?$');
const requestLead=/^(?:请)?(?:(?:我)?(?:想要|想找|想看|想选)|帮我找|寻找|筛选|选出|找出|挑选|挑|找|要求|希望)\s*/;
const qualitativeHead=/^(?:(?:估值)?(?:便宜|便宜点|便宜些|低估值|估值低|估值合理|不贵|高估值|估值高|贵)|(?:走势)?(?:稳|稳一点|稳一些|稳健|平稳|低波动|高波动|波动小|波动低|波动大)|高股息|高分红|低市净率|低PB)$/i;
export function mentionsIndustry(text){
  return scopeWords.some(word=>text.includes(word));
}

export function splitIndustryScope(text){
  // Recognize a whole exchange industry on either side of a geographic/attributive connector.
  const scoped=text.match(/^(.+?)(?:里面|之中|当中|里|中)(?:的)?(.+)$/);
  if(scoped&&industryRule(scoped[1]))return [scoped[1],scoped[2]];
  const tail=text.match(/^(.+)的(.+)$/);
  if(tail&&industryRule(tail[2]))return [tail[1],tail[2]];
  if(tail&&industryRule(tail[1]))return [tail[1],tail[2]];
  if(tail&&unverifiedSectorTail.test(tail[2])){
    const head=tail[1].replace(requestLead,'').trim();
    if(qualitativeHead.test(head))return [head,tail[2]];
  }
  return [text];
}

export function industryRule(text){
  const m=text.match(/^(不要|排除|剔除|不考虑|不含|只要|只看|保留|筛选|找)?(.+?)(?:行业|板块|股票|股)?$/);
  if(!m)return null;
  const code=(Object.hasOwn(aliases,m[2])?aliases[m[2]]:null)??Object.keys(industries).find(k=>industries[k]===m[2]||industries[k].replace(/工业$|业$/,'')===m[2]);
  if(!code)return null;
  return {metric:'industry',op:/^(不要|排除|剔除|不考虑|不含)$/.test(m[1])?'neq':'eq',value:Number(code),source:'explicit',evidence:text};
}
