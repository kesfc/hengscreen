import { metrics, operators, screen, validate, difference, checkSnapshot } from './engine.mjs';
import { parseIntent, parseFollowUp } from './nlp.mjs';
import { metricContext, nextBoundary, readStrategies, storeStrategy } from './research.mjs';
import { companyQuestion } from './company.mjs';
import { attachRevenues } from './revenue.mjs';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, x => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const num = value => Number.isFinite(value) ? value.toLocaleString('zh-CN',{maximumFractionDigits:2,minimumFractionDigits:2}) : '缺数据';
const htmlNumber = value => Number.isFinite(value) ? String(value) : '';
const examples = ['估值低一些，走势稳一点','经营改善，估值合理，走势稳一点','营收同比超过7%，市盈率不超过25倍，波动率不超过30%','市盈率低于20倍'];
const stateText = {pass:'符合',fail:'未通过',unknown:'缺数据'};
let data, draft = [], applied = [], pendingMessage = '', parsedText = '', blocking = false, needsAcknowledgment = false, hasRun = false;
let results = [], delta = [], tab = 'all', exampleIndex = 0, compareCodes = [], previousLabel = '';
let growthProposal=null, otherIssues=false, revenueWarning='';
function describe(c) { return metrics[c.metric].short + ' ' + operators[c.op].symbol + ' ' + c.value + metrics[c.metric].unit; }
function checkLine(c) { return c.state === 'unknown' ? metrics[c.metric].short + '缺少有效数据' : metrics[c.metric].short + ' ' + num(c.actual) + metrics[c.metric].unit + '，条件 ' + operators[c.op].symbol + ' ' + c.value + metrics[c.metric].unit; }
function openModal(title, body) {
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
  if (!data) { openModal('数据口径','<p>交易所快照尚未加载，可稍后重试。</p>'); return; }
  const u = data.urls;
  openModal('数据与计算口径','<p>'+esc(data.poolDefinition)+'</p><dl><dt>交易市场</dt><dd>'+esc(data.market)+'</dd><dt>收盘日期</dt><dd>'+esc(data.asOf)+'（台北时间）</dd><dt>计算区间</dt><dd>'+esc(data.timeframe.start)+' 至 '+esc(data.asOf)+'</dd></dl><h3>市盈率（倍）</h3><p>'+esc(data.methodology.pe)+'</p><h3>20 日年化波动率（%）</h3><p>'+esc(data.methodology.vol)+'</p><p>筛选使用未舍入数值，列表展示两位小数。固定快照不会自动更新，不能用于判断当前价格。</p><h3>单月营收同比</h3><p>2026 年 10 月月营收表于 11 月 17 日出表。同比以当月与上年同月营业收入复算。营收反映收入变化，利润及现金流需分别核验。</p><p><a href="https://data.gov.tw/dataset/18420" target="_blank" rel="noopener">上市公司每月营业收入汇总表 ↗</a></p><h3>来源与授权</h3><p>'+esc(data.attribution)+'</p><p>'+[sourceLink(u.priceDataset,'成交数据集'),sourceLink(u.valuationDataset,'估值数据集'),sourceLink(u.license,'开放授权')].join(' · ')+'</p>');
};
function drawPlot() {
  const stocks = data.stocks.filter(s=>Number.isFinite(s.pe)&&s.pe>0&&Number.isFinite(s.vol));
  const w=460,h=152,l=34,r=12,t=12,b=24;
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
    svg+='<path d="M'+l+' '+py+'H'+(w-r)+'" stroke="#dfe6de" stroke-dasharray="3 4"/><text fill="#596b60" font-size="11" x="'+(l-7)+'" y="'+(py+4)+'" text-anchor="end">'+(maxY*i/4)+'</text>';
  }
  for(const tick of marks.filter(v=>v>=minX&&v<=maxX)) {
    const px=x(tick);
    svg+='<path d="M'+px+' '+t+'V'+(h-b)+'" stroke="#dfe6de" stroke-dasharray="3 4"/><text fill="#596b60" font-size="11" x="'+px+'" y="'+(h-6)+'" text-anchor="middle">'+tick+'</text>';
  }
  for(const c of applied) {
    if(c.metric==='growth')continue;
    const p=c.metric==='pe'?x(c.value):y(c.value);
    if((c.metric==='pe'&&(c.value>maxX||c.value<minX))||(c.metric==='vol'&&c.value>maxY)) continue;
    svg+='<path d="'+(c.metric==='pe'?'M'+p+' '+t+'V'+(h-b):'M'+l+' '+p+'H'+(w-r))+'" stroke="#528664" stroke-dasharray="5 3"/>';
  }
  const included=new Set(results.filter(v=>v.state==='pass').map(v=>v.stock.code));
  for(const s of stocks){
    const fill=!hasRun||included.has(s.code)?'#397257':'#c5d0c7';
    svg+='<circle cx="'+x(s.pe)+'" cy="'+y(s.vol)+'" r="4.5" fill="'+fill+'" stroke="white"><title>'+esc(s.name+' '+s.code+' · '+num(s.pe)+'倍 / '+num(s.vol)+'%')+'</title></circle>';
  }
  $('plot').innerHTML=svg+'</svg>'; $('legend').textContent=hasRun?'入选样本':'有效双指标 '+stocks.length+' 只';
}
function syncRun() {
  const changed = $('query').value.trim() !== parsedText;
  const err = validate(draft);
  $('run').disabled = blocking || changed || !!err;
  const msg = changed ? '意图已修改，请先重新解析。下方结果仍对应上次执行。' : (blocking ? pendingMessage : err || pendingMessage);
  $('message').textContent = msg;
  $('message').dataset.kind = (changed || blocking || err) ? 'warn' : '';
  if(growthProposal&&!changed){
    const box=document.createElement('div');
    box.className='clarification';
    box.textContent='“经营改善”可以指收入、利润或现金流。当前可核验 2026 年 10 月营业收入相对上年同月的变化。用营收正增长衡量这项要求吗？';
    const accept=document.createElement('button');accept.className='outline';
    accept.textContent='采用营收同比 > 0%';
    accept.onclick=()=>{
      draft.push({...growthProposal,source:'confirmed'});growthProposal=null;
      blocking=otherIssues||!!validate(draft);needsAcknowledgment=blocking;
      if(!otherIssues)pendingMessage='已采用单月营收同比衡量经营变化，阈值可修改。';
      renderCards();
    };
    box.append(' ',accept);$('message').append(box);
  }
  if (needsAcknowledgment && !changed && !err) {
    const btn=document.createElement('button');
    btn.textContent=growthProposal?'仅用其他已识别条件':'确认采用下列条件';btn.className='outline';
    btn.onclick=()=>{blocking=false;growthProposal=null;needsAcknowledgment=false;pendingMessage='已确认仅使用下列条件。';renderCards();};
    $('message').append(' ',btn);
  }
  drawPreview();
}
function drawPreview() {
  const panel=$('preview');
  panel.replaceChildren();
  for(const hint of document.querySelectorAll('[data-coverage]')){
    const c=draft[Number(hint.dataset.coverage)];
    const info=metricContext(data.stocks,c);
    hint.textContent=Number.isFinite(c.value)?'单看此项：'+info.matched+' / '+info.valid+' 只有效样本符合'+(info.total>info.valid?'，'+(info.total-info.valid)+' 只缺数据':'')+'。':'请先填写阈值。';
  }
  if($('run').disabled||!data) return;
  const rows=screen(data.stocks,draft);
  const n=rows.filter(r=>r.state==='pass').length;
  const missing=rows.filter(r=>r.state==='unknown').length;
  const diff=hasRun?difference(results,rows):[];
  const changes=diff.map(d=>(d.kind==='added'?'＋':'−')+d.current.stock.name);
  panel.innerHTML='<div class="pre-head"><strong>草案预览</strong><span>入选 <b>'+n+'</b> / '+rows.length+' 只 · 待核验 '+missing+' 只</span></div>'+
    (hasRun?'<div class="draft-diff">'+(changes.length?'相对上次执行：'+esc(changes.join('、')):'与上次执行的入选名单一致。')+'</div>':'');
  if(hasRun&&draft.length && !changes.length) {
    const options=draft.map((c,i)=>({rule:c,i,next:nextBoundary(rows,draft,i)})).filter(x=>x.next?.added.length);
    if(options.length){
      const list=options.map(({rule,i,next})=>'<button class="scenario" data-relax="'+i+'" data-value="'+next.value+'">'+metrics[rule.metric].short+' '+esc(operators[rule.op].symbol)+' '+next.value+metrics[rule.metric].unit+' · 可新增 '+esc(next.added.map(s=>s.name).join('、'))+'</button>').join('');
      panel.insertAdjacentHTML('beforeend','<details class="sensitivity"><summary>只放宽一项，下一个入选的是谁？</summary><p>保持其他条件不变。以下是可用两位小数输入的最近边界，点选后可预览。</p>'+list+'</details>');
    }
  }
}
function referenceControls(c,i) {
  const info=metricContext(data.stocks,c);
  const options=info.ranks.filter(r=>r.displayValue!==null).map(r=>'<button class="rank" data-rank="'+i+'" data-value="'+r.displayValue+'">'+(r.percent===50?'中位数':'P'+r.percent)+' '+r.displayValue+metrics[c.metric].unit+'</button>').join('');
  return '<div class="reference"><div data-coverage="'+i+'"></div><details><summary>用样本分位数选阈值</summary><p>'+(c.source==='suggested'?'当前数值是演示起点。':'')+'按有效样本从低到高排列，取相应位置的观察值，四舍五入到两位。点选替换阈值。</p><div class="rank-list">'+options+'</div></details></div>';
}
function renderCards() {
  $('cards').innerHTML = draft.map((c,i)=>'<div class="card"><div class="card-top"><label class="card-label"><select aria-label="条件 '+(i+1)+' 指标" data-i="'+i+'" data-field="metric">'+Object.entries(metrics).map(([k,m])=>'<option value="'+k+'" '+(k===c.metric?'selected':'')+'>'+m.label+'</option>').join('')+'</select><span class="badge">'+({explicit:'原文数值',suggested:'待确认建议',confirmed:'已确认口径',manual:'手动条件'}[c.source]||'待确认')+'</span></label><button class="remove" data-remove="'+i+'" aria-label="移除条件 '+(i+1)+'">×</button></div><div class="control"><select aria-label="条件 '+(i+1)+' 比较方式" data-field="op" data-i="'+i+'">'+Object.entries(operators).map(([k,v])=>'<option value="'+k+'" '+(c.op===k?'selected':'')+'>'+v.name+' ('+esc(v.symbol)+')</option>').join('')+'</select><input aria-label="条件 '+(i+1)+' 阈值" data-field="value" data-i="'+i+'" type="number" '+(c.metric==='growth'?'':'min="0"')+' step="any" value="'+htmlNumber(c.value)+'"><span>'+metrics[c.metric].unit+'</span></div><small>'+esc(c.evidence?'来自「'+c.evidence+'」':metrics[c.metric].definition)+'</small></div>').join('');
  document.querySelectorAll('#cards .card').forEach((el,i)=>el.insertAdjacentHTML('beforeend',referenceControls(draft[i],i)));
  syncRun();
}
function parse() {
  parsedText=$('query').value.trim();
  const p=parseFollowUp(parsedText,hasRun?applied:[]) ?? parseIntent(parsedText);
  growthProposal=p.proposal??null;otherIssues=p.messages.length>0;
  const single=p.status==='blocked'?null:companyQuestion(parsedText,data.stocks);
  if(single){
    draft=[];growthProposal=null;blocking=true;needsAcknowledgment=false;
    pendingMessage=single.error||'已按当前快照核对 '+single.stock.name+'。研究股票池时，请输入筛选条件。';
    renderCards();
    if(!single.error)showEvidence(screen([single.stock],single.rules)[0]);
    return;
  }
  draft=p.conditions.map(c=>({...c}));
  blocking=p.status==='blocked'||(p.status==='clarify' && !draft.length);
  needsAcknowledgment=p.status==='clarify' && draft.length>0;
  pendingMessage=(p.messages||[]).join(' ') || (growthProposal?'需要先确认经营指标。':'中文意图模型已生成草案。建议阈值可修改，请核对后执行。');
  if(p.status==='clarify' && draft.length) {
    // Require explicit acknowledgement before running a partial interpretation.
    blocking=true;
  }
  renderCards();
}
function modified() {
  if(!blocking) pendingMessage='条件已修改，执行筛选后更新结果。';
  syncRun();
}
$('parse').onclick=parse;
$('example').onclick=()=>{exampleIndex=(exampleIndex+1)%examples.length;$('example').textContent=exampleIndex===0?'试试「经营改善」':'换个示例 ⟳';$('query').value=examples[exampleIndex];parse();};
$('query').oninput=syncRun;
$('addRule').onclick=()=>{
  if(draft.length>=8){pendingMessage='最多同时检查 8 个条件。';syncRun();return;}
  draft.push({metric:'pe',op:'lte',value:25,source:'manual'});modified();renderCards();
};
function replaceThreshold(i,value,why) {
  draft[i]={...draft[i],value,source:'manual',evidence:why};
  modified();renderCards();
}
$('cards').onclick=e=>{
  const rank=e.target.closest('[data-rank]');
  if(rank){replaceThreshold(Number(rank.dataset.rank),Number(rank.dataset.value),rank.textContent);return;}
  const b=e.target.closest('[data-remove]');if(b){draft.splice(Number(b.dataset.remove),1);modified();renderCards();}
};
$('preview').onclick=e=>{
  const b=e.target.closest('[data-relax]');
  if(b)replaceThreshold(Number(b.dataset.relax),Number(b.dataset.value),'距当前条件最近的入选边界');
};
$('cards').addEventListener('input',e=>{
  const el=e.target,f=el.dataset.field;if(!f)return;const c=draft[+el.dataset.i];c[f]=f==='value'?(el.value===''?NaN:el.valueAsNumber):el.value;
  c.source='manual';c.evidence=''; el.closest('.card').querySelector('.badge').textContent='手动条件';el.closest('.card').querySelector('small').textContent=metrics[c.metric].definition;
  modified();if(f==='metric')renderCards();
});
$('run').onclick=()=>{
  if($('run').disabled)return;
  const next=screen(data.stocks,draft);delta=hasRun?difference(results,next):[];
  previousLabel=hasRun?applied.map(describe).join('，'):'';
  applied=draft.map(c=>({...c}));results=next;hasRun=true;tab='pass';
  pendingMessage='条件已执行。修改阈值再执行，可查看哪些股票进出。';syncRun();renderResults();drawPlot();
  $('resultTitle').scrollIntoView({block:'start',behavior:'instant'});
};
function renderResults() {
  const labels=hasRun?{pass:'入选',fail:'排除',unknown:'待核验',all:'全部'}:{all:'全部样本'};
  $('resultTitle').textContent=hasRun?'筛选结果':'股票样本';
  $('save').hidden=!hasRun;
  $('continueRule').hidden=!hasRun;
  $('summary').textContent=hasRun?'已执行 · '+applied.map(describe).join('  且  '):'当前展示完整股票池。确认条件并执行后，可查看每只股票的入选或排除原因。';
  $('diff').innerHTML=previousLabel?(delta.length?'<details class="delta" open><summary>较上次新增 '+delta.filter(d=>d.kind==='added').length+' 只，移出 '+delta.filter(d=>d.kind==='removed').length+' 只</summary><small>上次条件：'+esc(previousLabel)+'</small><ul>'+delta.map(d=>'<li>'+esc(d.current.stock.name)+' · '+(d.kind==='added'?'新增，上次':'移出，本次')+'未通过的依据：'+esc((d.kind==='added'?d.past:d.current).checks.filter(c=>c.state!=='pass').map(checkLine).join('；'))+'</li>').join('')+'</ul></details>':'<div class="delta">与上次相比，入选名单无变化。</div>'):'';
  $('tabs').innerHTML=Object.entries(labels).map(([k,v])=>'<button data-tab="'+k+'" aria-pressed="'+(k===tab)+'">'+v+' '+(k==='all'?results.length:results.filter(r=>r.state===k).length)+'</button>').join('');
  const list=results.filter(r=>tab==='all'||r.state===tab);
  $('rows').innerHTML=list.length?list.map(({stock:s,state,checks})=>{
    const issue=checks.find(c=>c.state==='fail')||checks.find(c=>c.state==='unknown');
    const desc=!hasRun?'查看原始数据':issue?metrics[issue.metric].short+' · '+stateText[issue.state]:checks.length+' 项全部符合';
    return '<tr><td><input type="checkbox" aria-label="对比'+esc(s.name)+'" data-compare="'+esc(s.code)+'" '+(compareCodes.includes(s.code)?'checked':compareCodes.length===2?'disabled':'')+'></td><td><strong>'+esc(s.name)+'</strong><span class="code">'+esc(s.code)+'</span></td><td class="num">'+num(s.pe)+'</td><td class="num">'+num(s.vol)+(s.vol==null?'':'%')+'</td><td class="num">'+num(s.growth)+(s.growth==null?'':'%')+'</td><td><button class="detail" data-detail="'+esc(s.code)+'">'+esc(desc)+' ›</button></td></tr>';
  }).join(''):'<tr><td colspan="6" class="empty">'+(tab==='pass'?'没有股票同时满足这些条件。可查看「排除」的依据，或放宽阈值后再执行。':tab==='unknown'?'本次没有因证据不足而待核验的股票。':'此类别没有样本。')+'</td></tr>';
  $('rowCount').textContent=list.length+' / '+data.stocks.length+' 只';
  $('compare').textContent='并排比较（'+compareCodes.length+'/2）';$('compare').disabled=compareCodes.length!==2;
}
$('tabs').onclick=e=>{const b=e.target.closest('[data-tab]');if(b){tab=b.dataset.tab;renderResults();}};
$('continueRule').onclick=()=>{
  const first=applied.find(c=>c.metric==='vol')??applied[0];
  const target=Number((first.value+(first.metric==='vol'?20:5)).toFixed(2));
  $('query').value=metrics[first.metric].short+'调整到'+target+metrics[first.metric].unit+'，其他条件不变';
  syncRun();$('query').scrollIntoView({block:'center'});$('query').focus();$('query').select();
};
$('rows').onchange=e=>{const code=e.target.dataset.compare;if(!code)return;compareCodes=e.target.checked?[...compareCodes,code].slice(0,2):compareCodes.filter(c=>c!==code);renderResults();};
function seriesTable(s){
  if(!Array.isArray(s.closes))return '';
  return '<details><summary>核对 '+s.closes.length+' 个交易日的收盘价</summary><table><thead><tr><th>交易日</th><th>收盘价（TWD）</th></tr></thead><tbody>'+s.closes.map(p=>'<tr><td>'+esc(p.date)+'</td><td>'+num(p.close)+'</td></tr>').join('')+'</tbody></table></details>';
}
function revenueEvidence(stock) {
  const r=stock.revenue;
  const source=sourceLink('https://data.gov.tw/dataset/18420','数据集与授权');
  const snapshot='<a href="./data/revenue.json" target="_blank" rel="noopener">查看归档字段 ↗</a>';
  if(!r||stock.growth===null)return '<h3>月营收依据</h3><p>缺少可复算的月营收数据。</p>';
  const money=n=>n.toLocaleString('zh-CN')+' 千新台币';
  const note=r.note?'<p>公司披露备注：'+esc(r.note)+'</p>':'';
  return '<h3>10 月营收同比 '+num(stock.growth)+'%</h3><p>2026 年 10 月营业收入 '+money(r.current)+'，上年同月 '+money(r.previous)+'。以两期差额除以上年同月收入计算。出表日期为 2026-11-17。</p>'+note+'<p>'+snapshot+' · '+source+'</p>';
}
$('rows').onclick=e=>{
  const b=e.target.closest('[data-detail]');if(b)showEvidence(results.find(row=>row.stock.code===b.dataset.detail));
};
function showEvidence(r){
  const s=r.stock;
  openModal(s.name+' · '+s.code,'<p>'+esc(s.sector)+' · '+esc(data.asOf)+' 收盘 · '+esc(data.market)+'</p><dl><dt>市盈率</dt><dd>'+num(s.pe)+(s.pe==null?'':' 倍')+'</dd><dt>年化波动率</dt><dd>'+num(s.vol)+(s.vol==null?'':'%')+'</dd><dt>收盘价</dt><dd>'+num(s.close)+' TWD</dd></dl>'+revenueEvidence(s)+'<h3>逐项核验</h3>'+(r.checks.length?r.checks.map(c=>'<div class="evidence '+c.state+'"><b>'+stateText[c.state]+'</b> · '+esc(checkLine(c))+'</div>').join(''):'<p>尚未执行筛选。</p>')+'<h3>数据证据</h3><p>交易所原始本益比字段：'+esc(s.rawPe??'缺失')+'。波动率以未舍入数值比较（'+(s.vol==null?'缺失':esc(String(s.vol))+'%')+'）。</p>'+seriesTable(s)+'<p>'+[sourceLink(s.valuationUrl,'本益比原始记录'),...(s.sourceUrls||[s.sourceUrl]).map((url,i)=>sourceLink(url,'收盘记录 '+(i+1)))].join(' · ')+'</p>');
};
function shelf(message=''){
  let entries;
  try{entries=readStrategies(localStorage);}
  catch{openModal('我的策略','<p>浏览器未开放本地存储。你仍然可以在本页筛选和比较股票。</p>');return;}
  const cards=entries.map((s,i)=>'<article class="saved"><strong>'+esc(s.name)+'</strong><p>'+esc(s.rules.map(describe).join('，'))+'</p><small>保存时的快照 '+esc(s.snapshot)+'</small><div><button class="outline" data-restore="'+i+'">载入草案</button></div></article>').join('');
  openModal('我的策略','<p>'+esc(message||'策略保存在当前浏览器，仅记录名称、筛选条件与快照日期。')+'</p>'+(cards||'<p>还没有保存的策略。执行一次筛选后，在结果旁点击「保存策略」。</p>'));
  for(const b of $('modalBody').querySelectorAll('[data-restore]')){
    b.onclick=()=>{
      const s=entries[Number(b.dataset.restore)];
      draft=s.rules.map(c=>({...c,source:'manual',evidence:'已保存的策略'}));
      parsedText=s.rules.map(describe).join('，');$('query').value=parsedText;
      blocking=false;growthProposal=null;needsAcknowledgment=false;
      pendingMessage='已载入「'+s.name+'」；保存时的快照为 '+s.snapshot+'，本次将按 '+data.asOf+' 的数据执行。';
      $('modal').close();renderCards();$('cards').scrollIntoView({block:'center'});
    };
  }
}
$('library').onclick=()=>{if(data)shelf();else openModal('我的策略','<p>请先加载股票快照。</p>');};
$('save').onclick=()=>{
  if(!hasRun)return;
  openModal('保存已执行策略','<p>'+esc(applied.map(describe).join('，'))+'</p><form id="saveForm"><label for="strategyName">策略名称</label><input required maxlength="60" id="strategyName" placeholder="例如：低估值与低波动"><p class="note">将本次已执行的条件保存在此浏览器。</p><button class="primary">保存到我的策略</button><p id="saveError" role="alert"></p></form>');
  $('strategyName').focus();
  $('saveForm').onsubmit=e=>{
    e.preventDefault();
    try{storeStrategy(localStorage,$('strategyName').value,data.asOf,applied);shelf('策略已保存，可在本浏览器再次载入。');}
    catch(error){$('saveError').textContent=error.name==='Error'?error.message:'本地存储不可用，保存未完成。';}
  };
};
$('compare').onclick=()=>{
  const selected=compareCodes.map(code=>results.find(r=>r.stock.code===code));
  const row=(name,fn)=>'<tr><th>'+esc(name)+'</th>'+selected.map(r=>'<td>'+esc(fn(r))+'</td>').join('')+'</tr>';
  openModal('股票并排比较','<p>同一数据时点 · '+esc(data.asOf)+'</p><table><thead><tr><th>指标</th>'+selected.map(r=>'<th>'+esc(r.stock.name)+' '+esc(r.stock.code)+'</th>').join('')+'</tr></thead><tbody>'+row('市盈率（倍）',r=>num(r.stock.pe))+row('年化波动率（%）',r=>num(r.stock.vol))+row('10 月营收同比（%）',r=>num(r.stock.growth))+row('收盘价（TWD）',r=>num(r.stock.close))+applied.map((c,i)=>row(describe(c),r=>stateText[r.checks[i].state])).join('')+'</tbody></table><p class="note">两只股票共用同一组筛选规则。数值差异仅用于比较。</p><button class="outline" id="clearCompare">清空对比选择</button>');
  $('clearCompare').onclick=()=>{compareCodes=[];renderResults();$('modal').close();};
};
async function load(){
  try{
    const res=await fetch('./data/snapshot.json',{cache:'no-cache'});if(!res.ok)throw Error('HTTP '+res.status);
    data=checkSnapshot(await res.json());
    try{
      const response=await fetch('./data/revenue.json',{cache:'no-cache'});
      if(!response.ok)throw Error('HTTP '+response.status);
      data.stocks=attachRevenues(data,await response.json());
      revenueWarning='';
    }catch(error){
      data.stocks=data.stocks.map(s=>({...s,growth:null,revenue:null}));
      revenueWarning='月营收数据不可用（'+error.message+'）。涉及营收的条件按缺数据处理。';
    }
    $('financialStatus').textContent=revenueWarning;$('financialStatus').hidden=!revenueWarning;
    results=screen(data.stocks,[]);$('poolTag').textContent=data.stocks.length+' 只台湾上市股';
    $('asof').textContent='TWSE 收盘快照 · '+data.asOf;$('workspace').hidden=false;$('error').hidden=true;
    parse();renderResults();drawPlot();
  }catch(err){$('workspace').hidden=true;$('asof').textContent='数据不可用';$('error').hidden=false;$('error').textContent='数据快照加载失败，筛选已暂停。'+err.message+' ';const retry=document.createElement('button');retry.className='outline';retry.textContent='重新加载';retry.onclick=load;$('error').append(retry);}
}
load();
