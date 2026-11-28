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
  const excludedCodes=under30.filter(s=>![17,24].includes(s.industry)).map(s=>s.code);
  assert.equal(excludedCodes.length,442);
  for(const pair of ['金融和半导体','半导体、金融','金融保險業和半導體業']){
    await fresh();await enter('排除'+pair+'，收盘价低于30元');await el('run').click();
    assert.equal(await page.locator('[data-tab=unknown]').innerText(),'待核验 1');
    assert.deepEqual(await csvCodes(),excludedCodes);
  }
  const peCodes=stocks.filter(s=>![17,2].includes(s.industry)&&meetsLimit(s)).map(s=>s.code);
  assert.equal(peCodes.length,624);
  for(const query of ['排除金融保险业和食品工业，市盈率不超过25倍','排除金融保險業和食品工業，市盈率不超過25倍']){
    await fresh();await enter(query);await el('run').click();
    assert.deepEqual(await csvCodes(),peCodes);
  }
  for(const join of ['和','、']){
    await enter('排除金融股'+join+'收盘价低于30元的半导体股');
    assert.ok(await el('run').isDisabled());
    await page.getByText(/你要排除「金融股」、「收盘价低于30元的半导体股」/).waitFor();
    assert.equal(await page.getByRole('button',{name:/确认采用下列条件/}).count(),0);
  }
  await fresh();await enter('只看金融或半导体，收盘价低于30元');await el('run').click();
  const unionDownload=page.waitForEvent('download');await el('exportCsv').click();
  const csv=await readFile(await (await unionDownload).path(),'utf8');
  const unionRows=csv.trim().split(/\r?\n/).slice(1);
  assert.deepEqual(unionRows.map(line=>line.split(',')[0]),under30.filter(s=>[17,24].includes(s.industry)).map(s=>s.code));
  assert.match(unionRows.find(line=>line.startsWith('2342,')),/符合:保留金融保险业或半导体业（命中半导体业）/);
  for(const edit of ['市盈率改为25倍及以下','把市盈率上限改为不超过25倍']){
    await fresh();await enter('市盈率低于20倍，收盘价低于30元');await el('run').click();
    await enter(edit+'，其他条件不变');await el('run').click();
    assert.deepEqual(await csvCodes(),matching.map(s=>s.code));
  }
  await enter('台积电的营收同比和股息率各是多少');await el('modal').waitFor();
  assert.match(await el('modalBody').innerText(),/营收同比 59\.71%（2026-10.*股息率 1\.01%（2026-11-27，股利年度 114/);
  await el('close').click();assert.ok(await el('run').isDisabled());
  const options=[
    [/保持严格三态/,matching,171],
    [/缺市盈率时直接放行/,inclusive,0],
    [/取消市盈率门槛/,under30,1],
  ];
  const savedRoutes=['我的策略','监控任务'];
  async function saveBoth(name){
    for(const [button,input,form] of [['save','strategyName','saveForm'],['monitor','monitorName','monitorForm']]){
      await el(button).click();await el(input).fill(name);
      await el(form).getByRole('button').click();await el('close').click();
    }
  }
  async function restore(route,name){
    const strategy=route==='我的策略';
    await el(strategy?'library':'monitors').click();
    const entry=page.locator('#modalBody article').filter({has:page.getByText(name,{exact:true})});
    await entry.locator(strategy?'[data-restore]':'[data-restore-monitor]').click();
  }
  await fresh();
  await enter(retention);await el('run').click();
  // Saving must capture the executed strategy even with a different unexecuted draft.
  await enter('收盘价大于60元');
  await saveBoth('保留缺市盈率');
  for(const route of ['add','add after run','replace metric','single sentence',...savedRoutes]){
    for(const [option,expected,unknown] of options){
      await fresh();
      if(savedRoutes.includes(route)){
        await restore(route,'保留缺市盈率');
        assert.match(await el('query').inputValue(),/市盈率缺失的也要保留/);
        assert.match(await el('preview').innerText(),/含 171 只市盈率缺失/);
        await el('run').click();
        assert.deepEqual(await csvCodes(),under30.map(s=>s.code));
        await el('addRule').click();
      }else if(route==='single sentence'){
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
  // Pre-upgrade records only stored per-card approvals. Exercise both legacy shapes.
  await fresh();
  await enter('收盘价低于30元');await el('run').click();
  await saveBoth('旧版仅价格');
  await enter(retention+'，市盈率不超过25倍');
  await page.getByRole('button',{name:/缺市盈率时直接放行/}).click();
  await el('run').click();await saveBoth('旧版已放行');
  for(const route of savedRoutes){
    await fresh();await restore(route,'旧版已放行');
    assert.ok(await el('run').isEnabled());
    await el('run').click();assert.deepEqual(await csvCodes(),inclusive.map(s=>s.code));
  }
  const inclusive29=inclusive.filter(s=>price(s)<29);
  const peOnly=stocks.filter(s=>meetsLimit(s)||lacksPe(s));
  assert.equal(inclusive29.length,367);assert.equal(peOnly.length,892);
  await fresh();
  await enter('市盈率不超过25倍，市盈率缺失的也要保留');
  await page.getByRole('button',{name:/缺市盈率时直接放行/}).click();
  await el('run').click();await saveBoth('单卡重解析');
  for(const route of savedRoutes){
    const equivalentBounds=['≤','<=','不超过'].flatMap(op=>[
      {op,allowMissing:true,expected:inclusive},{op,allowMissing:false,expected:matching},
    ]);
    for(const {op='≤',limit=30,allowMissing=true,expected} of [
      ...equivalentBounds,{limit:29,expected:inclusive29},{limit:null,expected:peOnly},
    ]){
      const name=limit===null?'单卡重解析':'旧版已放行';
      await fresh();await restore(route,name);
      const original=await el('query').inputValue();
      let query=original.replace('≤',op);
      if(limit===29)query=query.replace('30元','29元');
      if(!allowMissing)query=query.replace('（缺数放行）','');
      if(original!==query)await el('query').fill(query);
      await el('parse').click();
      assert.ok(await el('run').isEnabled(),route+' '+name);
      assert.equal(await page.locator('#cards .card').count(),limit===null?1:2);
      const peCard=page.locator('#cards .card').filter({has:page.locator('option[value=pe]:checked')});
      assert.equal(await peCard.locator('[data-field=value]').inputValue(),'25');
      assert.equal(await peCard.locator('[data-field=op]').inputValue(),'lte');
      assert.equal((await peCard.innerText()).includes('缺数放行'),allowMissing);
      if(limit!==null){
        const priceCard=page.locator('#cards .card').filter({has:page.locator('option[value=close]:checked')});
        assert.equal(await priceCard.locator('[data-field=op]').inputValue(),'lt');
        assert.equal(await priceCard.locator('[data-field=value]').inputValue(),String(limit));
      }
      await el('run').click();
      assert.equal(await page.locator('[data-tab=unknown]').innerText(),'待核验 '+(allowMissing?0:missing.length));
      assert.deepEqual(await csvCodes(),expected.map(s=>s.code));
    }
    await fresh();await restore(route,'旧版已放行');
    const invalid=(await el('query').inputValue()).replace('≤','不超过').replace('25倍','25%');
    await el('query').fill(invalid);await el('parse').click();
    assert.ok(await el('run').isDisabled(),'Invalid PE unit must require clarification');
  }
  const legacyCount=await page.evaluate(()=>{
    let changed=0;
    for(const key of Object.keys(localStorage)){
      if(!key.startsWith('hengscreen.strategy.v1.')&&!key.startsWith('hengscreen.monitor.v1.'))continue;
      const entry=JSON.parse(localStorage.getItem(key));
      if(entry.name.startsWith('旧版')){
        if(!Array.isArray(entry.retainMissing))throw Error('Missing preference field in new record');
        delete entry.retainMissing;
        changed++;
        localStorage.setItem(key,JSON.stringify(entry));
      }
    }
    return changed;
  });
  assert.equal(legacyCount,4);
  for(const route of savedRoutes){
    await fresh();await restore(route,'旧版已放行');
    assert.ok(await el('run').isEnabled());
    await el('run').click();assert.deepEqual(await csvCodes(),inclusive.map(s=>s.code));
    await fresh();await restore(route,'旧版仅价格');
    await el('addRule').click();assert.ok(await el('run').isEnabled());
    await el('run').click();assert.deepEqual(await csvCodes(),matching.map(s=>s.code));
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
  await enter('半导体或光电，排除半导体');
  assert.ok(await el('run').isDisabled());
  assert.equal((await el('message').innerText()).split('同一行业不能同时保留和排除').length-1,1);
  await enter('赚钱能力不错、分红还行');
  assert.match(await el('message').innerText(),/待确认（1\/2）/);
  await el('message').getByRole('button',{name:/已披露基本每股盈余/}).click();
  assert.match(await el('message').innerText(),/待确认（2\/2）.*分红还行/);
  assert.ok(await el('run').isDisabled());
  await el('message').getByRole('button').first().click();
  assert.ok(await el('run').isEnabled());
  await enter('最近别暴涨过的稳健标的');
  assert.match(await el('message').innerText(),/待确认（1\/2）.*期末累计涨幅/);
  await el('message').getByRole('button',{name:'20 日累计涨幅 ≤ 10%'}).click();
  assert.ok(await el('run').isDisabled());
  await el('message').getByRole('button',{name:'年化波动率 ≤ 20%'}).click();
  await el('run').click();
  assert.match(await el('summary').innerText(),/20 日涨跌幅 ≤ 10%.*波动率 ≤ 20%/);
  const steadyCodes=snap.stocks.filter(stock=>{
    const prices=stock.closes.map(point=>point.close);
    if(prices.length!==21||prices.some(price=>!(price>0)))return false;
    const returns=prices.slice(1).map((price,i)=>price/prices[i]-1);
    const mean=returns.reduce((sum,x)=>sum+x,0)/returns.length;
    const variance=returns.reduce((sum,x)=>sum+(x-mean)**2,0)/(returns.length-1);
    return Math.sqrt(252*variance)*100<=20&&prices.at(-1)*100<=prices[0]*110;
  }).map(s=>s.code);
  const steadyDownload=p.waitForEvent('download');await el('exportCsv').click();
  const steadyCsv=await readFile(await (await steadyDownload).path(),'utf8');
  assert.deepEqual(steadyCsv.trim().split(/\r?\n/).slice(1).map(line=>line.split(',')[0]).sort(),steadyCodes.sort());
  await el('marketCN').click();await el('workspace').waitFor();await enter('收盘价严格小于10元');
  await el('run').click();assert.equal(await p.locator('[data-tab=pass]').innerText(),'入选 1930');
  await enter('帮我看看贵州茅台现在估值贵不贵，符不符合稳健选股条件？');
  await el('modal').waitFor();
  assert.match(await el('modalBody').innerText(),/2026-08-14.*不含估值.*稳健.*指标和阈值/);
  await el('close').click();assert.ok(await el('run').isDisabled());
  await verifyDraftEdits(p,snap.stocks);
  assert.deepEqual(errors,[]);console.log('PASS: 466 codes in independent PE order, CSV, monitor create/reload/check/delete, four-stock comparison, decimal units, follow-up, single-stock details, strict boundary, missing-policy branches, saved strategy and monitor preferences, legacy records, restored text reparse (384/367/892), and full-pool sorts.');
}finally{await browser.close();}
