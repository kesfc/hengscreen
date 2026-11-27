// Local verification uses an independent one-pass variance. --online also
// checks individual-stock snapshots against the exchange's market-wide reports.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const data = JSON.parse(await readFile(new URL('../dist/data/snapshot.json', import.meta.url), 'utf8'));
const { asOf, stocks, timeframe } = data;
assert.equal(stocks.length, 18);
assert.equal(new Set(stocks.map(s => s.code)).size, stocks.length);
assert.equal(timeframe.dates.length, 21);
assert.deepEqual([...new Set(timeframe.dates)].sort(), timeframe.dates);
assert.equal(timeframe.dates.at(-1), asOf);
for (const stock of stocks) {
  assert.deepEqual(stock.closes.map(p => p.date), timeframe.dates);
  assert.equal(stock.close, stock.closes.at(-1).close);
  const pe = Number(stock.rawPe);
  assert.equal(stock.pe, pe > 0 ? pe : null);
  if (stock.closes.some(p => !(p.close > 0))) {
    assert.equal(stock.vol, null);
    continue;
  }
  let m = 0, m2 = 0;
  for (let i = 1; i < stock.closes.length; i++) {
    const r = (stock.closes[i].close - stock.closes[i - 1].close) / stock.closes[i - 1].close;
    const delta = r - m;
    m += delta / i;
    m2 += delta * (r - m);
  }
  assert.ok(Math.abs(Math.sqrt(m2 / 19) * Math.sqrt(252) * 100 - stock.vol) < 1e-8, stock.code);
}
const selected = v => stocks.filter(s => s.pe !== null && s.vol !== null && s.pe <= 25 && s.vol <= v).map(s => s.code);
assert.deepEqual(selected(30), ['1216', '2912', '3045']);
assert.deepEqual(selected(50), ['1216', '2801', '2912', '3045']);
assert.equal(stocks.find(s => s.code === '1218').pe, null);
console.log('LOCAL PASS: 18 unique stocks, 21 common dates, raw PE, independent volatility, threshold delta, real missing PE.');

async function report(url) {
  await sleep(400);
  const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  assert.equal(response.status, 200, url);
  const json = await response.json();
  assert.equal(json.stat, 'OK', url);
  return json;
}
function indexedRows(table, field) {
  const key = table.fields.indexOf('證券代號');
  const val = table.fields.indexOf(field);
  assert.ok(key >= 0 && val >= 0, field);
  return new Map(table.data.map(row => {
    const s = String(row[val]).replaceAll(',', '').trim();
    return [row[key], s && Number.isFinite(Number(s)) ? Number(s) : null];
  }));
}
if (process.argv.includes('--online')) {
  const base = 'https://www.twse.com.tw/rwd/zh/afterTrading/';
  let observations = 0;
  for (const [i, date] of timeframe.dates.entries()) {
    const response = await report(base + 'MI_INDEX?date=' + date.replaceAll('-', '') + '&type=ALL&response=json');
    const table = response.tables.find(t => t?.fields?.includes('證券代號') && t.fields.includes('收盤價'));
    const close = indexedRows(table, '收盤價');
    for (const stock of stocks) {
      assert.equal(stock.closes[i].close, close.get(stock.code) ?? null, date + ' ' + stock.code);
      observations++;
    }
  }
  const daily = await report(base + 'BWIBBU_d?date=' + asOf.replaceAll('-', '') + '&selectType=ALL&response=json');
  const pe = indexedRows(daily, '本益比');
  for (const stock of stocks) {
    assert.ok(pe.has(stock.code), stock.code);
    assert.equal(stock.pe, pe.get(stock.code), stock.code);
  }
  console.log('ONLINE PASS:', observations, 'closes and', stocks.length, 'PE fields agree with market-wide reports.');
}
