// Snapshot prices and entered thresholds are decimal quantities, including signed percentages.
function decimalFraction(value){
  const [mantissa,exponent='0']=String(value).toLowerCase().split('e');
  const [whole,fraction='']=mantissa.split('.');
  const places=fraction.length-Number(exponent);
  const digits=BigInt(whole+fraction);
  return places<0?[digits*10n**BigInt(-places),1n]:[digits,10n**BigInt(places)];
}

function changeFraction(close,start){
  const [end,endScale]=decimalFraction(close);
  const [begin,beginScale]=decimalFraction(start);
  const base=begin*endScale;
  return [100n*(end*beginScale-base),base];
}

export function priceReturn(close,start){
  if(!(close>0&&start>0))return null;
  const [numerator,denominator]=changeFraction(close,start);
  return Number(numerator)/Number(denominator);
}

// A repeating ratio can round to the same JS number as a finite decimal threshold.
export function comparePriceReturn(close,start,threshold){
  const [numerator,denominator]=changeFraction(close,start);
  const [limit,scale]=decimalFraction(threshold);
  const difference=numerator*scale-limit*denominator;
  return difference<0n?-1:difference>0n?1:0;
}
