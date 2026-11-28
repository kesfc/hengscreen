import {fetchFuyaoMarket} from './fuyao-market.mjs';
import {fetchFuyaoQuote} from './fuyao-quote.mjs';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const directory = fileURLToPath(new URL('../dist/', import.meta.url));
const mime = {'.html':'text/html; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.json':'application/json; charset=utf-8'};
const port = Number(process.env.PORT || 4173);
let marketRequest,marketCache;
async function localMarket(key){
  if(marketCache&&Date.now()<marketCache.payload.expiresAt&&Date.now()-marketCache.time<60000)return marketCache.payload;
  if(!marketRequest)marketRequest=fetchFuyaoMarket(key).then(payload=>{marketCache={time:Date.now(),payload};return payload;}).finally(()=>{marketRequest=null;});
  return marketRequest;
}
createServer(async (req,res)=>{
  try {
    const url = new URL(req.url,'http://localhost');
    if(url.pathname.startsWith('/api/fuyao/')){
      res.setHeader('Content-Type','application/json; charset=utf-8');
      res.setHeader('Cache-Control','no-store');
      const localHosts=['127.0.0.1:'+port,'localhost:'+port];
      if(!localHosts.includes(req.headers.host)){res.writeHead(403).end('{}');return;}
      const key=process.env.HITHINK_FINANCE_API_KEY||process.env.FUYAO_API_KEY;
      if(url.pathname==='/api/fuyao/status'&&req.method==='GET'){res.end(JSON.stringify({enabled:!!key}));return;}
      if(!['/api/fuyao/market','/api/fuyao/quote'].includes(url.pathname)){res.writeHead(404).end('{}');return;}
      if(req.method!=='POST'||req.headers.origin!=='http://'+req.headers.host||req.headers['x-research-request']!=='1'){res.writeHead(403).end('{}');return;}
      try{res.end(JSON.stringify(url.pathname.endsWith('/market')?await localMarket(key):await fetchFuyaoQuote(url.searchParams.get('code')??'',key)));}
      catch(e){res.writeHead(key?502:503).end(JSON.stringify({error:e.message}));}
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    const file = path.resolve(directory,'.'+decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (path.relative(directory,file).startsWith('..')) { res.writeHead(403).end(); return; }
    const contents = await readFile(file);
    res.writeHead(200,{'Content-Type':mime[path.extname(file)] || 'application/octet-stream','Cache-Control':'no-store'});
    res.end(req.method === 'HEAD' ? undefined : contents);
  } catch { res.writeHead(404).end('Not found'); }
}).listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port));
