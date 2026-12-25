import {esc,num} from './order-model.js?v=unfold-1';

export const localHeat=r=>r.metrics?.features?.osh?.heatReview||r.metrics?.features?.scs?.heatReview;
const lists={
  'Coped tab blanks':r=>r.type==='Flat'&&r.check?.holeCount>0&&r.check?.feathered,
  'Bending review':r=>r.type==='Bent',
  'Geometry holds':r=>r.type==='Flat'&&r.check?.passed===false,
  'No matching stock':r=>['Flat','Bent'].includes(r.type)&&r.material==='4130 steel'&&!r.dfm.scs.stock&&!r.dfm.osh.stock,
  'Gauge rounding':r=>[r.dfm.osh.stock,r.dfm.scs.stock].some(t=>t&&Math.abs(t-r.thickness)>.000001),
  'Local heat check':r=>!!localHeat(r),
  'Manual holds':r=>r.manualHold,
  'Outside tab groups':r=>r.scope==='additional',
  'Geometry passed':r=>r.check?.passed
};
export const queueNames=Object.keys(lists);
export const matchesQueue=(filter,r)=>!!lists[filter]?.(r);
export function inspection(job,byKey){
  const flat=job.rows.filter(r=>r.type==='Flat');
  const checks=flat.filter(r=>r.check?.outlineError!=null);
  const gs=checks.filter(r=>r.role==='Gusset / stringer');
  const holes=checks.flatMap(r=>r.check.measurement);
  const errors=checks.map(r=>r.check.outlineError);
  const points=job.placements?.reduce((s,p)=>s+(p.registration_points||0),0);
  const metric=(name,value)=>'<div><dt>'+esc(name)+'</dt><dd>'+esc(value)+'</dd></div>';
  const refs=job.placements?.filter(p=>p.scope==='reference')?.length;
  const missing=job.unrepresented||[];
  const quoteable=Array.from(byKey.values()).filter(b=>b.release!=='Hold'&&!job.preview);
  const local=quoteable.filter(b=>localHeat(b.rows[0]));
  const warned=quoteable.filter(b=>b.warning);
  const high=warned.filter(b=>b.hot);
  return '<dl class="inspection-grid">'+
    metric('Flat bodies',flat.length)+metric('Bent parts',job.rows.filter(r=>r.type==='Bent').length)+
    metric('Tube or sleeve',job.rows.filter(r=>r.type==='Tube').length)+metric('Other forms',job.rows.filter(r=>!['Flat','Bent','Tube'].includes(r.type)).length)+
    (job.preview?'':metric('Re-thickened',checks.length+' / '+flat.length)+
      metric('Geometry passed',checks.filter(r=>r.check.passed).length)+
      metric('Gussets passed',gs.filter(r=>r.check.passed).length+' / '+gs.length)+
      metric('Openings checked',holes.length)+
      metric('Max. outline error',errors.length?num(Math.max(...errors),8)+' in':'—')+
      metric('Comparison limit',num(job.limit,6)+' in')+
      metric('Missing over limit',checks.filter(r=>r.check.uncoveredIn3>1e-10).length+' bodies')+
      metric('Boundary points',points?points.toLocaleString('en-US'):'—'))+
    '</dl><p>'+(job.preview?'The browser compares projected profiles with stock limits. Only a checked job has independent DXF readback and placement measurements.':
      'The geometry test reopens the cut, extrudes it at CAD thickness, then checks both broad faces and the full solid. Only the opening allowance and outer edge feathering on tabs or gussets are allowed. Coped blanks retain extra stock for fitting.')+'</p>'+
    (job.preview?'':'<p>'+refs+' reference placements and '+(job.surfaces?.length||0)+' surface models are outside the cut list. '+(missing.length?'Products without a solid representation include '+esc(missing.slice(0,5).join(', '))+'. ':'')+'Assembly.csv maps every solid placement.</p>'+
      '<p>Of '+quoteable.length+' eligible drawings, '+local.length+' warrant a local heat check. '+(job.quotes?'OSH Cut flagged '+warned.length+' drawings, including '+high.length+' severe or extreme.':'Supplier heat feedback is unavailable.')+' The local screen checks thin sections and tip geometry. It does not predict cutting temperature.</p>')+
    '<div class="desk-controls inspection-links">'+queueNames.map(name=>{
      const n=job.rows.filter(lists[name]).length;
      return n?'<button class="secondary" data-queue="'+name+'">'+name+' · '+n+'</button>':'';
    }).join('')+'</div>';
}
