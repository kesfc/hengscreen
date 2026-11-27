// Reconcile raw fields from the dated exchange report without replacing the archived screen.
export async function verifyValuation(stock,asOf,fetcher=fetch) {
  const ymd=asOf.replaceAll('-','');
  const url='https://www.twse.com.tw/rwd/zh/afterTrading/BWIBBU_d?date='+ymd+'&selectType=ALL&response=json';
  const res=await fetcher(url,{signal:AbortSignal.timeout(12000)});
  if(!res.ok)throw Error('HTTP '+res.status);
  const report=await res.json();
  if(report.stat!=='OK'||report.date!==ymd||!Array.isArray(report.data)||!Array.isArray(report.fields))throw Error('日期或响应结构不符');
  const fields=['證券代號','本益比','股價淨值比','殖利率(%)','財報年/季'];
  const indexes=fields.map(field=>report.fields.indexOf(field));
  if(indexes.includes(-1))throw Error('原表缺少核验字段');
  const rows=report.data.filter(r=>r[indexes[0]]===stock.code);
  if(rows.length!==1)throw Error('没有唯一对应的公司记录');
  const expected=[stock.rawPe,stock.rawPb,stock.rawYield,stock.fiscalQuarter];
  const differences=expected.flatMap((v,i)=>String(rows[0][indexes[i+1]])===String(v)?[]:[fields[i+1]]);
  return {url,differences,date:asOf};
}
