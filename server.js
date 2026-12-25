import {createServer} from 'node:http';
import {createReadStream,createWriteStream,existsSync} from 'node:fs';
import {stat,mkdtemp,rm} from 'node:fs/promises';
import {join,extname,resolve,sep,basename} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {pipeline} from 'node:stream/promises';
import {createInterface} from 'node:readline';

const root=join(import.meta.dirname,'dist');
let port=Number(process.env.TABMASTER_PORT||4173),attempts=0;
if(!Number.isInteger(port)||port<1||port>65535)throw Error('TABMASTER_PORT must be an integer from 1 to 65535.');
let origin='http://127.0.0.1:'+port;
const local=join(import.meta.dirname,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
const enabled=process.argv.includes('--audit'),python=process.env.TABMASTER_PYTHON||(existsSync(local)?local:'python');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.wasm':'application/wasm','.json':'application/json','.svg':'image/svg+xml','.step':'application/step'};
let busy=false;
const packets=new Map();
const fail=(res,status,message)=>{res.writeHead(status,{'content-type':'text/plain'});res.end(message);};
const max=200*1024*1024;
async function removeTemp(base){
  // Only the exact temporary directory allocated by this process is eligible.
  if(base&&resolve(base).startsWith(resolve(tmpdir())+sep+'tabmaster-'))await rm(base,{recursive:true,force:true,maxRetries:2});
}
async function audit(req,res,url){
  if(!enabled||req.headers.origin!==origin||req.headers['content-type']!=='application/step')return fail(res,403,'Local audit unavailable.');
  if(busy)return fail(res,409,'A CAD check is already running.');
  if(!(Number(req.headers['content-length'])>0)||Number(req.headers['content-length'])>max)return fail(res,413,'Choose a STEP up to 200 MiB.');
  const reduction=Number(url.searchParams.get('reduction'));
  const bendK=Number(url.searchParams.get('bendK')??.45);
  if(!Number.isFinite(bendK)||bendK<=0||bendK>.5)return fail(res,400,'Invalid bend K-factor.');
  if(!Number.isFinite(reduction)||reduction<0||reduction>.25)return fail(res,400,'Invalid hole reduction.');
  const name=basename(url.searchParams.get('name')||'tab-set.step').replace(/[^a-zA-Z0-9._ -]/g,'-');
  if(!/\.(step|stp)$/i.test(name)||name.startsWith('.')||name.startsWith('-'))return fail(res,400,'Choose a STEP file.');
  let temp,retained=false;
  busy=true;
  try{
    temp=await mkdtemp(join(tmpdir(),'tabmaster-'));
    const src=join(temp,name),dest=join(temp,'reports');
    await pipeline(req,createWriteStream(src,{flags:'wx'}));
    res.writeHead(200,{'content-type':'application/x-ndjson'});
    const send=obj=>res.write(JSON.stringify(obj)+'\n');
    const proc=spawn(python,['-u','audit/run.py',src,dest,'--reduction',String(reduction),'--bend-k',String(bendK)],{cwd:import.meta.dirname,windowsHide:true,stdio:['ignore','pipe','pipe']});
    proc.stderr.on('data',b=>process.stderr.write(b));
    let last='';
    createInterface({input:proc.stdout}).on('line',line=>{
      if(line.startsWith('STAGE ')){last=line.slice(6);send({stage:last});}
      if(/^(read back|cached|registered|measured) \d+/.test(line))send({stage:last+' · '+line.match(/\d+/)[0]+' checked'});
    });
    const code=await new Promise((ok,no)=>{proc.once('error',no);proc.once('close',ok);});
    if(code!==0)throw Error('Check failed at '+(last||'startup')+'. See the local server output.');
    const file=join(dest,'Tab-Master-job.zip');await stat(file);
    if(!res.destroyed){
      const key='/audit/'+randomUUID();
      packets.set(key,{temp,file});retained=true;send({packet:key});
    }
    res.end();
  }catch(e){
    if(!res.headersSent)return fail(res,500,'Could not start local verification.');
    res.end(JSON.stringify({error:e.code==='ENOENT'?'Install the Python audit dependencies.':e.message})+'\n');
  }finally{busy=false;if(!retained)await removeTemp(temp);}
}
const server=createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  try{
    if(![new URL(origin).host,'localhost:'+port].includes(req.headers.host))return fail(res,403,'Use localhost.');
    const url=new URL(req.url,origin),path=decodeURIComponent(url.pathname);
    if(req.method==='POST'&&path==='/audit')return await audit(req,res,url);
    if(req.method!=='GET'&&req.method!=='HEAD')return fail(res,405,'Unsupported request.');
    if(path==='/audit'){
      res.writeHead(200,{'content-type':'application/json'});return res.end(JSON.stringify({enabled,origin}));
    }
    if(packets.has(path)&&req.method==='GET'){
      const {temp,file}=packets.get(path);packets.delete(path);
      try{res.writeHead(200,{'content-type':'application/zip'});await pipeline(createReadStream(file),res);}
      finally{await removeTemp(temp);}
      return;
    }
    const file=resolve(root,'.'+(path==='/'?'/index.html':path));
    if(!file.startsWith(root+sep)||!(await stat(file)).isFile())return fail(res,404,'Not found.');
    res.writeHead(200,{'content-type':types[extname(file)]||'application/octet-stream'});
    if(req.method==='HEAD')res.end();else await pipeline(createReadStream(file),res);
  }catch(err){if(!res.headersSent)fail(res,404,'Not found.');else res.destroy();}
});
server.on('error',err=>{
  if(err.code==='EADDRINUSE'&&attempts++<20&&port<65535){
    console.log('Port '+port+' is already in use; trying '+(port+1)+'.');
    port++;origin='http://127.0.0.1:'+port;
    server.listen(port,'127.0.0.1');
    return;
  }
  console.error('Tab Master could not listen on '+origin+': '+err.message);
  process.exitCode=1;
});
server.on('listening',()=>console.log('Tab Master '+origin+'/index.html#order'+(enabled?' (native CAD checks enabled)':'')));
server.listen(port,'127.0.0.1');
