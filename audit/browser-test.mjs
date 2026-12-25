// Test the same OCCT WASM and classification modules used by the website.
// Input two is the cache saved by audit/run.py --standard --cache <directory>.
import {inspectStep} from '../dist/preflight.js';
import {cad,clipper} from './vendor.mjs';
import fs from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {projectBounds,extent,drawingCamera} from '../dist/camera-fit.js';
import {buildAssemblyGeometry,assemblyDrawingSvg,drawingPageCount} from '../dist/assembly-drawing.js';

globalThis.ClipperLib=clipper;
const bytes=fs.readFileSync(process.argv[2]);
const cache=name=>JSON.parse(fs.readFileSync(join(process.argv[3],name+'.json')));
const native=cache('job'),sections=new Map(cache('geometry').map(r=>[r.index,r]));
assert.equal(createHash('sha256').update(bytes).digest('hex'),native.sha256);
assert.equal(native.rows.length,255);
const inspected=await inspectStep(bytes.toString('utf8'),await cad());
assert.deepEqual(inspected.result.inventory.contextMisses,[]);
assert.equal(inspected.meshParts.filter(r=>r.context).length,64);
const all=inspected.meshes.map(m=>m.attributes.position.array);
const fitted=projectBounds(all),max=[0,0];
for(const pts of all)for(let i=0;i<pts.length;i+=3){
  const x=pts[i]-fitted.center[0],y=pts[i+1]-fitted.center[1],z=pts[i+2]-fitted.center[2];
  for(const [k,v] of [drawingCamera.right,drawingCamera.up].entries()){
    max[k]=Math.max(max[k],Math.abs(x*v[0]+y*v[1]+z*v[2]));
  }
}
for(const [w,h] of [[300,264],[650,620],[940,480]]){
  const height=extent(fitted,w/h,1.19);
  const fill=Math.max(2*max[0]/(height*w/h),2*max[1]/height);
  assert.ok(fill>.83&&fill<.85,'Camera cropping or wasted space.');
}
const geo=buildAssemblyGeometry(inspected.meshes,inspected.meshParts);
const labeled=inspected.result.rows.map(r=>({...r,partNumber:r.index}));
for(let i=0;i<drawingPageCount(labeled);i++){
  const svg=assemblyDrawingSvg(labeled,geo,'standard',i);
  assert.ok(!/NaN|undefined/.test(svg));
}
console.log('PASS context, camera framing and numbered location sheets');
const forms={Flat:'Flat sheet',Bent:'Bent sheet metal',Tube:'Tube',Hardware:'Review',Composite:'Review'};
const rows=new Map(native.rows.map(r=>[r.index,r]));
let flats=0,placements=0,openings=0,maxAreaError=0;
for(const [i,r] of inspected.result.rows.entries()){
  const row=rows.get(r.index);
  assert.ok(row,'Missing or repeated P'+r.index);
  assert.equal(row.id,r.id);
  assert.equal(r.category,forms[row.type],'Form at P'+r.index);
  rows.delete(r.index);
  if(row.type==='Flat'){
    const cut=inspected.flatFaces[i];
    assert.deepEqual(cut.errors,[]);
    const face=cut.selected;
    assert.ok(face?.projection);
    assert.equal(face.holes,row.check.holeCount,'Openings at P'+r.index);
    assert.ok(Math.abs(r.thickness-row.thickness)<.000001,'Gauge at P'+r.index);
    const delta=Math.abs(face.area-sections.get(r.index).area);
    assert.ok(delta<.00025,'Projected area at P'+r.index);
    maxAreaError=Math.max(maxAreaError,delta);flats++;openings+=face.holes;
  }
  for(const [j,xyz] of row.positions.entries()){
    const m=inspected.meshParts.findIndex(p=>p.sourceId===r.id&&p.instance===j+1);
    assert.ok(m>=0);
    const points=inspected.meshes[m].attributes.position.array;
    const a=[Infinity,Infinity,Infinity],b=[-Infinity,-Infinity,-Infinity];
    for(let k=0;k<points.length;k++){
      a[k%3]=Math.min(a[k%3],points[k]);b[k%3]=Math.max(b[k%3],points[k]);
    }
    assert.ok(xyz.every((x,k)=>x>=a[k]&&x<=b[k]),'Assembly placement of P'+r.index);
    placements++;
  }
}
assert.equal(rows.size,0);
assert.equal(flats,200);assert.equal(openings,119);
console.log('PASS WASM preview compared against native results',{flats,placements,openings,maxAreaError});
