import {parseEntities,lengthScale} from '../dist/analyzer.js';
import {axes} from '../dist/preflight.js';
import {indexStep,makeSplitter} from '../dist/catalog.js';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
const [sourcePath,dest]=process.argv.slice(2);
const buf=readFileSync(sourcePath),source=buf.toString('utf8');
const digest=createHash('sha256').update(buf).digest('hex');
if(existsSync(join(dest,'source.json'))&&JSON.parse(readFileSync(join(dest,'source.json'))).sha256!==digest)
 throw Error('Choose a separate cache for a different STEP source.');
const entities=parseEntities(source),tree=indexStep(entities),split=makeSplitter(source,entities,tree);
const {catalog,surfaces,occurrences,unrepresented}=tree;
console.log('Catalog',catalog.length,occurrences,surfaces,unrepresented,'primary',catalog.filter(x=>x.scope==='primary').length,'additional',catalog.filter(x=>x.scope==='additional').map(r=>[r.index,r.name]));
mkdirSync(join(dest,'source'),{recursive:true});
const refs=s=>Array.from(s.matchAll(/#(\d+)/g),m=>+m[1]);
const scale=lengthScale(entities).factor;
for(const row of catalog){
 const text=split([row]);writeFileSync(join(dest,'source',row.id+'.step'),text);
 row.paths=tree.members.get(row.repId).paths.map(path=>path.map(tr=>refs(entities.get(tr)).map(id=>axes(entities,id,scale))));
}
writeFileSync(join(dest,'source.json'),JSON.stringify({file:sourcePath.split(/[\\/]/).at(-1),sha256:digest,catalog,occurrences,surfaces,unrepresented}));
