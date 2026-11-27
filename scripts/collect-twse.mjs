// Node.js 20+. Fetch only identified public TWSE observations; no API key.
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const asOf = '2026-11-27';
const pool = [
  ['1101', '台泥', '水泥'], ['1216', '统一', '食品'], ['1218', '泰山', '食品'], ['1301', '台塑', '塑料'],
  ['2002', '中钢', '钢铁'], ['2303', '联电', '半导体'], ['2308', '台达电', '电子零组件'],
  ['2317', '鸿海', '电子制造'], ['2330', '台积电', '半导体'], ['2357', '华硕', '电脑'],
  ['2412', '中华电', '电信'], ['2454', '联发科', '半导体'],
  ['2603', '长荣', '航运'], ['2801', '彰银', '金融'], ['2881', '富邦金', '金融'],
  ['2882', '国泰金', '金融'], ['2912', '统一超', '零售'], ['3045', '台湾大', '电信'],
];
const urls = {
  priceDataset: 'https://data.gov.tw/dataset/11549',
  valuationDataset: 'https://data.gov.tw/dataset/11547',
  license: 'https://data.gov.tw/license',
  valuationDefinition: 'https://www.twse.com.tw/zh/trading/historical/bwibbu.html',
};
const attribution = '金融监督管理委员会证券期货局／台湾证券交易所，2026 年「個股日成交資訊」「個股日本益比、殖利率及股價淨值比」收盘数据。原始数据依政府資料開放授權條款第 1 版（Open Government Data License v1.0）发布。本产品节选收盘价和本益比，自行计算波动率。';

function marketUrl(report, month, code) {
  const url = new URL('https://www.twse.com.tw/rwd/zh/afterTrading/' + report);
  url.searchParams.set('date', month.replace('-', '') + '01');
  if (code) url.searchParams.set('stockNo', code);
  url.searchParams.set('response', 'json');
  return url.href;
}

async function readReport(url) {
  let lastError;
  for (let i = 0; i < 3; i++) {
    await sleep(220 + i * 1200);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const report = await response.json();
      if (report.stat !== 'OK' || !report.data?.length || !report.fields?.length) {
        throw new Error('unexpected report status: ' + report.stat);
      }
      return report;
    } catch (error) { lastError = error; }
  }
  throw new Error(url + ' — ' + lastError.message);
}

function isoDate(value) {
  const match = String(value).match(/^(\d{2,3})(?:\/|年)(\d{1,2})(?:\/|月)(\d{1,2})日?$/);
  if (!match) throw new Error('Unexpected Taiwan-calendar date ' + value);
  return [Number(match[1]) + 1911, match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-');
}

function numberOrNull(raw) {
  const s = String(raw ?? '').replaceAll(',', '').trim();
  if (!s || /^[-－—–]+$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error('Unrecognized numeric field ' + raw);
  return n;
}

function rowsByDate(report, field) {
  const dateColumn = report.fields.indexOf('日期'), valueColumn = report.fields.indexOf(field);
  if (dateColumn < 0 || valueColumn < 0) throw new Error('Missing date or field ' + field);
  return new Map(report.data.map(row => [isoDate(row[dateColumn]), row[valueColumn]]));
}

function annualizedVol(closes) {
  if (closes.length !== 21 || closes.some(q => !(q.close > 0))) return null;
  const returns = closes.slice(1).map((q, i) => q.close / closes[i].close - 1);
  const mean = returns.reduce((sum, v) => sum + v, 0) / returns.length;
  const variance = returns.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (returns.length - 1);
  return Math.sqrt(252 * variance) * 100;
}

const month = asOf.slice(0, 7);
const previousDate = new Date(month + '-01T00:00:00Z');
previousDate.setUTCMonth(previousDate.getUTCMonth() - 1);
const months = [previousDate.toISOString().slice(0, 7), month];
const calendarUrls = months.map(m => marketUrl('FMTQIK', m));
const allDates = [];
for (const url of calendarUrls) {
  const report = await readReport(url);
  allDates.push(...rowsByDate(report, '成交筆數').keys());
}
const dates = [...new Set(allDates)].filter(d => d <= asOf).sort().slice(-21);
if (dates.length !== 21 || dates.at(-1) !== asOf) throw new Error('Incomplete trading calendar');
const stocks = [];
for (const [code, name, sector] of pool) {
  const sourceUrls = [...new Set(dates.map(d => d.slice(0, 7)))].map(m => marketUrl('STOCK_DAY', m, code));
  const priceMap = new Map();
  for (const url of sourceUrls) {
    const report = await readReport(url);
    for (const [date, value] of rowsByDate(report, '收盤價')) priceMap.set(date, numberOrNull(value));
  }
  const valuationUrl = marketUrl('BWIBBU', month, code);
  const valuation = await readReport(valuationUrl);
  const rawPe = rowsByDate(valuation, '本益比').get(asOf);
  const fiscalQuarter = rowsByDate(valuation, '財報年/季').get(asOf) ?? null;
  const pe = numberOrNull(rawPe);
  const closes = dates.map(date => ({ date, close: priceMap.get(date) ?? null }));
  const vol = annualizedVol(closes);
  stocks.push({
    code, name, sector, pe: pe > 0 ? pe : null, vol, close: closes.at(-1).close,
    currency: 'TWD', sourceUrl: sourceUrls.at(-1), sourceUrls, valuationUrl, closes,
    rawPe: rawPe ?? null, fiscalQuarter, missing: {
      pe: pe > 0 ? null : '交易所未提供有效正本益比。参考每股盈利非正、数据不足等均可能导致此情形。',
      vol: vol === null ? '窗口内至少一个交易日缺少有效收盘价。' : null,
    },
  });
  console.log(code, name, pe, vol?.toFixed(2) ?? 'N/A');
}

const snapshot = {
  asOf, timezone: 'Asia/Taipei', market: '台湾证券交易所', poolLabel: '台股研究样本',
  poolDefinition: '手工固定的 18 只台湾上市普通股，覆盖多个行业。行业为展示用中文分组，不代表官方行业分类。样本并非指数成分。',
  timeframe: { start: dates[0], end: asOf, dates, tradingDays: 20, annualization: 252 },
  methodology: {
    pe: '交易所公布的本益比（倍），采用最近已申报四季参考税后盈利。参考每股盈利非正时交易所不计算，以缺失显示。',
    vol: '同一交易日历的 21 个未复权收盘价得到 20 个日简单收益率。样本标准差（分母 19） × √252 × 100，单位为 %。除权息等公司行动可能影响该指标；结果为历史波动，不代表未来走势。',
    close: '当日未复权收盘价，单位为新台币／股。',
  },
  source: '台湾证券交易所（TWSE）', attribution, urls, calendarUrls, stocks,
};
const output = fileURLToPath(new URL('../dist/data/snapshot.json', import.meta.url));
await mkdir(path.dirname(output), {recursive: true});
const temp = output + '.' + process.pid + '.tmp';
await writeFile(temp, JSON.stringify(snapshot, null, 2) + '\n');
await rename(temp, output);
console.log('Wrote ' + stocks.length + ' stocks to ' + output);
