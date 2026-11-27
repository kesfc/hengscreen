const decimal=value=>typeof value==='string'&&/^-?\d+(?:\.\d+)?$/.test(value.trim())?Number(value):null;

export function attachRevenues(snapshot, report) {
  if(!report || report.period!=='2026-10'||report.tableDate!=='2026-11-17'||
     report.marketDate!==snapshot.asOf||report.tableDate>snapshot.asOf||!Array.isArray(report.rows))
    throw Error('营收报告期间或出表日期与快照不符');
  const rows=new Map();
  for(const entry of report.rows){
    const code=entry['公司代號'];
    if(!code||rows.has(code)||entry['資料年月']!=='11510'||entry['出表日期']!=='1151117')throw Error('营收数据行重复或报告期间不符');
    const current=decimal(entry['營業收入-當月營收']),previous=decimal(entry['營業收入-去年當月營收']);
    const reported=decimal(entry['營業收入-去年同月增減(%)']);
    const calculated=current!==null&&previous>0?(current-previous)/previous*100:null;
    if(calculated!==null&&reported!==null&&Math.abs(calculated-reported)>0.01)throw Error('营收同比复算不符：'+code);
    const note=typeof entry['備註']==='string'&&entry['備註'].trim()!=='-'?entry['備註'].trim():'';
    rows.set(code,{current,previous,reported,growth:calculated,note});
  }
  return snapshot.stocks.map(stock=>{
    const revenue=rows.get(stock.code)??null;
    return {...stock,revenue,growth:revenue?.growth??null};
  });
}
