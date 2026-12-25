import {parseEntities} from './analyzer.js';
import {indexStep,makeSplitter} from './catalog.js';

export function splitStep(source,expectedCount){
  const entities=parseEntities(source),tree=indexStep(entities),split=makeSplitter(source,entities,tree);
  const rows=new Map(tree.catalog.map(row=>[row.id,row]));
  if(expectedCount!=null&&rows.size!==expectedCount)throw Error('Expected '+expectedCount+' solids, found '+rows.size+'.');
  return [...tree.members.values()].flatMap(m=>m.bodyIds).map((id,i)=>{
    const r=rows.get(id);
    return {solidId:id,name:r.name,group:r.group,order:i+1,text:split([r])};
  });
}
