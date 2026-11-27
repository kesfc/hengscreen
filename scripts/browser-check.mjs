// Optional browser regression. Install playwright locally or set PLAYWRIGHT_MODULE.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const base=process.env.TEST_URL||'http://127.0.0.1:4173/';
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||undefined});
try{
  const p=await browser.newPage({viewport:{width:1440,height:960}});
  const errors=[];
  p.on('pageerror',err=>errors.push(err.message));
  const el=id=>p.locator('#'+id);
  const query=async(text)=>{await el('query').fill(text);await p.waitForFunction(()=>document.querySelector('#parseState').textContent==='已自动解析');};
  const tw=new URL(base);tw.searchParams.set('market','tw');await p.goto(tw.href);await el('workspace').waitFor();
  assert.match(await el('poolTag').innerText(),/1098/);
  const first=await el('rows').locator('tr').first().innerText();
  await el('nextPage').click();assert.notEqual(await el('rows').locator('tr').first().innerText(),first);
  await el('stockSearch').fill('2330');assert.equal(await el('rows').locator('tr').count(),1);await el('stockSearch').fill('');
  await query('能赚钱的');assert.ok(await el('run').isDisabled());
  await p.getByRole('button',{name:/公司本身盈利/}).click();await el('run').click();
  assert.match(await el('tabs').innerText(),/入选 867/);
  await query('低估值、高估值');assert.ok(await el('run').isDisabled());assert.match(await el('message').innerText(),/同时要求/);
  await p.locator('[data-remove]').last().click();assert.equal(await p.locator('.card').count(),1);assert.ok(await el('run').isEnabled());
  await p.locator('input[data-field="value"]').fill('20');await el('addRule').click();await p.locator('[data-remove]').last().click();
  await el('run').click();assert.match(await el('summary').innerText(),/20倍/);
  await el('save').click();await el('strategyName').fill('浏览器回归');await el('saveForm').getByRole('button').click();
  await p.reload();await el('workspace').waitFor();await el('library').click();await p.locator('[data-restore]').first().click();assert.equal(await p.locator('input[data-field="value"]').inputValue(),'20');
  await query('经营好转，估值合理，走势稳');await p.getByRole('button',{name:'采用营收同比 > 0%'}).click();await el('run').click();assert.match(await el('tabs').innerText(),/入选 76/);
  await query('营收同比收紧到7%，其他条件不变');await el('run').click();assert.match(await el('tabs').innerText(),/入选 54/);
  await el('rows').locator('input').nth(0).check();await el('rows').locator('input').nth(1).check();await el('compare').click();assert.match(await el('modalBody').innerText(),/基本每股盈余/);await el('close').click();
  await query('不要金融股，股息率大于3%');await el('run').click();assert.match(await el('summary').innerText(),/排除金融保险业/);
  await query('台积电现在能买吗');assert.ok(await el('run').isDisabled());assert.ok(!(await el('modal').isVisible()));
  await p.setViewportSize({width:390,height:844});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'mobile viewport overflow');
  await p.route('**/listed-revenue.json',r=>r.fulfill({status:503,body:'unavailable'}));await p.reload();await el('workspace').waitFor();assert.match(await el('financialStatus').innerText(),/503/);
  await query('营收同比大于0%');await el('run').click();assert.match(await el('tabs').innerText(),/待核验 1098/);
  await p.route('**/listed.json',r=>r.fulfill({status:503,body:'unavailable'}));await p.reload();await el('error').waitFor();assert.ok(await el('workspace').isHidden());
  await p.unroute('**/listed.json');await p.unroute('**/listed-revenue.json');await p.getByRole('button',{name:'重新加载'}).click();await el('workspace').waitFor();
  assert.deepEqual(errors,[]);console.log('Browser PASS: paging, search, ambiguity, conflicting drafts, edit/delete, save/restore, 76→54, comparison, industry, compliance, mobile, 503/retry.');
}finally{await browser.close();}