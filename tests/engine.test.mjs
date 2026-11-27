import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {checkSnapshot,difference,screen,validate} from '../dist/engine.mjs';
import {parseIntent} from '../dist/nlp.mjs';

const snapshot=checkSnapshot(JSON.parse(await readFile(new URL('../dist/data/snapshot.json',import.meta.url),'utf8')));
const make=(metric,op,value)=>({metric,op,value});
const base=parseIntent('估值低一些，走势稳一点').conditions;
const exact=screen(snapshot.stocks,base);

test('snapshot, parser, and engine reproduce the pinned demonstration',()=>{
  assert.equal(snapshot.stocks.length,18);
  assert.deepEqual(exact.filter(x=>x.state==='pass').map(x=>x.stock.code).sort(),['1216','2912','3045']);
  const wider=base.map(c=>c.metric==='vol'?{...c,value:50}:c);
  const delta=difference(exact,screen(snapshot.stocks,wider));
  assert.deepEqual(delta.map(d=>[d.code,d.kind]),[['2801','added']]);
  assert.equal(delta[0].past.checks.find(c=>c.metric==='vol').state,'fail');
});
test('missing PE is unknown when needed, an independent failure still excludes',()=>{
  const s=snapshot.stocks.find(x=>x.code==='1218');
  assert.equal(s.pe,null);
  assert.equal(screen([s],[make('pe','lte',25)])[0].state,'unknown');
  assert.equal(screen([s],[make('vol','lte',1000)])[0].state,'pass');
  assert.equal(screen([s],[make('pe','lte',25),make('vol','gt',1000)])[0].state,'fail');
});
test('reject empty, contradictory, invalid, or negative inputs',()=>{
  for(const cs of [[],[make('vol','lt',0)],[make('pe','lte',0)],[make('pe','eq',4),make('pe','gt',4)],[make('vol','lte',NaN)],[make('vol','gte',-1)]]) assert.ok(validate(cs));
  assert.equal(validate([make('vol','gte',0),make('vol','lte',0)]),'');
});
test('equality uses data precision and strict vs inclusive comparisons',()=>{
  const rows=[{code:'X',pe:10,vol:3.00001}];
  assert.equal(screen(rows,[make('pe','lt',10)])[0].state,'fail');
  assert.equal(screen(rows,[make('pe','lte',10)])[0].state,'pass');
  assert.equal(screen(rows,[make('vol','lte',3)])[0].state,'fail');
});
test('snapshot validation fails closed on damaged data',()=>{
  for(const bad of [{},{asOf:'2026-11-27',stocks:[]},{...snapshot,stocks:[snapshot.stocks[0],snapshot.stocks[0]]},{...snapshot,stocks:[{code:'bad',name:'x',pe:'20',vol:12}]}]) assert.throws(()=>checkSnapshot(bad));
});
