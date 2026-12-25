// Vendor limits in inches, shared by the in-browser workspace and the independent audit.
export const MATERIALS=['4130 steel','Mild steel','304 stainless','5052 aluminum','Other'];
export const ROUTES=['Both','SendCutSend','OSH Cut','Hold'];
export function gauge(table,t) {
  if(!Number.isFinite(t)||t<=0)return null;
  const nearest=table.rows.reduce((a,b)=>Math.abs(a[0]-t)<Math.abs(b[0]-t)?a:b);
  // Nominal display rounding (e.g. 1/16 in to 0.063). Never substitute a different
  // gauge simply because the manufacturer's mill tolerance overlaps.
  if(Math.abs(nearest[0]-t)>.0005001)return null;
  return Object.fromEntries(table.columns.map((k,i)=>[k,nearest[i]]));
}
const fmt=v=>Number.isFinite(v)?Number(v.toFixed(6)).toString():'?';
const under=(v,min)=>Number.isFinite(v)&&v<min-.00001;
const over=(v,max)=>Number.isFinite(v)&&v>max+.00001;
export function screen(row,code,rules) {
  const table=rules[code],stock=gauge(table,row.thickness),g=row.metrics,blocks=[],notes=[];
  const result=()=>({canQuote:!blocks.length,blocks,notes,stock:stock?.stock??null});
  if(row.material!==rules.material){blocks.push('No verified limits for this material');return {...result(),stock:null};}
  if(!['Flat','Bent'].includes(row.type)){
    blocks.push(({Hardware:'Purchased hardware',Tube:'Tube stock needs a different process',Composite:'Multiple planes or section changes need a separate manufacturing plan'})[row.type]||'Review the source shape');
    return {...result(),stock:null};
  }
  if(!stock){blocks.push('No listed 4130 stock at '+fmt(row.thickness)+' in');return result();}
  if(Math.abs(stock.stock-row.thickness)>.000001){
    const d=stock.stock-row.thickness;
    notes.push('Nominal '+fmt(stock.stock)+' in stock differs from CAD by '+(d>=0?'+':'')+fmt(d)+' in. Confirm before ordering.');
  }
  if(row.type==='Bent'){
    for(const bend of row.bends||[]){
      if(code==='scs'){
        if(Math.abs(bend.radius-stock.radius)>.0005)blocks.push('Inside radius '+fmt(bend.radius)+' in differs from '+fmt(stock.radius)+' in tooling');
        if(over(bend.angle,stock.maxAngle))blocks.push('Angle exceeds '+stock.maxAngle+'°');
        if(under(bend.span,table.bendMin[0]))blocks.push('Bend span below '+fmt(table.bendMin[0])+' in');
        if(Math.abs(bend.angle-90)<.01&&bend.flanges?.some(f=>under(f.outer90,stock.formedFlange90)))blocks.push('90° flange reach below '+fmt(stock.formedFlange90)+' in');
        if(stock.stock>=.125)notes.push('Check bend cracking risk for this thickness.');
      } else {
        const tool=stock.bendRadiusSupport90.find(([r])=>Math.abs(bend.radius-r)<.0005);
        if(!stock.bendRadiusSupport90.length)blocks.push('Bending unavailable for this gauge');
        else if(!tool)blocks.push('Inside radius '+fmt(bend.radius)+' in requires different tooling');
        else if(Math.abs(bend.angle-90)<.01&&bend.flanges?.some(f=>under(f.outer90,tool[1])))blocks.push('Insufficient 90° flange support');
      }
    }
    blocks.push('Requires a verified developed blank and bend setup');
    return {...result(),blocks:[...new Set(blocks)],notes:[...new Set(notes)]};
  }
  if(!g||!Number.isFinite(g.width)||!Number.isFinite(g.length)||!(g.width>0&&g.length>0&&g.area>0&&g.pierces>0)){
    blocks.push('No closed cut geometry to measure');return result();
  }
  if(under(g.width,stock.minWidth)||under(g.length,stock.minLength))blocks.push('Part below '+fmt(stock.minWidth)+' × '+fmt(stock.minLength)+' in minimum');
  if(over(g.width,table.max[0])||over(g.length,table.max[1]))blocks.push('Exceeds instant quote size '+table.max.join(' × ')+' in');
  if(table.aspect&&over(g.aspect,table.aspect))notes.push('Aspect ratio exceeds '+table.aspect+' to 1');
  if(g.pierces>1&&(!Number.isFinite(g.minHole)||!Number.isFinite(g.minEdge)))blocks.push('Internal cut spacing is unknown');
  if(g.pierces>2&&!Number.isFinite(g.minBridge))blocks.push('Hole spacing is unknown');
  if(under(g.minHole,stock.minHole))blocks.push('Opening below '+fmt(stock.minHole)+' in minimum');
  else if(stock.recommendedHole&&under(g.minHole,stock.recommendedHole))notes.push('Opening below '+fmt(stock.recommendedHole)+' in recommendation');
  if(under(g.minEdge,stock.wall))blocks.push('Hole-to-edge wall below '+fmt(stock.wall)+' in');
  if(under(g.minBridge,stock.bridge??stock.wall))blocks.push('Hole bridge below '+fmt(stock.bridge??stock.wall)+' in');
  const local=g.features?.[code];
  if(!local)notes.push('Local neck and channel checks need a solid audit.');
  if(local?.neck)blocks.push('Narrow waist disconnects at the minimum web width');
  if(local?.slot)blocks.push('Internal slot narrows below the cutting limit');
  if(local?.channel)blocks.push('Narrow entry closes at the channel limit');
  if(local?.tip)notes.push('A slender tip may erode during cutting.');
  if(local?.heatReview==='Thin throughout')notes.push('Check heat distortion. No section can contain a circle as wide as the sheet is thick.');
  if(local?.heatReview==='Long tip')notes.push('Check local heating near the tip. A half-thickness web check leaves a projection of '+fmt(g.tipReach)+' in.');
  if(local?.notch)notes.push('A tight inside corner or narrow notch may round over.');
  if(g.shortest!=null&&g.shortest<.001)notes.push('A short contour segment needs a vendor preview.');
  if(row.reduction>0&&g.pierces>1){
    notes.push('Verify actual reaming stock after cutting. A diameter allowance is nominal.');
  }
  return result();
}
export function route(scs,osh){
  return scs&&osh?'Both':scs?'SendCutSend':osh?'OSH Cut':'Hold';
}
export function evaluate(row,rules) {
  const scs=screen(row,'scs',rules),osh=screen(row,'osh',rules);
  const process=route(scs.canQuote,osh.canQuote);
  const issues=[...(row.check?.issues||[])];
  if(row.scope==='additional')issues.push('Outside the main tab groups');
  if(row.type==='Flat'&&!row.check?.passed&&!issues.length)issues.push('Solid backtest required');
  if(row.matched===false)issues.push('Placement could not be verified');
  if(row.valid===false)issues.push('Invalid source solid');
  if(row.edited)issues.push('Recheck geometry after manual edits');
  const release=issues.length||!row.check?.passed||row.type!=='Flat'?'Hold':process;
  return {scs,osh,process,release,issues:[...new Set(issues)]};
}
export function costTrade({scs,osh,credit=0,percent=0,scsFees=0,oshFees=0}){
  for(const n of [scs,osh,credit,percent,scsFees,oshFees])if(!Number.isFinite(n)||n<0)throw Error('Enter nonnegative prices, fees and credits.');
  if(percent>100)throw Error('Discount must be 0 to 100%.');
  const cents=n=>Math.round(n*100);
  const s=cents(scs)+cents(scsFees),o=Math.round(cents(osh)*(1-percent/100))+cents(oshFees);
  const used=Math.min(cents(credit),s),cash=s-used;
  const lower=(a,b)=>a===b?'Tie':a<b?'SendCutSend':'OSH Cut';
  return {scsValue:s/100,oshValue:o/100,scsCash:cash/100,creditUsed:used/100,remaining:(cents(credit)-used)/100,
    lowerCash:lower(cash,o),cashDifference:Math.abs(cash-o)/100,lowerCost:lower(s,o),costDifference:Math.abs(s-o)/100};
}
