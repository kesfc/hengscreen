import { metrics, operators, screen, validate, difference, checkSnapshot } from './engine.mjs';
import { parseIntent } from './nlp.mjs';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, x => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const num = value => Number.isFinite(value) ? value.toLocaleString('zh-CN',{maximumFractionDigits:2,minimumFractionDigits:2}) : '缺数据';
const htmlNumber = value => Number.isFinite(value) ? String(value) : '';
const examples = ['估值低一些，走势稳一点','市盈率不高于25倍，波动率不超过50%','市盈率低于20倍','波动率不超过30%'];
const stateText = {pass:'符合',fail:'未通过',unknown:'缺数据'};
let data, draft = [], applied = [], pendingMessage = '', parsedText = '', blocking = false, needsAcknowledgment = false, hasRun = false;
let results = [], delta = [], tab = 'all', exampleIndex = 0, compareCodes = [], previousLabel = '';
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
  openModal('数据与计算口径','<p>'+esc(data.poolDefinition)+'</p><dl><dt>交易市场</dt><dd>'+esc(data.market)+'</dd><dt>收盘日期</dt><dd>'+esc(data.asOf)+'（台北时间）</dd><dt>计算区间</dt><dd>'+esc(data.timeframe.start)+' 至 '+esc(data.asOf)+'</dd></dl><h3>市盈率（倍）</h3><p>'+esc(data.methodology.pe)+'</p><h3>20 日年化波动率（%）</h3><p>'+esc(data.methodology.vol)+'</p><p>筛选使用未舍入数值，列表展示两位小数。固定快照不会自动更新，不能用于判断当前价格。</p><h3>来源与授权</h3><p>'+esc(data.attribution)+'</p><p>'+[sourceLink(u.priceDataset,'成交数据集'),sourceLink(u.valuationDataset,'估值数据集'),sourceLink(u.license,'开放授权')].join(' · ')+'</p>');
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
  if (needsAcknowledgment && !changed && !err) {
    const btn=document.createElement('button');
    btn.textContent='确认采用下列条件';btn.className='outline';
    btn.onclick=()=>{blocking=false;needsAcknowledgment=false;pendingMessage='已确认仅使用下列条件。';renderCards();};
    $('message').append(' ',btn);
  }
}
function renderCards() {
  $('cards').innerHTML = draft.map((c,i)=>'<div class="card"><div class="card-top"><label class="card-label"><select aria-label="条件 '+(i+1)+' 指标" data-i="'+i+'" data-field="metric">'+Object.entries(metrics).map(([k,m])=>'<option value="'+k+'" '+(k===c.metric?'selected':'')+'>'+m.label+'</option>').join('')+'</select><span class="badge">'+({explicit:'原文数值',suggested:'待确认建议',manual:'手动条件'}[c.source]||'待确认')+'</span></label><button class="remove" data-remove="'+i+'" aria-label="移除条件 '+(i+1)+'">×</button></div><div class="control"><select aria-label="条件 '+(i+1)+' 比较方式" data-field="op" data-i="'+i+'">'+Object.entries(operators).map(([k,v])=>'<option value="'+k+'" '+(c.op===k?'selected':'')+'>'+v.name+' ('+esc(v.symbol)+')</option>').join('')+'</select><input aria-label="条件 '+(i+1)+' 阈值" data-field="value" data-i="'+i+'" type="number" min="0" step="any" value="'+htmlNumber(c.value)+'"><span>'+metrics[c.metric].unit+'</span></div><small>'+esc(c.evidence?'来自「'+c.evidence+'」':metrics[c.metric].definition)+'</small></div>').join('');
  syncRun();
}
function parse() {
  parsedText=$('query').value.trim();
  const p=parseIntent(parsedText);
  draft=p.conditions.map(c=>({...c}));
  blocking=p.status==='blocked'||(p.status==='clarify' && !draft.length);
  needsAcknowledgment=p.status==='clarify' && draft.length>0;
  pendingMessage=(p.messages||[]).join(' ') || '中文意图模型已生成草案。建议阈值可修改，请核对后执行。';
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
$('example').onclick=()=>{exampleIndex=(exampleIndex+1)%examples.length;$('query').value=examples[exampleIndex];parse();};
$('query').oninput=syncRun;
$('addRule').onclick=()=>{
  if(draft.length>=8){pendingMessage='最多同时检查 8 个条件。';syncRun();return;}
  draft.push({metric:'pe',op:'lte',value:25,source:'manual'});modified();renderCards();
};
$('cards').onclick=e=>{const b=e.target.closest('[data-remove]');if(b){draft.splice(Number(b.dataset.remove),1);modified();renderCards();}};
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
  $('summary').textContent=hasRun?'已执行 · '+applied.map(describe).join('  且  '):'当前展示完整股票池。确认条件并执行后，可查看每只股票的入选或排除原因。';
  $('diff').innerHTML=previousLabel?(delta.length?'<details class="delta" open><summary>较上次新增 '+delta.filter(d=>d.kind==='added').length+' 只，移出 '+delta.filter(d=>d.kind==='removed').length+' 只</summary><small>上次条件：'+esc(previousLabel)+'</small><ul>'+delta.map(d=>'<li>'+esc(d.current.stock.name)+' · '+(d.kind==='added'?'新增，上次':'移出，本次')+'未通过的依据：'+esc((d.kind==='added'?d.past:d.current).checks.filter(c=>c.state!=='pass').map(checkLine).join('；'))+'</li>').join('')+'</ul></details>':'<div class="delta">与上次相比，入选名单无变化。</div>'):'';
  $('tabs').innerHTML=Object.entries(labels).map(([k,v])=>'<button data-tab="'+k+'" aria-pressed="'+(k===tab)+'">'+v+' '+(k==='all'?results.length:results.filter(r=>r.state===k).length)+'</button>').join('');
  const list=results.filter(r=>tab==='all'||r.state===tab);
  $('rows').innerHTML=list.length?list.map(({stock:s,state,checks})=>{
    const issue=checks.find(c=>c.state==='fail')||checks.find(c=>c.state==='unknown');
    const desc=!hasRun?'查看原始数据':issue?metrics[issue.metric].short+' · '+stateText[issue.state]:checks.length+' 项全部符合';
    return '<tr><td><input type="checkbox" aria-label="对比'+esc(s.name)+'" data-compare="'+esc(s.code)+'" '+(compareCodes.includes(s.code)?'checked':compareCodes.length===2?'disabled':'')+'></td><td><strong>'+esc(s.name)+'</strong><span class="code">'+esc(s.code)+'</span></td><td class="num">'+num(s.pe)+'</td><td class="num">'+num(s.vol)+(s.vol==null?'':'%')+'</td><td><button class="detail" data-detail="'+esc(s.code)+'">'+esc(desc)+' ›</button></td></tr>';
  }).join(''):'<tr><td colspan="5" class="empty">'+(tab==='pass'?'没有股票同时满足这些条件。可查看「排除」的依据，或放宽阈值后再执行。':tab==='unknown'?'本次没有因证据不足而待核验的股票。':'此类别没有样本。')+'</td></tr>';
  $('rowCount').textContent=list.length+' / '+data.stocks.length+' 只';
  $('compare').textContent='并排比较（'+compareCodes.length+'/2）';$('compare').disabled=compareCodes.length!==2;
}
$('tabs').onclick=e=>{const b=e.target.closest('[data-tab]');if(b){tab=b.dataset.tab;renderResults();}};
$('rows').onchange=e=>{const code=e.target.dataset.compare;if(!code)return;compareCodes=e.target.checked?[...compareCodes,code].slice(0,2):compareCodes.filter(c=>c!==code);renderResults();};
function seriesTable(s){
  if(!Array.isArray(s.closes))return '';
  return '<details><summary>核对 '+s.closes.length+' 个交易日的收盘价</summary><table><thead><tr><th>交易日</th><th>收盘价（TWD）</th></tr></thead><tbody>'+s.closes.map(p=>'<tr><td>'+esc(p.date)+'</td><td>'+num(p.close)+'</td></tr>').join('')+'</tbody></table></details>';
}
$('rows').onclick=e=>{
  const b=e.target.closest('[data-detail]');if(!b)return;const r=results.find(row=>row.stock.code===b.dataset.detail), s=r.stock;
  openModal(s.name+' · '+s.code,'<p>'+esc(s.sector)+' · '+esc(data.asOf)+' 收盘 · '+esc(data.market)+'</p><dl><dt>市盈率</dt><dd>'+num(s.pe)+(s.pe==null?'':' 倍')+'</dd><dt>年化波动率</dt><dd>'+num(s.vol)+(s.vol==null?'':'%')+'</dd><dt>收盘价</dt><dd>'+num(s.close)+' TWD</dd></dl><h3>逐项核验</h3>'+(r.checks.length?r.checks.map(c=>'<div class="evidence '+c.state+'"><b>'+stateText[c.state]+'</b> · '+esc(checkLine(c))+'</div>').join(''):'<p>尚未执行筛选。</p>')+'<h3>数据证据</h3><p>交易所原始本益比字段：'+esc(s.rawPe??'缺失')+'。波动率以未舍入数值比较（'+(s.vol==null?'缺失':esc(String(s.vol))+'%')+'）。</p>'+seriesTable(s)+'<p>'+[sourceLink(s.valuationUrl,'本益比原始记录'),...(s.sourceUrls||[s.sourceUrl]).map((url,i)=>sourceLink(url,'收盘记录 '+(i+1)))].join(' · ')+'</p>');
};
$('compare').onclick=()=>{
  const selected=compareCodes.map(code=>results.find(r=>r.stock.code===code));
  const row=(name,fn)=>'<tr><th>'+esc(name)+'</th>'+selected.map(r=>'<td>'+esc(fn(r))+'</td>').join('')+'</tr>';
  openModal('股票并排比较','<p>同一数据时点 · '+esc(data.asOf)+'</p><table><thead><tr><th>指标</th>'+selected.map(r=>'<th>'+esc(r.stock.name)+' '+esc(r.stock.code)+'</th>').join('')+'</tr></thead><tbody>'+row('市盈率（倍）',r=>num(r.stock.pe))+row('年化波动率（%）',r=>num(r.stock.vol))+row('收盘价（TWD）',r=>num(r.stock.close))+applied.map((c,i)=>row(describe(c),r=>stateText[r.checks[i].state])).join('')+'</tbody></table><p class="note">两只股票共用同一组筛选规则。数值差异仅用于比较。</p><button class="outline" id="clearCompare">清空对比选择</button>');
  $('clearCompare').onclick=()=>{compareCodes=[];renderResults();$('modal').close();};
};
async function load(){
  try{
    const res=await fetch('./data/snapshot.json',{cache:'no-cache'});if(!res.ok)throw Error('HTTP '+res.status);
    data=checkSnapshot(await res.json());results=screen(data.stocks,[]);$('poolTag').textContent=data.stocks.length+' 只台湾上市股';
    $('asof').textContent='TWSE 收盘快照 · '+data.asOf;$('workspace').hidden=false;$('error').hidden=true;
    parse();renderResults();drawPlot();
  }catch(err){$('workspace').hidden=true;$('asof').textContent='数据不可用';$('error').hidden=false;$('error').textContent='数据快照加载失败，筛选已暂停。'+err.message+' ';const retry=document.createElement('button');retry.className='outline';retry.textContent='重新加载';retry.onclick=load;$('error').append(retry);}
}
load();
