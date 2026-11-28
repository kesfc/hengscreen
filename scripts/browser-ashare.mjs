import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {readAShare} from '../dist/ashare.mjs';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const raw=JSON.parse(await readFile(new URL('../dist/data/ashare.json',import.meta.url),'utf8'));
const stocks=readAShare(raw).stocks;
const total=limit=>stocks.filter(s=>s.periodReturn>0&&s.vol!==null&&s.vol<=limit).length;
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||undefined});
try{
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const $=id=>page.locator('#'+id);
  const input=async text=>{await $('query').fill(text);await $('query').press('Enter');};
  await page.goto(process.env.TEST_URL||'http://127.0.0.1:4173/');
  await $('workspace').waitFor();
  assert.equal(await $('marketCN').getAttribute('aria-current'),'page');
  assert.match(await $('poolTag').innerText(),/5,384/);
  for(const text of ['今天波动率小于30%','沪深A股20日涨跌幅大于0%','只要主板低波动']){
    await input(text);assert.ok(await $('run').isDisabled(),text);
  }
  for(const [query,reason] of [['收盘价在10到20元以外','区间外'],['收盘价低于20美元','美元'],['收盘价低于20元的银行股','银行股'],['收盘价低于20元排除ST','排除ST']]){
    await input(query);
    assert.ok(await $('run').isDisabled(),query);
    assert.ok((await $('message').innerText()).includes(reason),query);
  }
  await input('收盘价10到20元');await $('run').click();await $('continueRule').click();
  assert.match(await $('query').inputValue(),/上限调整到25元/);
  await $('run').click();
  assert.match(await $('summary').innerText(),/≥ 10元.*≤ 25元/);
  await input('A股能赚钱的，波动率低于30%');
  await page.getByRole('button',{name:/切换台股，核验公司本身盈利/}).click();
  await $('workspace').waitFor();
  assert.equal(await $('marketTW').getAttribute('aria-current'),'page');
  assert.match(await $('cards').innerText(),/已确认口径/);
  await $('run').click();
  assert.match(await $('summary').innerText(),/基本每股盈余 > 0元.*波动率 < 30%/);
  await $('marketCN').click();await $('workspace').waitFor();
  const original='经营改善、估值合理、走势相对稳定';
  await input(original);assert.ok(await $('run').isDisabled());
  await page.getByRole('button',{name:'切换台股，用原句核验财报与行情'}).click();
  await $('workspace').waitFor();assert.equal(await $('marketTW').getAttribute('aria-current'),'page');
  assert.equal(await $('query').inputValue(),original);
  await page.getByRole('button',{name:'采用营收同比 > 0%'}).click();await $('run').click();
  assert.equal(await $('tabs').locator('[data-tab=pass]').innerText(),'入选 76');
  await $('marketCN').click();await $('workspace').waitFor();
  await input(original);await page.getByRole('button',{name:'仅按已识别条件筛 A 股'}).click();
  await $('run').click();assert.match(await $('summary').innerText(),/波动率/);
  assert.doesNotMatch(await $('summary').innerText(),/营收|市盈率/);
  await input('A股20日涨跌幅大于0%，波动率不超过30%');await $('run').click();
  assert.equal(await $('tabs').locator('[data-tab=pass]').innerText(),'入选 '+total(30));
  await $('tabs').locator('[data-tab=fail]').click();await $('stockSearch').fill('老白干酒');
  await $('rows').locator('[data-detail]').click();assert.match(await $('modalBody').innerText(),/30\.002%/);await $('close').click();
  await input('波动率放宽到40%，其他条件不变');await $('run').click();
  assert.equal(await $('tabs').locator('[data-tab=pass]').innerText(),'入选 '+total(40));
  await $('rows').locator('input').nth(0).check();await $('rows').locator('input').nth(1).check();await $('compare').click();
  assert.match(await $('modalBody').innerText(),/CNY/);assert.doesNotMatch(await $('modalBody').innerText(),/TWD|台股/);await $('close').click();
  await $('save').click();await $('strategyName').fill('A股回归样例');await $('saveForm').getByRole('button').click();await $('close').click();
  await input('市盈率低于10倍');assert.ok(await $('run').isDisabled());assert.match(await $('message').innerText(),/缺少市盈率/);
  await input('贵州茅台现在能买吗');assert.ok(await $('run').isDisabled());
  await $('tabs').locator('[data-tab=all]').click();await $('stockSearch').fill('600519');await $('rows').locator('[data-detail]').click();
  assert.match(await $('modalBody').innerText(),/600519/);assert.match(await $('modalBody').innerText(),/2026-08-14/);await $('close').click();
  await $('marketTW').click();await $('workspace').waitFor();await $('library').click();assert.doesNotMatch(await $('modalBody').innerText(),/A股回归样例/);await $('close').click();
  await $('marketCN').click();await $('workspace').waitFor();await $('library').click();await page.locator('[data-restore]').first().click();assert.equal(await page.locator('#cards .card').count(),2);
  await page.route('**/ashare.json',r=>r.fulfill({status:503,body:'unavailable'}));await page.reload();await $('error').waitFor();assert.ok(await $('workspace').isHidden());
  await page.unroute('**/ashare.json');await page.getByRole('button',{name:'重新加载'}).click();await $('workspace').waitFor();
  assert.deepEqual(errors,[]);console.log('A-share browser PASS:',stocks.length,'codes;',total(30),'→',total(40),'matches; real evidence, missing fields, comparison, saved strategy, market switching, 503/retry.');
}finally{await browser.close();}
