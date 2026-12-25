// Uses an existing checked archive. No supplier or browser access.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {readJob,decisions,planCuts,validateQuotes,measureBox} from '../dist/order-model.js';
import {costTrade} from '../dist/dfm.js';
import {load} from './vendor.mjs';
globalThis.JSZip=load('jszip.min');
const rules=JSON.parse(fs.readFileSync(new URL('../dist/stock-4130.json',import.meta.url)));
const bytes=fs.readFileSync(process.argv[2]);
const {job,scene,zip}=await readJob(bytes,rules);
const count=(map,mode)=>planCuts(map,mode).reduce((s,{b})=>s+b.qty,0);
const {byKey}=decisions(job,rules,true);
const cost=costTrade({scs:180.01,osh:274.13,credit:150,percent:50});
assert.equal(cost.oshValue,137.07);
assert.equal(cost.scsCash,30.01);
assert.equal(cost.lowerCash,'SendCutSend');
assert.equal(cost.lowerCost,'OSH Cut');
assert.throws(()=>costTrade({scs:1,osh:0,percent:101}));
assert.throws(()=>costTrade({scs:-1,osh:0}));
assert.deepEqual(measureBox([[0,0],[2,0],[2,3],[0,3]]),[2,3]);
assert.ok(scene.meshes.length>=job.rows.length);
assert.equal(job.rows.length,255);
assert.equal(job.orders.length,103);
const heatQty=job.orders.filter(b=>['severe','extreme'].includes(job.quotes?.warnings?.[b.key]?.heat)).reduce((n,b)=>n+b.qty,0);
const heatShared=job.orders.filter(b=>b.release==='Both'&&['severe','extreme'].includes(job.quotes?.warnings?.[b.key]?.heat)).reduce((n,b)=>n+b.qty,0);
assert.equal(count(byKey,'split'),170-heatQty);
assert.equal(count(byKey,'scs'),75-heatShared);
assert.equal(count(byKey,'osh'),count(byKey,'split'));
assert.equal(count(byKey,'common'),75-heatShared);
assert.equal(count(decisions(job,rules,false).byKey,'split'),170);
assert.equal(job.rows.filter(r=>r.check?.passed&&r.check.holeCount&&r.check.feathered).length,88);
assert.ok(zip.file('Bent-review.zip'));
const bends=await JSZip.loadAsync(await zip.file('Bent-review.zip').async('uint8array'));
assert.equal(Object.keys(bends.files).filter(k=>k.endsWith('.step')).length,30);
assert.match(await bends.file('READ-ME.txt').async('string'),/NOT been undersized/);
if(job.quotes){
  for (const change of [
    q=>q.sets.scsShared.rows[0].total+=.01,
    q=>q.sets.oshShared.rows[0].sha256='stale',
    q=>q.sets.oshAll.rows.push(q.sets.oshAll.rows[0]),
    q=>q.sets.oshReduced.pieces++,
    q=>q.sets.oshAll.net-=1,
    q=>q.sets.oshOnly.url='https://example.org/',
    q=>{if(q.sets.scsReduced)delete q.sets.scsReduced;else q.sets.scsShared.pieces++;},
    q=>q.warnings={}
  ]){
    const q=structuredClone(job.quotes);
    change(q);assert.throws(()=>validateQuotes(q,job.orders),/Quote does not match/);
  }
  console.log('PASS quote amounts, drawing hashes, quantities, origin and heat filters');
}
const held=byKey.get(planCuts(byKey,'common')[0].b.key);
held.rows[0].material='Other';
assert.equal(count(decisions(job,rules,true).byKey,'scs'),75-heatShared-held.qty);
const source=await zip.file('job.json').async('string');
const altered=async (change,match)=>{
  const j=JSON.parse(source);
  const b=j.orders.find(b=>b.release==='Both');
  change(b,j.rows.find(r=>r.order===b.key),zip);
  zip.file('job.json',JSON.stringify(j));
  const buf=await zip.generateAsync({type:'nodebuffer'});
  await assert.rejects(readJob(buf,rules),match);
};
await altered(b=>b.qty++,/quantity/);
await altered((b,r)=>r.positions[0][0]*=-1,/placement/);
await altered(b=>b.stock=.01,/filename/);
await altered((b,r)=>r.check.uncoveredIn3=.01,/CAD verification/);
await altered((b,r)=>r.check.planeError=.001,/CAD verification/);
await altered((b,r)=>r.check.interiorIn3=.01,/CAD verification/);
await altered((b,r)=>r.check.terraceIn2=.01,/CAD verification/);
await altered((b,r,z)=>z.file('audit/'+b.key+'.dxf','changed'),/DXF missing or changed/);
console.log('PASS standard job, material hold, split routes, trade, rejected bad quantity, geometry and DXF');
