import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const base=process.env.TEST_URL||'http://127.0.0.1:4173/';
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||undefined});
async function verifyDraftEdits(page, stocks) {
  const el=id=>page.locator('#'+id);
  const fresh=async()=>{
    await page.goto(new URL('?market=tw',base).href);
    await el('workspace').waitFor();
  };
  const enter=async text=>{
    await el('query').fill(text);
    await el('query').press('Enter');
  };
  const csvCodes=async()=>{
    const download=page.waitForEvent('download');
    await el('exportCsv').click();
    const csv=await readFile(await (await download).path(),'utf8');
    return csv.trim().split(/\r?\n/).slice(1).map(row=>row.split(',')[0]);
  };
  const retention='收盘价低于30元，市盈率缺失的也要保留';
  const price=s=>s.closes.at(-1).close;
  const rawNumber=value=>value==null||value==='-'?null:Number(String(value).replaceAll(',',''));
  const under30=stocks.filter(s=>price(s)!=null&&price(s)<30);
  const meetsLimit=s=>rawNumber(s.rawPe)>0&&rawNumber(s.rawPe)<=25;
  const lacksPe=s=>!(rawNumber(s.rawPe)>0);
  const matching=under30.filter(meetsLimit);
  const missing=under30.filter(lacksPe);
  const inclusive=under30.filter(s=>meetsLimit(s)||lacksPe(s));
  assert.deepEqual([matching.length,missing.length,inclusive.length,under30.length],[213,171,384,466]);
  const options=[
    [/保持严格三态/,matching,171],
    [/缺市盈率时直接放行/,inclusive,0],
    [/取消市盈率门槛/,under30,1],
  ];
  for(const route of ['add','add after run','replace metric','single sentence']){
    for(const [option,expected,unknown] of options){
      await fresh();
      if(route==='single sentence'){
        await enter(retention+'，市盈率不超过25倍');
      }else if(route==='replace metric'){
        await enter('市净率不超过25倍，'+retention);
        await page.locator('select[data-field=metric]').first().selectOption('pe');
      }else{
        await enter(retention);
        if(route==='add after run')await el('run').click();
        await el('addRule').click();
      }
      assert.ok(await el('run').isDisabled(),route);
      assert.match(await el('message').innerText(),/多选 171 只/);
      await page.getByRole('button',{name:option}).click();
      assert.match(await el('preview').innerText(),new RegExp('入选 '+expected.length+' / 1098 只 · 待核验 '+unknown+' 只'));
      await el('run').click();
      assert.equal(await page.locator('[data-tab=pass]').innerText(),'入选 '+expected.length);
      assert.equal(await page.locator('[data-tab=unknown]').innerText(),'待核验 '+unknown);
      assert.equal(await page.locator('[data-tab=fail]').innerText(),'排除 '+(1098-expected.length-unknown));
      if(expected===inclusive)assert.match(await el('summary').innerText(),/含 171 只市盈率缺失/);
      assert.deepEqual(await csvCodes(),expected.map(s=>s.code),route);
    }
  }
  await fresh();
  await enter(retention);await el('run').click();
  await enter('把收盘价上限改为29元，其他条件保持');await el('run').click();
  await el('addRule').click();
  assert.ok(await el('run').isDisabled());
  assert.ok(await page.getByRole('button',{name:/缺市盈率时直接放行/}).isVisible());

  for(const [before,after,key,sign] of [
    ['市盈率低于15倍','不需要考虑市盈率，收盘价从低到高排列',price,1],
    ['市盈率低于15倍，收盘价低于30元','去掉市盈率和收盘价条件，按股息率降序',s=>rawNumber(s.rawYield),-1],
  ]){
    await fresh();
    await enter(before);await el('run').click();
    await enter(after);
    assert.ok(await el('run').isEnabled());
    assert.equal(await page.locator('#cards .card').count(),0);
    await el('run').click();
    assert.equal(await page.locator('[data-tab=pass]').innerText(),'入选 1098');
    assert.equal(await page.locator('[data-tab=unknown]').innerText(),'待核验 0');
    const ordered=[...stocks].sort((a,b)=>{
      const x=key(a),y=key(b);
      return x==null||y==null?Number(x==null)-Number(y==null):sign*(x-y);
    });
    assert.deepEqual(await csvCodes(),ordered.map(s=>s.code));
    assert.ok(await el('run').isEnabled());
  }
}
try{
  const p=await browser.newPage({viewport:{width:1440,height:960}}),errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  const el=id=>p.locator('#'+id);
  const enter=async q=>{await el('query').fill(q);await el('query').press('Enter');};
  await p.goto(new URL('?market=tw',base).href);await el('workspace').waitFor();
  const snap=await (await p.request.get(new URL('data/listed.json',base).href)).json();
  const pe=s=>{const n=Number(String(s.rawPe).replaceAll(',',''));return n>0?n:Infinity;};
  const expected=snap.stocks.filter(s=>s.close!=null&&s.close<30).sort((a,b)=>pe(a)-pe(b)).map(s=>s.code);
  assert.equal(expected.length,466);
  await enter('收盘价低于30元，同时市盈率从低到高排列');await el('run').click();
  assert.equal(await p.locator('[data-tab=unknown]').innerText(),'待核验 1');
  const codes=[];
  do{
    codes.push(...await p.locator('#rows tr[data-focus]').evaluateAll(rows=>rows.map(r=>r.dataset.focus)));
    if(await el('nextPage').isDisabled())break;
    await el('nextPage').click();
  }while(codes.length<=expected.length);
  assert.deepEqual(codes,expected);
  const download=p.waitForEvent('download');await el('exportCsv').click();
  const content=await readFile(await (await download).path(),'utf8');
  assert.deepEqual(content.trim().split(/\r?\n/).slice(1).map(line=>line.split(',')[0]),expected);
  await el('monitor').click();await el('monitorName').fill('复核价格名单');
  await el('monitorForm').getByRole('button').click();await el('close').click();
  await p.reload();await el('workspace').waitFor();await el('monitors').click();
  await p.locator('[data-check-monitor]').first().click();
  assert.match(await p.locator('[data-check-out]').first().innerText(),/基线 466 只 → 当前 466 只，新进 0 只，移出 0 只/);
  await p.locator('[data-delete-monitor]').first().click();assert.equal(await p.locator('[data-check-monitor]').count(),0);
  await el('close').click();
  await enter('市盈率不超过20倍，收盘价低于30元');await el('run').click();
  await enter('把市盈率上限改为15倍，其他条件保持');await el('run').click();
  assert.equal(await p.locator('[data-tab=pass]').innerText(),'入选 136');
  for(let i=0;i<4;i++)await p.locator('#rows [data-compare]').nth(i).check();
  await el('compare').click();assert.equal(await p.locator('#modalBody thead th').count(),5);await el('close').click();
  for(const [value,count] of [['0.3',0],['30',153]]){
    await enter('年化波动率低于0.3');assert.ok(await el('run').isDisabled());
    await p.getByRole('button',{name:'波动率 < '+value+'%',exact:true}).click();await el('run').click();
    assert.equal(await p.locator('[data-tab=pass]').innerText(),'入选 '+count);
  }
  for(const q of ['看看台积电的市盈率','只看台积电']){
    await enter(q);await el('modal').waitFor();assert.match(await el('modalBody').innerText(),/22\.19/);
    await el('close').click();
  }
  await el('marketCN').click();await el('workspace').waitFor();await enter('收盘价严格小于10元');
  await el('run').click();assert.equal(await p.locator('[data-tab=pass]').innerText(),'入选 1930');
  await verifyDraftEdits(p,snap.stocks);
  assert.deepEqual(errors,[]);console.log('PASS: 466 codes in independent PE order, CSV, monitor create/reload/check/delete, four-stock comparison, decimal units, follow-up, single-stock details, strict boundary, all missing-policy branches and full-pool sorts.');
}finally{await browser.close();}
