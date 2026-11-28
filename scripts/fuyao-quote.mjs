import {sourceExpiry} from './fuyao-freshness.mjs';
// Local, opt-in financial tool. Prints a single authorized quote; never writes provider data to dist.
import {pathToFileURL} from 'node:url';
export async function fetchFuyaoQuote(code,key,fetcher=fetch,clock=Date.now){
  if(!/^\d{6}\.(SH|SZ|BJ)$/.test(code))throw Error('请输入单个 A 股代码，含 .SH、.SZ 或 .BJ。');
  if(!key)throw Error('本机未配置扶摇密钥。公开工作台仍可使用 A 股历史归档。');
  const res=await fetcher('https://fuyao.aicubes.cn/api/a-share/prices/snapshot?thscodes='+code,{headers:{'X-api-key':key},signal:AbortSignal.timeout(12000)});
  if(!res.ok)throw Error('扶摇 HTTP '+res.status);
  const json=await res.json();
  if(json.code!==0)throw Error('扶摇业务错误 '+String(json.code)+'，请核对授权或服务状态。');
  const d=json.data,item=d?.item?.find(r=>r.thscode===code);
  if(!item||!Number.isFinite(d.timestamp)||d.timestamp<=0||!Number.isFinite(item.last_price)||item.last_price<=0)throw Error('缺少指定标的、有效来源时间或成交价。');
  sourceExpiry(d.timestamp,clock());
  return {source:'扶摇行情快照',thscode:code,timestamp:new Date(d.timestamp).toISOString(),last_price:item.last_price,currency:'CNY',request_id:json.request_id??null};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{console.log(JSON.stringify(await fetchFuyaoQuote(process.argv[2]??'',process.env.HITHINK_FINANCE_API_KEY||process.env.FUYAO_API_KEY),null,2));}
  catch(e){console.error(e.message);process.exitCode=1;}
}
