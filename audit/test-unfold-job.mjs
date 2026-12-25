import fs from 'node:fs';
import assert from 'node:assert/strict';
import {load} from './vendor.mjs';
import {readJob} from '../dist/order-model.js';
import {validateUnfold,refoldScene} from '../dist/bend-review.js';
globalThis.JSZip=load('jszip.min');
const rules=JSON.parse(fs.readFileSync(new URL('../dist/stock-4130.json',import.meta.url)));
const {job,zip,scene}=await readJob(fs.readFileSync(process.argv[2]),rules);
const rows=job.rows.filter(r=>r.type==='Bent');
assert.equal(rows.length,30);assert.equal(rows.filter(r=>r.unfold.status==='Pass').length,26);
assert.equal(rows.reduce((n,r)=>n+(r.unfold.holes||0),0),40);
assert.deepEqual(rows.filter(r=>r.unfold.status==='Hold').map(r=>r.index),[150,195,249,466]);
const row=rows.find(r=>r.index===19);
for(const edit of [u=>u.reduction=0,u=>u.k=.4,u=>u.source='another-source',u=>u.placement[0]=u.placement[0].map(v=>-v),u=>u.holeError=.001,u=>u.interiorIn3=10]){
  const changed=structuredClone(row);edit(changed.unfold);
  await assert.rejects(()=>validateUnfold(changed,job,zip));
}
const file='unfold/'+row.unfold.filename,old=await zip.file(file).async('uint8array');
zip.file(file,new Uint8Array([1,2,3]));await assert.rejects(()=>validateUnfold(row,job,zip));zip.file(file,old);
const stl=file.replace('.dxf','.stl'),original=await zip.file(stl).async('uint8array');
zip.file(stl,new Uint8Array([1,2,3]));await assert.rejects(()=>validateUnfold(row,job,zip));zip.file(stl,original);
const box=pos=>{const lo=[Infinity,Infinity,Infinity],hi=lo.map(v=>-v);for(let i=0;i<pos.length;i++){lo[i%3]=Math.min(lo[i%3],pos[i]);hi[i%3]=Math.max(hi[i%3],pos[i]);}return {lo,hi};};
for(const r of rows.filter(r=>r.unfold.status==='Pass')){
  const folded=await refoldScene(r,zip),i=scene.meshParts.findIndex(p=>p.solidId===r.id);
  const a=box(scene.meshes[i].attributes.position.array),b=box(folded.meshes[0].attributes.position.array);
  for(let j=0;j<3;j++){assert.ok(b.lo[j]<=a.lo[j]+.001,'Refold moved from source bounds');assert.ok(b.hi[j]>=a.hi[j]-.001,'Refold moved from source bounds');}
}
assert.ok(job.orders.every(b=>b.members.every(i=>job.rows.find(r=>r.index===i).type==='Flat')));
console.log('PASS 30 results, 40 pilots, eight altered-job controls, 26 assembly-aligned refolds and exclusion from laser orders');
