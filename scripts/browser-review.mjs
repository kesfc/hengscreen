import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const base=process.env.TEST_URL||'http://127.0.0.1:4173/';
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||undefined});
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
  assert.deepEqual(errors,[]);console.log('PASS: 466 codes in independent PE order, CSV, monitor create/reload/check/delete, four-stock comparison, decimal units, follow-up, single-stock details, strict boundary.');
}finally{await browser.close();}
