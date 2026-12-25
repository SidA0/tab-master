import './leader-layout.js';

// Match Frame Order Studio's corrected, right-handed view from +X,+Y,+Z.
// Right cross Up points toward the camera, so the SVG cannot reflect the CAD.
export const drawingCamera={
  right:[-Math.SQRT1_2,Math.SQRT1_2,0],
  up:[-1/Math.sqrt(6),-1/Math.sqrt(6),2/Math.sqrt(6)],
  toward:[1/Math.sqrt(3),1/Math.sqrt(3),1/Math.sqrt(3)]
};
const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);
const xml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const fixed=n=>Number(n).toFixed(2);
const PAGE_SIZE=12;
export function drawingPageCount(rows){return Math.ceil(rows.length/PAGE_SIZE);}
export function validatePartNumbers(rows){
  const numbers=rows.map(row=>row.partNumber);
  if(numbers.some(n=>!Number.isSafeInteger(n)||n<1||n>9999)||new Set(numbers).size!==numbers.length)
    throw Error('Part numbers must be unique whole numbers from 1 to 9999.');
}
export function buildAssemblyGeometry(meshes,meshParts){
  if(meshes.length!==meshParts.length)throw Error('CAD mesh and body mapping differ.');
  const bodies=meshes.map((mesh,i)=>{
    const array=mesh?.attributes?.position?.array;
    if(!array?.length)throw Error(`Mesh ${i+1} has no CAD vertices.`);
    const points=[];for(let j=0;j<array.length;j+=3)points.push([array[j],array[j+1],array[j+2]]);
    return {solidId:meshParts[i].solidId,context:!!meshParts[i].context,points};
  });
  const mins=[Infinity,Infinity,Infinity],maxs=[-Infinity,-Infinity,-Infinity];
  for(const body of bodies)for(const point of body.points)for(let k=0;k<3;k++){mins[k]=Math.min(mins[k],point[k]);maxs[k]=Math.max(maxs[k],point[k]);}
  const center=mins.map((v,k)=>(v+maxs[k])/2),axes=drawingCamera;
  const rotate=point=>{const relative=point.map((v,k)=>v-center[k]);return [dot(relative,axes.right),-dot(relative,axes.up),dot(relative,axes.toward)];};
  let spanX=0,spanY=0;for(const body of bodies)for(const point of body.points){const p=rotate(point);spanX=Math.max(spanX,Math.abs(p[0])*2);spanY=Math.max(spanY,Math.abs(p[1])*2);}
  spanX||=1;spanY||=1;
  const scale=Math.min(1070/spanX,610/spanY),project=point=>{const p=rotate(point);return [950+p[0]*scale,415+p[1]*scale,p[2]];};
  return {bounds:{mins,maxs},bodies:bodies.map(body=>{
    const projected=body.points.map(project),hull=globalThis.LeaderLayout.convexHull(projected.map(p=>p.slice(0,2)));
    const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];for(const point of body.points)for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],point[k]);hi[k]=Math.max(hi[k],point[k]);}
    const mid=lo.map((v,k)=>(v+hi[k])/2);
    return {solidId:body.solidId,context:body.context,hull,center:project(mid),cadCenter:mid,depth:project(mid)[2]};
  })};
}
export function assemblyDrawingSvg(rows,geometry,sourceName,page=0,selectedId=null){
  validatePartNumbers(rows);
  const ordered=[...rows].sort((a,b)=>a.partNumber-b.partNumber),total=drawingPageCount(rows);
  if(!Number.isInteger(page)||page<0||page>=total)throw Error('Drawing page is out of range.');
  const pageRows=ordered.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE),byId=new Map(rows.map(row=>[row.id,row]));
  const geometryById=new Map(geometry.bodies.map(body=>[body.solidId,body]));
  const items=pageRows.map(row=>{
    const body=geometryById.get(row.id);if(!body)throw Error(`Drawing lacks body ${row.index}.`);
    const anchors=[body.center.slice(0,2),...body.hull.filter((_,i)=>i%Math.max(1,Math.ceil(body.hull.length/8))===0)];
    return {number:row.index,row,body,center:body.center.slice(0,2),anchors};
  });
  const layout=globalThis.LeaderLayout.layout(items,{x:340,y:45,w:1220,h:708},{radius:17,requireOutside:false});
  if(!layout.complete)throw Error(`Could place only ${layout.callouts.length} of ${items.length} drawing callouts. Choose a smaller set.`);
  const active=new Set(pageRows.map(row=>row.id));
  const shapes=[...geometry.bodies].sort((a,b)=>a.depth-b.depth).map(body=>{
    if(body.context)return '<polygon points="'+body.hull.map(p=>fixed(p[0])+','+fixed(p[1])).join(' ')+'" fill="#6898ae" fill-opacity=".12" stroke="#598397" stroke-width=".6" pointer-events="none"/>';
    const row=byId.get(body.solidId);if(!row)return '';
    const on=active.has(body.solidId),selected=on&&body.solidId===selectedId;
    const points=body.hull.map(p=>`${fixed(p[0])},${fixed(p[1])}`).join(' ');
    return `<polygon data-source-id="${row.index}" points="${points}" fill="${selected?'#e7a16a':on?'#9b704e':'#82939a'}" fill-opacity="${selected?'.95':on?'.62':'.2'}" stroke="${selected?'#ffc293':on?'#e7a16a':'#8ca2a8'}" stroke-width="${selected?'2.5':on?'1.5':'.7'}"/>`;
  }).join('');
  const leaders=layout.callouts.map(({anchor,balloon,row})=>{
    const dx=anchor[0]-balloon[0],dy=anchor[1]-balloon[1],length=Math.hypot(dx,dy)||1;
    return `<path d="M${fixed(anchor[0])} ${fixed(anchor[1])} L${fixed(balloon[0]+dx*17/length)} ${fixed(balloon[1]+dy*17/length)}" fill="none" stroke="#e7a16a" stroke-width="1.3"/>`;
  }).join('');
  const bubbles=layout.callouts.map(({balloon,row})=>`<g data-source-id="${row.index}" tabindex="0" role="button" aria-label="Inspect part ${row.partNumber}"><circle cx="${fixed(balloon[0])}" cy="${fixed(balloon[1])}" r="17" fill="${row.id===selectedId?'#e7a16a':'#13232c'}" stroke="#e7a16a" stroke-width="2"/><text x="${fixed(balloon[0])}" y="${fixed(balloon[1]+4)}" text-anchor="middle" font-size="12" font-weight="700" fill="${row.id===selectedId?'#12212a':'#edf1ee'}">${row.partNumber}</text></g>`).join('');
  const rowsSvg=pageRows.map((row,i)=>`<g data-source-id="${row.index}" tabindex="0" role="button" aria-label="Inspect part ${row.partNumber}, source body ${row.index}"><rect x="27" y="${115+i*47}" width="293" height="44" fill="${row.id===selectedId?'#704a30':i%2?'#172934':'#1a2d36'}"/><text x="39" y="${143+i*47}" font-size="15" font-weight="700" fill="#e7a16a">${row.partNumber}</text><text x="93" y="${143+i*47}" font-size="12" fill="#a4b6bc">${row.index}</text><text x="140" y="${143+i*47}" font-size="12" fill="#edf1ee">${xml(row.name.length>21?row.name.slice(0,20)+'…':row.name)}</text></g>`).join('');
  const axis=(label,vec)=>{const x=1476+dot(vec,drawingCamera.right)*35,y=108-dot(vec,drawingCamera.up)*35;return `<path d="M1476 108 L${fixed(x)} ${fixed(y)}" stroke="${label==='Z'?'#e7a16a':'#8eb1c0'}" stroke-width="2"/><text x="${fixed(x+Math.sign(x-1476)*11)}" y="${fixed(y+Math.sign(y-108)*10)}" font-size="12" font-weight="700" fill="#edf1ee">${label}</text>`;};
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900" role="img" aria-label="Numbered tabs in their STEP assembly positions" data-camera="right-handed +X,+Y,+Z" data-callouts="${layout.callouts.length}" data-page="${page+1}"><rect width="1600" height="900" fill="#0b151b"/><rect x="14" y="14" width="1572" height="872" fill="none" stroke="#30444d"/><text x="27" y="48" font-family="Arial" font-size="25" font-weight="700" fill="#edf1ee">TAB LOCATION DRAWING</text><text x="27" y="72" font-family="Arial" font-size="13" fill="#a4b6bc">${xml(sourceName)} · ${rows.length} STEP bodies · page ${page+1} / ${total}</text><rect x="21" y="91" width="305" height="687" fill="#13232c" stroke="#30444d"/><text x="38" y="109" font-family="Arial" font-size="11" font-weight="700" fill="#a4b6bc">PART #     SOURCE #     STEP BODY</text><g font-family="Arial">${rowsSvg}</g><rect x="339" y="44" width="1222" height="711" fill="#102029" stroke="#30444d"/><g>${shapes}</g><g>${leaders}</g><g font-family="Arial">${bubbles}</g><g>${axis('X',[1,0,0])}${axis('Y',[0,1,0])}${axis('Z',[0,0,1])}</g><text x="350" y="803" font-family="Arial" font-size="14" fill="#edf1ee">Fixed right-handed isometric view from +X, +Y, +Z · source CAD coordinates unchanged</text><text x="350" y="832" font-family="Arial" font-size="12" fill="#a4b6bc">Copper parts and balloons are on this page. Gray shapes show the other bodies for spatial context. Outlines are projected body envelopes.</text><text x="350" y="855" font-family="Arial" font-size="12" fill="#a4b6bc">Part numbers map to source bodies in the list and index. Verify part names and orientation in the interactive 3D view before fabrication.</text></svg>`;
}
