// Local stock frame and in-browser full-body shadow. Native verification remains a separate pass.
import {analyzeStep,parseEntities,lengthScale} from './analyzer.js';
import {extractFlatFaces} from './flat-face.js';
import {indexStep,makeSplitter} from './catalog.js';
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],sub=(a,b)=>a.map((x,i)=>x-b[i]);
const normalized=v=>{const n=Math.hypot(...v);if(n<1e-9)throw Error('Invalid placement direction.');return v.map(x=>x/n);};
const cross=([a,b,c],[d,e,f])=>[b*f-c*e,c*d-a*f,a*e-b*d];
const refs=s=>[...s.matchAll(/#(\d+)/g)].map(m=>+m[1]);
const xyz=s=>s.split('(').at(-1).split(')')[0].split(',').map(Number);
export function axes(E,id,scale){
  const [p,z=[0,0,1],x=[1,0,0]]=refs(E.get(id)).map(k=>xyz(E.get(k)));
  return [p.map(v=>v*scale),z,x];
}
function frame([p,normal,right]){
  const z=normalized(normal),y=normalized(cross(z,right));
  return {p,b:[cross(y,z),y,z]};
}
export function pointTransform(path){
  const chain=path.map(([a,b])=>[frame(a),frame(b)]).reverse();
  return (v,unit=false)=>{
    for(const [a,b] of chain){
      const base=unit?v:sub(v,b.p),local=b.b.map(dir=>dot(base,dir));
      v=a.p.map((p,i)=>(unit?0:p)+a.b[0][i]*local[0]+a.b[1][i]*local[1]+a.b[2][i]*local[2]);
    }
    return v;
  };
}
function positioned(array,transform,unit){
  const out=new Float32Array(array.length);
  for(let i=0;i<array.length;i+=3)out.set(transform([array[i],array[i+1],array[i+2]],unit),i);
  return out;
}
function boundPair(candidates,P){
  let found;
  for(let i=0;i<candidates.length;i++)for(let j=i+1;j<candidates.length;j++){
    let a=candidates[i],b=candidates[j];
    if(a.area<b.area)[a,b]=[b,a];
    if(dot(a.outward,b.outward)>-.999999999||b.area<.01*a.area)continue;
    const gap=dot(sub(a.planePoint,b.planePoint),a.outward);
    if(gap<.012||gap>.5)continue;
    let valid=true;
    const n=a.outward,off=dot(a.planePoint,n);
    for(let k=0;k<P.length;k+=3){
      const h=P[k]*n[0]+P[k+1]*n[1]+P[k+2]*n[2]-off;
      if(h>.00005||h<-gap-.00005){valid=false;break;}
    }
    if(valid&&(!found||a.area*b.area>found.score))found={a,b,gap,score:a.area*b.area};
  }
  return found;
}
// Cancel internal directed half-edges before uniting the facing triangles.
// This retains silhouettes on interior copes and split coplanar surfaces.
export function projectedLoops(P,I,face,C=globalThis.ClipperLib) {
  const scale=1e7,xy=[],ids=new Map(),remap=[];
  for(let k=0;k<P.length;k+=3){
    const rel=sub([P[k],P[k+1],P[k+2]],face.planePoint);
    const X=Math.round(dot(rel,face.x)*scale),Y=Math.round(dot(rel,face.y)*scale),key=X+','+Y;
    if(!ids.has(key)){ids.set(key,xy.length);xy.push({X,Y});}
    remap.push(ids.get(key));
  }
  const edge=new Map(),n=xy.length;
  function add(a,b){
    const rev=b*n+a,k=a*n+b,v=edge.get(rev);
    if(v){if(v===1)edge.delete(rev);else edge.set(rev,v-1);}
    else edge.set(k,(edge.get(k)||0)+1);
  }
  for(let j=0;j<I.length;j+=3){
    const a=remap[I[j]],b=remap[I[j+1]],c=remap[I[j+2]],u=xy[a],v=xy[b],w=xy[c];
    if((v.X-u.X)*(w.Y-u.Y)-(v.Y-u.Y)*(w.X-u.X)<=0)continue;
    add(a,b);add(b,c);add(c,a);
  }
  const next=new Map(),paths=[];
  for(const [k,v] of edge){const a=Math.floor(k/n);if(!next.has(a))next.set(a,[]);for(let i=0;i<v;i++)next.get(a).push(k%n);}
  while(next.size){
    const start=next.keys().next().value,loop=[];
    let a=start;
    do{
      loop.push(xy[a]);const outgoing=next.get(a);
      if(!outgoing?.length)throw Error('Open projected contour');
      const end=outgoing.pop();if(!outgoing.length)next.delete(a);a=end;
    }while(a!==start);
    if(loop.length>=3)paths.push(loop);
  }
  const cl=new C.Clipper(),solution=[];
  cl.AddPaths(paths,C.PolyType.ptSubject,true);
  cl.Execute(C.ClipType.ctUnion,solution,C.PolyFillType.pftPositive,C.PolyFillType.pftPositive);
  const rings=solution.filter(p=>Math.abs(C.Clipper.Area(p))>scale**2*1e-10);
  if(rings.filter(p=>C.Clipper.Area(p)>0).length!==1)throw Error('Disconnected projected profile');
  rings.sort((a,b)=>C.Clipper.Area(b)-C.Clipper.Area(a));
  const loops=rings.map(p=>p.map(v=>[v.X/scale,v.Y/scale]));
  const xs=loops[0].map(p=>p[0]),ys=loops[0].map(p=>p[1]);
  return {...face,loops,area:rings.reduce((s,p)=>s+C.Clipper.Area(p),0)/scale**2,holes:loops.length-1,width:Math.max(...xs)-Math.min(...xs),height:Math.max(...ys)-Math.min(...ys),pointCount:rings.reduce((s,p)=>s+p.length,0),projection:true};
}
function classifyMesh(row,choice,mesh){
  const P=mesh.attributes.position.array,I=mesh.index.array,cs=choice.candidates;delete choice.candidates;
  const pair=boundPair(cs,P);
  if(/weldnut/i.test(row.name))return;
  if(!pair){
    let fold;
    for(const a of cs)for(const b of cs){
      if(dot(a.outward,b.outward)>-.999999999)continue;
      const t=dot(sub(a.planePoint,b.planePoint),a.outward);
      const wall=row.walls.find(w=>Math.abs(w.t-t)<.00001);
      if(wall&&(!fold||a.area*b.area>fold.score))fold={...wall,score:a.area*b.area};
    }
    if(fold&&row.planes>=3){
      Object.assign(row,{category:'Bent sheet metal',thickness:fold.t,outside:null,confidence:'High',evidence:'Matching cylindrical and planar walls outside a single sheet plane.'});
      choice.representative=false;return;
    }
    if(row.category==='Flat sheet'||row.category==='Tube'&&row.planes>4){
      Object.assign(row,{category:'Review',confidence:'Review',evidence:'The solid extends outside the broad face pair. Review the form in CAD.'});
    }
    choice.representative=false;return;
  }
  const {a,b,gap}=pair;
  if(row.planes===2&&row.cylinders<=4&&a.holes===1&&b.holes===1&&row.thickness&&row.category==='Tube'&&gap>row.thickness)return;
  if(row.planes===2&&a.holes===1&&gap>.3&&row.cylinders===4){
    const r0=Math.sqrt(Math.abs(area2(a.loops[0]))/Math.PI),r1=Math.sqrt(Math.abs(area2(a.loops[1]))/Math.PI);
    Object.assign(row,{category:'Tube',confidence:'Review',thickness:r0-r1,outside:r0*2,evidence:'Annular sleeve with axial depth greater than stock wall.'});return;
  }
  Object.assign(choice,{selected:a,oppositeFaceId:b.faceId,faceSeparation:gap,representative:true});
  try{
    const g=projectedLoops(P,I,a);
    if(g.area<a.area-.0005||g.holes!==a.holes)throw Error('Check the projected hole count and outside contour');
    Object.assign(row,{thickness:gap,outside:null,category:'Flat sheet',confidence:'High',evidence:'The full solid fits between opposing planes. Outer edges include both faces and intermediate sections.'});
    Object.assign(choice,{selected:g,broadArea:a.area});
  }catch(err){
    Object.assign(row,{category:'Review',confidence:'Review',evidence:err.message});choice.representative=false;
  }
}
const area2=ring=>ring.reduce((s,[x,y],i)=>{const p=ring[(i+1)%ring.length];return s+x*p[1]-y*p[0];},0)/2;

export async function inspectStep(source,cad,onProgress=()=>{},opts={}){
  const E=parseEntities(source),tree=indexStep(E),split=makeSplitter(source,E,tree);
  const catalog=tree.catalog.filter(r=>opts.all||r.scope!=='reference'),scale=lengthScale(E).factor;
  const result=analyzeStep(source,undefined,E,catalog),flatFaces=extractFlatFaces(source,result.rows,E,true);
  const meshes=[],meshParts=[],parts=[],encoder=new TextEncoder();
  result.inventory={catalog:tree.catalog,occurrences:tree.occurrences,mixed:tree.mixed,surfaces:tree.surfaces,unrepresented:tree.unrepresented};
  for(const [i,r] of result.rows.entries()){
    if(!(i%5))onProgress(i,catalog.length);
    const text=split([r]);
    // Single-body reads bind the render to the actual STEP solid ID, regardless
    // of tree order, repeated product names or the number of assembly instances.
    const read=cad.ReadStepFile(encoder.encode(text),{linearUnit:'inch',linearDeflectionType:'absolute_value',linearDeflection:opts.quality||.000025,angularDeflection:.06});
    if(!read.success||read.meshes?.length!==1)throw Error('Cannot mesh source body '+r.index+' separately.');
    const mesh=read.meshes[0],a=mesh.attributes;
    if(!a?.position?.array?.length||!mesh.index?.array?.length)throw Error('Empty source mesh for body '+r.index);
    classifyMesh(r,flatFaces[i],mesh);
    const transforms=tree.members.get(r.repId).paths.map(path=>path.map(t=>refs(E.get(t)).map(id=>axes(E,id,scale))));
    parts.push({solidId:r.id,name:r.name,group:r.group,text,transforms});
    for(const [j,path] of transforms.entries()){
      const transform=pointTransform(path),attr={position:{array:positioned(a.position.array,transform,false)}};
      if(a.normal?.array)attr.normal={array:positioned(a.normal.array,transform,true)};
      meshes.push({attributes:attr,index:{array:new Uint32Array(mesh.index.array)}});
      meshParts.push({solidId:j?-meshes.length:r.id,sourceId:r.id,name:r.name,instance:j+1});
    }
  }
  // Reference frame tubes locate the parts. They never become cut files or
  // take a drawing number. A failed reference mesh cannot change tab identity.
  const context=opts.all?[]:tree.catalog.filter(r=>r.scope==='reference'&&/(?:CHA[-_])?Frame(?:\b|_)|Chassis(?:\b|_)/i.test(r.group));
  result.inventory.contextMisses=[];
  for(const [i,r] of context.entries()){
    if(!(i%4))onProgress(i,context.length,'chassis');
    try{
      const read=cad.ReadStepFile(encoder.encode(split([r])),{linearUnit:'inch',linearDeflectionType:'absolute_value',linearDeflection:.002,angularDeflection:.23});
      if(!read.success||read.meshes?.length!==1)throw Error('Cannot mesh reference frame body.');
      const m=read.meshes[0];
      const paths=tree.members.get(r.repId).paths.map(path=>path.map(t=>refs(E.get(t)).map(id=>axes(E,id,scale))));
      for(const [j,path] of paths.entries()){
        const xyz=positioned(m.attributes.position.array,pointTransform(path),false);
        meshes.push({attributes:{position:{array:xyz}},index:{array:new Uint32Array(m.index.array)}});
        meshParts.push({solidId:-meshes.length,sourceId:r.id,name:r.name,instance:j+1,context:true});
      }
    }catch{result.inventory.contextMisses.push(r.index);}
  }
  onProgress(catalog.length,catalog.length);
  return {result,parts,flatFaces,meshParts,meshes};
}
