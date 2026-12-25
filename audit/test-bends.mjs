// Exercises measured supplier failures and missing-evidence behavior on a native job.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {screen} from '../dist/dfm.js';
const rules=JSON.parse(fs.readFileSync(new URL('../dist/stock-4130.json',import.meta.url)));
const job=JSON.parse(fs.readFileSync(process.argv[2]));
const rows=job.rows.filter(r=>r.type==='Bent');
assert.equal(rows.length,30);
const check=(r,code,name)=>screen(r,code,rules).checks.find(c=>c.name===name);
for(const r of rows)for(const code of ['scs','osh']){
  const d=screen(r,code,rules);
  assert.equal(d.canQuote,false,'A formed part without a validated unfold must remain held');
  assert.ok(d.checks.length>=16);
  assert.equal(check(r,code,'Reaming allowance and refold backtest').state,r.unfold?.status==='Pass'?'Pass':r.unfold?'Review':'Unverified');
  assert.equal(r.bendReduction,.005);
  assert.equal(r.reduction,0,'Original bent STEP holes remain nominal');
  const absent={...r,bends:[]};
  for(const name of ['Bend recognition','Inside bend radius','Full-width flange support','Local flange cut features'])
    assert.equal(check(absent,code,name).state,'Unverified');
}
const contact=rows.find(r=>r.index===433);
assert.equal(check(contact,'scs','Inside bend radius').state,'Pass');
assert.equal(check(contact,'scs','Full-width flange support').state,'Review');
if(contact.bendFeedback)assert.match(check(contact,'scs','Supplier result').detail,/Insufficient Contact/);
const radius=rows.find(r=>r.index===19);
assert.equal(check(radius,'osh','Inside bend radius').state,'Blocked');
assert.equal(check({...contact,material:'Other'},'scs','Material').state,'Blocked');
assert.equal(check({...contact,thickness:.081},'scs','Stock thickness').state,'Blocked');
if(contact.unfold){
  assert.equal(check(rows.find(r=>r.index===230),'scs','Developed part size').state,'Review');
  assert.equal(check(radius,'scs','Bend span').state,'Pass');
  assert.ok(rows.find(r=>r.index===311).bends.every(b=>b.flanges.length===2),'Coplanar flange fragments must be combined');
  const short=structuredClone(radius);
  for(const b of short.bends){b.radius=.1;for(const f of b.flanges)f.reach=.2;}
  assert.equal(check(short,'osh','90° flange reach').state,'Review','OSH support is measured from the flat bend line');
}
console.log('PASS 30 bent bodies, both supplier checklists, observed contact/radius failures, missing-evidence holds and unchanged STEP holes');
