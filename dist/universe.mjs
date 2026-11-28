import {priceReturn} from './price-return.mjs';
import {simplifyName} from './name-search.mjs';
import {checkSnapshot} from './engine.mjs';

export function prepareUniverse(raw) {
  const data=checkSnapshot(raw);
  const dates=data.timeframe?.dates;
  if(!Array.isArray(dates)||dates.length!==21||new Set(dates).size!==21||
     dates.at(-1)!==data.asOf||dates.some((d,i)=>!/^\d{4}-\d{2}-\d{2}$/.test(d)||(i>0&&d<=dates[i-1]))||
     data.asOf!=='2026-11-27'||data.researchAsOf!=='2026-11-28') throw Error('行情或财报快照日期不符');
  if(data.stocks.length!==1098)throw Error('公司行数与本期名录不符');
  data.stocks=data.stocks.map(s=>{
    if(!Array.isArray(s.closes)||s.closes.length!==21||s.closes.some((p,i)=>p.date!==dates[i]||(p.close!==null&&!(Number.isFinite(p.close)&&p.close>0)))||s.close!==s.closes.at(-1).close)throw Error(s.code+' 收盘记录异常');
    if(['eps','pb','divYield'].some(k=>s[k]!==null&&!Number.isFinite(s[k]))||!Number.isInteger(s.industry))throw Error(s.code+' 财报或行业字段异常');
    const start=s.closes[0].close;
    return {...s,name:simplifyName(s.name),periodReturn:priceReturn(s.close,start)};
  });
  return data;
}

// Missing closes break the line instead of connecting prices across the gap.
export function priceLine(points,width,height) {
  const values=points.map(p=>p.close).filter(Number.isFinite);
  if(!values.length)return '';
  const min=Math.min(...values),max=Math.max(...values);
  let drawing=false;
  return points.map(({close},i)=>{
    if(!Number.isFinite(close)){drawing=false;return '';}
    const x=2+(width-4)*i/(points.length-1);
    const y=max===min?height/2:2+(height-4)*(max-close)/(max-min);
    const command=drawing?'L':'M'; drawing=true;
    return command+x.toFixed(1)+' '+y.toFixed(1);
  }).join(' ');
}
