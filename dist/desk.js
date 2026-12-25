import {MATERIALS,ROUTES} from './dfm.js?v=unfold-1';
import {createCadViewer} from './viewer.js';
import {pid,num,esc,$,csv,save,hash,preview,decisions,readJob,planCuts,overlay,reviewRecord,restoreReview} from './order-model.js?v=unfold-1';
import {pricePanel} from './quotes.js';
import {inspection,localHeat,queueNames,matchesQueue} from './inspection.js';
import {unfoldOverlay,revisionHTML,refoldScene} from './bend-review.js?v=unfold-1';

const htmlList=a=>a.map(s=>'<option>'+esc(s)+'</option>').join('');
const counts=items=>items.reduce((s,r)=>s+(r.occurrences||1),0);
const reviewNames=['Bend-revisions.pdf','Bend-revisions.csv','Unfold-review.zip','Unfold-checks.csv','Receiving.pdf','Locations.pdf','Inspection.pdf','Comparison.pdf','Bent-review.zip','Bent-review.csv','Bend-DFM.csv','Assembly.csv','Geometry.csv','Holes.csv','Quote-lines.csv','Costs.csv','Parts.csv','Profiles.csv','Readme.txt'];
const say=(msg,bad=false)=>{$('orderStatus').textContent=msg;$('orderStatus').classList.toggle('bad',bad);};
const when=fn=>async(...args)=>{try{await fn(...args);}catch(err){say(err.message,true);}};
function amount(){
  const val=$('deskReduction').valueAsNumber;
  if(!Number.isFinite(val)||val<0||val>.25)throw Error('Enter a diameter reduction from 0 to 0.250 in.');
  return val;
}
function limits(rules){
  $('limits').innerHTML='<p>Measurements are inches. Each supplier uses its own limits. Tab Master matches nominal gauge rounding within 0.0005 in and flags any difference. Confirm mill tolerance and actual reaming allowance before purchase. Heat and tip screens are estimates. Stock and final acceptance depend on the vendor.</p>'+
  ['scs','osh'].map(key=>{
    const t=rules[key],sc=key==='scs';
    return '<h3><a href="'+esc(t.source)+'" target="_blank" rel="noopener">'+esc(t.name)+' ↗</a> · '+esc(t.grade)+'</h3><p>Instant size limit '+t.max.join(' × ')+' in. Checked '+rules.checked+'.</p><div class="desk-scroll"><table><thead><tr><th>Stock</th><th>Min. rectangle</th><th>Min. hole</th><th>Wall</th><th>'+(sc?'Bridge':'Channel')+'</th><th>Inside bend radii</th></tr></thead><tbody>'+t.rows.map(v=>'<tr><td>'+num(v[0],3)+'</td><td>'+v[1]+' × '+v[2]+'</td><td>'+v[sc?3:4]+'</td><td>'+v[sc?5:6]+'</td><td>'+v[sc?4:5]+'</td><td>'+(sc?v[10]:v[9].map(x=>x[0]).join(', ')||'Unavailable')+'</td></tr>').join('')+'</tbody></table></div>';
  }).join('');
}
export async function setupDesk(load,syncMaterials){
  const [panel,rules]=await Promise.all([fetch('order-panel.html?v=unfold-1').then(r=>r.text()),fetch('stock-4130.json?v=unfold-1').then(r=>r.json())]);
  const root=$('orderDesk');
  root.innerHTML=panel;limits(rules);
  let file=null,workspace=null,job=null,sourceZip=null,zip=null,scene=null,native=false;
  let byKey=new Map(),byBody=new Map(),viewer=null,active='checks',view='overlay',selected=null,visible=[],busy=false;
  let viewerSource='source',detailVersion=0;
  const checked=()=>!!job&&!job.preview;
  const controls=(selector,fn)=>root.querySelectorAll(selector).forEach(fn);
  const cuts=()=>planCuts(byKey,$('plan').value);
  const changed=()=>checked()&&$('deskReduction').valueAsNumber!==job.reduction;
  const bendChanged=()=>changed()||checked()&&$('bendK').valueAsNumber!==(job.bendK??.45);
  const revised=()=>checked()&&job.rows.some(r=>r.material!==r.originalMaterial||r.manualHold);
  $('allMaterial').innerHTML=$('partMaterial').innerHTML=htmlList(MATERIALS);
  $('orderFilter').insertAdjacentHTML('beforeend',htmlList(queueNames));
  pricePanel(null);
  function availability(){
    $('runAudit').disabled=busy;
    $('runAudit').textContent=busy?'Checking…':native?'Run solid check':'How to verify';
    $('auditHelp').open=false;
  }
  if(location.hostname==='127.0.0.1'){
    const option=await fetch('/audit').then(r=>r.json()).catch(()=>null);
    native=!!(option?.enabled&&option.origin===location.origin);
  }
  availability();
  function route(){
    const here=location.hash==='#order';
    if(!here&&$('deskDetail').classList.contains('expanded'))$('deskExpand').click();
    $('workMain').hidden=here;root.hidden=!here;$('reset').hidden=here;
    for(const [id,on] of [['deskNav',here],['workNav',!here]]){
      const el=$(id);el.classList.toggle('active',on);
      if(on)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');
    }
    if(here)renderPanel();
    if(!location.hash||here||location.hash==='#workspace')window.scrollTo(0,0);
  }
  function renderPanel(){
    const pricing=active==='cost';
    controls('[data-panel]',b=>b.setAttribute('aria-pressed',String(b.dataset.panel===active)));
    $('costPane').hidden=!pricing;$('deskBlank').hidden=!!job||pricing;$('reviewPane').hidden=pricing||!job;
    $('measureFields').hidden=active!=='receive';
    $('bendHelp').hidden=active!=='bends';
    if(!pricing&&job)filterRows();
  }
  function recalc(){
    if(!job)return;
    ({byKey,byBody}=decisions(job,rules,$('heatHold').checked));
    $('inspectionOverview').innerHTML=inspection(job,byKey);
    controls('[data-queue]',b=>b.onclick=()=>{
      active='checks';clear();$('orderFilter').value=b.dataset.queue;selected=null;
      $('auditCoverage').open=false;renderPanel();
    });
    const stats=ROUTES.map(k=>[k,counts(job.rows.filter(r=>r.decision===k))]);
    $('routeStats').innerHTML=stats.map(([k,n])=>'<button data-scope="'+k+'"><span>'+esc(k)+'</span><b>'+n+'</b></button>').join('');
    controls('[data-scope]',b=>b.onclick=()=>{$('orderFilter').value=b.dataset.scope;filterRows();});
    renderPanel();packageInfo();
  }
  function clear(){
    for(const id of ['orderFilter','orderStock','orderSearch','measL','measW','measH'])$(id).value='';
  }
  function populate(data,newScene){
    job=data;scene=newScene;
    const chosen=Array.from(new Set(job.rows.filter(r=>r.type!=='Hardware').map(r=>r.material)));
    $('allMaterial').value=chosen.length===1?chosen[0]:rules.material;
    $('receiveHeld').checked=false;$('heatHold').checked=true;
    $('heatHold').disabled=!job.quotes;
    $('supplierNote').textContent=job.quotes?'Quotes and PDFs preserve the original job. Use Decisions CSV for current material assignments, holds and receiving status.':'This job has no supplier feedback. Check the vendor preview for heat and narrow features before ordering.';
    $('plan').value='split';
    viewer?.clear();if(viewer&&scene)viewer.setData(scene.meshes,scene.meshParts);
    selected=null;active='checks';view='overlay';clear();
    viewerSource='source';$('bendK').value=job.bendK??.45;
    $('deskReduction').value=job.reduction;if(workspace)$('holeReduction').value=job.reduction;
    $('orderName').textContent=job.file;
    $('orderNumbers').textContent=job.sourceCount+' definitions · '+job.occurrences+' placements · '+job.rows.length+' tab candidates';
    const gauges=Array.from(new Set(job.orders.map(b=>num(b.stock??b.t,4)))).sort();
    $('orderStock').innerHTML='<option value="">All</option>'+htmlList(gauges);
    $('jobFiles').innerHTML=reviewNames.filter(k=>zip?.file(k)).map(k=>'<button class="secondary" data-job="'+k+'">'+k+'</button>').join('');
    controls('[data-job]',b=>b.onclick=when(async()=>save(b.dataset.job,await zip.file(b.dataset.job).async('blob'))));
    $('savePacket').disabled=!sourceZip;pricePanel(job.quotes);recalc();
  }
  function filterRows(resetSelection=false){
    if(!job)return;
    const receiving=active==='receive',stock=$('orderStock').value,filter=$('orderFilter').value;
    const q=$('orderSearch').value.trim().toLowerCase(),long=$('measL').valueAsNumber,short=$('measW').valueAsNumber,holes=$('measH').valueAsNumber;
    let list=job.rows.filter(r=>{
      const b=byKey.get(r.order);
      if(active==='bends'&&r.type!=='Bent')return false;
      if(receiving&&(!b||r.decision==='Hold'&&!$('receiveHeld').checked&&!['Hold','Heat review','Vendor warnings'].includes(filter)))return false;
      if(filter&&!matchesQueue(filter,r)&&![r.role,r.type,r.decision,r.flag?'Vendor warnings':'',b?.hot?'Heat review':''].includes(filter))return false;
      if(stock&&num(b?.stock??r.thickness)!==stock)return false;
      if(receiving&&Number.isFinite(holes)&&r.metrics.pierces-1!==holes)return false;
      return !q||[pid(r.index),r.index,r.order,r.name,r.group,r.id,r.partNumber,r.role,b?.filename,b?.filename?.replaceAll('-','_')].join(' ').toLowerCase().includes(q);
    });
    if(receiving){
      const rank=r=>Math.hypot(Number.isFinite(long)?r.metrics.length-long:0,Number.isFinite(short)?r.metrics.width-short:0);
      list.sort((a,b)=>rank(a)-rank(b)||a.order.localeCompare(b.order));
      const used=new Set();list=list.filter(r=>!used.has(r.order)&&used.add(r.order));
    }
    visible=list;
    if(resetSelection||!list.some(r=>r.index===selected))selected=list[0]?.index??null;
    const title=active==='bends'?list.filter(r=>r.unfold?.status==='Pass').length+' geometric passes. All bent parts require supplier review.':job.preview?'Browser screening only. Verify the source before ordering.':'Verified profiles. Holds include off-stock thicknesses and unresolved shapes.';
    const physical=list.reduce((total,r)=>total+(byKey.get(r.order)?.qty||0),0);
    const received=list.reduce((total,r)=>total+(byKey.get(r.order)?.rows.reduce((a,q)=>a+(q.received||0),0)||0),0);
    $('orderShown').textContent=receiving?list.length+' profile'+(list.length===1?'':'s')+' · '+(checked()?received+' of '+physical+' pieces received. ':'')+'Nearest dimensions first. Compare outlines before labeling.':list.length+(list.length===1?' body · ':' bodies · ')+title;
    $('deskHeader').innerHTML='<tr>'+ (receiving?['Profile','Qty','Long','Short','Holes','Stock']:['Part',active==='bends'?'Refold':'Profile','Stock','Openings',job.preview?'Screen':'Quote route']).map(l=>'<th>'+l+'</th>').join('')+'</tr>';
    $('deskRows').innerHTML=list.map(r=>{
      const b=byKey.get(r.order),m=r.metrics,call='<button data-desk="'+r.index+'">'+esc(receiving?r.order:pid(r.index))+'</button>';
      const gauge=num(b?.stock??r.thickness,4),h=m?m.pierces-1:r.unfold?.holes??'—';
      const cols=receiving?[call,b.qty,num(m.length),num(m.width),h,gauge]:[call,esc(active==='bends'?r.unfold?.status||'Unchecked':r.order||r.type),gauge,h,'<span class="'+(r.decision==='Hold'?'held':'released')+'">'+esc(r.decision)+(r.flag?' *':'')+'</span>'];
      return '<tr data-choice="'+r.index+'" class="'+(selected===r.index?'chosen':'')+'">'+cols.map(v=>'<td>'+v+'</td>').join('')+'</tr>';
    }).join('')||'<tr><td colspan="6">No matching parts. Clear filters to see all.</td></tr>';
    if(resetSelection)$('deskRows').closest('.desk-scroll').scrollTop=0;
    detail();
  }
  function receipt(r,b){
    const el=$('receiveActions');el.hidden=!checked()||!b;
    if(el.hidden)return;
    const assigned=b.rows.reduce((s,x)=>s+(x.received||0),0);
    const items=b.rows.map(item=>{
      const n=item.received||0;
      const ctrl=item.occurrences===1?'<input data-arrived="'+item.index+'" type="checkbox" '+(n?'checked':'')+'>':
        '<input data-arrived="'+item.index+'" type="number" min="0" max="'+item.occurrences+'" step="1" value="'+n+'">';
      return '<label class="desk-check">'+ctrl+pid(item.index)+(item.check?.flipped?' · flip':'')+'</label>';
    });
    el.innerHTML='<details id="receivingCheck" '+(active==='receive'?'open':'')+'><summary>Received '+assigned+' / '+b.qty+' · '+b.key+'</summary><p>Tag each matching piece with a P number. Save the job ZIP to keep your progress.</p><div class="arrival-list">'+items.join('')+'</div></details>'+
      '<label class="desk-check"><input id="manualHold" type="checkbox" '+(b.rows.some(q=>q.manualHold)?'checked':'')+'>Hold '+b.key+' in all cut packages</label>'+
      '<label for="profileNote">Notes for '+b.key+'</label><input id="profileNote" type="text" maxlength="300" placeholder="Supplier feedback or storage location">';
    $('profileNote').value=r.note||'';
    $('profileNote').oninput=e=>{for(const row of b.rows)row.note=e.target.value;};
    $('manualHold').onchange=e=>{
      for(const row of b.rows)row.manualHold=e.target.checked;
      recalc();
    };
    controls('[data-arrived]',input=>input.onchange=()=>{
      const item=byBody.get(+input.dataset.arrived),n=input.type==='checkbox'?Number(input.checked):input.valueAsNumber;
      if(!Number.isSafeInteger(n)||n<0||n>item.occurrences){input.value=item.received||0;return;}
      item.received=n;filterRows();
      if($('receivingCheck'))$('receivingCheck').open=true;
      const again=root.querySelector('[data-arrived="'+item.index+'"]');again?.focus({preventScroll:true});
    });
  }
  async function detail(){
    const version=++detailVersion;
    const r=byBody.get(selected),b=r&&byKey.get(r.order);$('deskDetail').hidden=!r;if(!r)return;
    $('deskPart').textContent=pid(r.index)+(b&&!job.preview?'   /   '+b.key:'');
    $('deskForm').textContent=r.type+' · '+r.decision;
    $('partMaterial').value=r.material;$('partMaterial').disabled=r.type==='Hardware';
    $('getOne').disabled=!checked()||!b||b.decision==='Hold'||changed();
    $('getUnfold').hidden=r.type!=='Bent';$('getUnfold').disabled=!checked()||r.unfold?.status!=='Pass'||bendChanged()||r.material!==rules.material;
    const c=r.check,m=r.metrics,point=r.positions?.[0];
    const values=[['CAD thickness',num(r.thickness,6)+' in'],['Profile quantity',b?.qty??'—']];
    if(b)values.push(['Cut envelope',num(m.length)+' × '+num(m.width)+' in'],['Smallest opening',m.minHole?num(m.minHole)+' in':'None']);
    if(c?.outlineError!=null)values.push(['Max. outline error',num(c.outlineError,7)+' in'],['Missing over limit',num(c.uncoveredIn3,8)+' in³'],['Edge stock',num(Math.abs(c.rimIn3),6)+' in³'],['Hole stock',num(c.reamIn3,6)+' in³']);
    if(point)values.push([job.preview?'Box center · XYZ':'Mass center · XYZ',point.map(v=>num(v,3)).join(' / ')+' in']);
    $('orderFacts').innerHTML='<dl>'+values.map(([k,v])=>'<div><dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl>'+
      (b?'<div class="id-set">'+b.rows.map(item=>'<button class="secondary" data-member="'+item.index+'">'+pid(item.index)+(item.check?.flipped?' · flip':'')+'</button>').join('')+'</div>':'');
    controls('[data-member]',el=>el.onclick=()=>{
      selected=+el.dataset.member;view='assembly';
      controls('[data-choice]',button=>button.classList.toggle('chosen',+button.dataset.choice===selected));
      detail();
    });
    receipt(r,b);
    const notes=[...r.dfm.issues,...(c?.warnings||[])];
    if(localHeat(r))notes.unshift('Local heat check · '+localHeat(r)+'. Check the vendor preview.');
    if(b?.stock&&Math.abs(b.stock-r.thickness)>.000001)notes.push('Nominal stock '+num(b.stock,3)+' in. Confirm the gauge difference and mill tolerance.');
    if(b?.decision==='Hold'&&!r.dfm.issues.length)notes.push([...new Set([...r.dfm.scs.blocks,...r.dfm.osh.blocks])].join(' '));
    if(r.flag)notes.unshift('OSH Cut · '+r.flag.heat+' overheating risk'+(r.flag.narrow?' and narrow features.':'.'));
    if(checked()&&b)notes.push('Checked at '+num(job.limit,6)+' in reconstruction tolerance. '+(c.passed?'Geometry passed.':'Geometry on hold.'));
    if(b?.hot&&!$('heatHold').checked)notes.push('High heat profiles included for comparison. Review before ordering.');
    if(r.bends?.length)notes.push('Bends · '+r.bends.map(x=>num(x.angle,2)+'° at '+num(x.radius)+' in radius').join(', '));
    if(b&&c?.measurement?.length)notes.push(c.measurement.map((v,i)=>'Opening '+(i+1)+' · '+v.kind+' · '+num(v.nominal,5)+' to '+num(v.cut,5)+' in').join(' / '));
    if(r.type==='Tube'&&r.outside)notes.push('Outside diameter '+num(r.outside,5)+' in.');
    if(m?.minEdge!=null)notes.push('Minimum wall '+num(m.minEdge,5)+' in'+(m.minBridge!=null?' · bridge '+num(m.minBridge,5)+' in':'')+'.');
    const decision=key=>{
      const d=r.dfm[key];
      if(r.type==='Bent')return '<details class="bend-checklist" open><summary>'+rules[key].name+' · forming review</summary><p><a href="'+esc(rules[key].source)+'" target="_blank" rel="noopener">Supplier tooling reference ↗</a></p><div class="desk-scroll"><table><thead><tr><th>Check</th><th>Result</th></tr></thead><tbody>'+d.checks.map(c=>'<tr><th scope="row">'+esc(c.name)+'</th><td class="'+(c.state==='Pass'?'released':'held')+'">'+esc(c.state)+'</td></tr><tr><td colspan="2">'+esc(c.detail)+'</td></tr>').join('')+'</tbody></table></div></details>';
      return '<details><summary>'+rules[key].name+' · '+(d.canQuote?'Screen passed':'Review')+'</summary><p>'+esc([...new Set([...d.blocks,...d.notes])].join(' ')||'No geometry flags at this stock.')+'</p></details>';
    };
    $('orderNotes').innerHTML='<p class="body-caption">'+esc(r.group)+' · '+esc(r.name)+' · #'+r.id+'</p>'+notes.map(n=>'<p>'+esc(n)+'</p>').join('')+revisionHTML(r)+decision('scs')+decision('osh');
    if(!b&&r.unfold?.status!=='Pass'&&scene&&view==='overlay')view='assembly';
    if(view==='refold'&&r.unfold?.status!=='Pass')view='assembly';
    if(!scene)view='overlay';
    controls('[data-view]',el=>{el.setAttribute('aria-pressed',String(view===el.dataset.view));el.disabled=el.dataset.view==='overlay'?!b&&r.unfold?.status!=='Pass':el.dataset.view==='refold'?r.unfold?.status!=='Pass':!scene;});
    const flat=view==='overlay';
    $('deskCAD').hidden=flat;$('profileSVG').hidden=!flat;$('deskZoom').disabled=flat;
    $('profileSVG').innerHTML=r.type==='Bent'?unfoldOverlay(r.unfold):overlay(r,b);
    $('showLegend').textContent=flat&&r.type==='Bent'?'Copper: undersized cut · dashed blue: nominal opening · green: bend centerline · inches, not full scale':view==='refold'?'Geometric refold in source assembly coordinates · +Z up · review only':flat?(checked()?'Copper cut · dashed blue STEP · shaded smaller face':'Projected solid · browser estimate'):'Drag to orbit · scroll to zoom · +Z up';
    if(!flat&&scene&&!root.hidden){
      try{
        if(!viewer){viewer=createCadViewer($('deskCAD'));viewer.setData(scene.meshes,scene.meshParts);viewerSource='source';}
        if(view==='refold'){
          const next=await refoldScene(r,zip);if(version!==detailVersion)return;
          viewer.setData(next.meshes,next.meshParts);viewerSource='refold';viewer.select(r.id,'solo');
        }else{if(viewerSource!=='source'){viewer.setData(scene.meshes,scene.meshParts);viewerSource='source';}viewer.select(r.id,view);}
      }
      catch(e){say('3D unavailable. '+e.message,true);}
    }
  }
  function packageInfo(){
    if(!job)return;
    const r=byBody.get(selected);
    $('getUnfold').disabled=!checked()||r?.unfold?.status!=='Pass'||bendChanged()||r?.material!==rules.material;
    $('priceRevision').hidden=!(revised()||changed());
    const list=cuts(),n=list.reduce((s,c)=>s+c.b.qty,0);
    $('packageSummary').textContent=!checked()?'Run the independent solid check or open its job ZIP before exporting supplier files.':changed()?'The drawings use the verified allowance. Restore it or run the check again.':n+' pieces in '+list.length+' DXFs. Check quantities and vendor warnings before ordering.';
    $('releaseZip').disabled=!checked()||changed()||!n;
    $('getOne').disabled=!checked()||changed()||!byBody.get(selected)?.order||byBody.get(selected)?.decision==='Hold';
  }
  async function acceptPacket(input){
    say('Checking the job manifest and every DXF…');
    const packet=await readJob(input,rules);
    if(file&&await hash(await file.arrayBuffer())!==packet.job.sha256){file=null;workspace=null;}
    restoreReview(packet.job,MATERIALS);
    zip=packet.zip;sourceZip=input;populate(packet.job,packet.scene);
    say('Loaded '+job.orders.length+' profiles with independent solid checks. '+(job.quotes?'Prices and supplier warnings attached.':'Vendor acceptance still needs confirmation.'));
  }
  async function run(){
    if(!native){$('auditHelp').open=true;$('auditHelp').scrollIntoView({block:'nearest'});return;}
    if(!file){$('orderStep').click();return;}
    if($('allMaterial').value!==rules.material||job?.rows.some(r=>r.type!=='Hardware'&&r.material!==rules.material))throw Error('The independent stock check is available for 4130 steel.');
    const reduction=amount(),bendK=$('bendK').valueAsNumber;
    if(!(bendK>0&&bendK<=.5))throw Error('Enter a bend K-factor greater than zero and at most 0.5.');
    busy=true;availability();say('Sending the STEP to this computer’s CAD checker…');
    $('openAudit').disabled=$('orderStep').disabled=true;
    try{
      const response=await fetch('/audit?'+new URLSearchParams({name:file.name,reduction,bendK}),{method:'POST',headers:{'Content-Type':'application/step'},body:file});
      if(!response.ok)throw Error(await response.text());
      let tail='',key='';
      const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
      while(true){
        const {done,value}=await reader.read();if(done)break;
        const lines=(tail+value).split('\n');tail=lines.pop();
        for(const line of lines){
          const data=JSON.parse(line);
          if(data.error)throw Error(data.error);
          if(data.stage)say(data.stage+'…');
          if(data.packet)key=data.packet;
        }
      }
      if(!/^\/audit\/[a-f0-9-]+$/.test(key))throw Error('The checker did not return a completed job.');
      const packet=await fetch(key);
      if(!packet.ok)throw Error('Could not retrieve local results.');
      const result=await packet.blob();await acceptPacket(result);save('Tab-Master-job.zip',result);
    }finally{busy=false;availability();$('openAudit').disabled=$('orderStep').disabled=false;}
  }
  function onSource(info){
    if(busy)return;
    sourceZip=zip=null;
    workspace=info;file=info?.file;
    if(!info){
      job=scene=null;viewer?.clear();selected=null;byKey.clear();byBody.clear();renderPanel();pricePanel(null);$('priceRevision').hidden=true;
      $('orderName').textContent='No file loaded';$('orderNumbers').textContent='Choose a file to begin.';say('');return;
    }
    populate(preview(info,amount(),$('allMaterial').value),info);
    say('Preliminary stock check. Supplier ZIPs require the independent solid check.');
  }
  function applyMaterial(value,only=null){
    if(only==null){$('allMaterial').value=value;$('workMaterial').value=value;}
    if(!job)return;
    for(const r of job.rows)if(r.type!=='Hardware'&&(!only||only===r.index)){
      r.material=value;
      const src=workspace?.rows.find(x=>x.index===r.index);if(src)src.material=value;
    }
    if(workspace)syncMaterials();recalc();say(value===rules.material?'4130 stock limits applied.':'Material recorded. Only 4130 has verified limits in this release.');
  }
  function setPicker(accept){$('orderFile').value='';$('orderFile').accept=accept;$('orderFile').click();}
  $('orderStep').onclick=()=>setPicker('.step,.stp');$('openAudit').onclick=()=>setPicker('.zip');
  $('orderFile').onchange=when(async e=>{
    const f=e.target.files[0];if(!f)return;
    if(/\.zip$/i.test(f.name)){await acceptPacket(f);return;}
    if(!/\.(step|stp)$/i.test(f.name))throw Error('Choose a STEP, STP or Tab Master job ZIP.');
    if(native){onSource(null);file=f;active='checks';renderPanel();$('orderName').textContent=f.name;$('orderNumbers').textContent='Ready for independent verification';say('Check the allowance, then run the solid check.');}
    else {$('workMaterial').value=$('allMaterial').value;await load(f);}
  });
  $('runAudit').onclick=when(run);
  $('setMaterial').onclick=()=>applyMaterial($('allMaterial').value);
  $('partMaterial').onchange=e=>applyMaterial(e.target.value,selected);
  $('deskReduction').oninput=packageInfo;
  $('deskReduction').onchange=when(()=>{
    packageInfo();
    const n=amount();$('holeReduction').value=n;
    if(job?.preview&&workspace)onSource(workspace);
    if(checked())say(changed()?'Current overlays and saved prices refer to the original job. Run a new check to change the cut.':'Using the checked allowance.',changed());
  });
  $('heatHold').onchange=recalc;$('plan').onchange=packageInfo;
  controls('[data-panel]',b=>b.onclick=()=>{active=b.dataset.panel;if(active==='bends'){clear();selected=null;}renderPanel();});
  controls('[data-view]',b=>b.onclick=()=>{view=b.dataset.view;detail();});
  $('deskZoom').onclick=()=>viewer?.focusSelected();
  $('deskExpand').onclick=()=>{
    const enlarged=$('deskDetail').classList.toggle('expanded');
    $('deskExpand').setAttribute('aria-pressed',String(enlarged));$('deskExpand').textContent=enlarged?'Restore':'Enlarge';
    document.body.classList.toggle('expanded-profile',enlarged);
  };
  window.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('deskDetail').classList.contains('expanded'))$('deskExpand').click();});
  $('resetOrderFilters').onclick=()=>{clear();filterRows();};
  for(const id of ['orderSearch','orderFilter','orderStock','measL','measW','measH','receiveHeld'])$(id).oninput=()=>filterRows(true);
  $('deskRows').onclick=e=>{
    const el=e.target.closest('[data-choice]');if(!el)return;
    selected=Number(el.dataset.choice);
    controls('[data-choice]',b=>b.classList.toggle('chosen',+b.dataset.choice===selected));detail();
    if(matchMedia('(max-width:850px)').matches)$('deskDetail').scrollIntoView({block:'start'});
  };
  $('reviewCSV').onclick=()=>save('tab-decisions.csv',csv([
    ['Part','Drawing','Material','CAD in','Stock in','Form','Role','Process','Decision','Geometry issues','SCS limits','OSH limits','OSH heat','Manual hold','Received','Notes','Opening reduction in','Source ID','X in','Y in','Z in'],
    ...job.rows.map(r=>[pid(r.index),r.order,r.material,r.thickness,byKey.get(r.order)?.stock,r.type,r.role,r.dfm.process,r.decision,r.dfm.issues.join(' | '),r.dfm.scs.blocks.join(' | '),r.dfm.osh.blocks.join(' | '),r.flag?.heat,r.manualHold?'Yes':'No',r.received||0,r.note,r.reduction,r.id,...(r.positions[0]||[])])]));
  $('bendK').oninput=packageInfo;
  $('bendK').onchange=()=>{detail();say('Bend K-factor changes require a new local solid check. Saved geometry and supplier proposals retain their recorded settings.');};
  $('getUnfold').onclick=when(async()=>{const r=byBody.get(selected);if(!checked()||bendChanged()||r?.unfold?.status!=='Pass'||r.material!==rules.material)return;save(r.unfold.filename,await zip.file('unfold/'+r.unfold.filename).async('blob'));});
  $('bendCSV').onclick=()=>save('current-bend-dfm.csv',csv([
    ['Part','Source ID','Material','CAD thickness in','Supplier','Check','Result','Detail','Formed STEP hole reduction in'],
    ...job.rows.filter(r=>r.type==='Bent').flatMap(r=>['scs','osh'].flatMap(key=>r.dfm[key].checks.map(c=>[pid(r.index),r.id,r.material,r.thickness,rules[key].name,c.name,c.state,c.detail,0])))
  ]));
  $('savePacket').onclick=when(async()=>{
    if(!zip||!checked())return;
    zip.file('review.json',JSON.stringify(reviewRecord(job)));
    const blob=await zip.generateAsync({type:'blob',compression:'DEFLATE'});
    save('Tab-Master-job.zip',blob);say('Saved this job with the receiving record, notes and material decisions. Reopen the ZIP to continue.');
  });
  $('getOne').onclick=when(async()=>{const b=byKey.get(byBody.get(selected)?.order);if(!checked()||!b||b.decision==='Hold'||changed())return;save(b.filename,await zip.file('audit/'+b.key+'.dxf').async('blob'));});
  $('releaseZip').onclick=when(async()=>{
    if(!checked()||changed())return;
    const out=new JSZip(),manifest=[['Profile','DXF','Quantity','Vendor','Material','Stock in','Part IDs','Turn over','OSH heat','SHA256']];
    for(const {b,vendor} of cuts()){
      const bytes=await zip.file('audit/'+b.key+'.dxf').async('uint8array');
      if(await hash(bytes)!==b.sha256)throw Error('DXF changed for '+b.key);
      out.file(vendor+'/'+num(b.stock,3)+'/'+b.filename,bytes);
      manifest.push([b.key,b.filename,b.qty,vendor,b.rows[0].material,b.stock,b.members.map(pid).join(' '),b.rows.filter(r=>r.check.flipped).map(r=>pid(r.index)).join(' '),b.warning?.heat,b.sha256]);
    }
    out.file('Quantities.csv',csv(manifest));
    save('tab-order-'+$('plan').value+'.zip',await out.generateAsync({type:'blob',compression:'DEFLATE'}));
  });
  window.addEventListener('hashchange',route);route();
  return {onSource,setMaterial:(value,index,rows)=>{if(rows===workspace?.rows)applyMaterial(value,index);},syncPreview:rows=>{if(rows===workspace?.rows&&job?.preview)onSource(workspace);},status:msg=>{if(!root.hidden)say(msg);},setReduction:value=>{$('deskReduction').value=value;if(job?.preview&&workspace)onSource(workspace);packageInfo();}};
}
