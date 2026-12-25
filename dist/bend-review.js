// Checked review artifacts, never a shortcut into the laser-only release list.
import {esc,num,hash,overlay} from './order-model.js?v=unfold-1';

export async function validateUnfold(row,job,zip){
  const u=row.unfold;
  if(!u)return;
  if(row.type!=='Bent'||u.index!==row.index||u.source!==job.sha256||u.model!=='analytic-plane-cylinder/1'||u.k!==job.bendK||!(u.k>0&&u.k<=.5)||u.reduction!==job.reduction||!['Hold','Pass'].includes(u.status))throw Error('Unfold belongs to another part or settings.');
  if(u.status!=='Pass')return;
  if(!Number.isSafeInteger(u.holes)||u.holes<0||Math.abs(u.t-row.thickness)>.0000005||['outlineError','holeError','missingIn3','numericVolumeLimit','partitionMissing','partitionOverlap','interiorIn3','interiorLimit','edgeStockIn3','reamStockIn3'].some(k=>!Number.isFinite(u[k])||u[k]<0))throw Error('Invalid unfold measurements.');
  const file='P'+String(row.index).padStart(3,'0')+'-UNFOLD-REVIEW.dxf';
  if(u.filename!==file||u.tolerance!==.00004||!(u.outlineError<=u.tolerance&&u.holeError<=u.tolerance&&u.missingIn3<=u.numericVolumeLimit&&u.partitionMissing<=1e-8&&u.partitionOverlap<=1e-8&&u.interiorIn3<=u.interiorLimit)||!u.cut?.length||u.cut[0].length-1!==u.holes||u.nominal?.[0]?.length!==u.holes+1)throw Error('Unfold/refold evidence failed.');
  const m=u.placement;
  if(m?.length!==4||m.some(a=>a.length!==4||a.some(v=>!Number.isFinite(v)))||m[3].some((v,i)=>v!==(i===3?1:0)))throw Error('Invalid refold placement.');
  const dot=(a,b)=>a.slice(0,3).reduce((s,v,i)=>s+v*b[i],0),det=m[0][0]*(m[1][1]*m[2][2]-m[1][2]*m[2][1])-m[0][1]*(m[1][0]*m[2][2]-m[1][2]*m[2][0])+m[0][2]*(m[1][0]*m[2][1]-m[1][1]*m[2][0]);
  if(Math.abs(det-1)>1e-8||m.slice(0,3).some((a,i)=>m.slice(0,3).some((b,j)=>Math.abs(dot(a,b)-(i===j?1:0))>1e-8)))throw Error('Refold placement is reflected or distorted.');
  for(const [name,sha] of [[file,u.sha256],[file.replace('.dxf','.stl'),u.stlSha256]]){
    const data=await zip.file('unfold/'+name)?.async('uint8array');
    if(!data||await hash(data)!==sha)throw Error('Missing or altered unfold artifact: '+name);
  }
}

export function unfoldOverlay(u){
  if(u?.status!=='Pass')return '<div class="no-shape">'+esc(u?.error||'Run the local solid check to develop this body.')+'</div>';
  let svg=overlay({shadow:u.nominal},{cut:u.cut});
  const ring=u.cut[0][0],xs=ring.map(p=>p[0]),ys=ring.map(p=>p[1]),size=Math.hypot(Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys));
  const p=u.cut[0].map(r=>'M'+r.map(([x,y])=>x+' '+(-y)).join('L')+'Z').join('');
  let labels='';
  const lines=u.bends.map((b,i)=>{
    const [x,y]=b.center,[dx,dy]=b.axis,hits=[];
    for(let j=1;j<ring.length;j++){
      const a=ring[j-1],c=ring[j],d1=-(a[0]-x)*dy+(a[1]-y)*dx,d2=-(c[0]-x)*dy+(c[1]-y)*dx;
      if(Math.abs(d2-d1)<1e-12)continue;const t=-d1/(d2-d1);
      if(t>=0&&t<=1)hits.push((a[0]+t*(c[0]-a[0])-x)*dx+(a[1]+t*(c[1]-a[1])-y)*dy);
    }
    if(hits.length<2)return '';
    const lo=Math.min(...hits),hi=Math.max(...hits),along=lo+.15*(hi-lo);
    labels+='<text x="'+(x+along*dx)+'" y="'+(-y-along*dy-size*.015)+'" fill="#70baac" font-size="'+size*.028+'" text-anchor="middle">B'+(i+1)+'</text>';
    return '<path class="bend-axis" vector-effect="non-scaling-stroke" d="M'+(x+lo*dx)+' '+(-y-lo*dy)+'L'+(x+hi*dx)+' '+(-y-hi*dy)+'"/>';
  }).join('');
  return svg.replace('</svg>','<defs><clipPath id="bendClip"><path d="'+p+'" fill-rule="evenodd" clip-rule="evenodd"/></clipPath></defs><g clip-path="url(#bendClip)">'+lines+'</g>'+labels+'</svg>');
}

export function revisionHTML(row){
  if(row.type!=='Bent')return '';
  const u=row.unfold;
  return '<section class="bend-revision"><h3>Unfold &amp; refold · '+esc(u?.status||'Not checked')+'</h3><p>'+(u?.status==='Pass'?u.holes+' closed openings · '+num(u.reduction,3)+' in reduction across each opening · K '+num(u.k,3)+'. The cut uses the full section through the sheet.':' '+esc(u?.error||'Run the local solid check.'))+'</p><p>Review geometry only. No springback, die contact, or structural approval is implied. Original bent STEP holes remain nominal.</p>'+
  ['scs','osh'].map(code=>{const p=row.bendPlan?.[code];return p?'<details open><summary>'+(code==='scs'?'SendCutSend':'OSH Cut')+' · proposed changes</summary><p>Target stock '+num(p.stock,3)+' in · supplier K '+num(p.k,3)+'</p><ol>'+p.actions.map(a=>'<li>'+esc(a)+'</li>').join('')+'</ol></details>':'';}).join('')+'</section>';
}

export async function refoldScene(row,zip){
  const u=row.unfold;if(u?.status!=='Pass')throw Error('Refold is on hold.');
  const buffer=await zip.file('unfold/'+u.filename.replace('.dxf','.stl')).async('arraybuffer'),v=new DataView(buffer),count=v.getUint32(80,true);
  if(buffer.byteLength!==84+count*50||count>4000000)throw Error('Invalid refold mesh.');
  const positions=new Float32Array(count*9),indices=new Uint32Array(count*3),m=u.placement;
  for(let i=0;i<count;i++)for(let j=0;j<3;j++){
    const a=84+i*50+12+j*12,p=[v.getFloat32(a,true),v.getFloat32(a+4,true),v.getFloat32(a+8,true)];
    if(p.some(x=>!Number.isFinite(x)))throw Error('Invalid mesh coordinate.');
    for(let k=0;k<3;k++)positions[i*9+j*3+k]=m[k][0]*p[0]+m[k][1]*p[1]+m[k][2]*p[2]+m[k][3];
    indices[i*3+j]=i*3+j;
  }
  return {meshes:[{attributes:{position:{array:positions}},index:{array:indices}}],meshParts:[{solidId:row.id,name:'Geometric refold'}]};
}
