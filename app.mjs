import {openFuyaoScanner} from './fuyao-view.mjs';
import {aMetrics,archiveSource,readAShare,parseAShare} from './ashare.mjs';
import { metrics, operators, screen, validate, difference, usableValue } from './engine.mjs';
import { describeRule as describe, parseIntent, parseFollowUp } from './nlp.mjs';
import { metricContext, nextBoundary, readStrategies, storeStrategy, removeStrategy, readMonitors, storeMonitor, removeMonitor, checkMonitor, buildCsv } from './research.mjs';
import { companyQuestion } from './company.mjs';
import { verifyValuation } from './exchange.mjs';
import { industries } from './industries.mjs';
import { prepareUniverse, priceLine } from './universe.mjs';
import { attachRevenues } from './revenue.mjs';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, x => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const num = value => Number.isFinite(value) ? value.toLocaleString('zh-CN',{maximumFractionDigits:2,minimumFractionDigits:2}) : '缺数据';
const percent=v=>Number.isFinite(v)?num(v)+'%':'缺数据';
const signedPercent=v=>Number.isFinite(v)?(v>0?'+':'')+num(v)+'%':'缺数据';
const na='<span class="na" title="缺有效数据" aria-label="缺数据">—</span>';
const cellNum=v=>Number.isFinite(v)?num(v):na;
const cellPercent=v=>Number.isFinite(v)?num(v)+'%':na;
const cellSignedPercent=v=>Number.isFinite(v)?signedPercent(v):na;
const changeClass=v=>Number.isFinite(v)?(v>0?' chg-pos':v<0?' chg-neg':''):'';
const exchangeRank={SH:0,SZ:1,BJ:2};
const htmlNumber = value => Number.isFinite(value) ? String(value) : '';
const market=new URLSearchParams(location.search).get('market')==='tw'?'tw':'cn';
const isCN=market==='cn';
const currency=isCN?'CNY':'TWD';
const allowed=isCN?aMetrics:Object.keys(metrics).filter(k=>!['lastPrice','dayReturn'].includes(k));
const examples = isCN?['A股20日涨跌幅大于0%，波动率不超过30%','收盘价低于20元，20日涨跌幅大于5%','走势稳一点','当日涨跌幅大于2%']:['估值低一些，走势稳一点','经营改善，估值合理，走势稳一点','营收同比超过7%，市盈率不超过25倍，波动率不超过30%','市盈率低于20倍'];
$(isCN?'marketCN':'marketTW').setAttribute('aria-current','page');
$('sourceFoot').textContent=isCN?'行情来源 · Li Xuebo / Zenodo（CC BY 4.0）':'数据来源 · 台湾证券交易所';
if(isCN){
  $('query').value=examples[0];$('query').placeholder='例如：A股20日涨跌幅大于0%，波动率不超过30%';
  $('example').textContent='换个示例 ⟳';$('columnA').textContent='当日涨跌幅';$('columnB').textContent='20 日涨跌幅';
  document.querySelector('.plot-panel').hidden=true;
}
const handoffKey='hengscreen.tw.once';
let confirmedProfitHandoff=null, transferredQuery=null, currencyAccepted=false;
if(!isCN){
  try{
    const original=sessionStorage.getItem(handoffKey);
    sessionStorage.removeItem(handoffKey);
    if(original?.startsWith('{')){
      const transfer=JSON.parse(original);
      if(transfer.choice==='eps'&&typeof transfer.query==='string'&&transfer.query.length<=300&&typeof transfer.original==='string'&&transfer.original.length<=300){
        $('query').value=transfer.query;
        confirmedProfitHandoff=transfer;
        transferredQuery=transfer.query;
      }
    }else if(original&&original.length<=300){
      transferredQuery=original;$('query').value=original;
    }
  }catch{}
}
const stateText = {pass:'符合',fail:'未通过',unknown:'缺数据'};
let fuyaoAvailable=false;
let data, draft = [], applied = [], pendingMessage = '', parsedText = '', blocking = false, hardBlocked = false, preservedAfterFailedFollowUp = false, needsAcknowledgment = false, hasRun = false;
let results = [], currentList = [], delta = [], tab = 'all', exampleIndex = 0, compareCodes = [], previousLabel = '';
let page=0, focusedCode='', choiceQueue=[], ambiguousFollowUp=null, profitQuestion=false, parseTimer, exportTimer, composing=false;
const pageSize=10, maxCompare=4;
let sortKey='', sortDir=0, draftOrder=null, allowFullPool=false, draftRetainMissing=[], appliedRetainMissing=[];
const explicitOrder=()=>draftOrder&&typeof draftOrder==='object'&&allowed.includes(draftOrder.metric)?draftOrder:null;
// Derive pending decisions from the current cards, including edits made without parsing text.
const missingConflicts=()=>draftRetainMissing.filter(metric=>draft.some(c=>c.metric===metric&&!c.allowMissing));
const pendingQuestions=()=>profitQuestion||choiceQueue.length>0||!!growthProposal||!!ambiguousFollowUp||missingConflicts().length>0;
function refreshBlocking(readyMsg=''){
  const unresolved=pendingQuestions();
  blocking=hardBlocked||unresolved||otherIssues;
  needsAcknowledgment=!hardBlocked&&!profitQuestion&&!choiceQueue.length&&!ambiguousFollowUp&&!missingConflicts().length&&(otherIssues||!!growthProposal)&&draft.length>0;
  if(!blocking&&readyMsg)pendingMessage=readyMsg;
  else if(blocking&&otherIssues&&!unresolved&&otherIssueText)pendingMessage=otherIssueText;
}
const columnMetric=key=>key==='colA'?(isCN?'dayReturn':'pe'):key==='colB'?(isCN?'periodReturn':'growth'):key;
const orderLabel=o=>metrics[o.metric].short+(o.dir===-1?'升序':'降序')+'，缺值置后';
function missingNote(rows, retainedMetrics, rules) {
  const active=retainedMetrics.filter(m=>!rules.some(c=>c.metric===m&&!c.allowMissing));
  if(!active.length)return '';
  const passed=rows.filter(r=>r.state==='pass');
  return active.map(m=>{
    const count=passed.filter(r=>!usableValue(m,r.stock[m])).length;
    return '已保留'+metrics[m].short+'缺数标的（当前入选 '+passed.length+' 只中含 '+count+' 只'+metrics[m].short+'缺失）';
  }).join('；');
}
let offerFinancialMarket=false, companyProfitQuery='';
let growthProposal=null, otherIssues=false, otherIssueText='', revenueWarning='';
function evidenceValue(c) {
  if(['dayReturn','periodReturn'].includes(c.metric)&&c.actual===c.value&&
     operators[c.op].test(c.actual,c.value)!==(c.state==='pass')){
    return '约 '+String(c.actual)+'（精确比较见区间首末价格）';
  }
  const rounded=num(c.actual);
  const agrees=value=>operators[c.op].test(value,c.value)===(c.state==='pass');
  if(agrees(Number(rounded.replaceAll(',',''))))return rounded;
  for(let digits=3;digits<=8;digits++){
    const display=c.actual.toFixed(digits);
    if(agrees(Number(display)))return display;
  }
  return String(c.actual);
}
function checkLine(c) {
  if(c.metric==='industry'&&Number.isFinite(c.actual)){
    if(c.unionValues?.length>1)return '实际行业 '+industries[c.actual]+'，保留行业范围：'+c.unionValues.map(v=>industries[v]).join(' / ');
    return '实际行业 '+industries[c.actual]+'，条件为'+describe(c);
  }
  if(c.allowMissing&&c.missing)return metrics[c.metric].short+'缺少有效数据（已按所选口径放行）';
  return c.state === 'unknown' ? metrics[c.metric].short + '缺少有效数据' : metrics[c.metric].short + ' ' + evidenceValue(c) + metrics[c.metric].unit + '，条件 ' + operators[c.op].symbol + ' ' + c.value + metrics[c.metric].unit;
}
function openModal(title, body, eyebrow = '研究明细') {
  $('modalEyebrow').textContent = eyebrow;
  $('modalBody').innerHTML = '<h2 id="dialogTitle">' + esc(title) + '</h2>' + body;
  $('modal').setAttribute('aria-labelledby','dialogTitle');
  if (!$('modal').open) $('modal').showModal();
}
$('close').onclick = () => $('modal').close();
$('modal').onclick = e => { if(e.target === $('modal')) { const r = $('modal').getBoundingClientRect(); if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) $('modal').close(); } };
function sourceLink(url, name) {
  try { const u = new URL(url); if(u.protocol !== 'https:') return ''; return '<a href="'+esc(u.href)+'" target="_blank" rel="noopener">'+esc(name)+' ↗</a>'; } catch { return ''; }
}
$('dataInfo').onclick = () => {
  if (!data) { openModal('数据口径','<p>交易所快照尚未加载，可稍后重试。</p>','口径说明'); return; }
  if(isCN){openModal('A 股数据口径',ashareAttribution(),'口径说明');return;}
  const u = data.urls;
  openModal('数据与计算口径','<p>'+esc(data.poolDefinition)+'</p><dl><dt>交易市场</dt><dd>'+esc(data.market)+'</dd><dt>收盘日期</dt><dd>'+esc(data.asOf)+'（台北时间）</dd><dt>计算区间</dt><dd>'+esc(data.timeframe.start)+' 至 '+esc(data.asOf)+'</dd></dl><h3>市盈率（倍）</h3><p>'+esc(data.methodology.pe)+'</p><h3>20 日年化波动率（%）</h3><p>'+esc(data.methodology.vol)+'</p><p>筛选使用未舍入数值，列表展示两位小数。固定快照不会自动更新，不能用于判断当前价格。</p><h3>单月营收同比</h3><p>'+esc(data.revenuePeriod)+' 月营收表于 '+esc(data.revenueTableDate)+' 出表。同比以当月与上年同月营业收入复算。营收反映收入变化，利润及现金流需分别核验。</p><p><a href="https://data.gov.tw/dataset/18420" target="_blank" rel="noopener">上市公司每月营业收入汇总表 ↗</a></p><h3>公司名录与基本每股盈余</h3><p>名录与收盘时点为 2026-11-27。基本每股盈余取自 11 月 28 日出表的第三季财报汇总，因此组合研究的信息截至 11 月 28 日。</p><p>'+sourceLink(u.master,'上市公司基本资料')+' · '+sourceLink(u.eps,'各产业 EPS 统计')+'</p><h3>来源与授权</h3><p>'+esc(data.attribution)+'</p><p>'+[sourceLink(u.priceDataset,'成交数据集'),sourceLink(u.valuationDataset,'估值数据集'),sourceLink(u.license,'开放授权')].join(' · ')+'</p>','口径说明');
};
function drawPlot() {
  if(isCN)return;
  const stocks = data.stocks.filter(s=>Number.isFinite(s.pe)&&s.pe>0&&Number.isFinite(s.vol));
  const w=900,h=210,l=42,r=18,t=14,b=28;
  // Valuations span nearly two orders of magnitude in this fixed pool.
  const marks=[1,2,5,10,25,50,100,250,500,1000,2500,5000];
  const lo=Math.min(...stocks.map(s=>s.pe),5), hi=Math.max(...stocks.map(s=>s.pe),100);
  const minX=marks.filter(v=>v<=lo).at(-1)??lo;
  const maxX=marks.find(v=>v>=hi)??hi;
  const maxY=Math.max(20,Math.ceil(Math.max(...stocks.map(s=>s.vol),0)/20)*20);
  const x=v=>l+(w-l-r)*Math.log(v/minX)/Math.log(maxX/minX), y=v=>h-b-(h-t-b)*v/maxY;
  let svg='<svg viewBox="0 0 '+w+' '+h+'" role="img" aria-label="样本市盈率与年化波动率散点图"><title>市盈率与年化波动率，数据见下方表格</title>';
  for(let i=0;i<=4;i++){
    const py=y(maxY*i/4);
    svg+='<path d="M'+l+' '+py+'H'+(w-r)+'" stroke="#e4e9f2" stroke-dasharray="3 4"/><text fill="#5c6a7e" font-size="11" x="'+(l-8)+'" y="'+(py+4)+'" text-anchor="end">'+(maxY*i/4)+'</text>';
  }
  for(const tick of marks.filter(v=>v>=minX&&v<=maxX)) {
    const px=x(tick);
    svg+='<path d="M'+px+' '+t+'V'+(h-b)+'" stroke="#e4e9f2" stroke-dasharray="3 4"/><text fill="#5c6a7e" font-size="11" x="'+px+'" y="'+(h-7)+'" text-anchor="middle">'+tick+'</text>';
  }
  const included=new Set(results.filter(v=>v.state==='pass').map(v=>v.stock.code));
  const plottedMatches=stocks.filter(s=>included.has(s.code));
  const omitted=included.size-plottedMatches.length;
  const ordered=hasRun?[...stocks.filter(s=>!included.has(s.code)),...plottedMatches]:stocks;
  for(const s of ordered){
    const hit=!hasRun||included.has(s.code);
    svg+='<circle cx="'+x(s.pe).toFixed(1)+'" cy="'+y(s.vol).toFixed(1)+'" r="'+(hit?'2.7':'2.1')+'" fill="'+(hit?'#1748bc':'#9aa8be')+'" fill-opacity="'+(hit?'0.82':'0.32')+'" stroke="'+(hit?'#fff':'none')+'" stroke-width="0.6"><title>'+esc(s.name+' '+s.code+' · '+num(s.pe)+'倍 / '+num(s.vol)+'%')+'</title></circle>';
  }
  let hasLines=false;
  for(const c of applied) {
    if(!['pe','vol'].includes(c.metric))continue;
    const p=c.metric==='pe'?x(c.value):y(c.value);
    if((c.metric==='pe'&&(c.value>maxX||c.value<minX))||(c.metric==='vol'&&c.value>maxY)) continue;
    hasLines=true;
    svg+='<path d="'+(c.metric==='pe'?'M'+p.toFixed(1)+' '+t+'V'+(h-b):'M'+l+' '+p.toFixed(1)+'H'+(w-r))+'" stroke="#1748bc" stroke-width="1.2" stroke-dasharray="5 3"/>';
  }
  $('plot').innerHTML=svg+'</svg>';
  const dotLegend=hasRun
    ? '<span class="legend-item"><i class="dot dot-in"></i>图中入选 '+plottedMatches.length+' 只 / 共入选 '+included.size+' 只</span><span class="legend-item"><i class="dot dot-out"></i>其他</span>'
    : '<span class="legend-item"><i class="dot dot-in"></i>有效双指标 '+stocks.length+' 只</span>';
  const missingLegend=hasRun&&omitted?'<span>'+omitted+' 只缺少有效市盈率或波动率，未绘制</span>':'';
  $('legend').innerHTML=dotLegend+missingLegend+(hasLines?'<span class="legend-item"><i class="dash-line"></i>阈值线</span>':'');
}
function syncRun() {
  const changed = $('query').value.trim() !== parsedText;
  const order = explicitOrder();
  const unsupportedRule = draft.find(c => !allowed.includes(c.metric));
  const err = unsupportedRule ? '当前市场归档缺少' + metrics[unsupportedRule.metric].short + '字段。' : (order || allowFullPool) && !draft.length ? '' : validate(draft);
  const transferredMoney=transferredQuery===parsedText&&!currencyAccepted
    ?draft.filter(c=>metrics[c.metric].unit==='元'&&!(c.source==='confirmed'&&c.metric==='eps'&&c.value===0)): [];
  const hasPending=hardBlocked||pendingQuestions()||otherIssues;
  $('run').disabled = hasPending || blocking || changed || !!err || transferredMoney.length>0;
  const validationNotice=draft.length&&err&&!pendingMessage.includes(err)?err:'';
  const msg = changed ? '正在理解新输入。已执行的结果保留在右侧。' : (blocking ? [pendingMessage,validationNotice].filter(Boolean).join(' ') : err || pendingMessage);
  $('message').textContent = msg+(order&&!changed?' 排序：'+orderLabel(order)+'。':'');
  $('message').dataset.kind = (changed || hasPending || blocking || err || transferredMoney.length) ? 'warn' : '';
  if(transferredMoney.length&&!changed){
    const notice=document.createElement('div');notice.className='clarification';
    notice.textContent='原市场以人民币（CNY）计价。若保留下列数值，台股将按新台币（TWD）执行，未做汇率换算。可先修改阈值：'+transferredMoney.map(describe).join('，')+'。';
    const confirm=document.createElement('button');confirm.className='outline';
    confirm.textContent='确认按新台币（TWD）使用当前阈值';
    confirm.disabled=!!err;
    confirm.onclick=()=>{currencyAccepted=true;syncRun();};
    notice.append(confirm);$('message').append(notice);
  }
  if(offerFinancialMarket&&!changed&&!profitQuestion){
    const move=document.createElement('button');move.className='outline';move.textContent='切换台股，用原句核验财报与行情';
    move.onclick=()=>{
      try{sessionStorage.setItem(handoffKey,parsedText);location.assign('?market=tw');}
      catch{move.disabled=true;$('message').append(' 浏览器未开放会话存储。可手动切换台股，再输入原句。');}
    };
    $('message').append(' ',move);
  }
  if(choiceQueue.length&&!changed&&!profitQuestion){
    const question=choiceQueue[0], box=document.createElement('div');box.className='clarification';
    box.textContent=(question.progress?question.progress+' · ':'')+'“'+question.evidence+'”：'+question.prompt;
    for(const [label,metric,op,value] of question.options){
      const b=document.createElement('button');b.className='outline';b.textContent=label;
      b.onclick=()=>{draft.push({metric,op,value,source:'confirmed',evidence:question.evidence});choiceQueue.shift();

        pendingMessage=missingConflicts().length?'已采用所选口径，请继续确认下方缺数处理方式。':'已采用所选口径，请核对阈值。';
        refreshBlocking();renderCards();};box.append(b);
    }
    $('message').append(box);
  }
  if(profitQuestion&&!changed){
    const box=document.createElement('div');box.className='clarification';
    box.textContent=isCN?'你说的“赚钱”，指公司本身盈利，还是你关心股票的投资回报？当前 A 股价格档案不含财报盈利字段。':'你说的“赚钱”，指公司本身盈利，还是你关心股票的投资回报？';
    const options=isCN
      ?[['看过去 20 日价格有没有上涨（A 股可核验）','periodReturn'],['切换台股，核验公司本身盈利（基本每股盈余 > 0 元）','handoff-tw'],['我想知道未来能不能赚钱',null]]
      :[['公司本身盈利 · 基本每股盈余 > 0 元','eps'],['看过去 20 日价格有没有上涨','periodReturn'],['我想知道未来能不能赚钱',null]];
    for(const [label,metric] of options){
      const button=document.createElement('button'); button.className='outline';button.textContent=label;
      button.onclick=()=>{
        if(metric==='handoff-tw'){
          if(!companyProfitQuery||companyProfitQuery.length>300){pendingMessage='请缩短原句后再切换市场，以便完整保留其他条件。';renderCards();return;}
          try{sessionStorage.setItem(handoffKey,JSON.stringify({query:companyProfitQuery,original:parsedText,choice:"eps"}));location.assign('?market=tw');}
          catch{button.disabled=true;$('message').append(' 浏览器未开放会话存储。可手动切换台股，再输入原句。');}
          return;
        }
        profitQuestion=false;
        if(!metric){ choiceQueue=[];growthProposal=null;ambiguousFollowUp=null;hardBlocked=true;pendingMessage='未来回报无法由这份快照判断。可以输入“20日涨跌幅大于0%”查看历史表现，或改写研究条件。';refreshBlocking(); }
        else {
          draft.push({metric,op:'gt',value:0,source:'confirmed',evidence:label});

          pendingMessage=missingConflicts().length?'已采用所选口径，请继续确认下方缺数处理方式。':metrics[metric].definition;
          refreshBlocking();
        }
        renderCards();
      };box.append(button);
    }
    $('message').append(box);
  }
  if(growthProposal&&!changed&&!profitQuestion&&!choiceQueue.length){
    const box=document.createElement('div');
    box.className='clarification';
    box.textContent='“'+growthProposal.evidence+'”需要明确指标和比较期间。当前可核验 '+data.revenuePeriod+' 营业收入相对上年同月的变化。用营收正增长衡量这项要求吗？';
    const accept=document.createElement('button');accept.className='outline';
    accept.textContent='采用营收同比 > 0%';
    accept.onclick=()=>{
      draft.push({...growthProposal,source:'confirmed'});growthProposal=null;

      pendingMessage=missingConflicts().length?'已采用单月营收同比衡量经营变化，请继续确认下方缺数处理方式。':'已采用单月营收同比衡量经营变化，阈值可修改。';
      refreshBlocking();
      renderCards();
    };
    box.append(' ',accept);$('message').append(box);
  }
  if(ambiguousFollowUp&&!changed&&!profitQuestion){
    const amb=ambiguousFollowUp, box=document.createElement('div');box.className='clarification';
    box.textContent='请确认本轮意图（原策略另含'+amb.unmentionedNames+'条件）：';
    const adoptAmbiguous=(chosenRules,chosenOrder,readyMsg,priorRetention=[])=>{
      const unsupported=chosenRules.filter(c=>!allowed.includes(c.metric));
      const badOrder=chosenOrder&&typeof chosenOrder==='object'&&!allowed.includes(chosenOrder.metric)?chosenOrder:null;
      draft=chosenRules.filter(c=>allowed.includes(c.metric)).map(c=>({...c}));
      draftOrder=badOrder||amb.orderRejected?null:chosenOrder;
      allowFullPool=false;
      draftRetainMissing=[...new Set([...priorRetention,...(amb.retainMissing??[]),...draft.filter(c=>c.allowMissing).map(c=>c.metric)])].filter(m=>allowed.includes(m));
      ambiguousFollowUp=null;

      if(badOrder){
        const sortErr=(isCN?'A 股档案没有':'当前股票池没有')+metrics[badOrder.metric].short+'排序字段。';
        otherIssues=true;
        if(!otherIssueText.includes(sortErr))otherIssueText=[otherIssueText,sortErr].filter(Boolean).join(' ');
      }
      if(unsupported.length){
        const names=[...new Set(unsupported.map(c=>metrics[c.metric].short))].join('、');
        offerFinancialMarket=isCN&&!/(?:[AB]\s*股|沪|深|京|台股|港股|美股|\d{6})/i.test(parsedText);
        const fieldErr=(isCN?'这份 A 股行情归档缺少':'台股归档缺少')+names+'字段。';
        otherIssues=true;
        if(!otherIssueText.includes(fieldErr))otherIssueText=[otherIssueText,fieldErr].filter(Boolean).join(' ');
        pendingMessage=otherIssueText;
      }else if(draft.length>8){
        hardBlocked=true;
        pendingMessage='最多同时检查 8 项条件。';
      }else if(missingConflicts().length){
        pendingMessage='当前草案包含'+missingConflicts().map(m=>metrics[m].short).join('、')+'过滤条件，与“保留缺失标的”在三态口径下存在冲突。请在下方选择口径。';
      }else if(otherIssues){
        pendingMessage=otherIssueText||readyMsg;
      }else{
        pendingMessage=readyMsg;
      }
      refreshBlocking();
      renderCards();
    };
    const b1=document.createElement('button');b1.className='outline';
    b1.textContent='在原策略上修改（保留'+amb.unmentionedNames+'，执行：'+amb.keepAndAdd.map(describe).join(' 且 ')+'）';
    b1.onclick=()=>adoptAmbiguous(amb.keepAndAdd,amb.order??'keep','已按原策略修改草案，请核对后执行。',amb.priorRetention);
    const b2=document.createElement('button');b2.className='outline';
    b2.textContent='新建策略（仅使用本轮条件：'+amb.replaceOnly.map(describe).join(' 且 ')+'）';
    b2.onclick=()=>adoptAmbiguous(amb.replaceOnly,amb.order??null,'已改用新建策略草案，请核对后执行。');
    box.append(b1,b2);$('message').append(box);
  }
  const [conflictMetric]=missingConflicts();
  if(conflictMetric&&!hardBlocked&&!changed&&!profitQuestion&&!ambiguousFollowUp&&!choiceQueue.length){
    const m=conflictMetric, shortName=metrics[m].short;
    const box=document.createElement('div');box.className='clarification';
    box.textContent='你希望保留缺'+shortName+'的股票。加上这项门槛后，这些股票该怎么处理？';
    if(!err&&!otherIssues&&!growthProposal&&missingConflicts().length===1){
      const withMissing=draft.map(c=>c.metric===m?{...c,allowMissing:true}:c);
      const affected=screen(data.stocks,withMissing).filter(r=>r.state==='pass'&&!usableValue(m,r.stock[m]));
      const impact=document.createElement('p');
      impact.textContent='按其余条件，缺'+shortName+'放行会比严格筛选多选 '+affected.length+' 只'+
        (affected.length?'，例如 '+affected.slice(0,3).map(r=>r.stock.name+' '+r.stock.code).join('、'):'')+'。';
      box.append(impact);
    }
    const resolveConflict=()=>{
      refreshBlocking();
      renderCards();
    };
    const bAllow=document.createElement('button');bAllow.className='outline';
    bAllow.textContent='有'+shortName+'时按条件比较，缺'+shortName+'时直接放行';
    bAllow.onclick=()=>{
      draft=draft.map(c=>c.metric===m?{...c,allowMissing:true,source:'confirmed'}:c);
      allowFullPool=false;
      if(!draftRetainMissing.includes(m))draftRetainMissing.push(m);
      pendingMessage='已设定为：有'+shortName+'时按条件比较，缺'+shortName+'时直接放行。请核对预览后执行。';
      resolveConflict();
    };
    const remainingAfterDrop=draft.filter(c=>c.metric!==m);
    const bDrop=document.createElement('button');bDrop.className='outline';
    bDrop.textContent=remainingAfterDrop.length
      ?'取消'+shortName+'门槛，保留其余条件（含全部缺'+shortName+'标的）'
      :order?'取消'+shortName+'门槛，按'+metrics[order.metric].short+(order.dir===-1?'升序':'降序')+'查看全池'
      :'取消'+shortName+'门槛，查看全部股票池（含全部缺'+shortName+'标的）';
    bDrop.onclick=()=>{
      draft=draft.filter(c=>c.metric!==m);
      allowFullPool=!draft.length&&!explicitOrder();
      if(!draftRetainMissing.includes(m))draftRetainMissing.push(m);
      pendingMessage=draft.length
        ?'已移除'+shortName+'过滤条件，保留其余条件及全部缺'+shortName+'标的。请核对后执行。'
        :'已移除'+shortName+'过滤条件，将查看全部股票池（含全部缺'+shortName+'标的）。请核对后执行。';
      resolveConflict();
    };
    const bStrict=document.createElement('button');bStrict.className='outline';
    bStrict.textContent='保持严格三态（缺'+shortName+'归入“待核验”，不放入入选）';
    bStrict.onclick=()=>{
      draft=draft.map(c=>c.metric===m?{...c,allowMissing:false}:c);
      allowFullPool=false;
      draftRetainMissing=draftRetainMissing.filter(x=>x!==m);
      pendingMessage='已保持严格三态：缺'+shortName+'标的将归入“待核验”。请核对后执行。';
      resolveConflict();
    };
    box.append(bAllow,bDrop,bStrict);$('message').append(box);
  }
  if (needsAcknowledgment && !choiceQueue.length && !missingConflicts().length && !ambiguousFollowUp && !profitQuestion && !changed && !err) {
    const btn=document.createElement('button');
    btn.textContent=offerFinancialMarket?'仅按已识别条件筛 A 股':growthProposal?'仅用其他已识别条件':'确认采用下列条件';btn.className='outline';
    btn.onclick=()=>{otherIssues=false;otherIssueText='';offerFinancialMarket=false;growthProposal=null;refreshBlocking('已确认仅使用下列条件。');renderCards();};
    $('message').append(' ',btn);
  }
  drawPreview();
}
function drawPreview() {
  const panel=$('preview');
  panel.replaceChildren();
  for(const hint of document.querySelectorAll('[data-coverage]')){
    const c=draft[Number(hint.dataset.coverage)];
    if(!c)continue;
    const info=metricContext(data.stocks,c);
    hint.textContent=Number.isFinite(c.value)?(c.allowMissing?'单看此项：'+info.matched+' / '+info.total+' 只符合（含 '+(info.total-info.valid)+' 只缺数直接放行）。':'单看此项：'+info.matched+' / '+info.valid+' 只有效样本符合'+(info.total>info.valid?'，'+(info.total-info.valid)+' 只缺数据':'')+'。'):'请先填写阈值。';
  }
  if($('run').disabled||!data) return;
  const rows=screen(data.stocks,draft);
  const n=rows.filter(r=>r.state==='pass').length;
  const missing=rows.filter(r=>r.state==='unknown').length;
  const diff=hasRun?difference(results,rows):[];
  const changes=diff.map(d=>(d.kind==='added'?'＋':'−')+d.current.stock.name);
  const retainedText=missingNote(rows,draftRetainMissing,draft);
  panel.innerHTML='<div class="pre-head"><strong>草案预览</strong><span>入选 <b>'+n+'</b> / '+rows.length+' 只 · 待核验 '+missing+' 只</span></div>'+
    (retainedText?'<div class="draft-diff">'+esc(retainedText)+'。</div>':'')+
    (hasRun?'<div class="draft-diff">'+(changes.length?'相对上次执行：'+esc(changes.slice(0,5).join('、')+(changes.length>5?' 等 '+changes.length+' 只':'')):'与上次执行的入选名单一致。')+'</div>':'');
  if(hasRun&&draft.length && !changes.length) {
    const options=draft.map((c,i)=>({rule:c,i,next:nextBoundary(rows,draft,i)})).filter(x=>x.next?.added.length);
    if(options.length){
      const list=options.map(({rule,i,next})=>'<button class="scenario" data-relax="'+i+'" data-value="'+next.value+'">'+metrics[rule.metric].short+' '+esc(operators[rule.op].symbol)+' '+next.value+metrics[rule.metric].unit+' · 可新增 '+esc(next.added.map(s=>s.name).join('、'))+'</button>').join('');
      panel.insertAdjacentHTML('beforeend','<details class="sensitivity"><summary>只放宽一项，下一个入选的是谁？</summary><p>保持其他条件不变。以下是可用两位小数输入的最近边界，点选后可预览。</p>'+list+'</details>');
    }
  }
}
function referenceControls(c,i) {
  if(c.metric==='industry'){
    const multi=c.op==='eq'&&draft.filter(r=>r.metric==='industry'&&r.op==='eq').length>1;
    return '<div data-coverage="'+i+'"></div>'+(multi?'<div class="reference"><p>多个「等于」行业条件按并集（满足其一）筛选。</p></div>':'');
  }
  const info=metricContext(data.stocks,c);
  const options=info.ranks.filter(r=>r.displayValue!==null).map(r=>'<button class="rank" data-rank="'+i+'" data-value="'+r.displayValue+'">'+(r.percent===50?'中位数':'P'+r.percent)+' '+r.displayValue+metrics[c.metric].unit+'</button>').join('');
  return '<div class="reference"><div data-coverage="'+i+'"></div><details><summary>用样本分位数选阈值</summary><p>'+(c.source==='suggested'?'当前数值是演示起点。':'')+'按有效样本从低到高排列，取相应位置的观察值，四舍五入到两位。点选替换阈值。</p><div class="rank-list">'+options+'</div></details></div>';
}
function renderCards() {
  $('cards').innerHTML = draft.map((c,i)=>'<div class="card"><div class="card-top"><label class="card-label"><select aria-label="条件 '+(i+1)+' 指标" data-i="'+i+'" data-field="metric">'+Object.entries(metrics).filter(([key])=>allowed.includes(key)).map(([k,m])=>'<option value="'+k+'" '+(k===c.metric?'selected':'')+'>'+m.label+'</option>').join('')+'</select><span class="badge">'+(c.allowMissing?'已确认·缺数放行':({explicit:'原文数值',suggested:'待确认建议',confirmed:'已确认口径',manual:'手动条件'}[c.source]||'待确认'))+'</span></label><button class="remove" data-remove="'+i+'" aria-label="移除条件 '+(i+1)+'">×</button></div><div class="control"><select aria-label="条件 '+(i+1)+' 比较方式" data-field="op" data-i="'+i+'">'+Object.entries(operators).filter(([key])=>c.metric==='industry'?['eq','neq'].includes(key):key!=='neq').map(([k,v])=>'<option value="'+k+'" '+(c.op===k?'selected':'')+'>'+v.name+' ('+esc(v.symbol)+')</option>').join('')+'</select>'+(c.metric==='industry'?'<select aria-label="行业" data-i="'+i+'" data-field="value">'+Object.entries(industries).map(([id,name])=>'<option value="'+id+'" '+(Number(id)===c.value?'selected':'')+'>'+name+'</option>').join('')+'</select>':'<input aria-label="条件 '+(i+1)+' 阈值" data-field="value" data-i="'+i+'" type="number" '+(['vol','pe','close','pb','divYield'].includes(c.metric)?'min="0"':'')+' step="any" value="'+htmlNumber(c.value)+'">')+'<span>'+(metrics[c.metric].unit==='元'?currency:metrics[c.metric].unit)+'</span></div><small>'+esc(c.evidence?'来自「'+c.evidence+'」':metrics[c.metric].definition)+'</small></div>').join('');
  document.querySelectorAll('#cards .card').forEach((el,i)=>el.insertAdjacentHTML('beforeend',referenceControls(draft[i],i)));
  syncRun();
}
function parse() {
  clearTimeout(parseTimer); if(!data)return; $('parseState').textContent='已自动解析';
  parsedText=$('query').value.trim();
  if(transferredQuery!==parsedText){transferredQuery=null;currencyAccepted=false;}
  const p=isCN?parseAShare(parsedText,hasRun?applied:[]):parseFollowUp(parsedText,hasRun?applied:[]) ?? parseIntent(parsedText);
  allowFullPool=false;
  hardBlocked=false;
  preservedAfterFailedFollowUp=false;
  draftOrder=p.order ?? (p.keepOrder ? (p.ignored?.includes(sortKey) ? null : 'keep') : null);
  // Follow-up edits carry the missing-data preference even when it had no filter card.
  const priorRetention=appliedRetainMissing.filter(m=>!p.ignored?.includes(m));
  draftRetainMissing=[...new Set([...(p.keepOrder!==undefined?priorRetention:[]),...(p.retainMissing??[])])].filter(m=>allowed.includes(m));
  if(p.order&&!allowed.includes(p.order.metric)){
    const sortErr='当前股票池没有'+metrics[p.order.metric].short+'排序字段。';
    if(!p.messages.some(m=>m.includes('排序字段')))p.messages.push(sortErr);
    p.status='clarify';draftOrder=null;
  }
  if(p.ambiguousFollowUp?.order&&!allowed.includes(p.ambiguousFollowUp.order.metric)){
    const sortErr=(isCN?'A 股档案没有':'当前股票池没有')+metrics[p.ambiguousFollowUp.order.metric].short+'排序字段。';
    if(!p.messages.some(m=>m.includes('排序字段')))p.messages.push(sortErr);
    p.ambiguousFollowUp={...p.ambiguousFollowUp,order:null,orderRejected:true};
    p.status='clarify';draftOrder=null;
  }
  offerFinancialMarket=!!p.canReviewFinancials;
  companyProfitQuery=p.companyProfitQuery??'';
  if(!isCN&&p.ambiguousFollowUp){
    const ambAll=[...p.ambiguousFollowUp.keepAndAdd,...p.ambiguousFollowUp.replaceOnly];
    const ambBad=ambAll.filter(c=>!allowed.includes(c.metric));
    if(ambBad.length){
      p.conditions=p.ambiguousFollowUp.keepAndAdd.filter(c=>allowed.includes(c.metric));
      p.ambiguousFollowUp=null;
      p.messages=p.messages.filter(m=>!m.includes('请确认是在原策略上修改'));
      p.messages.push('台股归档缺少'+[...new Set(ambBad.map(c=>metrics[c.metric].short))].join('、')+'字段。');
      p.status='clarify';
    }
  }
  if(!isCN&&p.conditions.some(c=>!allowed.includes(c.metric))){p.conditions=p.conditions.filter(c=>allowed.includes(c.metric));p.status='clarify';p.messages.push('台股归档缺少对应行情字段。');}
  choiceQueue=(p.choices??[]).map((q,i,all)=>({...q,progress:all.length>1?'待确认（'+(i+1)+'/'+all.length+'）':''}));
  ambiguousFollowUp=p.ambiguousFollowUp?{...p.ambiguousFollowUp,priorRetention}:null;
  profitQuestion=!!p.profitQuestion; growthProposal=p.proposal??null;
  const nonInteractiveMsgs=p.status==='ready'?[]:(p.messages??[]).filter(m=>!m.includes('三态口径下存在冲突')&&!m.includes('请确认是在原策略上修改'));
  otherIssues=nonInteractiveMsgs.length>0;
  otherIssueText=nonInteractiveMsgs.join(' ');
  const single=p.status==='blocked'?null:companyQuestion(parsedText,data.stocks,currency);
  if(single){
    offerFinancialMarket=false;draft=[];growthProposal=null;ambiguousFollowUp=null;choiceQueue=[];profitQuestion=false;otherIssues=false;otherIssueText='';hardBlocked=true;
    if(single.fields){
      pendingMessage=single.fields.map(metric=>companyFieldValue(single.stock,metric)).join('；')+'。';
      refreshBlocking();renderCards();showEvidence(screen([single.stock],[])[0],pendingMessage);
      return;
    }
    if(!single.error && single.generalInquiry){
      const snapshotNotice=single.asksMissingValuation
        ?'当前页面为 '+data.asOf+' 固定历史快照（非实时行情），且 A 股行情归档不含估值或财报字段；已为您展示 '+single.stock.name+' 该日归档行情，不作估值高低或买卖判断。'
        :single.hasRelative
          ?'当前页面为 '+data.asOf+' 固定历史快照（非实时行情）；已为您展示 '+single.stock.name+' 归档原始数据，不提供买卖建议。'
          :'已按 '+data.asOf+' 固定历史快照展示 '+single.stock.name+' 的原始数据，仅供客观核对，不提供买卖建议。';
      const notice=single.needsStabilityCriteria
        ?snapshotNotice+' “稳健”还需要指标和阈值。可以问“'+single.stock.name+'的年化波动率是否低于30%”。'
        :snapshotNotice;
      pendingMessage=notice;
      refreshBlocking();renderCards();
      showEvidence(screen([single.stock],[])[0], notice);
      return;
    }
    const missingNamed=isCN&&/市盈率|估值|市净率|股息率|营收|每股收益|每股盈余|EPS/i.test(parsedText);
    pendingMessage=single.error||('已按 '+data.asOf+' 固定历史快照核对 '+single.stock.name+(single.hasRelative?'（非实时行情）':'')+'。研究股票池时，请输入筛选条件。');
    refreshBlocking();renderCards();
    if(!single.error && !missingNamed && single.rules.every(c=>allowed.includes(c.metric)))showEvidence(screen([single.stock],single.rules)[0]);
    else if(!single.error){pendingMessage='这个市场没有题述字段，不能据此核验个股。';renderCards();}
    return;
  }
  if(confirmedProfitHandoff?.query!==parsedText)confirmedProfitHandoff=null;
  if(p.preserveDraft && hasRun && applied.length){
    draft=applied.map(c=>({...c}));
    draftOrder='keep';
    draftRetainMissing=[...appliedRetainMissing];
    preservedAfterFailedFollowUp=true;
    hardBlocked=true;
    otherIssues=false;
    otherIssueText='';
    pendingMessage=(p.messages||[]).join(' ')+'（已保留下方当前条件卡，可改写追问或直接修改条件卡。）';
    refreshBlocking();
    renderCards();
    return;
  }
  draft=p.conditions.map(c=>confirmedProfitHandoff&&c.metric==='eps'&&c.evidence==='基本每股盈余大于0元'
    ? {...c,source:'confirmed',evidence:'原句「'+confirmedProfitHandoff.original+'」，已选择台股公司盈利口径'}
    : {...c});
  draftRetainMissing=[...new Set([...draftRetainMissing,...draft.filter(c=>c.allowMissing).map(c=>c.metric)])];
  hardBlocked=p.status==='blocked'||(p.status==='clarify'&&!draft.length&&!pendingQuestions()&&!explicitOrder());
  pendingMessage=(p.messages||[]).join(' ') || (choiceQueue.length?'请确认研究口径。':profitQuestion?'请确认“赚钱”的含义。':growthProposal?'需要先确认经营指标。':'中文意图模型已生成草案。建议阈值可修改，请核对后执行。');
  if(confirmedProfitHandoff&&p.status==='ready')pendingMessage='已切换台股，并沿用你确认的公司盈利口径。请核对条件后执行。';
  if(validate(draft)&&draft.length){
    const unresolved=nonInteractiveMsgs.filter(m=>!/冲突|同时要求|没有交集|相互矛盾/.test(m));
    otherIssues=unresolved.length>0;
    otherIssueText=unresolved.join(' ');
  }
  refreshBlocking();
  renderCards();
}
function clearPreservedBlock() {
  if(!preservedAfterFailedFollowUp)return;
  preservedAfterFailedFollowUp=false;hardBlocked=false;otherIssues=false;otherIssueText='';
}
function modified() {
  clearPreservedBlock();
  refreshBlocking('条件已修改，执行筛选后更新结果。');
  syncRun();
}
$('parse').onclick=parse;
$('reset').onclick=()=>{
  clearTimeout(parseTimer);if(!data)return;
  $('query').value='';parsedText='';$('parseState').textContent='已清空';
  draft=[];applied=[];hasRun=false;results=screen(data.stocks,[]);delta=[];previousLabel='';compareCodes=[];
  tab='all';page=0;sortKey='';sortDir=0;draftOrder=null;allowFullPool=false;draftRetainMissing=[];appliedRetainMissing=[];
  choiceQueue=[];ambiguousFollowUp=null;profitQuestion=false;growthProposal=null;offerFinancialMarket=false;companyProfitQuery='';
  otherIssues=false;otherIssueText='';hardBlocked=false;preservedAfterFailedFollowUp=false;
  transferredQuery=null;confirmedProfitHandoff=null;currencyAccepted=false;$('stockSearch').value='';
  pendingMessage=isCN?'已清空条件与结果。请输入收盘价、涨跌幅或波动率条件，或点击下方「＋ 添加条件」。':'已清空条件与结果。请输入市盈率、波动率、营收同比或行业条件，或点击下方「＋ 添加条件」。';
  refreshBlocking();renderCards();renderResults();drawPlot();$('query').focus();
};
$('example').onclick=()=>{exampleIndex=(exampleIndex+1)%examples.length;$('example').textContent=!isCN&&exampleIndex===0?'试试「经营改善」':'换个示例 ⟳';$('query').value=examples[exampleIndex];parse();};
function scheduleParse() {
  clearTimeout(parseTimer);
  syncRun();
  if(composing)return;
  $('parseState').textContent='正在理解输入…';
  parseTimer=setTimeout(parse,450);
}
$('query').oncompositionstart=()=>{composing=true;clearTimeout(parseTimer);};
$('query').oncompositionend=()=>{composing=false;scheduleParse();};
$('query').oninput=scheduleParse;
$('query').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&!composing){e.preventDefault();parse();}};
$('addRule').onclick=()=>{
  if(draft.length>=8){pendingMessage='最多同时检查 8 个条件。';syncRun();return;}
  clearPreservedBlock();
  allowFullPool=false;
  draft.push({metric:isCN?'vol':'pe',op:'lte',value:isCN?30:25,source:'manual'});
  refreshBlocking('条件已修改，执行筛选后更新结果。');
  renderCards();
};
function replaceThreshold(i,value,why) {
  clearPreservedBlock();
  draft[i]={...draft[i],value,source:'manual',evidence:why};
  refreshBlocking('条件已修改，执行筛选后更新结果。');renderCards();
}
$('cards').onclick=e=>{
  const rank=e.target.closest('[data-rank]');
  if(rank){replaceThreshold(Number(rank.dataset.rank),Number(rank.dataset.value),rank.textContent);return;}
  const b=e.target.closest('[data-remove]');
  if(b){
    clearPreservedBlock();
    draft.splice(Number(b.dataset.remove),1);
    refreshBlocking('已删除条件，请核对草案后执行。');
    renderCards();
  }
};
$('preview').onclick=e=>{
  const b=e.target.closest('[data-relax]');
  if(b)replaceThreshold(Number(b.dataset.relax),Number(b.dataset.value),'距当前条件最近的入选边界');
};
$('cards').addEventListener('input',e=>{
  const el=e.target,f=el.dataset.field;if(!f)return;const c=draft[+el.dataset.i];
  const prevMetric=c.metric;
  c[f]=f==='value'?(el.value===''?NaN:Number(el.value)):el.value;
  if(f==='metric'&&c.metric!==prevMetric){
    if(c.allowMissing&&!draft.some(r=>r.metric===prevMetric))draftRetainMissing=draftRetainMissing.filter(m=>m!==prevMetric);
    delete c.allowMissing;
    refreshBlocking('条件已修改，执行筛选后更新结果。');
  }
  if(f==='metric'&&c.metric==='industry'){c.op='eq';c.value=17;}else if(f==='metric'&&c.op==='neq'){c.op='lte';}
  c.source='manual';c.evidence='';
  el.closest('.card').querySelector('.badge').textContent=c.allowMissing?'已确认·缺数放行':'手动条件';
  el.closest('.card').querySelector('small').textContent=metrics[c.metric].definition;
  modified();if(f==='metric')renderCards();
});
$('run').onclick=()=>{
  if($('run').disabled)return;
  const ord=explicitOrder();
  if(draftOrder===null){sortKey='';sortDir=0;}
  else if(ord){sortKey=ord.metric;sortDir=ord.dir;}
  if(sortKey&&!allowed.includes(sortKey)){sortKey='';sortDir=0;}
  const next=screen(data.stocks,draft);delta=hasRun?difference(results,next):[];
  previousLabel=hasRun?(applied.map(describe).join('，')||'全池'):'';
  applied=draft.map(c=>({...c}));appliedRetainMissing=[...draftRetainMissing];results=next;hasRun=true;tab='pass';page=0;$('stockSearch').value='';
  if(!draft.length)allowFullPool=true;
  draftOrder='keep';
  pendingMessage='条件已执行。修改阈值再执行，可查看哪些股票进出。';syncRun();renderResults();drawPlot();
  $('resultTitle').scrollIntoView({block:'start',behavior:'instant'});
};
function renderResults() {
  const noCloseCount=isCN?results.filter(r=>!Number.isFinite(r.stock.close)).length:0;
  const labels=hasRun?{pass:'入选',fail:'排除',unknown:'待核验',all:'全部'}:isCN&&noCloseCount?{all:'全部',nodata:'无收盘价'}:{all:'全部'};
  $('resultTitle').textContent=hasRun?'筛选结果':'股票池';
  $('save').hidden=!hasRun||!applied.length;
  $('monitor').hidden=!hasRun||!applied.length;
  $('exportCsv').hidden=!hasRun;
  $('continueRule').hidden=!hasRun||!applied.length;
  const retainedSummary=hasRun?missingNote(results,appliedRetainMissing,applied):'';
  const formatAppliedSummary=rules=>{
    const eqInds=[...new Set(rules.filter(c=>c.metric==='industry'&&c.op==='eq').map(c=>c.value))];
    if(eqInds.length<=1)return rules.map(describe).join('  且  ')||'全池';
    const parts=['行业属于（'+eqInds.map(v=>industries[v]).join(' / ')+'）',...rules.filter(c=>!(c.metric==='industry'&&c.op==='eq')).map(describe)];
    return parts.join('  且  ');
  };
  const poolIntro=isCN&&noCloseCount?'当前展示完整 A 股归档 '+results.length.toLocaleString('zh-CN')+' 个代码（'+(results.length-noCloseCount).toLocaleString('zh-CN')+' 只有 '+data.asOf+' 收盘行情，'+noCloseCount+' 只无收盘价已置后）。确认条件并执行后，可查看每只股票的入选或排除原因。':'当前展示完整股票池。确认条件并执行后，可查看每只股票的入选或排除原因。';
  $('summary').textContent=hasRun?'已执行 · '+formatAppliedSummary(applied)+(sortKey?' · '+orderLabel({metric:sortKey,dir:sortDir}):'')+(retainedSummary?' · '+retainedSummary:''):poolIntro;
  $('diff').innerHTML=previousLabel?(delta.length?'<details class="delta"><summary>较上次新增 '+delta.filter(d=>d.kind==='added').length+' 只，移出 '+delta.filter(d=>d.kind==='removed').length+' 只</summary><small>上次条件：'+esc(previousLabel)+'</small><ul>'+delta.map(d=>'<li>'+esc(d.current.stock.name)+' · '+(d.kind==='added'?'新增，上次':'移出，本次')+'未通过的依据：'+esc((d.kind==='added'?d.past:d.current).checks.filter(c=>c.state!=='pass').map(checkLine).join('；'))+'</li>').join('')+'</ul></details>':'<div class="delta">与上次相比，入选名单无变化。</div>'):'';
  $('tabs').innerHTML=Object.entries(labels).map(([k,v])=>'<button data-tab="'+k+'" aria-pressed="'+(k===tab)+'">'+v+' '+(k==='all'?results.length:k==='nodata'?noCloseCount:results.filter(r=>r.state===k).length)+'</button>').join('');
  const term=$('stockSearch').value.trim().toLowerCase();
  const list=results.filter(r=>(tab==='all'||(tab==='nodata'?!Number.isFinite(r.stock.close):r.state===tab))&&[r.stock.code,r.stock.name,r.stock.officialName].some(x=>x?.toLowerCase().includes(term)));
  if(sortKey&&sortDir){
    const field=sortKey;
    list.sort((a,b)=>{
      const av=a.stock[field], bv=b.stock[field];
      const af=Number.isFinite(av), bf=Number.isFinite(bv);
      if(af!==bf)return af?-1:1;
      if(!af)return 0;
      return sortDir*(bv-av);
    });
  }else if(isCN){
    list.sort((a,b)=>(Number(Number.isFinite(b.stock.close))-Number(Number.isFinite(a.stock.close)))||(exchangeRank[a.stock.exchange]-exchangeRank[b.stock.exchange])||a.stock.code.localeCompare(b.stock.code));
  }
  currentList=list;
  for(const btn of document.querySelectorAll('.sort-btn')){
    btn.dataset.dir=columnMetric(btn.dataset.sort)===sortKey?(sortDir===1?'desc':sortDir===-1?'asc':''):'';
  }
  const totalPages=Math.ceil(list.length/pageSize);
  page=Math.min(page,Math.max(0,totalPages-1));
  $('pageTotal').textContent=String(totalPages);
  $('pageNumber').value=totalPages?String(page+1):'';
  $('pageNumber').max=String(Math.max(1,totalPages));
  $('pageNumber').disabled=$('jumpPage').disabled=totalPages<=1;
  const visible=list.slice(page*pageSize,(page+1)*pageSize);
  if(!visible.some(r=>r.stock.code===focusedCode))focusedCode=visible[0]?.stock.code??'';
  $('prevPage').disabled=!page;$('nextPage').disabled=(page+1)*pageSize>=list.length;
  $('rows').innerHTML=visible.length?visible.map(({stock:s,state,checks})=>{
    const issue=checks.find(c=>c.state==='fail')||checks.find(c=>c.state==='unknown');
    const desc=!hasRun?'查看原始数据':!checks.length?'全池排序':issue?metrics[issue.metric].short+' · '+stateText[issue.state]:checks.length+' 项全部符合';
    const noWindowPrices=isCN&&Array.isArray(s.closes)&&s.closes.every(p=>!Number.isFinite(p.close));
    const colAVal=isCN?cellSignedPercent(s.dayReturn):cellNum(s.pe);
    const colACls=isCN?changeClass(s.dayReturn):'';
    const colBVal=isCN?cellSignedPercent(s.periodReturn):cellSignedPercent(s.growth);
    const colBCls=isCN?changeClass(s.periodReturn):changeClass(s.growth);
    const middleCells=noWindowPrices
      ?'<td colspan="5" class="missing-row">本期 21 个交易日均无有效收盘价</td>'
      :'<td class="num">'+cellNum(s.close)+'</td><td class="num'+colACls+'">'+colAVal+'</td><td class="num">'+cellPercent(s.vol)+'</td><td class="num'+colBCls+'">'+colBVal+'</td><td>'+spark(s,84,25,na)+'</td>';
    return '<tr data-focus="'+esc(s.code)+'" class="'+(focusedCode===s.code?'focused':'')+'"><td><input type="checkbox" aria-label="对比'+esc(s.name)+'" data-compare="'+esc(s.code)+'" '+(compareCodes.includes(s.code)?'checked':compareCodes.length>=maxCompare?'disabled':'')+'></td><td><button class="stock-name" data-stock="'+esc(s.code)+'">'+esc(s.name)+'</button><span class="code">'+esc(s.code)+'</span></td>'+middleCells+'<td><button class="detail" data-detail="'+esc(s.code)+'">'+esc(desc)+' ›</button></td></tr>';
  }).join(''):'<tr><td colspan="8" class="empty">'+(term?'当前分类没有匹配的名称或代码。':tab==='pass'?'没有股票同时满足这些条件。可查看「排除」的依据，或放宽阈值后再执行。':tab==='unknown'?'本次没有因证据不足而待核验的股票。':'此类别没有样本。')+'</td></tr>';
  $('rowCount').textContent=(list.length?(page*pageSize+1)+'–'+Math.min(list.length,(page+1)*pageSize):'0')+' / '+list.length+' 只';
  renderInspector(visible.find(r=>r.stock.code===focusedCode));
  $('compare').textContent='并排比较（'+compareCodes.length+'/'+maxCompare+'）';$('compare').disabled=compareCodes.length<2;
}
$('tabs').onclick=e=>{const b=e.target.closest('[data-tab]');if(b){tab=b.dataset.tab;page=0;renderResults();}};
document.querySelector('thead').onclick=e=>{
  const b=e.target.closest('.sort-btn');if(!b)return;
  const k=columnMetric(b.dataset.sort);
  if(sortKey!==k){sortKey=k;sortDir=1;}
  else if(sortDir===1){sortDir=-1;}
  else{sortKey='';sortDir=0;}
  page=0;renderResults();
};
$('stockSearch').oninput=()=>{page=0;renderResults();};
$('pagination').onsubmit=e=>{
  e.preventDefault();
  const input=$('pageNumber');
  if(input.disabled||!input.reportValidity())return;
  page=input.valueAsNumber-1;
  renderResults();
};
$('pageNumber').onfocus=e=>e.target.select();
$('prevPage').onclick=()=>{if(page>0)page--;renderResults();};
$('nextPage').onclick=()=>{page++;renderResults();};
$('continueRule').onclick=()=>{
  const numeric=applied.filter(c=>c.metric!=='industry');
  const priority=c=>(c.metric==='vol'?0:2)+(['lt','lte'].includes(c.op)?0:1);
  const candidates=numeric.sort((a,b)=>priority(a)-priority(b)).map(c=>{
    const bound=['lt','lte'].includes(c.op)?'上限':['gt','gte'].includes(c.op)?'下限':'';
    const target=Number((c.value+(c.metric==='vol'?20:5)).toFixed(2));
    return metrics[c.metric].short+bound+'调整到'+target+metrics[c.metric].unit+'，其他条件不变';
  });
  if(!numeric.length)candidates.push('加上市盈率低于25倍');
  const example=candidates.find(q=>parseFollowUp(q,applied,currency)?.status==='ready');
  if(!example){
    pendingMessage='有多条边界无法用一句话唯一指定，请在条件卡中选择要修改的阈值。';
    syncRun();$('cards').querySelector('input,select')?.focus();return;
  }
  $('query').value=example;
  parse();$('query').scrollIntoView({block:'center'});$('query').focus();$('query').select();
};
$('rows').onchange=e=>{const code=e.target.dataset.compare;if(!code)return;compareCodes=e.target.checked?[...compareCodes,code].slice(0,maxCompare):compareCodes.filter(c=>c!==code);renderResults();};
function seriesTable(s){
  if(!Array.isArray(s.closes))return '';
  return '<details><summary>核对 '+s.closes.length+' 个交易日的收盘价</summary><table><thead><tr><th>交易日</th><th>收盘价（'+currency+'）</th></tr></thead><tbody>'+s.closes.map(p=>'<tr><td>'+esc(p.date)+'</td><td>'+num(p.close)+'</td></tr>').join('')+'</tbody></table></details>';
}
function revenueEvidence(stock) {
  const r=stock.revenue;
  const source=sourceLink('https://data.gov.tw/dataset/18420','数据集与授权');
  const snapshot='<a href="./data/listed-revenue.json" target="_blank" rel="noopener">查看归档字段 ↗</a>';
  if(!r)return '<h3>月营收依据</h3><p>当期汇总表未收录该代码的月营收记录。</p><p>'+snapshot+' · '+source+'</p>';
  const money=n=>Number.isFinite(n)?n.toLocaleString('zh-CN')+' 千新台币':'缺失';
  const note=r.note?'<p>公司披露备注：'+esc(r.note)+'</p>':'';
  if(stock.growth===null){
    const reason=Number.isFinite(r.previous)&&r.previous<0
      ?'上年同月营业收入为负（'+money(r.previous)+'），常规同比公式分母为负且缺乏财务可比性'+(Number.isFinite(r.reported)?'（交易所原表列示 '+num(r.reported)+'%，不直接参与数值筛选）':'')+'，本工具按缺数（待核验）处理。'
      :r.previous===0
        ?'上年同月营业收入为 0，分母为零无法计算同比增幅，本工具按缺数（待核验）处理。'
        :'当月或上年同月营业收入缺失，无法复算同比。';
    return '<h3>'+esc(data.revenuePeriod)+' 月营收同比 · 按缺数处理</h3><p>'+esc(data.revenuePeriod)+' 营业收入 '+money(r.current)+'，上年同月 '+money(r.previous)+'。'+reason+'出表日期为 '+esc(data.revenueTableDate)+'。</p>'+note+'<p>'+snapshot+' · '+source+'</p>';
  }
  return '<h3>'+esc(data.revenuePeriod)+' 营收同比 '+num(stock.growth)+'%</h3><p>'+esc(data.revenuePeriod)+' 营业收入 '+money(r.current)+'，上年同月 '+money(r.previous)+'。以两期差额除以上年同月收入计算。出表日期为 '+esc(data.revenueTableDate)+'。</p>'+note+'<p>'+snapshot+' · '+source+'</p>';
}
function spark(s,width,height,fallback='缺数据') {
  const path=priceLine(s.closes,width,height);
  return path?'<svg viewBox="0 0 '+width+' '+height+'" width="'+width+'" height="'+height+'" role="img" aria-label="21 个交易日的来源收盘价走势"><path d="'+path+'" fill="none" stroke="#2852bd" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>':fallback;
}
function renderInspector(row) {
  const el=$('inspector');
  if(!row){el.hidden=true;el.innerHTML='';return;}
  el.hidden=false;
  const s=row.stock;
  const noWindowPrices=isCN&&Array.isArray(s.closes)&&s.closes.every(p=>!Number.isFinite(p.close));
  const chartBlock=noWindowPrices
    ?'<p class="na-block">本期 21 个交易日（'+esc(data.timeframe.start)+' 至 '+esc(data.asOf)+'）均无有效收盘价，无法绘制走势图。</p>'
    :'<strong class="quote">'+num(s.close)+' <small>'+currency+'</small></strong>'+spark(s,430,85)+'<div class="axis"><span>'+esc(data.timeframe.start)+'</span><span>'+esc(data.asOf)+'</span></div>';
  el.innerHTML='<div class="section-head"><h2>'+esc(s.name)+' <small>'+esc(s.code)+'</small></h2><button class="link" id="inspectSource">查看原始数据 ↗</button></div>'+
    '<div class="inspect-grid"><div><h3>收盘走势</h3>'+chartBlock+'</div>'+
    '<div><h3>'+(hasRun?'逐项筛选依据':(isCN?'历史行情':'财报与行情'))+'</h3>'+
    (hasRun?row.checks.map(c=>'<p><b>'+stateText[c.state]+'</b> '+esc(checkLine(c))+'</p>').join(''):
    (isCN?'<p>当日涨跌幅　'+signedPercent(s.dayReturn)+'</p>':'<p>基本每股盈余　'+num(s.eps)+' 元</p>')+'<p>20 日涨跌幅　'+signedPercent(s.periodReturn)+'</p>')+'</div></div>';
  $('inspectSource').onclick=()=>showEvidence(row);
}
$('rows').onclick=e=>{
  const selected=e.target.closest('[data-focus]');
  if(selected && !e.target.closest('input')){focusedCode=selected.dataset.focus;for(const r of $('rows').rows)r.classList.toggle('focused',r.dataset.focus===focusedCode);renderInspector(results.find(r=>r.stock.code===focusedCode));}
  const b=e.target.closest('[data-detail]');if(b)showEvidence(results.find(row=>row.stock.code===b.dataset.detail));
};
function ashareAttribution(){
  return '<p>'+data.stocks.length.toLocaleString('zh-CN')+' 只 A 股取自 5,385 个来源代码，已排除九号公司存托凭证（689009）。来源为 Li Xuebo 发布的 A 股日价格数据集 v1。行情窗口 '+esc(data.timeframe.start)+' 至 '+esc(data.asOf)+'，保留缺少收盘记录的代码。本档案的范围不等同于当前全部上市公司。</p>'+
    '<p>源字段 close 为当日收盘，previous_close 为来源提供的当日前收。20 日价格涨跌幅按期末与期初收盘价之比计算；年化波动率按 20 个相邻收盘简单收益率的样本标准差 × √252。未另行复权，拆并股与分红可能影响结果。历史表现不代表未来收益。</p>'+
    '<p>名称按代码关联巨潮资讯公司目录（查询日 '+esc(data.namesRetrieved)+'，晚于行情快照日 '+esc(data.asOf)+'），用于代码检索；未匹配时显示代码。'+esc(data.asOf)+' 之后发生的更名或 ST/*ST 风险警示变化可能反映在该目录简称中，因此简称不作为 '+esc(data.asOf)+' 当日的历史 ST 状态依据。价格数据集未提供估值或财报。</p>'+
    '<p>'+sourceLink(archiveSource,'原始数据与作者')+' · '+sourceLink('https://creativecommons.org/licenses/by/4.0/','CC BY 4.0')+' · <a href="./data/ashare.json" target="_blank" rel="noopener">本次窗口与字段归档 ↗</a></p>';
}
function showAShareEvidence(r, notice=''){
  const s=r.stock;
  const noticeHtml=notice?'<div class="evidence unknown">'+esc(notice)+'</div>':'';
  openModal(s.name+' · '+s.sourceCode,noticeHtml+'<p>行情日期 '+esc(data.asOf)+' · 人民币／股 · 原表标识 '+esc(s.sourceCode)+'</p>'+
    '<dl><dt>收盘价 / 当日前收</dt><dd>'+num(s.close)+' / '+num(s.previousClose)+' CNY</dd><dt>当日涨跌幅</dt><dd>'+signedPercent(s.dayReturn)+'</dd><dt>20 日价格涨跌幅</dt><dd>'+signedPercent(s.periodReturn)+'</dd><dt>20 日年化波动率</dt><dd>'+percent(s.vol)+'</dd></dl>'+
    '<h3>逐项核验</h3>'+(r.checks.length?r.checks.map(c=>'<p><b>'+stateText[c.state]+'</b> · '+esc(checkLine(c))+'</p>').join(''):'<p>查看行情依据，执行筛选后可逐项核对规则。</p>')+
    seriesTable(s)+ashareAttribution()+(fuyaoAvailable?'<button id="fuyaoCheck" class="outline">从扶摇读取此股最新行情</button><p id="fuyaoResult" role="status"></p>':''));
  if(!fuyaoAvailable)return;
  const b=$('fuyaoCheck'),target=$('fuyaoResult');
  b.onclick=async()=>{
    b.disabled=true;target.textContent='正在查询扶摇…';
    try{
      const res=await fetch('./api/fuyao/quote?code='+encodeURIComponent(s.code+'.'+s.exchange),{method:'POST',headers:{'X-Research-Request':'1'},cache:'no-store'});
      const q=await res.json();if(!res.ok)throw Error(q.error||'服务不可用');
      target.textContent='扶摇最新成交 '+num(q.last_price)+' CNY · '+new Date(q.timestamp).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})+'（上海）。历史筛选仍按 '+data.asOf+' 计算。';
    }catch(error){target.textContent='本次扶摇查询失败：'+error.message;}
    finally{b.disabled=false;}
  };
}
function companyFieldValue(stock,metric){
  const field=metrics[metric];
  if(!allowed.includes(metric))return field.short+'：当前市场归档缺少此字段';
  let period=data.asOf;
  if(metric==='growth')period=data.revenuePeriod+'，对比上年同月';
  if(metric==='divYield')period+='，股利年度 '+(stock.dividendYear??'缺失');
  if(metric==='eps')period=data.earningsPeriod;
  if(metric==='vol'||metric==='periodReturn')period=data.timeframe.start+' 至 '+data.asOf;
  const unit=field.unit==='元'?currency:field.unit;
  const value=usableValue(metric,stock[metric])?num(stock[metric])+unit:'缺数据';
  return field.short+' '+value+'（'+period+'）';
}
function showEvidence(r, notice=''){
  const s=r.stock;
  if(isCN){showAShareEvidence(r, notice);return;}
  const noticeHtml=notice?'<div class="evidence unknown">'+esc(notice)+'</div>':'';
  openModal(s.name+' · '+s.code,noticeHtml+'<p>'+esc(s.sector)+' · '+esc(data.asOf)+' 收盘 · '+esc(data.market)+'</p><dl><dt>市盈率</dt><dd>'+num(s.pe)+(s.pe==null?'':' 倍')+'</dd><dt>年化波动率</dt><dd>'+num(s.vol)+(s.vol==null?'':'%')+'</dd><dt>收盘价</dt><dd>'+num(s.close)+' TWD</dd></dl><h3>已披露盈利与历史涨跌</h3><p>2026 年第三季财报汇总表的基本每股盈余：'+num(s.eps)+' 元／股。交易所原始字段「基本每股盈餘(元)」为 '+esc(s.rawEps??'缺失')+'，出表日为 2026-11-28。'+sourceLink(data.urls.eps,'滚动报表')+' · <a href="./data/listed.json" target="_blank" rel="noopener">本次归档</a></p><p>20 日价格涨跌幅 '+signedPercent(s.periodReturn)+'，起点 '+num(s.closes[0].close)+'、终点 '+num(s.close)+' 新台币。不含现金分红及费用。</p>'+revenueEvidence(s)+'<h3>逐项核验</h3>'+(r.checks.length?r.checks.map(c=>'<div class="evidence '+c.state+'"><b>'+stateText[c.state]+'</b> · '+esc(checkLine(c))+'</div>').join(''):'<p>尚未执行筛选。</p>')+'<h3>数据证据</h3><p>交易所原始本益比字段：'+esc(s.rawPe??'缺失')+'，估值参考财报年度／季为 '+esc(s.fiscalQuarter??'缺失')+'（交易所民国年）。'+(s.pe===null?'本日没有有效正本益比，无法据此判断估值。':'')+' 市净率原值 '+esc(s.rawPb??'缺失')+' 倍；历史股息率原值 '+esc(s.rawYield??'缺失')+'%，股利年度 '+esc(s.dividendYear??'缺失')+'。行业代码 '+esc(s.industry)+'（'+esc(industries[s.industry])+'）。波动率以未舍入数值比较（'+(s.vol==null?'缺失':esc(String(s.vol))+'%')+'）。</p>'+seriesTable(s)+'<p>'+[sourceLink(s.valuationUrl,'本益比原始记录'),...(s.sourceUrls||[s.sourceUrl]).map((url,i)=>sourceLink(url,'收盘记录 '+(i+1)))].join(' · ')+'</p><button class="outline" id="verifySource">向交易所核验当日估值字段</button><p id="verification" role="status"></p>');
  const button=$('verifySource'),status=$('verification');
  button.onclick=async()=>{
    button.disabled=true;status.textContent='正在读取 '+data.asOf+' 的交易所全市场原表…';
    try{
      const result=await verifyValuation(s,data.asOf);
      status.textContent=result.differences.length?'存在差异：'+result.differences.join('、')+'。本次筛选保留归档值。':'已核对 '+result.date+' 原表。本益比、市净率、股息率和参考财报季度四个字段与归档一致。';
    }catch(error){status.textContent='本次联网核验未完成（'+error.message+'）。页面展示的是标注日期的归档数据。';}
    finally{button.disabled=false;}
  };
};
function savedDescription(rules, retainMissing) {
  const preferences=retainMissing.filter(m=>allowed.includes(m)&&!rules.some(c=>c.metric===m&&c.allowMissing));
  return [...rules.map(describe),...preferences.map(m=>metrics[m].short+'缺失的也要保留')].join('，');
}
function restoreRulesToDraft({rules, name:label, snapshot, order, retainMissing}) {
  draftOrder=order&&allowed.includes(order.metric)&&[1,-1].includes(order.dir)?{metric:order.metric,dir:order.dir}:null;
  allowFullPool=false;hardBlocked=false;preservedAfterFailedFollowUp=false;otherIssues=false;otherIssueText='';
  draftRetainMissing=retainMissing.filter(m=>allowed.includes(m));ambiguousFollowUp=null;
  transferredQuery=null;confirmedProfitHandoff=null;currencyAccepted=false;
  draft=rules.map(c=>({...c,source:c.allowMissing?'confirmed':'manual',evidence:label}));
  parsedText=[savedDescription(rules,draftRetainMissing)].concat(draftOrder?[metrics[draftOrder.metric].short+(draftOrder.dir===-1?'升序':'降序')]:[]).join('，');$('query').value=parsedText;
  blocking=false;offerFinancialMarket=false;growthProposal=null;choiceQueue=[];profitQuestion=false;needsAcknowledgment=false;
  pendingMessage='已载入「'+label+'」；保存时的快照为 '+snapshot+(draftOrder?'':'，默认顺序')+'，本次将按 '+data.researchAsOf+' 的研究快照执行。';
  refreshBlocking();$('modal').close();renderCards();$('cards').scrollIntoView({block:'center'});
}
function shelf(message=''){
  let entries;
  try{entries=readStrategies(localStorage).filter(s=>(s.market??'tw')===market);}
  catch{openModal('我的策略','<p>浏览器未开放本地存储。你仍然可以在本页筛选和比较股票。</p>','策略管理');return;}
  const cards=entries.map((s,i)=>'<article class="saved"><strong>'+esc(s.name)+'</strong><p>'+esc(savedDescription(s.rules,s.retainMissing))+(s.order?' · '+esc(orderLabel(s.order)):' · 默认顺序')+'</p><small>保存时的快照 '+esc(s.snapshot)+'</small><div class="saved-actions"><button class="outline" data-restore="'+i+'">载入草案</button><button class="link danger" data-delete-strategy="'+i+'">删除</button></div></article>').join('');
  openModal('我的策略','<p>'+esc(message||'载入已保存的策略，可以继续调整条件和缺数口径。')+'</p>'+(cards||'<p>还没有保存的策略。执行一次筛选后，在结果旁点击「保存策略」。</p>'),'策略管理');
  for(const b of $('modalBody').querySelectorAll('[data-restore]')){
    b.onclick=()=>{
      const s=entries[Number(b.dataset.restore)];
      restoreRulesToDraft(s);
    };
  }
  for(const b of $('modalBody').querySelectorAll('[data-delete-strategy]')){
    b.onclick=()=>{
      const s=entries[Number(b.dataset.deleteStrategy)];
      try{removeStrategy(localStorage,s.key);shelf('已删除策略「'+s.name+'」。');}
      catch{shelf('本地存储不可用，未能删除策略。');}
    };
  }
}
$('library').onclick=()=>{if(data)shelf();else openModal('我的策略','<p>请先加载股票快照。</p>','策略管理');};
$('save').onclick=()=>{
  if(!hasRun)return;
  openModal('保存已执行策略','<p>'+esc(savedDescription(applied,appliedRetainMissing))+(sortKey?' · '+esc(orderLabel({metric:sortKey,dir:sortDir})):' · 默认顺序')+'</p><form id="saveForm"><label for="strategyName">策略名称</label><input required maxlength="60" id="strategyName" placeholder="'+(isCN?'例如：低波动正收益':'例如：低估值与低波动')+'"><p class="note">将本次已执行的条件保存在此浏览器。</p><button class="primary">保存到我的策略</button><p id="saveError" role="alert"></p></form>','策略管理');
  $('strategyName').focus();
  $('saveForm').onsubmit=e=>{
    e.preventDefault();
    try{storeStrategy(localStorage,$('strategyName').value,data.researchAsOf,applied,undefined,market,sortKey?{metric:sortKey,dir:sortDir}:null,appliedRetainMissing);shelf('策略已保存，可在本浏览器再次载入。');}
    catch(error){$('saveError').textContent=error.name==='Error'?error.message:'本地存储不可用，保存未完成。';}
  };
};
const triggerLabels={membership:'名单进出变动',entered:'仅监控新入选',exited:'仅监控移出名单'};
function monitorShelf(message=''){
  let entries;
  try{entries=readMonitors(localStorage).filter(m=>(m.market??'tw')===market);}
  catch{openModal('监控任务','<p>浏览器未开放本地存储，无法读取或保存监控任务。</p>','监控任务');return;}
  const cards=entries.map((m,i)=>'<article class="saved"><div class="saved-head"><strong>'+esc(m.name)+'</strong><span class="badge-inline">'+esc(triggerLabels[m.trigger]||m.trigger)+'</span></div><p>'+esc(savedDescription(m.rules,m.retainMissing))+'</p><small>基线快照 '+esc(m.snapshot)+' · 基线入选 '+m.baselineCount+' 只</small><div class="saved-actions"><button class="outline" data-check-monitor="'+i+'">复核变动</button><button class="outline" data-restore-monitor="'+i+'">载入草案</button><button class="link danger" data-delete-monitor="'+i+'">删除</button></div><div class="monitor-check" data-check-out="'+i+'" role="status"></div></article>').join('');
  openModal('监控任务','<p>'+esc(message||'监控任务保存在当前浏览器，记录筛选规则与基线入选名单。因公开演示采用固定历史快照，本页不发送后台实时推送；更新快照后可点击「复核变动」核对新进与移出标的。')+'</p>'+(cards||'<p>还没有监控任务。执行一次筛选后，在结果旁点击「转为监控」。</p>'),'监控任务');
  for(const b of $('modalBody').querySelectorAll('[data-check-monitor]')){
    b.onclick=()=>{
      const idx=Number(b.dataset.checkMonitor), m=entries[idx];
      const out=$('modalBody').querySelector('[data-check-out="'+idx+'"]');
      const res=checkMonitor(m, data.stocks, data.researchAsOf);
      out.dataset.triggered=String(res.triggered);
      const head='复核完成（当前快照 '+res.currentSnapshot+(res.snapshotChanged?'，快照已更新':'，与基线同日快照')+'）：基线 '+res.baselineCount+' 只 → 当前 '+res.currentCount+' 只，新进 '+res.entered.length+' 只，移出 '+res.exited.length+' 只。';
      const detail=[];
      if(res.entered.length)detail.push('新进：'+res.entered.slice(0,6).map(x=>x.name+' '+x.code).join('、')+(res.entered.length>6?' 等 '+res.entered.length+' 只':''));
      if(res.exited.length)detail.push('移出：'+res.exited.slice(0,6).map(x=>x.name+' '+x.code).join('、')+(res.exited.length>6?' 等 '+res.exited.length+' 只':''));
      if(!detail.length)detail.push('相对基线名单无变化。数据快照更新后可再次点击复核。');
      out.textContent=head+' '+detail.join('；');
    };
  }
  for(const b of $('modalBody').querySelectorAll('[data-restore-monitor]')){
    b.onclick=()=>{
      const m=entries[Number(b.dataset.restoreMonitor)];
      restoreRulesToDraft(m);
    };
  }
  for(const b of $('modalBody').querySelectorAll('[data-delete-monitor]')){
    b.onclick=()=>{
      const m=entries[Number(b.dataset.deleteMonitor)];
      try{removeMonitor(localStorage,m.key);monitorShelf('已删除监控任务「'+m.name+'」。');}
      catch{monitorShelf('本地存储不可用，未能删除监控任务。');}
    };
  }
}
$('monitors').onclick=()=>{if(data)monitorShelf();else openModal('监控任务','<p>请先加载股票快照。</p>','监控任务');};
$('monitor').onclick=()=>{
  if(!hasRun)return;
  const passCodes=results.filter(r=>r.state==='pass').map(r=>r.stock.code);
  const suggestedName=applied.map(describe).join(' / ').slice(0,40);
  openModal('转为监控任务','<p>'+esc(savedDescription(applied,appliedRetainMissing))+'</p><p class="note">基线快照 '+esc(data.researchAsOf)+' · 当前入选 '+passCodes.length+' 只</p><form id="monitorForm"><label for="monitorName">任务名称</label><input required maxlength="60" id="monitorName" value="'+esc(suggestedName)+'"><label for="monitorTrigger">触发口径</label><select id="monitorTrigger"><option value="membership">名单进出变动（新进或移出均提示）</option><option value="entered">仅监控新入选标的</option><option value="exited">仅监控移出名单标的</option></select><p class="note">仅保存在当前浏览器，用于后续快照比对，不发送后台实时推送。</p><button class="primary">创建监控任务</button><p id="monitorError" role="alert"></p></form>','监控任务');
  $('monitorName').focus();$('monitorName').select();
  $('monitorForm').onsubmit=e=>{
    e.preventDefault();
    try{
      storeMonitor(localStorage,$('monitorName').value,data.researchAsOf,applied,passCodes,{market,trigger:$('monitorTrigger').value,retainMissing:appliedRetainMissing});
      monitorShelf('监控任务已创建，可随时点击「复核变动」核对新进与移出标的。');
    }catch(error){$('monitorError').textContent=error.name==='Error'?error.message:'本地存储不可用，创建未完成。';}
  };
};
$('exportCsv').onclick=()=>{
  if(!hasRun||!data)return;
  clearTimeout(exportTimer);
  if(!currentList.length){
    $('exportCsv').textContent='当前列表为空';
    exportTimer=setTimeout(()=>{$('exportCsv').textContent='导出 CSV';},2000);
    return;
  }
  const csv=buildCsv(currentList,{market,asOf:data.asOf,researchAsOf:data.researchAsOf});
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');
  a.href=url;a.download='hengscreen-'+market+'-'+tab+'-'+data.asOf+'.csv';
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  $('exportCsv').textContent='已导出 '+currentList.length+' 只';
  exportTimer=setTimeout(()=>{$('exportCsv').textContent='导出 CSV';},2500);
};
$('compare').onclick=()=>{
  const selected=compareCodes.map(code=>results.find(r=>r.stock.code===code)).filter(Boolean);
  if(selected.length<2)return;
  const row=(name,fn)=>'<tr><th>'+esc(name)+'</th>'+selected.map(r=>'<td>'+esc(fn(r))+'</td>').join('')+'</tr>';
  openModal('股票并排比较','<p>行情 '+esc(data.asOf)+(isCN?' · A 股':' · 财报表 '+esc(data.researchAsOf))+'</p><div class="table-wrap"><table><thead><tr><th>指标</th>'+selected.map(r=>'<th>'+esc(r.stock.name)+' '+esc(r.stock.code)+'</th>').join('')+'</tr></thead><tbody>'+(isCN?row('当日涨跌幅',r=>signedPercent(r.stock.dayReturn))+row('20 日涨跌幅',r=>signedPercent(r.stock.periodReturn))+row('年化波动率',r=>percent(r.stock.vol))+row('收盘价（CNY）',r=>num(r.stock.close)):row('市盈率（倍）',r=>num(r.stock.pe))+row('年化波动率（%）',r=>num(r.stock.vol))+row('交易所行业',r=>industries[r.stock.industry])+row('市净率（倍）',r=>num(r.stock.pb))+row('股息率（%）',r=>num(r.stock.divYield))+row('三季报基本每股盈余（元）',r=>num(r.stock.eps))+row('20 日涨跌幅',r=>signedPercent(r.stock.periodReturn))+row('10 月营收同比',r=>signedPercent(r.stock.growth))+row('收盘价（TWD）',r=>num(r.stock.close)))+applied.map((c,i)=>row(describe(c),r=>stateText[r.checks[i].state])).join('')+'</tbody></table></div><p class="note">所选 '+selected.length+' 只股票共用同一组筛选规则。数值差异仅用于比较。</p><button class="outline" id="clearCompare">清空对比选择</button>','股票对比');
  $('clearCompare').onclick=()=>{compareCodes=[];renderResults();$('modal').close();};
};
if(isCN&&['127.0.0.1','localhost'].includes(location.hostname)){
  fetch('./api/fuyao/status').then(r=>r.ok?r.json():null).then(x=>{fuyaoAvailable=x?.enabled===true;if(fuyaoAvailable){const b=document.createElement('button');b.className='link';b.textContent='打开扶摇 A 股行情筛选';b.onclick=()=>{if(data)openFuyaoScanner(openModal,new Map(data.stocks.map(s=>[s.code,s.name])));};$('scopeDates').after(b);}}).catch(()=>{});
}
async function load(){
  try{
    const res=await fetch(isCN?'./data/ashare.json':'./data/listed.json',{cache:'no-cache'});if(!res.ok)throw Error('HTTP '+res.status);
    const raw=await res.json();
    data=isCN?readAShare(raw):prepareUniverse(raw);
    if(!isCN)try{
      const response=await fetch('./data/listed-revenue.json',{cache:'no-cache'});
      if(!response.ok)throw Error('HTTP '+response.status);
      data.stocks=attachRevenues(data,await response.json());
      revenueWarning='';
    }catch(error){
      data.stocks=data.stocks.map(s=>({...s,growth:null,revenue:null}));
      revenueWarning='月营收数据不可用（'+error.message+'）。涉及营收的条件按缺数据处理。';
    }
    $('financialStatus').textContent=revenueWarning;$('financialStatus').hidden=!revenueWarning;
    hasRun=false;applied=[];appliedRetainMissing=[];draftOrder=null;allowFullPool=false;draftRetainMissing=[];delta=[];compareCodes=[];previousLabel='';tab='all';page=0;sortKey='';sortDir=0;results=screen(data.stocks,[]);$('poolTag').textContent=isCN?'A 股价格档案 · '+data.stocks.length.toLocaleString('zh-CN')+' 个证券代码':'台湾证交所名录 · '+data.stocks.length+' 项（含 10 档 TDR）';
    if(isCN)$('scopeDates').textContent='历史窗口 '+data.timeframe.start+' 至 '+data.asOf+'。市场范围取自此版研究数据集。';
    $('asof').textContent=(isCN?'A 股历史收盘 · ':'TWSE | 收盘 ')+data.asOf;$('workspace').hidden=false;$('error').hidden=true;
    parse();renderResults();drawPlot();
  }catch(err){$('workspace').hidden=true;$('asof').textContent='数据不可用';$('error').hidden=false;$('error').textContent='数据快照加载失败，筛选已暂停。'+err.message+' ';const retry=document.createElement('button');retry.className='outline';retry.textContent='重新加载';retry.onclick=load;$('error').append(retry);}
}
load();
