import {readFileSync,writeFileSync} from 'node:fs';
import {evaluate} from '../dist/dfm.js';
const rules=JSON.parse(readFileSync(new URL('../dist/stock-4130.json',import.meta.url)));
const file=process.argv[2],job=JSON.parse(readFileSync(file));
for(const r of job.rows)r.dfm=evaluate(r,rules);
for(const group of job.orders){
  const members=job.rows.filter(r=>r.order===group.key);
  const reasons=new Set(members.flatMap(r=>r.dfm.issues));
  const release=new Set(members.map(r=>r.dfm.release));
  if(release.size!==1){
    for(const r of members){r.dfm.release='Hold';r.dfm.issues.push('Review mixed dispositions for this profile');}
  }
  group.release=members[0].dfm.release;
  group.process=members[0].dfm.process;
  group.qty=members.reduce((n,r)=>n+r.occurrences,0);
  group.stock=members[0].dfm.scs.stock??members[0].dfm.osh.stock;
  const label=group.stock==null?'CAD'+Math.round(1e6*group.t):String(Math.round(1e3*group.stock)).padStart(3,'0');
  group.filename=group.key+'-Q'+group.qty+'-'+label+'.dxf';
}
job.rules=rules.version;
writeFileSync(file,JSON.stringify(job));
