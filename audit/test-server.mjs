// A busy port must not crash the launcher or interrupt the existing service.
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import assert from 'node:assert/strict';
const occupied=createServer((req,res)=>res.end('existing service'));
occupied.listen(0,'127.0.0.1');await once(occupied,'listening');
const port=occupied.address().port;
const child=spawn(process.execPath,['server.js','--audit'],{
  cwd:new URL('../',import.meta.url),env:{...process.env,TABMASTER_PORT:String(port)},windowsHide:true,stdio:['ignore','pipe','pipe']
});
let output='';child.stderr.on('data',d=>output+=d);
try{
  const url=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Server did not start: '+output)),10000);
    child.once('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code+': '+output));});
    child.stdout.on('data',d=>{
      output+=d;const match=output.match(/Tab Master (http:\/\/127\.0\.0\.1:\d+)\/index/);
      if(match){clearTimeout(timer);resolve(match[1]);}
    });
  });
  assert.notEqual(url,'http://127.0.0.1:'+port);
  assert.equal(await (await fetch('http://127.0.0.1:'+port)).text(),'existing service');
  assert.deepEqual(await (await fetch(url+'/audit')).json(),{enabled:true,origin:url});
  assert.equal((await fetch(url+'/')).status,200);
  const invalid=await fetch(url+'/audit?name=test.step&reduction=.005&bendK=2',{method:'POST',headers:{Origin:url,'Content-Type':'application/step'},body:'x'});
  assert.equal(invalid.status,400);assert.equal(await invalid.text(),'Invalid bend K-factor.');
  console.log('PASS occupied-port fallback, unchanged existing service, served website and matching audit origin');
}finally{
  if(child.exitCode===null){const exited=once(child,'exit');child.kill();await exited;}
  occupied.close();await once(occupied,'close');
}
