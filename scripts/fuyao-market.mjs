import {sourceExpiry} from './fuyao-freshness.mjs';
// Read the documented paginated snapshot only on explicit request. An incomplete response
// cannot be used as a full universe. Keep only the fields used by the screen in memory.
export async function fetchFuyaoMarket(key,fetcher=fetch,clock=Date.now){
  if(!key)throw Error('扶摇尚未配置密钥。');
  const rows=[],seen=new Set(),timestamps=[];
  let total=null;
  const size=100;
  for(let offset=0;total===null||offset<total;offset+=size){
    const response=await fetcher('https://fuyao.aicubes.cn/api/a-share/prices/snapshot?limit='+size+'&offset='+offset,{
      headers:{'X-api-key':key},signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw Error('扶摇 HTTP '+response.status);
    const json=await response.json();
    if(json.code!==0)throw Error('扶摇业务错误 '+String(json.code));
    const data=json.data;
    if(!Number.isSafeInteger(data?.total)||data.total<1||data.total>20000||
       (total!==null&&total!==data.total)||!Number.isFinite(data.timestamp)||data.timestamp<=0||!Array.isArray(data.item))throw Error('扶摇快照总数或来源时间发生异常。');
    total=data.total;
    if(data.item.length!==Math.min(size,total-offset))throw Error('扶摇快照分页缺行。');
    const day=new Date(data.timestamp+8*3600000).toISOString().slice(0,10);
    if(timestamps.length&&day!==timestamps[0].day)throw Error('分页横跨交易日期。');
    timestamps.push({day,ms:data.timestamp});
    for(const s of data.item){
      if(!/^\d{6}\.(SH|SZ|BJ)$/.test(s.thscode)||seen.has(s.thscode))throw Error('扶摇快照含异常或重复证券代码。');
      seen.add(s.thscode);rows.push({code:s.thscode,lastPrice:Number.isFinite(s.last_price)&&s.last_price>0?s.last_price:null,
        dayReturn:Number.isFinite(s.price_change_ratio_pct)?s.price_change_ratio_pct:null,time:data.timestamp});
    }
    if(offset+size<total&&fetcher===fetch)await new Promise(resolve=>setTimeout(resolve,230));
  }
  const now=clock();
  const expiresAt=Math.min(...timestamps.map(t=>sourceExpiry(t.ms,now)));
  return {expiresAt,rows,total,asOf:timestamps[0].day,startMs:Math.min(...timestamps.map(t=>t.ms)),endMs:Math.max(...timestamps.map(t=>t.ms))};
}
