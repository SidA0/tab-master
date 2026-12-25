// Local evidence and supplier tooling limits. An unresolved unfold is never released.
const n=x=>Number.isFinite(x)?x!==0&&Math.abs(x)<.00001?x.toExponential(3):Number(x.toFixed(5)).toString():'unknown';
export function screenBends(row,code,rules,stock){
  const checks=[],table=rules[code],bs=row.bends||[],flanges=bs.flatMap((b,i)=>(b.flanges||[]).map((f,j)=>({b,f,label:'B'+(i+1)+' / F'+(j+1)})));
  const add=(name,state,detail)=>checks.push({name,state,detail});
  const observed=(name,known,bad,detail)=>add(name,!known?'Unverified':bad?'Review':'Pass',detail);
  add('Material',row.material===rules.material?'Pass':'Blocked','Selected '+row.material+'. Verified tooling tables cover 4130 steel.');
  add('Stock thickness',stock?'Pass':'Blocked',stock?'CAD '+n(row.thickness)+' in; nominal stock '+n(stock.stock)+' in. Confirm mill tolerance.':'No matching listed gauge. A different thickness requires a design change.');
  observed('Source solid',row.valid!==undefined,row.valid===false,row.valid===true?'B-rep validity checked. This does not validate press tooling.':'Run the native solid audit.');
  observed('Bend recognition',!!bs.length,bs.some(b=>!b.flanges||b.flanges.length!==2),bs.length+' cylindrical bend pairs. Each needs two identified adjacent flanges.');
  const radii=stock?(code==='scs'?[stock.radius]:stock.bendRadiusSupport90.map(x=>x[0])):[];
  add('Inside bend radius',!stock||!bs.length?'Unverified':!radii.length||bs.some(b=>!radii.some(r=>Math.abs(r-b.radius)<=.0005))?'Blocked':'Pass',
    'CAD '+bs.map(b=>n(b.radius)).join(', ')+' in. Listed '+(radii.map(n).join(', ')||'none')+' in. Do not accept an automatic radius substitution without reviewing the formed dimensions.');
  observed('Bend angles',!!bs.length&&code==='scs'&&!!stock,bs.some(b=>b.angle>stock?.maxAngle+.00001),code==='scs'?'CAD '+bs.map(b=>n(b.angle)+'°').join(', ')+'; maximum '+n(stock?.maxAngle)+'°.':'Angles '+bs.map(b=>n(b.angle)+'°').join(', ')+'. Confirm against the selected die and supplier simulation.');
  const forming=stock&&table.forming?.[stock.stock.toFixed(3)],u=row.unfold,passed=u?.status==='Pass'&&u.reduction===row.bendReduction,g=u?.metrics;
  observed('Bend span',!!bs.length&&!!forming,bs.some(b=>b.span>forming?.maxSpan+.00001),bs.map((b,i)=>'B'+(i+1)+' '+n(b.span)+' in').join('; ')+(forming?'; maximum '+forming.maxSpan+' in.':'. Die contact and unsupported sections need supplier review.'));
  observed('Developed part size',passed&&!!g&&!!forming,g&&(g.width<table.bendMin?.[0]||g.length<table.bendMin?.[1]||g.width>forming?.maxFlat[0]||g.length>forming?.maxFlat[1]),g?'Blank '+n(g.width)+' × '+n(g.length)+' in. Minimum whole-part rectangle '+(table.bendMin?.join(' × ')||'requires vendor review')+' in.':'Run the native unfold check. Minimum part size is not a minimum bend length.');
  const reach=flanges.map(({b,f,label})=>{
    const tool=stock&&(code==='scs'?[stock.radius,stock.formedFlange90]:stock.bendRadiusSupport90.find(x=>Math.abs(x[0]-b.radius)<=.0005));
    const distance=code==='scs'?f.outer90:f.reach+Math.PI/4*(b.radius+table.k*row.thickness);
    return {known:!!tool&&Math.abs(b.angle-90)<.01&&Number.isFinite(distance),bad:!!tool&&distance<tool[1]-.00001,detail:label+' '+n(distance)+' in'+(tool?' / needs '+n(tool[1])+' in':' / tooling unresolved')+(code==='scs'?' outside formed reach':' from developed bend centerline')};
  });
  observed('90° flange reach',!!reach.length&&reach.every(r=>r.known),reach.some(r=>r.bad),reach.map(r=>r.detail).join('; ')||'No native flange measurements.');
  observed('Bend wall consistency',!!bs.length&&bs.every(b=>Number.isFinite(b.wall))&&!!flanges.length&&flanges.every(({f})=>f.opposedThickness!==undefined),bs.some(b=>Math.abs(b.wall-row.thickness)>.00001)||flanges.some(({f})=>f.opposedThickness===false),'Compare bend-wall thickness with opposed planar flange faces. This is a local check, not proof of an unfold.');
  const support=flanges.map(({f,label})=>({s:f.support?.[code],label}));
  observed('Full-width flange support',!!support.length&&support.every(x=>x.s),support.some(x=>x.s&&x.s.fraction<.9999),support.map(x=>x.label+' '+(x.s?n(100*x.s.fraction)+'% contact at '+n(x.s.depth)+' in from tangent':'unmeasured')).join('; ')+'. Conservative full-contact screen. Vendor tooling determines allowable contact.');
  observed('Openings in support band',!!support.length&&support.every(x=>x.s),support.some(x=>x.s?.openingInBand),'Checks whether a closed opening enters the measured die-support band. Minimum opening-to-bend clearance '+n(Math.min(...flanges.map(({f})=>f.holeToBend).filter(Number.isFinite)))+' in. Hole deformation still needs the supplier check.');
  const measured=flanges.map(x=>x.f.cutMetrics),badCut=flanges.some(({f})=>f.collapsedOpening)||measured.some(m=>m&&stock&&((m.minHole!=null&&m.minHole<stock.minHole-.00001)||(m.minEdge!=null&&m.minEdge<stock.wall-.00001)||(m.minBridge!=null&&m.minBridge<(stock.bridge??stock.wall)-.00001)||m.features?.[code]?.neck||m.features?.[code]?.slot||m.features?.[code]?.channel));
  observed('Local flange cut features',!!stock&&!!measured.length&&measured.every(Boolean),badCut,'Checks closed openings, walls, bridges, necks and channels on each planar flange using the proposed '+n(row.bendReduction)+' in opening reduction. These are not unfolded blank dimensions. Original bent STEP holes remain nominal.');
  add('Bend relief and end geometry','Unverified','Verify relief width, depth, shared corners and coped edges against supplier tooling. A geometric development does not establish adequate relief.');
  add('Developed blank and bend spacing',passed?'Pass':u?'Review':'Unverified',passed?'Connected non-overlapping plane/cylinder development at K='+n(u.k)+'. Source volume partition and through-thickness checks passed. Compare this neutral-axis assumption with the selected supplier.':u?.error||'Run the native unfold check.');
  const cutBad=g&&stock&&((g.minHole!=null&&g.minHole<stock.minHole-.00001)||(g.minEdge!=null&&g.minEdge<stock.wall-.00001)||(g.minBridge!=null&&g.minBridge<(stock.bridge??stock.wall)-.00001)||g.features?.[code]?.neck||g.features?.[code]?.slot||g.features?.[code]?.channel);
  observed('Developed cut features',passed&&!!g&&!!stock,cutBad,'Saved developed DXF: opening, edge wall, bridges, necks and channels, including the '+n(row.bendReduction)+' in opening reduction. Review heat and tip geometry in the vendor preview.');
  add('Tool access and bend sequence','Unverified','Check punch/die contact, return-flange collisions, backgauge access and the full forming sequence in the supplier simulation.');
  add('Material condition and cracking','Unverified','Confirm 4130 condition, grain orientation, radius-to-thickness suitability and edge quality with the forming supplier. Geometry alone cannot establish crack-free bending.');
  add('Springback and formed tolerances','Unverified','Confirm angular and linear tolerances, springback compensation, final envelope and mating clearances against the formed drawing.');
  add('Reaming allowance and refold backtest',passed?'Pass':u?'Review':'Unverified',passed?u.holes+' closed openings reduced '+n(u.reduction)+' in across. Saved-DXF outline error '+n(u.outlineError)+' in; hole-offset error '+n(u.holeError)+' in. Refold missing volume '+n(u.missingIn3)+' in³ / numerical limit '+n(u.numericVolumeLimit)+' in³. Review only; original STEP holes remain nominal.':u?.error||'Apply the opening reduction on a developed blank and compare its refold with the source.');
  if(row.bendFeedback)add('Supplier result','Review',row.bendFeedback);
  return {canQuote:false,stock:stock?.stock??null,checks,blocks:checks.filter(c=>c.state!=='Pass').map(c=>c.name+': '+c.detail),notes:['Forming review only. Not included in laser-ready packages.']};
}
