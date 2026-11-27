// Build the dated universe only while the rolling public registers match this release.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { attachRevenues } from '../dist/revenue.mjs';
const dir = new URL('../dist/data/', import.meta.url);
const fixture = JSON.parse(await readFile(new URL('snapshot.json',dir),'utf8'));
const {asOf,timeframe} = fixture;
const api = 'https://openapi.twse.com.tw/v1/opendata/';
const daily = 'https://www.twse.com.tw/rwd/zh/afterTrading/';
async function get(url) {
  const response = await fetch(url,{signal:AbortSignal.timeout(45000)});
  if (!response.ok) throw Error(url+' HTTP '+response.status);
  return response.json();
}
function index(rows, key) {
  const map = new Map(rows.map(row=>[row[key],row]));
  assert.equal(map.size,rows.length,'duplicate identifier');
  return map;
}
function numeric(value) {
  if (typeof value!=='string' || !/^-?[\d,]+(?:\.\d+)?$/.test(value.trim())) return null;
  const n=Number(value.replaceAll(',',''));
  return Number.isFinite(n)?n:null;
}
const masterUrl=api+'t187ap03_L', revenueUrl=api+'t187ap05_L', epsUrl=api+'t187ap14_L';
const master=await get(masterUrl), revenues=await get(revenueUrl), earnings=await get(epsUrl);
assert.ok(master.length && master.every(x=>x['出表日期']==='1151127'));
assert.ok(earnings.length && earnings.every(x=>x['出表日期']==='1151128'));
const earn=index(earnings.filter(x=>x['年度']==='115'&&x['季別']==='3'),'公司代號');
const peUrl=daily+'BWIBBU_d?date=20261127&selectType=ALL&response=json';
const pe=await get(peUrl);
assert.equal(pe.date,'20261127'); assert.equal(pe.stat,'OK');
const valuation=index(pe.data,pe.fields.indexOf('證券代號'));
const dailyCloses=[];
for(const date of timeframe.dates) {
  const ymd=date.replaceAll('-','');
  const report=await get(daily+'MI_INDEX?date='+ymd+'&type=ALL&response=json');
  assert.equal(report.date,ymd); assert.equal(report.stat,'OK');
  const table=report.tables.find(t=>t?.fields?.includes('證券代號')&&t.fields.includes('收盤價'));
  assert.ok(table);
  dailyCloses.push(new Map(table.data.map(row=>[row[table.fields.indexOf('證券代號')],numeric(row[table.fields.indexOf('收盤價')])])));
  await pause(300);
}
const known=index(fixture.stocks,'code');
const stocks=master.map(row=>{
  const code=row['公司代號'],officialName=row['公司簡稱'].trim();
  const sample=known.get(code), entry=earn.get(code), price=valuation.get(code);
  const rawPe=price?.[pe.fields.indexOf('本益比')]??null;
  const closes=timeframe.dates.map((date,i)=>({date,close:dailyCloses[i].get(code)??null}));
  let vol=null;
  if(closes.every(p=>p.close>0)){
    const returns=closes.slice(1).map((p,i)=>p.close/closes[i].close-1);
    const mean=returns.reduce((s,v)=>s+v,0)/returns.length;
    vol=Math.sqrt(returns.reduce((s,v)=>s+(v-mean)**2,0)/(returns.length-1))*Math.sqrt(252)*100;
  }
  const sourceUrls=[...new Set(timeframe.dates.map(d=>d.slice(0,7).replace('-','')+'01'))].map(d=>daily+'STOCK_DAY?date='+d+'&stockNo='+code+'&response=json');
  const rawPb=price?.[pe.fields.indexOf('股價淨值比')]??null,rawYield=price?.[pe.fields.indexOf('殖利率(%)')]??null;
  return {code,officialName,industry:Number(row['產業別']),rawPb,rawYield,pb:numeric(rawPb)>0?numeric(rawPb):null,divYield:numeric(rawYield),dividendYear:price?.[pe.fields.indexOf('股利年度')]??null,name:sample?.name??officialName,sector:entry?.['產業別']??('交易所行业代码 '+row['產業別']),pe:numeric(rawPe)>0?numeric(rawPe):null,rawPe,vol,close:closes.at(-1).close,closes,sourceUrls,valuationUrl:peUrl,fiscalQuarter:price?.[pe.fields.indexOf('財報年/季')]??null,eps:numeric(entry?.['基本每股盈餘(元)']),rawEps:entry?.['基本每股盈餘(元)']??null};
}).sort((a,b)=>a.code.localeCompare(b.code));
assert.equal(index(stocks,'code').size,master.length);
const fields=['公司代號','資料年月','出表日期','營業收入-當月營收','營業收入-去年當月營收','營業收入-去年同月增減(%)','備註'];
const financials={period:'2026-10',tableDate:'2026-11-17',marketDate:asOf,source:revenueUrl,csvSource:'https://mopsfin.twse.com.tw/opendata/t187ap05_L.csv',rows:revenues.map(row=>Object.fromEntries(fields.map(k=>[k,row[k]])))};
const snapshot={...fixture,poolLabel:'台湾证券交易所上市公司',poolDefinition:'以 2026-11-27 交易所上市公司基本资料名录为准，每个公司代码保留一行，含名录列示的 10 档台湾存托凭证（TDR）。未覆盖上柜、兴柜及其他交易所；基金、权证不在此名录。',researchAsOf:'2026-11-28',earningsPeriod:'2026 年第三季',earningsTableDate:'2026-11-28',revenuePeriod:financials.period,revenueTableDate:financials.tableDate,urls:{...fixture.urls,master:masterUrl,eps:epsUrl},stocks};
const joined=attachRevenues(snapshot,financials);
for(const s of fixture.stocks){
  const full=stocks.find(r=>r.code===s.code);
  assert.deepEqual(full.closes,s.closes,s.code); assert.equal(full.pe,s.pe,s.code);
}
await writeFile(new URL('listed.json',dir),JSON.stringify(snapshot));
await writeFile(new URL('listed-revenue.json',dir),JSON.stringify(financials));
console.log('Companies',stocks.length,'valid',Object.fromEntries(['pe','vol','growth','eps'].map(k=>[k,joined.filter(s=>Number.isFinite(s[k])).length])));
