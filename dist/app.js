import {MATERIALS} from './dfm.js?v=unfold-1';
import {setupDesk} from './desk.js?v=unfold-1';
import {createCadViewer} from './viewer.js';
import {faceDxf,faceSvg} from './flat-face.js';
import {detectPartType,partTypeEvidence} from './part-type.js';
import {buildAssemblyGeometry,assemblyDrawingSvg,drawingPageCount,validatePartNumbers} from './assembly-drawing.js';
const $=id=>document.getElementById(id);
let rows=[],parts=[],flatFaces=new Map(),assemblyGeometry=null,drawingPage=0,selected=null,filter='All',partFilter='All',sourceName='',viewer=null,viewMode='solo';
const categories=['Flat sheet','Bent sheet metal','Tube','Review'];
const fmt=n=>Number.isFinite(n)?n.toFixed(4).replace(/0+$/,'').replace(/\.$/,''):'—';
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
const materialOptions=MATERIALS.map(v=>'<option>'+esc(v)+'</option>').join('');
$('workMaterial').innerHTML=materialOptions;
$('editMaterial').innerHTML=materialOptions+'<option disabled>Hardware</option>';
function syncMaterials(){
  const active=Array.from(new Set(rows.filter(r=>r.material!=='Hardware').map(r=>r.material)));
  if(active.length===1)$('workMaterial').value=active[0];
  if(rows.length){renderRows();renderGroups();renderDetail();}
}
function setMaterial(mat,only){
  for(const r of rows)if(r.material!=='Hardware'&&(only==null||only===r.index))r.material=mat;
  syncMaterials();desk?.setMaterial(mat,only,rows);
}
$('workApply').onclick=()=>setMaterial($('workMaterial').value);
$('editMaterial').onchange=e=>setMaterial(e.target.value,selected);
function setStatus(message,error=false){desk?.status(message);$('status').textContent=message;$('status').classList.toggle('error',error);}
function holeReduction(){
  const input=$('holeReduction'),value=Number(input.value);
  if(input.value.trim()===''||!Number.isFinite(value)||value<0||value>.25)throw Error('Enter a hole diameter reduction from 0 to 0.250 in.');
  return value;
}
function summary(){
  $('heroCount').textContent=rows.length;
  for(const [category,id] of [['Flat sheet','flatCount'],['Bent sheet metal','bentCount'],['Tube','tubeCount'],['Review','reviewCount']]) $(id).textContent=rows.filter(r=>r.category===category).length;
}
function visibleRows(){const q=$('search').value.trim().toLowerCase();return rows.filter(r=>(filter==='All'||r.category===filter)&&(partFilter==='All'||r.partType===partFilter)&&(!q||`${r.partNumber} ${r.index} ${r.name} ${r.material} ${r.category} ${r.partType} ${fmt(r.thickness)} ${fmt(r.outside)}`.toLowerCase().includes(q)));}
function renderRows(){
  const list=visibleRows();
  $('bodyRows').innerHTML=list.map(r=>`<tr class="${r.index===selected?'selected':''}"><td><b>${r.partNumber}</b></td><td>${r.index}</td><td title="${esc(r.name)}">${esc(r.name)}</td><td>${esc(r.material)}</td><td>${esc(r.category)}</td><td>${esc(r.partType)}</td><td>${fmt(r.thickness)}</td><td>${fmt(r.outside)}</td><td><span class="pill ${r.confidence==='High'?'high':'review'}">${esc(r.reviewStatus==='Verified'?'Verified':r.confidence)}</span></td><td><button type="button" data-select="${r.index}">Inspect ↗</button></td></tr>`).join('')||'<tr><td colspan="10" class="empty">No bodies match this filter.</td></tr>';
  $('shown').textContent=`Showing ${list.length} of ${rows.length} bodies · thickness in inches`;
}
function groupData(){
  const map=new Map();for(const r of rows){const t=Number.isFinite(r.thickness)?r.thickness.toFixed(4):'Unknown',od=r.category==='Tube'&&Number.isFinite(r.outside)?r.outside.toFixed(4):'—',key=`${r.material}|${r.category}|${t}|${od}`;if(!map.has(key))map.set(key,{material:r.material,category:r.category,thickness:t,outside:od,ids:[]});map.get(key).ids.push(r.partNumber);}
  return [...map.values()].sort((a,b)=>categories.indexOf(a.category)-categories.indexOf(b.category)||parseFloat(a.thickness)-parseFloat(b.thickness));
}
function renderGroups(){$('groupRows').innerHTML=groupData().map(g=>`<tr><td>${esc(g.category)}</td><td>${esc(g.material)}</td><td>${esc(g.thickness)}</td><td>${esc(g.outside)}</td><td>${g.ids.length}</td><td>${g.ids.join(', ')}</td></tr>`).join('');}
function renderDetail(){
  const r=rows.find(x=>x.index===selected);$('detail').hidden=!r;$('faceSection').hidden=!r;if(!r)return;
  $('detailIndex').textContent=`Part ${r.partNumber} · source body ${r.index}`;$('detailName').textContent=r.name;
  $('editNumber').value=r.partNumber;$('editMaterial').value=r.material;$('editMaterial').disabled=r.material==='Hardware';
  $('editCategory').value=r.category;$('editPartType').value=r.partType;$('editThickness').value=Number.isFinite(r.thickness)?r.thickness.toFixed(4):'';$('editOutside').value=Number.isFinite(r.outside)?r.outside.toFixed(4):'';$('editStatus').value=r.reviewStatus||'Unreviewed';
  $('partTypeEvidence').textContent=partTypeEvidence(r,flatFaces.get(r.id)?.selected);
  $('detailEvidence').textContent=r.evidence;
  for(const [key,id] of [['planes','detailPlanes'],['cylinders','detailCylinders'],['tori','detailTori'],['faces','detailFaces']]) $(id).textContent=r[key];
  $('confidenceNote').textContent=r.confidence==='High'?'The form and thickness have analytic surface evidence. Verify the result in source CAD.':'The geometry or body identity needs manual review before using this item for purchasing.';
  const face=flatFaces.get(r.id)?.selected;
  const faceMatch=flatFaces.get(r.id);
  let allowance=0,offsetError='';
  try{allowance=holeReduction();$('facePreview').innerHTML=face?faceSvg(face,allowance):'<div class="face-empty">No closed planar face was found for this body.</div>';}
  catch(error){offsetError=error.message;$('facePreview').innerHTML=face?faceSvg(face):'<div class="face-empty">No closed planar face was found for this body.</div>';}
  $('faceInfo').textContent=face?`${face.projection?'Full outside projection':faceMatch?.representative?'Representative broad face':'Largest planar face · review'} · ${face.area.toFixed(3)} in² · ${face.holes} internal cutout${face.holes===1?'':'s'} · ${face.width.toFixed(3)} × ${face.height.toFixed(3)} in`:'No 2D face DXF available';
  $('faceWarning').textContent=offsetError|| (r.category==='Flat sheet'&&!faceMatch?.representative?'No matching broad face pair was found. This largest face is a review candidate; confirm its outline in CAD before cutting.':r.category==='Flat sheet'?'Full silhouette. Use Order review for checked DXFs and supplier packages.':r.category==='Bent sheet metal'?'This shows one flange of a bent part. A developed blank is required. Review in CAD before quoting.':r.category==='Tube'?'Tube cross sections are excluded from the flat-face ZIP. Use the tube STEP for fabrication.':'Classification needs review. Confirm this face represents the intended tab before quoting.');
  $('downloadFace').disabled=!face||r.category==='Tube'||!!offsetError;
}
function showViewer(){
  const row=rows.find(r=>r.index===selected);if(!row||!viewer)return;
  $('viewSolo').classList.toggle('active',viewMode==='solo');
  $('viewAssembly').classList.toggle('active',viewMode==='assembly');
  const {center,size}=viewer.select(row.id,viewMode);
  $('viewerCoords').textContent=`Assembly center (X, Y, Z): ${center.map(fmt).join(', ')} in · Body envelope: ${size.map(fmt).join(' × ')} in${viewMode==='assembly'?' · Selected body in orange':''}`;
}
function renderDrawing(){
  $('assemblySection').hidden=!assemblyGeometry||!rows.length;if(!assemblyGeometry||!rows.length)return;
  const count=drawingPageCount(rows);drawingPage=Math.min(drawingPage,count-1);
  try{$('assemblyView').innerHTML=assemblyDrawingSvg(rows,assemblyGeometry,sourceName,drawingPage,rows.find(r=>r.index===selected)?.id);$('drawingStatus').textContent=`${count} sheet${count===1?'':'s'} cover ${rows.length} numbered bodies. Click a balloon to inspect its 3D position.`;}
  catch(error){$('assemblyView').innerHTML='';$('drawingStatus').textContent=error.message;}
  $('drawingPage').textContent=`Sheet ${drawingPage+1} / ${count}`;$('drawingPrev').disabled=drawingPage===0;$('drawingNext').disabled=drawingPage===count-1;
}
function render(){summary();renderRows();renderDetail();renderGroups();renderDrawing();}
function csvCell(value){let s=String(value??'');if(typeof value!=='number'&&/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
function download(name,head,data){const csv=[head,...data].map(row=>row.map(csvCell).join(',')).join('\r\n');const url=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
function downloadBlob(name,blob){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
function baseName(){return (sourceName||'tabs').replace(/\.(step|stp)$/i,'').replace(/[^a-z0-9_-]+/gi,'-');}
function folderFor(row){
  const type={'Flat sheet':'Flat-Sheet','Bent sheet metal':'Bent-Sheet-Metal','Tube':'Tube','Review':'Needs-Review'}[row.category]||'Needs-Review';
  const size=Number.isFinite(row.thickness)?`${row.category==='Tube'?'Wall':'Stock'}-${row.thickness.toFixed(4)}-in`:'Thickness-Unknown';
  return `${type}/${size}`;
}
async function exportZip(){
  if(!rows.length||parts.length!==rows.length)return setStatus('Load a STEP file before exporting.',true);
  const button=$('exportZip');button.disabled=true;button.textContent='Preparing STEP ZIP…';
  try{
    validatePartNumbers(rows);
    const zip=new JSZip(),byId=new Map(parts.map(part=>[part.solidId,part])),index=[];
    for(const row of rows){
      const part=byId.get(row.id);if(!part)throw Error(`STEP body ${row.index} is missing.`);
      const folder=folderFor(row),safeName=row.name.replace(/[^a-zA-Z0-9._-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,70)||'body';
      const file=`P${String(row.partNumber).padStart(3,'0')}-S${String(row.index).padStart(3,'0')}-${safeName}.step`;
      zip.file(`${folder}/${file}`,part.text);
      index.push([row.partNumber,row.index,row.name,row.material,row.category,row.partType,Number.isFinite(row.thickness)?row.thickness.toFixed(4):'',Number.isFinite(row.outside)?row.outside.toFixed(4):'',row.reviewStatus,`${folder}/${file}`]);
    }
    zip.file('placements.json',JSON.stringify(parts.map(({solidId,group,transforms})=>({solidId,group,transforms}))));
    zip.file('body-index.csv',[['part number','source body number','source name','material','category','part type','thickness in','outside diameter in','review status','STEP path'],...index].map(line=>line.map(csvCell).join(',')).join('\r\n'));
    zip.file('README.txt',`${sourceName}\n${rows.length} independent analytic STEP solids, grouped by tab form and stock or tube wall thickness.\nEach file preserves product-local coordinates and source units. The placement sidecar maps each instance to assembly space in inches. P is your editable part number; S is the immutable source STEP body number. Match both against the numbered assembly drawing.\nThe body-index.csv records a hole-based part type guess or your manual correction. Needs-Review includes unclassified geometry and hardware. Check every classification, part type, and thickness in CAD before fabrication.\n`);
    setStatus(`Compressing ${rows.length} individual STEP files…`);
    const blob=await zip.generateAsync({type:'blob',compression:'DEFLATE',compressionOptions:{level:3}});
    downloadBlob(`${baseName()}-sorted-step-bodies.zip`,blob);
    setStatus(`${rows.length} individual STEP files downloaded, sorted by category and thickness.`);
  }catch(error){setStatus(`STEP ZIP failed: ${error.message}`,true);}
  finally{button.disabled=false;button.textContent='Download sorted STEP ZIP ↗';}
}
function faceFileName(row){return `P${String(row.partNumber).padStart(3,'0')}-S${String(row.index).padStart(3,'0')}-${row.name.replace(/[^a-zA-Z0-9._-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,70)||'body'}-flat-face.dxf`;}
function faceFolder(row,faceMatch){const base=folderFor(row);return row.category==='Flat sheet'&&faceMatch?.selected?.projection?'Unverified-Profiles/'+base:`Review-Required/${base}`;}
async function exportFaceZip(){
  if(!rows.length)return setStatus('Load a STEP file before exporting.',true);
  const button=$('exportFaces');button.disabled=true;button.textContent='Preparing face DXFs…';
  try{
    validatePartNumbers(rows);
    const reduction=holeReduction(),zip=new JSZip(),index=[],skipped=[];
    for(const row of rows){const faceMatch=flatFaces.get(row.id),face=faceMatch?.selected;
      if(row.category==='Tube'||!face){skipped.push([row.partNumber,row.index,row.name,row.category,row.category==='Tube'?'Tube profile is not a flat sheet blank':'No closed planar face found']);continue;}
      const path=`${faceFolder(row,faceMatch)}/${faceFileName(row)}`;
      try{zip.file(path,faceDxf(face,reduction));}catch(error){throw Error(`Body ${row.index}: ${error.message}`);}
      index.push([row.partNumber,row.index,row.name,row.material,row.category,row.partType,Number.isFinite(row.thickness)?row.thickness.toFixed(4):'',face.faceId,face.projection?'full projected silhouette':'largest planar face for review',faceMatch.oppositeFaceId||'',face.area.toFixed(4),face.holes,reduction.toFixed(4),path,row.category==='Flat sheet'&&faceMatch.representative?'Check outline and part type':'CAD REVIEW: face may not represent a complete flat blank']);
    }
    zip.file('face-index.csv',[['part number','source body number','source name','material','category','part type','stock thickness in','STEP face ID','selection basis','opposite STEP face ID','face area sq in','internal cutouts','hole diameter reduction in','DXF path','review note'],...index].map(line=>line.map(csvCell).join(',')).join('\r\n'));
    zip.file('not-exported.csv',[['part number','source body number','source name','category','reason'],...skipped].map(line=>line.map(csvCell).join(',')).join('\r\n'));
    zip.file('README.txt',`${sourceName}\n${index.length} preview DXFs in inches. Use Order review for verified supplier packages.\n\nUnverified-Profiles uses the full projected width through the thickness. Review-Required includes single planar faces from uncertain or bent parts. A single face does not give a developed bend pattern. Tube bodies are listed in not-exported.csv.\n\nEvery closed internal contour moves inward by ${(reduction/2).toFixed(5)} in per side for a total reduction of ${reduction.toFixed(5)} in. Outer contours and STEP solids stay unchanged. Verify the actual allowance after cutting.\n\nA 2D cut cannot reproduce a 3D cope. Use the independent solid check before quoting. Tabs and gussets retain the full projected outline, including extra stock at coped edges for fitting. Verify material, gauge and service limits with the supplier.\n`);
    if(!index.length)throw Error('No eligible planar faces found.');
    setStatus(`Compressing ${index.length} planar-face DXFs…`);
    downloadBlob(`${baseName()}-flat-faces-dxf.zip`,await zip.generateAsync({type:'blob',compression:'DEFLATE',compressionOptions:{level:3}}));
    setStatus(`${index.length} planar-face DXFs downloaded; ${skipped.length} bodies listed as not exported.`);
  }catch(error){setStatus(`Face DXF export failed: ${error.message}`,true);}
  finally{button.disabled=false;button.textContent='Download preview DXF ZIP ↗';}
}
let desk=null,worker=null,loadId=0;
async function load(file){
  if(!file)return;
  if(!/\.(step|stp)$/i.test(file.name)){setStatus('Choose a STEP or STP file.',true);return;}
  if(file.size>200*1024*1024){setStatus('Choose a file up to 200 MiB.',true);return;}
  worker?.terminate();desk?.onSource(null);
  const id=++loadId;
  sourceName=file.name;$('fileName').textContent=file.name+' · '+(file.size/1048576).toFixed(1)+' MiB';$('heroSource').textContent=file.name;
  setStatus('Reading STEP products, placements and solid bodies…');
  try{
    worker=new Worker('worker.js');
    const answer=await new Promise((resolve,reject)=>{
      worker.onmessage=e=>{
        if(e.data.phase==='meshing'){setStatus('Projecting and meshing body '+e.data.done+' of '+e.data.total+'…');return;}
        if(e.data.phase==='chassis'){setStatus('Building the chassis view · '+e.data.done+' of '+e.data.total+' reference bodies…');return;}
        resolve(e.data);
      };
      worker.onerror=e=>reject(Error(e.message||'Worker failed'));worker.postMessage({file});
    });
    if(loadId!==id)return;
    if(!answer.ok)throw Error(answer.error);
    parts=answer.parts;flatFaces=new Map(answer.flatFaces.map(f=>[f.solidId,f]));rows=answer.result.rows.map(r=>({...r,material:/weldnut/i.test(r.name)?'Hardware':$('workMaterial').value,partNumber:r.index,partType:detectPartType(r,flatFaces.get(r.id)?.selected),partTypeEdited:false,reviewStatus:'Unreviewed'}));assemblyGeometry=buildAssemblyGeometry(answer.meshes,answer.meshParts);drawingPage=0;selected=rows[0]?.index||null;viewMode='solo';filter='All';partFilter='All';$('partFilter').value='All';$('search').value='';document.querySelectorAll('.filters .chip').forEach(b=>b.classList.toggle('active',b.dataset.filter==='All'));$('results').hidden=false;$('groups').hidden=false;render();
    try{viewer ||= createCadViewer($('cadViewer'));viewer.setData(answer.meshes,answer.meshParts);showViewer();}
    catch(e){$('viewerCoords').textContent='3D view unavailable. '+e.message;}
    const inventory=answer.result.inventory;
    setStatus(rows.length+' analyzed bodies · '+inventory.catalog.length+' solid definitions · '+inventory.occurrences+' placements.'+(inventory.mixed?' Non-tab reference parts are listed in the assembly report.':'')+(inventory.contextMisses?.length?' Missing '+inventory.contextMisses.length+' frame previews.':''));
    desk?.onSource({file,rows,inventory,faces:flatFaces,meshes:answer.meshes,meshParts:answer.meshParts});
    if(!$('workMain').hidden)$('results').scrollIntoView({behavior:'smooth',block:'start'});
  }catch(error){
    rows=[];parts=[];flatFaces=new Map();assemblyGeometry=null;selected=null;
    $('results').hidden=true;$('groups').hidden=true;$('detail').hidden=true;render();setStatus('Analysis failed. '+error.message,true);
  }finally{if(id===loadId){worker?.terminate();worker=null;}}
}
$('file').addEventListener('change',e=>load(e.target.files[0]));
async function loadExample(){try{setStatus('Loading the example bent tab…');const response=await fetch('sample/example-bent-tab.step');if(!response.ok)throw Error('Example STEP file is unavailable.');const blob=await response.blob();await load(new File([blob],'example-bent-tab.step',{type:'application/step'}));}catch(error){setStatus(`Example failed: ${error.message}`,true);}}
$('loadExample').addEventListener('click',loadExample);

const drop=$('dropzone');for(const event of ['dragenter','dragover'])drop.addEventListener(event,e=>{e.preventDefault();drop.classList.add('drag')});for(const event of ['dragleave','drop'])drop.addEventListener(event,e=>{e.preventDefault();drop.classList.remove('drag')});drop.addEventListener('drop',e=>load(e.dataTransfer.files[0]));
$('reset').addEventListener('click',()=>{loadId++;worker?.terminate();desk?.onSource(null);rows=[];parts=[];flatFaces=new Map();assemblyGeometry=null;drawingPage=0;selected=null;sourceName='';filter='All';partFilter='All';$('partFilter').value='All';viewer?.clear();$('file').value='';$('fileName').textContent='STEP / STP · up to 200 MiB · stays on this device';$('heroSource').textContent='Choose a STEP file to begin.';$('results').hidden=true;$('groups').hidden=true;$('detail').hidden=true;setStatus('');render();window.scrollTo({top:0,behavior:'smooth'});});
document.querySelectorAll('.filters .chip').forEach(button=>button.addEventListener('click',()=>{filter=button.dataset.filter;document.querySelectorAll('.filters .chip').forEach(b=>b.classList.toggle('active',b===button));renderRows();}));
$('search').addEventListener('input',renderRows);
$('partFilter').addEventListener('change',e=>{partFilter=e.target.value;renderRows();});
$('bodyRows').addEventListener('click',e=>{const button=e.target.closest('[data-select]');if(!button)return;selectBody(+button.dataset.select);});
function selectBody(index){const row=rows.find(r=>r.index===index);if(!row)return;selected=index;viewMode='assembly';drawingPage=Math.floor([...rows].sort((a,b)=>a.partNumber-b.partNumber).findIndex(r=>r.index===index)/12);renderRows();renderDetail();renderDrawing();showViewer();$('detail').scrollIntoView({behavior:'smooth',block:'start'});}
function drawingClick(event){const target=event.target.closest('[data-source-id]');if(target)selectBody(+target.dataset.sourceId);}
$('assemblyView').addEventListener('click',drawingClick);
$('assemblyView').addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();drawingClick(event);}});
$('drawingPrev').addEventListener('click',()=>{drawingPage--;renderDrawing();});
$('drawingNext').addEventListener('click',()=>{drawingPage++;renderDrawing();});
$('editNumber').addEventListener('change',event=>{const row=rows.find(r=>r.index===selected);if(!row)return;const number=Number(event.target.value);if(!Number.isSafeInteger(number)||number<1||number>9999||rows.some(r=>r!==row&&r.partNumber===number)){event.target.value=row.partNumber;setStatus('Part number must be a unique whole number from 1 to 9999.',true);return;}row.partNumber=number;drawingPage=Math.floor([...rows].sort((a,b)=>a.partNumber-b.partNumber).findIndex(r=>r.id===row.id)/12);render();showViewer();setStatus(`Part ${number} now maps to source body ${row.index}.`);});
for(const [id,key] of [['editCategory','category'],['editPartType','partType'],['editThickness','thickness'],['editOutside','outside'],['editStatus','reviewStatus']]) $(id).addEventListener('change',e=>{const r=rows.find(x=>x.index===selected);if(!r)return;r[key]=key==='thickness'||key==='outside'?(e.target.value===''?null:+e.target.value):e.target.value;if(key==='partType')r.partTypeEdited=true;if(key==='category'&&!r.partTypeEdited)r.partType=detectPartType(r,flatFaces.get(r.id)?.selected);if(key!=='reviewStatus'){r.edited=true;desk?.syncPreview(rows);}render();});
$('exportBodies').addEventListener('click',()=>download(`${baseName()}-body-inventory.csv`,['part number','source body number','source body name','material','category','part type','part type basis','thickness in','outside diameter in','confidence','review status','detection evidence','face count'],rows.map(r=>[r.partNumber,r.index,r.name,r.material||"4130 steel",r.category,r.partType,partTypeEvidence(r,flatFaces.get(r.id)?.selected),Number.isFinite(r.thickness)?r.thickness.toFixed(4):'',Number.isFinite(r.outside)?r.outside.toFixed(4):'',r.confidence,r.reviewStatus,r.evidence,r.faces])));
$('exportGroups').addEventListener('click',()=>download(`${baseName()}-stock-groups.csv`,['category','material','thickness in','outside diameter in','body count','part numbers'],groupData().map(g=>[g.category,g.material,g.thickness,g.outside,g.ids.length,g.ids.join('; ')])));
$('exportZip').addEventListener('click',exportZip);
$('exportFaces').addEventListener('click',exportFaceZip);
$('downloadDrawing').addEventListener('click',()=>{try{const svg=assemblyDrawingSvg(rows,assemblyGeometry,sourceName,drawingPage,rows.find(r=>r.index===selected)?.id);downloadBlob(`${baseName()}-tab-locations-sheet-${String(drawingPage+1).padStart(2,'0')}.svg`,new Blob([svg],{type:'image/svg+xml'}));}catch(error){setStatus(`Drawing export failed: ${error.message}`,true);}});
$('downloadDrawingsZip').addEventListener('click',async()=>{try{validatePartNumbers(rows);const zip=new JSZip(),count=drawingPageCount(rows);for(let page=0;page<count;page++)zip.file(`tab-locations-sheet-${String(page+1).padStart(2,'0')}.svg`,assemblyDrawingSvg(rows,assemblyGeometry,sourceName,page,rows.find(r=>r.index===selected)?.id));zip.file('part-index.csv',[['part number','source body number','source name','material','category','part type','thickness in','assembly X in','assembly Y in','assembly Z in'],...rows.map(r=>{const body=assemblyGeometry.bodies.find(b=>b.solidId===r.id);return [r.partNumber,r.index,r.name,r.category,r.partType,Number.isFinite(r.thickness)?r.thickness.toFixed(4):'',...(body?.cadCenter||['','',''])];})].map(line=>line.map(csvCell).join(',')).join('\r\n'));zip.file('README.txt',`${sourceName}\n${count} numbered location sheets. Fixed right-handed view from +X,+Y,+Z. Source CAD coordinates are unchanged. Part number maps to immutable source body number in part-index.csv. Check each highlighted part in the interactive 3D viewer before fabrication.\n`);downloadBlob(`${baseName()}-numbered-tab-drawings.zip`,await zip.generateAsync({type:'blob',compression:'DEFLATE'}));setStatus(`${count} numbered drawing sheets downloaded.`);}catch(error){setStatus(`Drawing ZIP failed: ${error.message}`,true);}});
$('holeReduction').addEventListener('input',renderDetail);
$('downloadFace').addEventListener('click',()=>{const row=rows.find(r=>r.index===selected),face=flatFaces.get(row?.id)?.selected;if(row&&face&&row.category!=='Tube')try{downloadBlob(faceFileName(row),new Blob([faceDxf(face,holeReduction())],{type:'application/dxf'}));}catch(error){setStatus(`Face DXF export failed: ${error.message}`,true);}});
$('viewSolo').addEventListener('click',()=>{viewMode='solo';showViewer();});
$('viewAssembly').addEventListener('click',()=>{viewMode='assembly';showViewer();});
$('viewFit').addEventListener('click',()=>viewer?.fit());
$('viewFocus').addEventListener('click',()=>viewer?.focusSelected());
try{desk=await setupDesk(load,syncMaterials);}catch(e){setStatus('Order tools unavailable. '+e.message,true);console.error(e);}
$('holeReduction').addEventListener('change',()=>{try{desk?.setReduction(holeReduction());}catch(e){setStatus(e.message,true);}});
if(new URLSearchParams(location.search).get('example')==='1')loadExample();
