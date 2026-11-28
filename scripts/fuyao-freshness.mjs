const minute=60_000,day=1440*minute,shanghai=480*minute;

export function sourceExpiry(stamp,now=Date.now(),{
  closures=(process.env.FUYAO_CLOSED_DATES||'').split(',').map(x=>x.trim()),
  delayMinutes=Number(process.env.FUYAO_DELAY_MINUTES||15)
}={}){
  if(!Number.isFinite(stamp)||!Number.isFinite(delayMinutes)||delayMinutes<=0||delayMinutes>60)
    throw Error('行情来源时间或允许延迟配置无效。');
  if(stamp>now+minute)throw Error('行情来源时间晚于当前时间，无法核验。');
  const midnight=Math.floor((stamp+shanghai)/day)*day-shanghai;
  const time=(stamp-midnight)/minute;
  const session=d=>{
    const local=new Date(d+shanghai);
    return ![0,6].includes(local.getUTCDay())&&!closures.includes(local.toISOString().slice(0,10));
  };
  let end=stamp+delayMinutes*minute;
  if(!session(midnight))throw Error('来源时间落在配置的休市日，无法确认为最新交易快照。');
  if(time>=900){
    let next=midnight+day;
    while(!session(next))next+=day;
    end=next+555*minute;
  }else if(time>=690&&time<780)end=midnight+780*minute;
  if(now>=end)throw Error('行情快照已过期，请重新取数；旧数据不能作为最新成交价筛选。');
  return end;
}
