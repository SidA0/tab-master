import {evaluate} from './dfm.js?v=unfold-1';
import {offsetFaceHoles} from './flat-face.js';
import {validateUnfold} from './bend-review.js?v=unfold-1';

export const pid=i=>'P'+String(i).padStart(3,'0');
export const num=(n,d=4)=>Number.isFinite(n)?n.toFixed(d):'—';
export const esc=x=>String(x??'').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
export const $=id=>document.getElementById(id);
export const csv=rows=>'\ufeff'+rows.map(r=>r.map(v=>{
  let s=String(v??'');if(typeof v!=='number'&&/^[=+\-@\t\r]/.test(s))s="'"+s;
  return '"'+s.replaceAll('"','""')+'"';
}).join(',')).join('\r\n');
export function save(name,data){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(data instanceof Blob?data:new Blob([data]));
  a.download=name;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
export const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),c=>c.toString(16).padStart(2,'0')).join('');
export function measureBox(ring){
  const p=[...ring].sort(([x,y],[u,v])=>x-u||y-v);
  const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  const side=pts=>{const h=[];for(const pt of pts){while(h.length>1&&cross(h.at(-2),h.at(-1),pt)<=0)h.pop();h.push(pt);}h.pop();return h;};
  const hull=[...side(p),...side(p.reverse())];
  let area=Infinity,result;
  for(let i=0;i<hull.length;i++){
    const a=hull[i],b=hull[(i+1)%hull.length],len=Math.hypot(b[0]-a[0],b[1]-a[1]);
    const c=(b[0]-a[0])/len,s=(b[1]-a[1])/len;
    let u=Infinity,v=Infinity,U=-Infinity,V=-Infinity;
    for(const [x,y] of hull){const m=x*c+y*s,n=-x*s+y*c;u=Math.min(u,m);v=Math.min(v,n);U=Math.max(U,m);V=Math.max(V,n);}
    if((U-u)*(V-v)<area){area=(U-u)*(V-v);result=[Math.min(U-u,V-v),Math.max(U-u,V-v)];}
  }
  if(!result||area<=0)throw Error('Cannot measure a degenerate profile.');
  return result;
}
function clearance(a,b){
  let best=Infinity;
  for(const [x,y] of a)for(let i=0;i<b.length;i++){
    const [u,v]=b[i],next=b[(i+1)%b.length],dx=next[0]-u,dy=next[1]-v;
    const t=Math.max(0,Math.min(1,((x-u)*dx+(y-v)*dy)/(dx*dx+dy*dy||1)));
    best=Math.min(best,(x-u-t*dx)**2+(y-v-t*dy)**2);
  }
  return Math.sqrt(best);
}
function measurements(g){
  const [outer,...inside]=g.loops,[width,length]=measureBox(outer);
  const dist=(a,b)=>Math.min(clearance(a,b),clearance(b,a));
  const minimum=a=>a.length?Math.min(...a):null;
  return {width,length,area:g.area,pierces:inside.length+1,aspect:length/width,
    minHole:minimum(inside.map(r=>measureBox(r)[0])),minEdge:minimum(inside.map(r=>dist(r,outer))),
    minBridge:minimum(inside.flatMap((r,i)=>inside.slice(0,i).map(q=>dist(r,q))))};
}
export function preview(work,reduction,material){
  const orders=[],rows=[],positions=new Map();
  for(const [i,m] of work.meshes.entries()){
    const a=m.attributes.position.array,p=[Infinity,Infinity,Infinity],q=p.map(v=>-v);
    for(let k=0;k<a.length;k++){const j=k%3;p[j]=Math.min(p[j],a[k]);q[j]=Math.max(q[j],a[k]);}
    positions.set(work.meshParts[i].solidId,[p.map((v,j)=>(v+q[j])/2)]);
  }
  for(const x of work.rows){
    const type=/weldnut/i.test(x.name)?'Hardware':({'Flat sheet':'Flat','Bent sheet metal':'Bent',Tube:'Tube'})[x.category]||'Composite';
    const r={...x,role:x.partType,type,positions:positions.get(x.id),reduction,material:type==='Hardware'?'Hardware':x.material||material};
    const face=work.faces.get(r.id)?.selected;
    if(face&&type==='Flat'&&face.projection){
      try{
        const cut=offsetFaceHoles(face,reduction);
        r.metrics=measurements(cut);r.order='P'+String(x.index).padStart(3,'0');r.shadow=[face.loops];
        orders.push({key:r.order,qty:r.occurrences,t:r.thickness,cut:[cut.loops],members:[x.index]});
      }catch(err){r.check={passed:false,issues:[err.message]};}
    }
    rows.push(r);
  }
  return {file:work.file.name,occurrences:work.inventory.occurrences,sourceCount:work.inventory.catalog.length,orders,rows,reduction,preview:true};
}
export function decisions(job,rules,keepHeat){
  const byBody=new Map(),byKey=new Map(),warning=job.quotes?.warnings||{};
  for(const r of job.rows){r.dfm=evaluate(r,rules);byBody.set(r.index,r);}
  for(const b of job.orders){
    const matches=b.members.map(i=>byBody.get(i));
    const first=matches[0],same=matches.every(r=>r?.order===b.key&&r.material===first.material&&r.dfm.release===first.dfm.release);
    const flagged=warning[b.key];const hot=!!flagged&&['severe','extreme'].includes(flagged.heat);
    const held=matches.some(r=>r.manualHold);
    const frozen=!same||!job.preview&&b.release==='Hold';
    const decision=held?'Hold':job.preview?first.dfm.process:frozen||hot&&keepHeat?'Hold':first.dfm.release;
    byKey.set(b.key,{...b,rows:matches,warning:flagged,hot,decision});
    for(const r of matches){
      r.decision=decision;r.flag=flagged;
      if(!same)r.dfm.issues.push('Review all material assignments in this profile.');
      if(held)r.dfm.issues.push('Manual hold on this drawing');
      if(hot&&keepHeat)r.dfm.issues.push('Supplier heat review required');
    }
  }
  for(const r of job.rows)if(!r.order)r.decision='Hold';
  return {byBody,byKey};
}
export async function readJob(file,rules){
  const zip=await JSZip.loadAsync(file,{checkCRC32:true}),entry=zip.file('job.json');
  if(!entry)throw Error('Choose a Tab Master job ZIP with its inspection report.');
  const job=JSON.parse(await entry.async('string'));
  if(job.format!=='tab-master/1'||!job.rows?.length||!Array.isArray(job.orders)||!Number.isFinite(job.limit)||job.limit<=0||job.limit>.00004||!Number.isFinite(job.reduction)||job.reduction<0||job.reduction>.25)throw Error('Unsupported audit version or accuracy.');
  job.preview=false;delete job.quotes;delete job.review;
  if(rules&&rules.version!==job.rules)throw Error('Stock limits have changed. Run the solid check again before using this job.');
  const rows=new Map(job.rows.map(r=>[r.index,r])),grouped=new Set(),keys=new Set();
  if(rows.size!==job.rows.length)throw Error('Duplicate source ID.');
  if(job.placements?.length!==job.occurrences||new Set(job.placements.map(v=>v.assemblyIndex)).size!==job.occurrences||
     job.placements.some(p=>!p.matched||!p.orientation_checked||!(p.max_point_error_in<=.00001&&p.registration_points>0)))throw Error('Assembly position or orientation is unverified. Rerun the local check.');
  for(const r of job.rows){
    await validateUnfold(r,job,zip);
    const placed=job.placements.filter(p=>p.index===r.index&&p.id===r.id);
    if(!Number.isSafeInteger(r.index)||!Number.isSafeInteger(r.id)||!(r.occurrences>0&&placed.length===r.occurrences)||
       r.positions?.length!==placed.length||placed.some((p,i)=>r.positions[i].some((x,k)=>x!==[p.x,p.y,p.z][k])))throw Error('Body placement mismatch.');
  }
  for(const b of job.orders){
    if(!/^T\d{3,}$/.test(b.key)||keys.has(b.key)||!/^T\d+-Q\d+-(?:CAD)?\d+\.dxf$/.test(b.filename))throw Error('Invalid profile ID or filename.');
    keys.add(b.key);
    const data=await zip.file('audit/'+b.key+'.dxf')?.async('uint8array');
    if(!data||await hash(data)!==b.sha256)throw Error('DXF missing or changed for '+b.key);
    const members=b.members.map(i=>rows.get(i));
    if(!members.length||members.some(r=>!r||grouped.has(r.index)||r.order!==b.key)||new Set(b.members).size!==b.members.length||members.reduce((s,r)=>s+r.occurrences,0)!==b.qty)throw Error('Profile membership or quantity mismatch for '+b.key);
    const expected=b.stock==null?'CAD'+Math.round(1e6*b.t):String(Math.round(1e3*b.stock)).padStart(3,'0');
    if(b.filename!==b.key+'-Q'+b.qty+'-'+expected+'.dxf')throw Error('Profile filename does not match stock and quantity.');
    for(const r of members){
      grouped.add(r.index);
      if(b.release==='Hold')continue;
      const c=r.check;
      if(rules){
        const match=evaluate(r,rules);
        if(match.release!==b.release||(match.scs.stock??match.osh.stock)!==b.stock)throw Error('Supplier or stock mismatch for '+b.key);
      }
      if(!c?.passed||c.index!==r.index||r.material!=='4130 steel'||!(c.planeError<=job.limit&&c.interiorIn3<=1e-9)||
        c.measurement?.length!==c.holeCount||c.measurement.some(m=>!(m.offsetError<=job.limit&&Math.abs(m.measuredReduction-job.reduction)<=job.limit))||
        !['Both','SendCutSend','OSH Cut'].includes(b.release)||!b.stock||c.issues.length||!r.valid||!r.matched||r.scope!=='primary'||r.type!=='Flat'||r.reduction!==job.reduction||
        !(Math.abs(r.thickness-b.t)<=.0000005&&Math.abs(r.thickness-b.stock)<=.0005001&&c.dxfToAssembly?.length===r.occurrences)||
        !(c.outlineError<=job.limit&&c.holeError<=job.limit&&c.uncoveredIn2<=1e-12&&c.uncoveredIn3<=1e-10&&c.interiorIn3<=1e-9&&c.terraceIn2<=job.limit**2))
        throw Error('CAD verification failed for '+b.key);
    }
  }
  if(job.rows.some(r=>r.order&&!grouped.has(r.index)))throw Error('Missing drawing in checked job.');
  if(zip.file('quotes.json')){
    const prices=JSON.parse(await zip.file('quotes.json').async('string'));
    if(prices.format!=='tab-master-quotes/1'||prices.source!==job.sha256)throw Error('Quotes are for a different source file.');
    validateQuotes(prices,job.orders);
    job.quotes=prices;
  }
  if(zip.file('review.json')){
    const review=JSON.parse(await zip.file('review.json').async('string'));
    if(review.source!==job.sha256||review.format!=='tab-master-review/1')throw Error('Receiving record belongs to another job.');
    job.review=review;
  }
  let scene;
  if(zip.file('scene.json')&&zip.file('scene.bin')){
    const map=JSON.parse(await zip.file('scene.json').async('string')),buf=await zip.file('scene.bin').async('arraybuffer');
    scene={meshes:[],meshParts:[]};
    for(const r of map){
      const pos=new Float32Array(buf,r.offset,r.vertices*3),index=new Uint32Array(buf,r.offset+12*r.vertices,r.triangles*3);
      scene.meshes.push({attributes:{position:{array:pos}},index:{array:index}});
      scene.meshParts.push({solidId:r.instance===1?r.id:-scene.meshes.length,name:pid(r.index),context:r.context});
    }
  }
  return {job,scene,zip};
}
export function validateQuotes(prices,orders){
  const shared=b=>b.release==='Both',exclusive=b=>b.release==='OSH Cut',both=b=>shared(b)||exclusive(b);
  const low=b=>!['severe','extreme'].includes(prices.warnings[b.key]?.heat);
  const groups={scsShared:shared,oshShared:shared,oshAll:both,oshOnly:exclusive,
    oshReduced:b=>exclusive(b)&&low(b),oshLowAll:b=>both(b)&&low(b)};
  if(prices.sets?.scsReduced||orders.some(b=>shared(b)&&!low(b)))groups.scsReduced=b=>shared(b)&&low(b);
  const mismatch=()=>{throw Error('Quote does not match verified drawings.');};
  if(!prices.sets||!prices.warnings||Object.keys(prices.sets).length!==Object.keys(groups).length)mismatch();
  for(const [name,filter] of Object.entries(groups)){
    const set=prices.sets[name],scs=name.startsWith('scs');
    if(!set||set.vendor!==(scs?'SendCutSend':'OSH Cut')||!set.url?.startsWith(scs?'https://app.sendcutsend.com/':'https://app.oshcut.com/'))mismatch();
    const expected=new Map(orders.filter(filter).map(b=>[b.key,b]));
    let total=0,units=0;
    for(const item of set.rows){
      const b=expected.get(item.key);
      if(!b||item.sha256!==b.sha256||item.qty!==b.qty||!Number.isFinite(item.total)||item.total<0)mismatch();
      total+=item.total;units+=b.qty;expected.delete(item.key);
    }
    if(expected.size||units!==set.pieces||![set.standard,set.saving,set.net].every(n=>Number.isFinite(n)&&n>=0)||
       Math.abs(total-set.standard)>.005||Math.abs(total-set.saving-set.net)>.005)mismatch();
  }
}
export function planCuts(byKey,mode){
  const cuts=[];
  for(const b of byKey.values()){
    if(b.decision==='Hold'||mode==='common'&&b.decision!=='Both'||mode==='osh'&&b.decision==='SendCutSend'||mode==='scs'&&b.decision==='OSH Cut')continue;
    const vendor=mode==='osh'?'OSH Cut':mode==='common'?'Shared':b.decision==='Both'?'SendCutSend':b.decision;
    cuts.push({b,vendor});
  }
  return cuts;
}
export function overlay(r,b){
  if(!b?.cut?.length)return '<div class="no-shape">No flat cutting profile. Inspect the body or chassis.</div>';
  const ring=b.cut[0][0],x=ring.map(p=>p[0]),y=ring.map(p=>p[1]);
  const X=Math.min(...x),Y=Math.min(...y),w=Math.max(...x)-X,h=Math.max(...y)-Y,d=Math.max(w,h)*.09;
  const trace=(gs,cls)=>gs?.map(poly=>'<path class="'+cls+'" fill-rule="evenodd" vector-effect="non-scaling-stroke" d="'+poly.map(points=>'M'+points.map(([a,b])=>(+a)+' '+(-b)).join('L')+'Z').join('')+'"/>').join('')||'';
  return '<svg viewBox="'+[X-d,-Y-h-d,w+2*d,h+2*d].join(' ')+'" role="img" aria-label="Cut profile and STEP overlay">'+trace(r.small,'small-face')+trace(r.large,'large-face')+trace(b.cut,'cut-line')+trace(r.shadow,'shadow-line')+'</svg>';
}

export function reviewRecord(job){
  const rows=job.rows.map(r=>({index:r.index,material:r.material,hold:!!r.manualHold,
    received:Number.isSafeInteger(r.received)?r.received:0,note:r.note||''}));
  return {format:'tab-master-review/1',source:job.sha256,rows};
}
export function restoreReview(job,materials){
  for(const r of job.rows)r.originalMaterial=r.material;
  if(!job.review)return;
  const records=new Map(job.review.rows.map(r=>[r.index,r]));
  if(records.size!==job.rows.length||records.size!==job.review.rows.length)throw Error('Incomplete receiving record.');
  for(const r of job.rows){
    const note=records.get(r.index);
    if(!note||!Number.isSafeInteger(note.received)||note.received<0||note.received>r.occurrences||
      !(r.type==='Hardware'?note.material==='Hardware':materials.includes(note.material))||typeof note.note!=='string'||note.note.length>300)
      throw Error('Invalid receiving record for '+pid(r.index));
    // Saved review settings cannot change an original CAD decision or make a drawing eligible.
    r.received=note.received;r.manualHold=!!note.hold;r.note=note.note;r.material=note.material;
  }
}
