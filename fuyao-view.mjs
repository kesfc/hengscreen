import {parseAShare} from './ashare.mjs';
import {screen,metrics,operators,validate} from './engine.mjs';

export function parseLive(query){
  if(/收盘价/.test(query))return {status:'clarify',conditions:[],messages:['实时快照提供最新成交价。请确认是否使用该字段，或返回历史行情核验收盘价。']};
  const parsed=parseAShare(query.replace(/最新成交价|最新价|现价|股价/g,'收盘价'));
  const rules=parsed.conditions.map(c=>({...c,metric:c.metric==='close'?'lastPrice':c.metric}));
  if(parsed.order||parsed.status!=='ready'||rules.some(c=>!['lastPrice','dayReturn'].includes(c.metric))||validate(rules))
    return {status:parsed.status==='blocked'?'blocked':'clarify',conditions:[],messages:parsed.status==='blocked'?parsed.messages:['本次扶摇快照可筛最新成交价和当日涨跌幅。请明确单位、方向和阈值。']};
  return {...parsed,conditions:rules};
}

export async function openFuyaoScanner(openModal,names){
  openModal('扶摇 A 股行情筛选','<p id="liveStatus" role="status">正在从扶摇分页读取本次快照…</p><section id="liveUI" hidden><label>筛选条件 <input id="liveQuery" size="45" maxlength="300" value="最新成交价低于20元，当日涨跌幅大于1%"></label><p id="liveDraft"></p><button class="primary" id="liveRun">执行本次筛选</button><p id="liveCount" role="status"></p><select id="liveGroup" aria-label="查看结果分类"><option value="pass">入选</option><option value="fail">排除</option><option value="unknown">待核验</option></select><div class="table-wrap"><table><thead><tr><th>股票</th><th>最新成交价（元）</th><th>当日涨跌幅</th><th>逐项依据</th></tr></thead><tbody id="liveRows"></tbody></table></div><button class="outline" id="livePrev">上一页</button> <button class="outline" id="liveNext">下一页</button></section>','实时行情');
  const get=id=>document.getElementById(id),status=get('liveStatus');
  let data;
  try{
    const res=await fetch('./api/fuyao/market',{method:'POST',headers:{'X-Research-Request':'1'},cache:'no-store'});data=await res.json();
    if(!res.ok||!Array.isArray(data.rows)||!data.rows.length||data.rows.length!==data.total)throw Error(data.error||'行情快照不完整');
  }catch(e){status.textContent='本次扶摇取数失败：'+e.message+'。关闭后可继续使用有日期标注的公开历史档案。';return;}
  if(!status.isConnected)return;
  const expired=()=>!Number.isFinite(data.expiresAt)||Date.now()>=data.expiresAt;
  const expire=()=>{status.textContent='行情快照已过期或缺少有效期限。请关闭后重新取数。';get('liveUI').hidden=true;};
  if(expired()){expire();return;}
  const fmtTime=t=>new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'});
  status.textContent='扶摇 · '+data.total+' 个代码 · 分页来源时间 '+fmtTime(data.startMs)+' 至 '+fmtTime(data.endMs)+'（上海）。价格字段 last_price，涨跌幅字段 price_change_ratio_pct。';
  get('liveUI').hidden=false;
  let draft,rows=[],page=0;
  const parse=()=>{draft=parseLive(get('liveQuery').value);get('liveRun').disabled=draft.status!=='ready';
    get('liveDraft').textContent=draft.status==='ready'?draft.conditions.map(c=>metrics[c.metric].short+' '+operators[c.op].symbol+' '+c.value+metrics[c.metric].unit).join(' 且 '):draft.messages.join(' ');};
  function draw(){
    const all=rows.filter(r=>r.state===get('liveGroup').value);
    const slice=all.slice(page*15,page*15+15),body=get('liveRows');body.replaceChildren();
    get('livePrev').disabled=page===0;get('liveNext').disabled=(page+1)*15>=all.length;
    for(const r of slice){
      const row=body.insertRow();
      const display=n=>Number.isFinite(n)?String(n):'缺数据';
      for(const txt of [(names.get(r.stock.code.slice(0,6))??'')+' '+r.stock.code,display(r.stock.lastPrice),Number.isFinite(r.stock.dayReturn)?r.stock.dayReturn+'%':'缺数据',
        r.checks.map(c=>metrics[c.metric].short+' '+operators[c.op].symbol+' '+c.value+' '+({pass:'符合',fail:'未过',unknown:'缺数'}[c.state])).join(' · ')])row.insertCell().textContent=txt;
    }
    get('liveCount').textContent='入选 '+rows.filter(r=>r.state==='pass').length+' / '+data.total+' · 排除 '+rows.filter(r=>r.state==='fail').length+' · 待核验 '+rows.filter(r=>r.state==='unknown').length+' · 当前分类 '+(all.length?page+1:0)+' / '+Math.ceil(all.length/15)+' 页';
  }
  get('liveQuery').oninput=parse;get('liveRun').onclick=()=>{if(expired()){expire();return;}parse();if(draft.status!=='ready')return;rows=screen(data.rows,draft.conditions);page=0;draw();};
  get('liveGroup').onchange=()=>{page=0;draw();};get('liveNext').onclick=()=>{page++;draw();};get('livePrev').onclick=()=>{page--;draw();};parse();
}
