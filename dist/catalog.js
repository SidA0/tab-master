// Index the assembly once. Keep source IDs independent of filtering and stock choice.
const refs=s=>Array.from((s||'').replace(/'(?:''|[^'])*'/g,'').matchAll(/#(\d+)/g),m=>Number(m[1]));
const label=s=>s?.match(/'((?:''|[^'])*)'/)?.[1].replace(/''/g,"'")||'';
const isSolid=s=>/^(?:MANIFOLD_SOLID_BREP|BREP_WITH_VOIDS)\b/.test(s);
const isSheetGroup=name=>/\bCHA-TAB(?:-|_|$)/i.test(name);
const moreTabs=name=>/TABS?(?:[^A-Za-z]|$)/i.test(name);
export function indexStep(entities){
  const main=[],voids=[],reps=[],bases=new Map(),defs=new Map(),links=new Map();
  const surfaces=[],products=new Set(),representations=new Set();
  for(const [id,s] of entities){
    if(s.startsWith('MANIFOLD_SOLID_BREP'))main.push(id);
    else if(s.startsWith('BREP_WITH_VOIDS'))voids.push(id);
    else if(s.startsWith('ADVANCED_BREP_SHAPE_REPRESENTATION'))reps.push([id,s]);
    else if(/^SHAPE_REPRESENTATION_RELATIONSHIP\b/.test(s)){
      const [a,b]=refs(s);bases.set(b,{base:a,relation:id});
    }else if(s.startsWith('SHAPE_DEFINITION_REPRESENTATION')){
      const target=refs(s).at(-1);defs.set(target,id);
    }else if(s.startsWith('(')&&s.includes('REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION')){
      const [parent,child,tr]=refs(s);
      if(!links.has(child))links.set(child,[]);
      links.get(child).push({parent,tr});
    }else if(s.startsWith('SHELL_BASED_SURFACE_MODEL'))surfaces.push(id);
    else if(/^PRODUCT\s*\(/.test(s))products.add(label(s));
    else if(/^SHAPE_REPRESENTATION\s*\(/.test(s))representations.add(label(s));
  }
  const occurrencePaths=(rep,parents=[])=>{
    if(parents.includes(rep))throw Error('Cycle in STEP assembly links.');
    if(!links.has(rep))return [[]];
    return links.get(rep).flatMap(({parent,tr})=>occurrencePaths(parent,[...parents,rep]).map(path=>[...path,tr]));
  };
  const members=new Map(),bySolid=new Map(),catalog=[];
  for(const [repId,rep] of reps){
    const match=rep.match(/(ADVANCED_BREP_SHAPE_REPRESENTATION\s*\(\s*'(?:''|[^'])*'\s*,\s*)\(([^)]*)\)/);
    if(!match)throw Error('Unreadable body list in representation #'+repId);
    const ids=refs(match[2]),bodyIds=ids.filter(id=>isSolid(entities.get(id)));
    const extras=ids.filter(id=>!isSolid(entities.get(id)));
    const {base=repId,relation}=bases.get(repId)||{};
    const roots=[defs.get(repId),defs.get(base),relation].filter(Boolean);
    const group=label(entities.get(base))||label(rep)||'Representation '+repId;
    const paths=occurrencePaths(base);
    members.set(repId,{rep,match,roots,extras,base,bodyIds,group,paths});
    for(const id of bodyIds){
      if(bySolid.has(id))throw Error('Ambiguous product for STEP solid #'+id);
      bySolid.set(id,repId);
    }
  }
  const hasTabGroups=[...members.values()].some(m=>isSheetGroup(m.group));
  const mixed=hasTabGroups&&[...members.values()].some(m=>!isSheetGroup(m.group));
  for(const [idx,id] of [...main,...voids].entries()){
    const repId=bySolid.get(id),m=members.get(repId);
    if(!m)throw Error('STEP solid #'+id+' has no B-rep representation.');
    const name=label(entities.get(id))||'Body '+(idx+1),group=m.group;
    const scope=!mixed||isSheetGroup(group)?'primary':moreTabs(group)||moreTabs(name)?'additional':'reference';
    catalog.push({id,index:idx+1,name,group,repId,scope,occurrences:m.paths.length,voids:idx>=main.length});
  }
  return {catalog,members,mixed,surfaces,unrepresented:[...products].filter(n=>!representations.has(n)),occurrences:catalog.reduce((n,r)=>n+r.occurrences,0)};
}

export function makeSplitter(source,entities,tree){
  const start=source.indexOf('DATA;')+5,end=source.indexOf('ENDSEC;',start);
  const prefix=source.slice(0,start),suffix=source.slice(end);
  return function split(rows){
    if(!rows.length)throw Error('No STEP solid bodies selected.');
    const repId=rows[0].repId;
    if(!rows.every(r=>r.repId===repId))throw Error('A product split needs a single representation.');
    const {rep,match,extras,roots,group}=tree.members.get(repId);
    if(!roots.length)throw Error('No product link for '+group);
    const subset=rep.replace(match[0],match[1]+'( '+[...rows.map(r=>r.id),...extras].map(id=>'#'+id).join(', ')+' )');
    const keep=new Set(),pending=[...roots];
    while(pending.length){
      const id=pending.pop();if(keep.has(id))continue;
      const s=id===repId?subset:entities.get(id);
      if(!s)throw Error('Missing STEP reference #'+id);
      keep.add(id);for(const ref of refs(s))if(!keep.has(ref))pending.push(ref);
    }
    const data=[...keep].sort((a,b)=>a-b).map(id=>'#'+id+' = '+(id===repId?subset:entities.get(id))+' ;\n').join('');
    return prefix+'\n'+data+suffix;
  };
}
